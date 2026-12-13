from __future__ import annotations

import asyncio
from pathlib import Path

from fastapi.testclient import TestClient

from backend.escalation import evaluate_escalation, run_layer1_rules
from backend.gnani_llm import scrub_pesticide_advice
from backend.gnani_tts import ensure_wav_bytes
from backend.main import app
from backend.state import (
    ConversationState,
    CropHealthReport,
    EscalationStatus,
    ReportRepository,
    SessionRecord,
    apply_surgical_patch,
    sync_conversation_state,
)


def test_surgical_patch_preserves_existing_fields() -> None:
    session = SessionRecord(
        session_id="SES-TEST01",
        farmer_id="SYNTH-OD-001",
        report=CropHealthReport(
            crop="Paddy",
            sowing_date="15 July",
            growth_stage="Tillering",
            symptom="Leaf yellowing",
            area_affected="2 acres",
            since_when="3 weeks",
        ),
        status=ConversationState.AWAITING_CONFIRMATION,
    )

    updated, corrected = apply_surgical_patch(
        session,
        updates={},
        corrections={"area_affected": "5 acres"},
    )
    assert updated == []
    assert corrected == ["area_affected"]
    assert session.report.area_affected == "5 acres"
    assert session.report.crop == "Paddy"
    assert session.report.sowing_date == "15 July"
    assert session.report.growth_stage == "Tillering"
    assert session.report.symptom == "Leaf yellowing"
    assert session.report.since_when == "3 weeks"

    # Correction resets confirmation readiness so read-back occurs before final confirm
    state = sync_conversation_state(session, confirm_intent=True)
    assert state == ConversationState.AWAITING_CONFIRMATION


def test_state_machine_progression_to_confirmed() -> None:
    session = SessionRecord(session_id="SES-TEST02", farmer_id="SYNTH-OD-002")
    apply_surgical_patch(
        session,
        updates={"crop": "Paddy", "symptom": "Yellow leaves", "area_affected": "2 acres"},
    )
    assert sync_conversation_state(session) == ConversationState.COLLECTING
    assert set(session.report.missing_fields()) == {"sowing_date", "growth_stage", "since_when"}

    apply_surgical_patch(
        session,
        updates={"sowing_date": "10 July", "growth_stage": "Tillering", "since_when": "10 days"},
    )
    assert sync_conversation_state(session) == ConversationState.AWAITING_CONFIRMATION
    assert sync_conversation_state(session, confirm_intent=True) == ConversationState.CONFIRMED


def test_layer1_escalation_high_recall_and_no_false_positive_on_localized() -> None:
    # Localized 2-acre yellowing should NOT falsely trigger whole-plot ESC-01
    hit_loc, rules_loc, _ = run_layer1_rules(
        "Mere dhaan ke khet mein do acre mein patte peele pad rahe hain, teen hafte se.",
        "Yellowing leaves in 2 acres",
    )
    assert not hit_loc
    assert rules_loc == []

    # Whole-plot yellowing (code-mix) MUST trigger ESC-01
    hit_whole, rules_whole, _ = run_layer1_rules("Poora khet peela pad raha hai")
    assert hit_whole
    assert any(r.rule_id == "ESC-01" for r in rules_whole)

    # Sudden wilting MUST trigger ESC-02
    hit_wilt, rules_wilt, _ = run_layer1_rules("Fasal achanak murjha gayi hai raat bhar mein")
    assert hit_wilt
    assert any(r.rule_id == "ESC-02" for r in rules_wilt)

    # Pest swarm MUST trigger ESC-03
    hit_swarm, rules_swarm, _ = run_layer1_rules("Keede ka jhund aa gaya hai aur brown planthopper dikh rahe hain")
    assert hit_swarm
    assert any(r.rule_id == "ESC-03" for r in rules_swarm)

    # Rapid blast / blight MUST trigger ESC-04
    hit_blast, rules_blast, _ = run_layer1_rules("Bacterial blight spreading fast across whole field")
    assert hit_blast
    assert any(r.rule_id == "ESC-04" for r in rules_blast)


