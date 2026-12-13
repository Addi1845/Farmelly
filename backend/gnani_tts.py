from __future__ import annotations

import io
import wave

import httpx

from backend.config import (
    ALLOWED_TTS_SPEEDS,
    ALLOWED_TTS_VOICES,
    DEFAULT_TTS_SAMPLE_RATE,
    DEFAULT_TTS_SPEED,
    DEFAULT_TTS_VOICE,
    GNANI_BASE_URL,
    SUPPORTED_LANGUAGE_CODES,
    TIMBRE_NATIVE_PCM_RATE,
    TTS_MODEL,
    gnani_headers,
)


def ensure_wav_bytes(audio_bytes: bytes, sample_rate: int = TIMBRE_NATIVE_PCM_RATE) -> bytes:
    """Wrap raw 16-bit mono PCM bytes from Timbre v3.0 in a standard RIFF/WAV header if needed."""
    if audio_bytes.startswith(b"RIFF") and b"WAVE" in audio_bytes[:16]:
        return audio_bytes
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(audio_bytes)
    return buf.getvalue()


async def synthesize_speech(
    text: str,
    voice: str = DEFAULT_TTS_VOICE,
    language: str = "hi-IN",
    speed: float = DEFAULT_TTS_SPEED,
) -> bytes:
    """Synthesize speech via Gnani Timbre v3.0 (/api/v1/tts/inference)."""
    clean_text = (text or "").strip()
    if not clean_text:
        return b""

    chosen_voice = voice if voice in ALLOWED_TTS_VOICES else DEFAULT_TTS_VOICE
    chosen_speed = speed if speed in ALLOWED_TTS_SPEEDS else DEFAULT_TTS_SPEED
    chosen_lang = language if (language in SUPPORTED_LANGUAGE_CODES and language != "indic-auto") else "hi-IN"

    payload = {
        "text": clean_text,
        "model": TTS_MODEL,
        "voice": chosen_voice,
        "language": chosen_lang,
        "speed": chosen_speed,
        "container": "wav",
        "sample_rate": DEFAULT_TTS_SAMPLE_RATE,
    }

    async with httpx.AsyncClient(timeout=45.0) as client:
        resp = await client.post(
            f"{GNANI_BASE_URL}/api/v1/tts/inference",
            headers=gnani_headers({"Content-Type": "application/json"}),
            json=payload,
        )
        resp.raise_for_status()
        raw_audio = resp.content

    return ensure_wav_bytes(raw_audio)
