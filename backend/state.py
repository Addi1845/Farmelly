from __future__ import annotations

import json
import threading
import uuid
from datetime import datetime, timezone
from enum import Enum
from pathlib import Path
from typing import Any

from pydantic import BaseModel, Field

from backend.config import DATA_DIR, DEFAULT_TTS_SPEED, DEFAULT_TTS_VOICE, load_json_data

REQUIRED_FIELDS: tuple[str, ...] = (
    "crop",
    "sowing_date",
    "growth_stage",
    "symptom",
    "area_affected",
    "since_when",
)


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class ConversationState(str, Enum):
    COLLECTING = "COLLECTING"
    AWAITING_CONFIRMATION = "AWAITING_CONFIRMATION"
    CONFIRMED = "CONFIRMED"


class CropHealthReport(BaseModel):
    crop: str | None = None
    sowing_date: str | None = None
    growth_stage: str | None = None
    symptom: str | None = None
    area_affected: str | None = None
    since_when: str | None = None

    def missing_fields(self) -> list[str]:
        data = self.model_dump()
        return [field for field in REQUIRED_FIELDS if not _clean_str(data.get(field))]

    def filled_count(self) -> int:
        return len(REQUIRED_FIELDS) - len(self.missing_fields())


class MatchedRule(BaseModel):
    rule_id: str
    title: str
    citation_title: str
    citation_url: str
    matched_terms: list[str] = Field(default_factory=list)


class EscalationStatus(BaseModel):
    required: bool = False
    layer1_match: bool = False
    layer2_match: bool = False
    matched_rules: list[MatchedRule] = Field(default_factory=list)
    reason: str = ""
    early_warning_issued: bool = False


class TurnEntry(BaseModel):
    turn_index: int
    user_transcript: str
    detected_language: str
    reply_text: str
    updated_fields: list[str] = Field(default_factory=list)
    corrected_fields: list[str] = Field(default_factory=list)
    escalation_triggered: bool = False
    guardrail_triggered: bool = False
    timestamp: str = Field(default_factory=utc_now_iso)


class SessionRecord(BaseModel):
    session_id: str
    farmer_id: str
    farmer_profile: dict[str, Any] = Field(default_factory=dict)
    selected_language: str = "indic-auto"
    detected_language: str = "hi-IN"
    voice: str = DEFAULT_TTS_VOICE
    speed: float = DEFAULT_TTS_SPEED
    status: ConversationState = ConversationState.COLLECTING
    report: CropHealthReport = Field(default_factory=CropHealthReport)
    escalation: EscalationStatus = Field(default_factory=EscalationStatus)
    last_updated_fields: list[str] = Field(default_factory=list)
    last_corrected_fields: list[str] = Field(default_factory=list)
    turns: list[TurnEntry] = Field(default_factory=list)
    submitted_report_id: str | None = None
    created_at: str = Field(default_factory=utc_now_iso)
    updated_at: str = Field(default_factory=utc_now_iso)


class SubmittedReport(BaseModel):
    report_id: str
    session_id: str
    farmer_id: str
    farmer_profile: dict[str, Any] = Field(default_factory=dict)
    detected_language: str
    report: CropHealthReport
    escalation: EscalationStatus
    urgent_badge: str | None = None
    transcript_history: list[str] = Field(default_factory=list)
    created_at: str = Field(default_factory=utc_now_iso)


def _clean_str(val: Any) -> str | None:
    if val is None:
        return None
    text = str(val).strip()
    if not text or text.lower() in {"null", "none", "n/a", "unknown", "missing"}:
        return None
    return text


def apply_surgical_patch(
    session: SessionRecord,
    updates: dict[str, Any] | None = None,
    corrections: dict[str, Any] | None = None,
) -> tuple[list[str], list[str]]:
    """Apply new field values and surgical corrections without wiping unrelated fields."""
    updates = updates or {}
    corrections = corrections or {}

    updated_fields: list[str] = []
    corrected_fields: list[str] = []
    report_data = session.report.model_dump()

    for field in REQUIRED_FIELDS:
        corr_val = _clean_str(corrections.get(field))
        if corr_val is not None:
            if report_data.get(field) != corr_val:
                report_data[field] = corr_val
                corrected_fields.append(field)
            continue

        upd_val = _clean_str(updates.get(field))
        if upd_val is not None and not _clean_str(report_data.get(field)):
            report_data[field] = upd_val
            updated_fields.append(field)

    session.report = CropHealthReport(**report_data)
    session.last_updated_fields = updated_fields
    session.last_corrected_fields = corrected_fields
    session.updated_at = utc_now_iso()
    return updated_fields, corrected_fields


