from __future__ import annotations

import base64
import socket
from pathlib import Path
from typing import Any

from fastapi import FastAPI, File, Form, HTTPException, UploadFile, WebSocket
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from backend.config import (
    ALLOWED_TTS_SPEEDS,
    ALLOWED_TTS_VOICES,
    DEFAULT_TTS_SPEED,
    DEFAULT_TTS_VOICE,
    FRONTEND_DIST_DIR,
    GNANI_API_KEY,
    SUPPORTED_LANGUAGES,
    load_json_data,
)
from backend.escalation import evaluate_escalation
from backend.gnani_llm import _call_evon_reply_for_state, process_farmer_turn, scrub_pesticide_advice
from backend.gnani_stt import proxy_stt_websocket, transcribe_audio
from backend.gnani_tts import synthesize_speech
from backend.state import (
    ConversationState,
    ReportRepository,
    SessionRecord,
    SessionStore,
    TurnEntry,
    apply_surgical_patch,
    sync_conversation_state,
)

app = FastAPI(
    title="Farmilly: Voice Crop-Health Diary",
    version="1.0.0",
    description="Multilingual Voice Crop-Health Diary for Farmers powered by Gnani Prisma v3.0, Evon v3.5, and Timbre v3.0.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

sessions = SessionStore()
reports = ReportRepository()


class CreateSessionRequest(BaseModel):
    farmer_id: str = "SYNTH-OD-001"
    selected_language: str = "indic-auto"
    voice: str = DEFAULT_TTS_VOICE
    speed: float = DEFAULT_TTS_SPEED


class TextTurnRequest(BaseModel):
    session_id: str
    transcript: str
    language_code: str | None = None
    voice: str | None = None
    speed: float | None = None
    synthesize_tts: bool = True


class PatchFieldsRequest(BaseModel):
    crop: str | None = None
    sowing_date: str | None = None
    growth_stage: str | None = None
    symptom: str | None = None
    area_affected: str | None = None
    since_when: str | None = None


class ResetSessionRequest(BaseModel):
    farmer_id: str | None = None


def _session_payload(session: SessionRecord, extra: dict[str, Any] | None = None) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "session_id": session.session_id,
        "farmer_id": session.farmer_id,
        "farmer_profile": session.farmer_profile,
        "selected_language": session.selected_language,
        "detected_language": session.detected_language,
        "voice": session.voice,
        "speed": session.speed,
        "status": session.status.value,
        "report": session.report.model_dump(),
        "missing_fields": session.report.missing_fields(),
        "filled_count": session.report.filled_count(),
        "last_updated_fields": session.last_updated_fields,
        "last_corrected_fields": session.last_corrected_fields,
        "escalation": session.escalation.model_dump(),
        "turns": [t.model_dump() for t in session.turns],
        "submitted_report_id": session.submitted_report_id,
    }
    if extra:
        payload.update(extra)
    return payload


@app.get("/api/health")
async def health() -> dict[str, Any]:
    return {
        "ok": True,
        "gnani_key_configured": bool(GNANI_API_KEY),
        "models": {
            "stt": "prisma-v3.0",
            "llm": "evon-v3.5",
            "tts": "timbre-v3.0",
        },
    }


def _detect_lan_ip() -> str:
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("8.8.8.8", 80))
            return s.getsockname()[0]
    except Exception:
        return "127.0.0.1"


@app.get("/api/config")
async def get_config() -> dict[str, Any]:
    return {
        "languages": SUPPORTED_LANGUAGES,
        "voices": list(ALLOWED_TTS_VOICES),
        "speeds": list(ALLOWED_TTS_SPEEDS),
        "synthetic_farmers": load_json_data("synthetic_farmers.json"),
        "escalation_rules": load_json_data("escalation_rules.json"),
        "lan_ip": _detect_lan_ip(),
    }


@app.post("/api/session")
async def create_session(req: CreateSessionRequest) -> dict[str, Any]:
    voice = req.voice if req.voice in ALLOWED_TTS_VOICES else DEFAULT_TTS_VOICE
    speed = req.speed if req.speed in ALLOWED_TTS_SPEEDS else DEFAULT_TTS_SPEED
    session = sessions.create(
        farmer_id=req.farmer_id,
        selected_language=req.selected_language,
        voice=voice,
        speed=speed,
    )
    return _session_payload(session)