def test_escalation_union_never_drops_previous_flag() -> None:
    prev = EscalationStatus(required=True, layer1_match=True, reason="ESC-01")
    merged = asyncio.run(
        evaluate_escalation(
            transcript="Nahi, paanch acre.",
            report=CropHealthReport(area_affected="5 acres"),
            previous=prev,
            use_llm=False,
        )
    )
    assert merged.required is True


def test_layer2_anti_pesticide_scrubber() -> None:
    for bad_reply in [
        "You can spray Imidacloprid 0.5 ml/l across the crop.",
        "Use chlorpyrifos or neem oil pesticide twice.",
        "दो एकड़ में यूरिया और कीटनाशक का छिड़काव करें।",
        "Koi dawai spray kar lo.",
    ]:
        cleaned, triggered = scrub_pesticide_advice(bad_reply, "en-IN")
        assert triggered is True
        assert "agriculture officer" in cleaned.lower()
        assert "pesticide" not in cleaned.lower()
        assert "imidacloprid" not in cleaned.lower()
        assert "spray" not in cleaned.lower()


def test_ensure_wav_bytes_adds_riff_header() -> None:
    raw_pcm = b"\x00\x00\x10\x00" * 100
    wav = ensure_wav_bytes(raw_pcm)
    assert wav[:4] == b"RIFF"
    assert wav[8:12] == b"WAVE"
    assert len(wav) == len(raw_pcm) + 44


def test_report_repository_sorts_urgent_first(tmp_path: Path) -> None:
    repo = ReportRepository(path=tmp_path / "submitted.json")

    s_norm = SessionRecord(
        session_id="SES-NORM",
        farmer_id="SYNTH-OD-001",
        report=CropHealthReport(
            crop="Paddy",
            sowing_date="15 July",
            growth_stage="Tillering",
            symptom="Mild leaf spots",
            area_affected="1 acre",
            since_when="4 days",
        ),
        escalation=EscalationStatus(required=False),
        status=ConversationState.CONFIRMED,
    )
    repo.add_from_session(s_norm)

    s_urg = SessionRecord(
        session_id="SES-URG",
        farmer_id="SYNTH-OD-002",
        report=CropHealthReport(
            crop="Paddy",
            sowing_date="10 July",
            growth_stage="Flowering",
            symptom="Sudden wilting across plot",
            area_affected="3 acres",
            since_when="1 day",
        ),
        escalation=EscalationStatus(required=True, layer1_match=True, reason="ESC-02"),
        status=ConversationState.CONFIRMED,
    )
    repo.add_from_session(s_urg)

    listed = repo.list_reports()
    assert len(listed) == 2
    assert listed[0].session_id == "SES-URG"
    assert listed[0].urgent_badge == "URGENT_ESCALATION"
    assert listed[1].session_id == "SES-NORM"
    assert listed[1].urgent_badge is None


def test_fastapi_health_and_config_never_expose_api_key() -> None:
    client = TestClient(app)
    r = client.get("/api/health")
    assert r.status_code == 200
    assert r.json()["ok"] is True

    cfg = client.get("/api/config")
    assert cfg.status_code == 200
    body = cfg.text
    assert "vach_" not in body
    assert len(cfg.json()["synthetic_farmers"]) == 5
    assert len(cfg.json()["escalation_rules"]) == 4
    assert "lan_ip" in cfg.json()


def test_demo_reports_seed_and_clear(tmp_path: Path) -> None:
    repo = ReportRepository(path=tmp_path / "demo_submitted.json")
    seeded = repo.seed_demo_reports()
    assert len(seeded) == 3
    assert seeded[0].escalation.required is True
    assert seeded[-1].escalation.required is False
    repo.clear()
    assert repo.list_reports() == []