def sync_conversation_state(
    session: SessionRecord,
    confirm_intent: bool = False,
) -> ConversationState:
    """Advance or hold conversation state deterministically."""
    missing = session.report.missing_fields()
    if missing:
        session.status = ConversationState.COLLECTING
    elif session.status == ConversationState.AWAITING_CONFIRMATION and confirm_intent and not session.last_corrected_fields:
        session.status = ConversationState.CONFIRMED
    else:
        session.status = ConversationState.AWAITING_CONFIRMATION
    session.updated_at = utc_now_iso()
    return session.status


class SessionStore:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._sessions: dict[str, SessionRecord] = {}

    def _find_farmer(self, farmer_id: str) -> dict[str, Any]:
        farmers = load_json_data("synthetic_farmers.json")
        for item in farmers:
            if item.get("farmer_id") == farmer_id:
                return item
        return farmers[0] if farmers else {"farmer_id": farmer_id, "label": farmer_id}

    def create(
        self,
        farmer_id: str = "SYNTH-OD-001",
        selected_language: str = "indic-auto",
        voice: str = DEFAULT_TTS_VOICE,
        speed: float = DEFAULT_TTS_SPEED,
    ) -> SessionRecord:
        profile = self._find_farmer(farmer_id)
        session = SessionRecord(
            session_id=f"SES-{uuid.uuid4().hex[:8].upper()}",
            farmer_id=profile.get("farmer_id", farmer_id),
            farmer_profile=profile,
            selected_language=selected_language,
            detected_language="hi-IN" if selected_language == "indic-auto" else selected_language,
            voice=voice,
            speed=speed,
        )
        with self._lock:
            self._sessions[session.session_id] = session
        return session

    def get(self, session_id: str) -> SessionRecord | None:
        with self._lock:
            return self._sessions.get(session_id)

    def save(self, session: SessionRecord) -> None:
        with self._lock:
            self._sessions[session.session_id] = session

    def reset(self, session_id: str, farmer_id: str | None = None) -> SessionRecord | None:
        with self._lock:
            old = self._sessions.get(session_id)
            if not old:
                return None
            target_farmer = farmer_id or old.farmer_id
            profile = self._find_farmer(target_farmer)
            fresh = SessionRecord(
                session_id=session_id,
                farmer_id=profile.get("farmer_id", target_farmer),
                farmer_profile=profile,
                selected_language=old.selected_language,
                detected_language="hi-IN" if old.selected_language == "indic-auto" else old.selected_language,
                voice=old.voice,
                speed=old.speed,
            )
            self._sessions[session_id] = fresh
            return fresh