@app.get("/api/session/{session_id}")
async def get_session(session_id: str) -> dict[str, Any]:
    session = sessions.get(session_id)
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    return _session_payload(session)


@app.post("/api/session/{session_id}/reset")
async def reset_session(session_id: str, req: ResetSessionRequest | None = None) -> dict[str, Any]:
    farmer_id = req.farmer_id if req else None
    fresh = sessions.reset(session_id, farmer_id=farmer_id)
    if not fresh:
        raise HTTPException(status_code=404, detail="Session not found")
    return _session_payload(fresh)


@app.patch("/api/session/{session_id}/fields")
async def patch_session_fields(session_id: str, req: PatchFieldsRequest) -> dict[str, Any]:
    session = sessions.get(session_id)
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    corrections = {k: v for k, v in req.model_dump().items() if v is not None}
    apply_surgical_patch(session, corrections=corrections)
    sync_conversation_state(session, confirm_intent=False)
    session.escalation = await evaluate_escalation(
        transcript=session.report.symptom or "",
        report=session.report,
        previous=session.escalation,
        use_llm=True,
    )
    sessions.save(session)
    return _session_payload(session)


@app.post("/api/session/{session_id}/readback")
async def readback_session(session_id: str) -> dict[str, Any]:
    session = sessions.get(session_id)
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")

    target_lang = session.detected_language if session.detected_language != "indic-auto" else "hi-IN"
    reply_text = await _call_evon_reply_for_state(
        session=session,
        target_lang=target_lang,
        escalation=session.escalation,
        is_treatment_question=False,
    )
    reply_text, _ = scrub_pesticide_advice(reply_text, target_lang)

    audio_b64 = ""
    try:
        wav_bytes = await synthesize_speech(
            text=reply_text,
            voice=session.voice,
            language=target_lang,
            speed=session.speed,
        )
        if wav_bytes:
            audio_b64 = base64.b64encode(wav_bytes).decode("ascii")
    except Exception:
        pass

    return _session_payload(
        session,
        {
            "reply_text": reply_text,
            "audio_base64": audio_b64,
            "audio_mime": "audio/wav",
        },
    )


@app.post("/api/session/{session_id}/confirm")
async def confirm_session(session_id: str) -> dict[str, Any]:
    session = sessions.get(session_id)
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    missing = session.report.missing_fields()
    if missing:
        raise HTTPException(
            status_code=400,
            detail=f"Cannot confirm report while fields are missing: {', '.join(missing)}",
        )
    session.status = ConversationState.CONFIRMED
    submitted = reports.add_from_session(session)
    sessions.save(session)
    return _session_payload(session, {"submitted_report": submitted.model_dump()})


async def _run_pipeline(
    session: SessionRecord,
    transcript: str,
    detected_language: str,
    synthesize_tts: bool = True,
) -> dict[str, Any]:
    if session.status == ConversationState.CONFIRMED:
        # Allow corrective follow-up or direct confirmation acknowledgement cleanly
        pass

    result = await process_farmer_turn(
        session=session,
        transcript=transcript,
        detected_language=detected_language,
        use_llm_escalation=True,
    )

    submitted_report = None
    if session.status == ConversationState.CONFIRMED:
        submitted_report = reports.add_from_session(session).model_dump()

    session.turns.append(
        TurnEntry(
            turn_index=len(session.turns) + 1,
            user_transcript=transcript,
            detected_language=session.detected_language,
            reply_text=result["reply_text"],
            updated_fields=result["updated_fields"],
            corrected_fields=result["corrected_fields"],
            escalation_triggered=session.escalation.required,
            guardrail_triggered=result["guardrail_triggered"],
        )
    )
    sessions.save(session)

    audio_b64 = ""
    tts_error = None
    if synthesize_tts and result["reply_text"]:
        try:
            wav_bytes = await synthesize_speech(
                text=result["reply_text"],
                voice=session.voice,
                language=session.detected_language,
                speed=session.speed,
            )
            if wav_bytes:
                audio_b64 = base64.b64encode(wav_bytes).decode("ascii")
        except Exception as exc:
            tts_error = str(exc)

    extra: dict[str, Any] = {
        "transcript": transcript,
        "reply_text": result["reply_text"],
        "audio_base64": audio_b64,
        "audio_mime": "audio/wav",
        "guardrail_triggered": result["guardrail_triggered"],
        "submitted_report": submitted_report,
    }
    if tts_error:
        extra["tts_error"] = tts_error
    return _session_payload(session, extra)


