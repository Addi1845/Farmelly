from __future__ import annotations

import asyncio
import json
import logging
from typing import Any

import httpx
import websockets
from fastapi import WebSocket, WebSocketDisconnect

from backend.config import (
    AGRI_CONTEXT_HINTS,
    GNANI_BASE_URL,
    GNANI_WS_BASE_URL,
    STT_MODEL,
    SUPPORTED_LANGUAGE_CODES,
    gnani_headers,
)

logger = logging.getLogger(__name__)


async def transcribe_audio(
    audio_bytes: bytes,
    filename: str = "recording.wav",
    content_type: str = "audio/wav",
    language_code: str = "indic-auto",
    context_hints: list[str] | None = None,
) -> dict[str, Any]:
    """REST STT transcription via Gnani Prisma v3.0 (/stt/v3)."""
    lang = language_code if language_code in SUPPORTED_LANGUAGE_CODES else "indic-auto"
    hints = context_hints or AGRI_CONTEXT_HINTS

    files = {"audio_file": (filename, audio_bytes, content_type)}
    data = {
        "model": STT_MODEL,
        "language_code": lang,
        "context": json.dumps(hints),
    }

    async with httpx.AsyncClient(timeout=45.0) as client:
        resp = await client.post(
            f"{GNANI_BASE_URL}/stt/v3",
            headers=gnani_headers(),
            data=data,
            files=files,
        )
        resp.raise_for_status()
        payload = resp.json()

    transcript = str(payload.get("transcript") or payload.get("text") or "").strip()
    detected = (
        payload.get("detected_language_code")
        or payload.get("language_code")
        or ("hi-IN" if lang == "indic-auto" else lang)
    )
    if detected == "indic-auto" or not detected:
        detected = "hi-IN"

    return {
        "transcript": transcript,
        "detected_language": str(detected),
        "model": payload.get("model", STT_MODEL),
        "latency_seconds": payload.get("end_to_end_latency") or payload.get("processing_time"),
        "raw": payload,
    }


async def proxy_stt_websocket(client_ws: WebSocket, language_code: str = "indic-auto") -> None:
    """Proxy raw 16-bit 16kHz mono PCM frames to Gnani Realtime STT WS (prisma-v3.0)."""
    await client_ws.accept()
    lang = language_code if language_code in SUPPORTED_LANGUAGE_CODES else "indic-auto"
    upstream_url = f"{GNANI_WS_BASE_URL}/stt/v3/stream"
    upstream_headers = gnani_headers(
        {
            "x-model": STT_MODEL,
            "language_code": lang,
            "partials_enabled": "true",
            "keyterms": ",".join(AGRI_CONTEXT_HINTS[:24]),
        }
    )

    try:
        async with websockets.connect(
            upstream_url,
            additional_headers=upstream_headers,
            open_timeout=12,
        ) as upstream_ws:
            async def client_to_upstream() -> None:
                try:
                    while True:
                        msg = await client_ws.receive()
                        if msg["type"] == "websocket.disconnect":
                            break
                        if "bytes" in msg and msg["bytes"] is not None:
                            await upstream_ws.send(msg["bytes"])
                        elif "text" in msg and msg["text"] is not None:
                            await upstream_ws.send(msg["text"])
                except WebSocketDisconnect:
                    pass

            async def upstream_to_client() -> None:
                try:
                    async for message in upstream_ws:
                        if isinstance(message, bytes):
                            await client_ws.send_bytes(message)
                        else:
                            await client_ws.send_text(message)
                except Exception:
                    pass

            await asyncio.gather(client_to_upstream(), upstream_to_client())
    except Exception as exc:
        logger.warning("STT websocket proxy error: %s", exc)
        try:
            await client_ws.send_json({"type": "error", "message": str(exc)})
            await client_ws.close(code=1011)
        except Exception:
            pass