class ReportRepository:
    def __init__(self, path: Path | None = None) -> None:
        self.path = path or (DATA_DIR / "submitted_reports.json")
        self._lock = threading.Lock()

    def list_reports(self) -> list[SubmittedReport]:
        with self._lock:
            if not self.path.exists():
                return []
            raw = json.loads(self.path.read_text(encoding="utf-8"))
        reports = [SubmittedReport(**item) for item in raw]
        reports.sort(
            key=lambda r: (1 if r.escalation.required else 0, r.created_at),
            reverse=True,
        )
        return reports

    def add_from_session(self, session: SessionRecord) -> SubmittedReport:
        with self._lock:
            existing: list[dict[str, Any]] = []
            if self.path.exists():
                existing = json.loads(self.path.read_text(encoding="utf-8"))

            for item in existing:
                if item.get("session_id") == session.session_id and session.submitted_report_id == item.get("report_id"):
                    return SubmittedReport(**item)

            report_id = session.submitted_report_id or f"REP-{datetime.now(timezone.utc).strftime('%Y%m%d')}-{uuid.uuid4().hex[:5].upper()}"
            submitted = SubmittedReport(
                report_id=report_id,
                session_id=session.session_id,
                farmer_id=session.farmer_id,
                farmer_profile=session.farmer_profile,
                detected_language=session.detected_language,
                report=session.report,
                escalation=session.escalation,
                urgent_badge="URGENT_ESCALATION" if session.escalation.required else None,
                transcript_history=[t.user_transcript for t in session.turns],
            )
            existing.append(submitted.model_dump())
            self.path.parent.mkdir(parents=True, exist_ok=True)
            tmp_path = self.path.with_suffix(".tmp")
            tmp_path.write_text(json.dumps(existing, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
            tmp_path.replace(self.path)
            session.submitted_report_id = report_id
            return submitted

    def save_all(self, items: list[SubmittedReport]) -> list[SubmittedReport]:
        with self._lock:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            tmp_path = self.path.with_suffix(".tmp")
            raw = [item.model_dump() for item in items]
            tmp_path.write_text(json.dumps(raw, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
            tmp_path.replace(self.path)
        return self.list_reports()

    def clear(self) -> None:
        self.save_all([])

    def seed_demo_reports(self) -> list[SubmittedReport]:
        farmers = {f["farmer_id"]: f for f in load_json_data("synthetic_farmers.json")}
        rules = {r["rule_id"]: r for r in load_json_data("escalation_rules.json")}

        def rule_obj(rid: str, terms: list[str]) -> MatchedRule:
            r = rules.get(rid, {})
            return MatchedRule(
                rule_id=rid,
                title=r.get("title", rid),
                citation_title=r.get("citation_title", "ICAR Advisory"),
                citation_url=r.get("citation_url", "https://icar.org.in"),
                matched_terms=terms,
            )

        now = datetime.now(timezone.utc)
        demos = [
            SubmittedReport(
                report_id="REP-DEMO-001",
                session_id="SES-DEMO-001",
                farmer_id="SYNTH-OD-001",
                farmer_profile=farmers.get("SYNTH-OD-001", {"farmer_id": "SYNTH-OD-001", "district": "Cuttack"}),
                detected_language="hi-IN",
                report=CropHealthReport(
                    crop="Paddy (धान)",
                    sowing_date="10 July",
                    growth_stage="Tillering",
                    symptom="Whole-plot leaf yellowing (पूरा खेत पीला पड़ रहा है)",
                    area_affected="3.5 acres",
                    since_when="5 days",
                ),
                escalation=EscalationStatus(
                    required=True,
                    layer1_match=True,
                    layer2_match=True,
                    matched_rules=[rule_obj("ESC-01", ["poora khet peela", "whole-plot yellowing"])],
                    reason="ESC-01: Whole-plot yellowing / widespread chlorosis",
                    early_warning_issued=True,
                ),
                urgent_badge="URGENT_ESCALATION",
                transcript_history=[
                    "Mere dhaan ke poore khet mein patte peele pad rahe hain, 3.5 acre mein, 5 din se.",
                    "Ropai 10 July ko hui thi, abhi tillering stage hai.",
                ],
                created_at=now.isoformat(),
            ),
            SubmittedReport(
                report_id="REP-DEMO-002",
                session_id="SES-DEMO-002",
                farmer_id="SYNTH-OD-003",
                farmer_profile=farmers.get("SYNTH-OD-003", {"farmer_id": "SYNTH-OD-003", "district": "Balasore"}),
                detected_language="bn-IN",
                report=CropHealthReport(
                    crop="Paddy (Swarna)",
                    sowing_date="22 June",
                    growth_stage="Panicle initiation",
                    symptom="Heavy brown planthopper swarm and stem base drying",
                    area_affected="4 acres",
                    since_when="3 days",
                ),
                escalation=EscalationStatus(
                    required=True,
                    layer1_match=True,
                    layer2_match=True,
                    matched_rules=[rule_obj("ESC-03", ["brown planthopper", "swarm"])],
                    reason="ESC-03: Pest swarm / heavy rapid infestation",
                    early_warning_issued=True,
                ),
                urgent_badge="URGENT_ESCALATION",
                transcript_history=[
                    "Balasore plot e brown planthopper poka jhund bhorche, 4 acre dhaan kharab hocche 3 din dhore.",
                    "Sowing June 22, panicle stage.",
                ],
                created_at=now.isoformat(),
            ),
            SubmittedReport(
                report_id="REP-DEMO-003",
                session_id="SES-DEMO-003",
                farmer_id="SYNTH-OD-002",
                farmer_profile=farmers.get("SYNTH-OD-002", {"farmer_id": "SYNTH-OD-002", "district": "Puri"}),
                detected_language="en-IN",
                report=CropHealthReport(
                    crop="Paddy (Swarna)",
                    sowing_date="18 July",
                    growth_stage="Vegetative",
                    symptom="Scattered light brown spots on lower leaves near bund",
                    area_affected="0.5 acre",
                    since_when="6 days",
                ),
                escalation=EscalationStatus(
                    required=False,
                    layer1_match=False,
                    layer2_match=False,
                    matched_rules=[],
                    reason="",
                    early_warning_issued=False,
                ),
                urgent_badge=None,
                transcript_history=[
                    "In my Puri paddy plot, half an acre near the bund has mild brown spots on lower leaves for six days.",
                    "Sown 18 July, vegetative stage.",
                ],
                created_at=now.isoformat(),
            ),
        ]
        return self.save_all(demos)
