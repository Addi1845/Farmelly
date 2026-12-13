from __future__ import annotations

import json
import re
import unicodedata
from typing import Any

from openai import AsyncOpenAI

from backend.config import (
    GNANI_API_KEY,
    GNANI_BASE_URL,
    LLM_MODEL,
    gnani_headers,
    load_json_data,
)
from backend.state import CropHealthReport, EscalationStatus, MatchedRule


def _normalize(text: str) -> str:
    cleaned = unicodedata.normalize("NFKC", text or "").lower()
    cleaned = re.sub(r"[^\w\s]", " ", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


def _contains_token_or_phrase(normalized_text: str, needle: str) -> bool:
    norm_needle = _normalize(needle)
    if not norm_needle:
        return False
    if " " in norm_needle:
        return norm_needle in normalized_text
    if len(norm_needle) <= 4:
        return re.search(rf"(?<!\w){re.escape(norm_needle)}(?!\w)", normalized_text) is not None
    return norm_needle in normalized_text


def run_layer1_rules(
    transcript: str,
    symptom: str | None = None,
    rules: list[dict[str, Any]] | None = None,
) -> tuple[bool, list[MatchedRule], str]:
    """Deterministic multilingual / code-mix escalation rule matcher."""
    rules_data = rules if rules is not None else load_json_data("escalation_rules.json")
    combined = _normalize(f"{transcript or ''} {symptom or ''}")
    if not combined:
        return False, [], ""

    matched: list[MatchedRule] = []
    for rule in rules_data:
        hits: list[str] = []
        for kw in rule.get("keywords", []):
            if _contains_token_or_phrase(combined, kw):
                hits.append(kw)

        for group_pair in [rule.get("co_occurrence_groups", [])]:
            if len(group_pair) >= 2:
                group_hits: list[str] = []
                all_groups_matched = True
                for grp in group_pair:
                    found_in_grp = next(
                        (term for term in grp if _contains_token_or_phrase(combined, term)),
                        None,
                    )
                    if not found_in_grp:
                        all_groups_matched = False
                        break
                    group_hits.append(found_in_grp)
                if all_groups_matched:
                    hits.append(" + ".join(group_hits))

        if hits:
            deduped = list(dict.fromkeys(hits))
            matched.append(
                MatchedRule(
                    rule_id=rule["rule_id"],
                    title=rule["title"],
                    citation_title=rule["citation_title"],
                    citation_url=rule["citation_url"],
                    matched_terms=deduped[:6],
                )
            )

    if not matched:
        return False, [], ""
    reason = "; ".join(f"{m.rule_id}: {m.title}" for m in matched)
    return True, matched, reason


async def run_layer2_semantic_classifier(
    transcript: str,
    report: CropHealthReport,
    rules: list[dict[str, Any]] | None = None,
) -> tuple[bool, list[str], str]:
    """Semantic outbreak classifier using Gnani Evon v3.5."""
    text_to_check = f"Transcript: {transcript}\nSymptom field: {report.symptom or ''}\nArea: {report.area_affected or ''}".strip()
    if not text_to_check or not GNANI_API_KEY:
        return False, [], ""

    rules_data = rules if rules is not None else load_json_data("escalation_rules.json")
    rules_summary = "\n".join(
        f"- {r['rule_id']}: {r['title']} ({r['description']})" for r in rules_data
    )

    system_prompt = (
        "You are a high-recall agricultural outbreak triage classifier for Indian smallholder farms. "
        "Classify whether the farmer's description matches ANY severe outbreak escalation rule below.\n"
        f"{rules_summary}\n\n"
        "Important distinctions:\n"
        "- Partial/localized yellowing in a small portion (e.g., '2 acres' without whole-field spread, or mild spots) is NOT ESC-01 unless it affects the whole plot/field or spreads rapidly.\n"
        "- Whole-plot yellowing (poora khet peela, entire plot yellow), sudden wilting/overnight death (achanak murjha), pest swarms (locust, armyworm, BPH, keede ka jhund), or rapid field-wide blight/blast/stem rot MUST return is_outbreak=true.\n"
        "Return strict JSON only: {\"is_outbreak\": boolean, \"rule_ids\": [\"ESC-01\"], \"reason\": \"short explanation\"}."
    )

    try:
        async with AsyncOpenAI(
            api_key=GNANI_API_KEY,
            base_url=f"{GNANI_BASE_URL}/v1",
            default_headers=gnani_headers(),
            timeout=20.0,
        ) as client:
            resp = await client.chat.completions.create(
                model=LLM_MODEL,
                temperature=0.0,
                max_tokens=150,
                extra_body={"reasoning_effort": "none"},
                messages=[
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": text_to_check},
                ],
            )
        raw = resp.choices[0].message.content or "{}"
        parsed = _extract_json(raw)
        is_outbreak = bool(parsed.get("is_outbreak", False))
        rule_ids = [str(x).strip() for x in parsed.get("rule_ids", []) if str(x).strip()]
        reason = str(parsed.get("reason", "")).strip()
        return is_outbreak, rule_ids, reason
    except Exception:
        return False, [], ""


def _extract_json(raw: str) -> dict[str, Any]:
    text = raw.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text, flags=re.DOTALL).strip()
    match = re.search(r"\{.*\}", text, flags=re.DOTALL)
    if match:
        text = match.group(0)
    try:
        data = json.loads(text)
        return data if isinstance(data, dict) else {}
    except json.JSONDecodeError:
        return {}


async def evaluate_escalation(
    transcript: str,
    report: CropHealthReport,
    previous: EscalationStatus | None = None,
    use_llm: bool = True,
) -> EscalationStatus:
    """High-recall union: layer1_match OR layer2_match."""
    rules_data = load_json_data("escalation_rules.json")
    rules_by_id = {r["rule_id"]: r for r in rules_data}

    l1_hit, l1_rules, l1_reason = run_layer1_rules(transcript, report.symptom, rules=rules_data)

    l2_hit = False
    l2_rule_ids: list[str] = []
    l2_reason = ""
    if use_llm:
        l2_hit, l2_rule_ids, l2_reason = await run_layer2_semantic_classifier(
            transcript, report, rules=rules_data
        )

    merged_rules: dict[str, MatchedRule] = {}
    if previous and previous.matched_rules:
        for prev_rule in previous.matched_rules:
            merged_rules[prev_rule.rule_id] = prev_rule

    for rule in l1_rules:
        merged_rules[rule.rule_id] = rule

    for rid in l2_rule_ids:
        if rid in rules_by_id and rid not in merged_rules:
            r = rules_by_id[rid]
            merged_rules[rid] = MatchedRule(
                rule_id=rid,
                title=r["title"],
                citation_title=r["citation_title"],
                citation_url=r["citation_url"],
                matched_terms=["semantic-llm"],
            )

    prev_required = bool(previous and previous.required)
    required = prev_required or l1_hit or l2_hit
    reason_parts = [p for p in [l1_reason, l2_reason, previous.reason if previous else ""] if p]
    reason = " | ".join(dict.fromkeys(reason_parts))

    return EscalationStatus(
        required=required,
        layer1_match=bool(previous and previous.layer1_match) or l1_hit,
        layer2_match=bool(previous and previous.layer2_match) or l2_hit,
        matched_rules=list(merged_rules.values()),
        reason=reason,
        early_warning_issued=bool(previous and previous.early_warning_issued) or required,
    )