@app.post("/api/voice-turn")
async def voice_turn(
    audio: UploadFile = File(...),
    session_id: str = Form(...),
    language_code: str = Form("indic-auto"),
    voice: str = Form(DEFAULT_TTS_VOICE),
    speed: float = Form(DEFAULT_TTS_SPEED),
    farmer_id: str = Form("SYNTH-OD-001"),
) -> dict[str, Any]:
    session = sessions.get(session_id)
    if not session:
        session = sessions.create(
            farmer_id=farmer_id,
            selected_language=language_code,
            voice=voice,
            speed=speed,
        )

    if language_code:
        session.selected_language = language_code
    if voice in ALLOWED_TTS_VOICES:
        session.voice = voice
    if speed in ALLOWED_TTS_SPEEDS:
        session.speed = speed

    audio_bytes = await audio.read()
    if len(audio_bytes) < 256:
        raise HTTPException(status_code=400, detail="Recorded audio clip is too short. Hold the mic button and speak clearly.")

    stt_result = await transcribe_audio(
        audio_bytes=audio_bytes,
        filename=audio.filename or "recording.wav",
        content_type=audio.content_type or "audio/wav",
        language_code=session.selected_language,
    )
    transcript = stt_result["transcript"]
    if not transcript:
        raise HTTPException(status_code=422, detail="Could not hear speech clearly in the recording. Please try speaking closer to the microphone.")

    detected_lang = stt_result["detected_language"]
    payload = await _run_pipeline(
        session=session,
        transcript=transcript,
        detected_language=detected_lang,
        synthesize_tts=True,
    )
    payload["stt_latency_seconds"] = stt_result.get("latency_seconds")
    return payload


@app.post("/api/text-turn")
async def text_turn(req: TextTurnRequest) -> dict[str, Any]:
    session = sessions.get(req.session_id)
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")

    if req.language_code:
        session.selected_language = req.language_code
    if req.voice and req.voice in ALLOWED_TTS_VOICES:
        session.voice = req.voice
    if req.speed and req.speed in ALLOWED_TTS_SPEEDS:
        session.speed = req.speed

    transcript = (req.transcript or "").strip()
    if not transcript:
        raise HTTPException(status_code=400, detail="Transcript cannot be empty.")

    lang_hint = req.language_code or session.selected_language
    if lang_hint == "indic-auto":
        # Detect simple Devanagari vs Latin heuristic when text-turn skips STT
        has_devanagari = any("\u0900" <= ch <= "\u097f" for ch in transcript)
        lang_hint = "hi-IN" if has_devanagari else (session.detected_language or "hi-IN")

    return await _run_pipeline(
        session=session,
        transcript=transcript,
        detected_language=lang_hint,
        synthesize_tts=req.synthesize_tts,
    )


@app.get("/api/reports")
async def list_reports() -> dict[str, Any]:
    items = reports.list_reports()
    urgent_count = sum(1 for r in items if r.escalation.required)
    return {
        "total": len(items),
        "urgent_count": urgent_count,
        "reports": [r.model_dump() for r in items],
    }


@app.post("/api/reports/seed-demo")
async def seed_demo_reports() -> dict[str, Any]:
    items = reports.seed_demo_reports()
    urgent_count = sum(1 for r in items if r.escalation.required)
    return {
        "total": len(items),
        "urgent_count": urgent_count,
        "reports": [r.model_dump() for r in items],
    }


@app.delete("/api/reports")
async def clear_reports() -> dict[str, Any]:
    reports.clear()
    return {"total": 0, "urgent_count": 0, "reports": []}


@app.websocket("/ws/stt")
async def ws_stt(websocket: WebSocket, language_code: str = "indic-auto") -> None:
    await proxy_stt_websocket(websocket, language_code=language_code)


if FRONTEND_DIST_DIR.exists():
    assets_dir = FRONTEND_DIST_DIR / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}")
    async def serve_spa(full_path: str) -> Any:
        if full_path.startswith("api/") or full_path.startswith("ws/"):
            return JSONResponse({"detail": "Not found"}, status_code=404)
        candidate = FRONTEND_DIST_DIR / full_path
        if full_path and candidate.is_file():
            return FileResponse(str(candidate))
        index_file = FRONTEND_DIST_DIR / "index.html"
        if index_file.exists():
            return FileResponse(str(index_file))
        return JSONResponse({"detail": "Frontend not built yet"}, status_code=404)
