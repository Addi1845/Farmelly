"""Smoke test verifying .env GNANI_API_KEY against all three Gnani models:
1. evon-v3.5 (LLM)
2. timbre-v3.0 (TTS)
3. prisma-v3.0 (STT)
"""
from __future__ import annotations

import asyncio
import io
import json
import sys
import wave
from pathlib import Path

import httpx
from openai import AsyncOpenAI

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from backend.config import (  # noqa: E402
    AGRI_CONTEXT_HINTS,
    DEFAULT_TTS_SAMPLE_RATE,
    DEFAULT_TTS_SPEED,
    DEFAULT_TTS_VOICE,
    GNANI_API_KEY,
    GNANI_BASE_URL,
    LLM_MODEL,
    STT_MODEL,
    TIMBRE_NATIVE_PCM_RATE,
    TTS_MODEL,
    gnani_headers,
)


def ensure_wav(audio_bytes: bytes, sample_rate: int = TIMBRE_NATIVE_PCM_RATE) -> bytes:
    if audio_bytes.startswith(b"RIFF") and b"WAVE" in audio_bytes[:16]:
        return audio_bytes
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(audio_bytes)
    return buf.getvalue()


async def test_llm() -> None:
    print(f"[1/3] Testing LLM {LLM_MODEL} -> {GNANI_BASE_URL}/v1/chat/completions")
    async with AsyncOpenAI(
        api_key=GNANI_API_KEY,
        base_url=f"{GNANI_BASE_URL}/v1",
        default_headers=gnani_headers(),
        timeout=30.0,
    ) as client:
        resp = await client.chat.completions.create(
            model=LLM_MODEL,
            temperature=0.1,
            max_tokens=120,
            extra_body={"reasoning_effort": "none"},
            messages=[
                {
                    "role": "system",
                    "content": "Return valid JSON only: {\"ok\": true, \"lang\": \"hi-IN\", \"greeting\": \"...\"}.",
                },
                {"role": "user", "content": "Say hello in Hindi Devanagari."},
            ],
        )
    content = resp.choices[0].message.content
    print(f"    Response: {content!r}")


async def test_tts(client: httpx.AsyncClient) -> bytes:
    print(f"[2/3] Testing TTS {TTS_MODEL} -> {GNANI_BASE_URL}/api/v1/tts/inference")
    payload = {
        "text": "मेरे धान के खेत में दो एकड़ में पत्ते पीले पड़ रहे हैं।",
        "model": TTS_MODEL,
        "voice": DEFAULT_TTS_VOICE,
        "language": "hi-IN",
        "speed": DEFAULT_TTS_SPEED,
        "container": "wav",
        "sample_rate": DEFAULT_TTS_SAMPLE_RATE,
    }
    resp = await client.post(
        f"{GNANI_BASE_URL}/api/v1/tts/inference",
        headers=gnani_headers({"Content-Type": "application/json"}),
        json=payload,
    )
    print(f"    Status: {resp.status_code}, Content-Type: {resp.headers.get('content-type')}")
    resp.raise_for_status()
    raw = resp.content
    wav_bytes = ensure_wav(raw)
    print(f"    Raw bytes: {len(raw)} -> WAV bytes: {len(wav_bytes)} (RIFF: {wav_bytes[:4]!r})")
    return wav_bytes


async def test_stt(client: httpx.AsyncClient, wav_bytes: bytes) -> None:
    print(f"[3/3] Testing STT {STT_MODEL} -> {GNANI_BASE_URL}/stt/v3")
    files = {"audio_file": ("sample.wav", wav_bytes, "audio/wav")}
    data = {
        "model": STT_MODEL,
        "language_code": "indic-auto",
        "context": json.dumps(AGRI_CONTEXT_HINTS[:12]),
    }
    resp = await client.post(
        f"{GNANI_BASE_URL}/stt/v3",
        headers=gnani_headers(),
        data=data,
        files=files,
    )
    print(f"    Status: {resp.status_code}")
    if resp.status_code >= 400:
        print(f"    Error body: {resp.text[:500]}")
    resp.raise_for_status()
    print(f"    STT JSON: {resp.json()}")


async def main() -> None:
    await test_llm()
    async with httpx.AsyncClient(timeout=45.0) as client:
        wav_bytes = await test_tts(client)
        await test_stt(client, wav_bytes)
    print("\nALL 3 GNANI MODELS VERIFIED SUCCESSFULLY.")


if __name__ == "__main__":
    asyncio.run(main())
