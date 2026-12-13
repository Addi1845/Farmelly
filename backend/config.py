from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

from dotenv import load_dotenv

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
FRONTEND_DIST_DIR = ROOT_DIR / "frontend" / "dist"

load_dotenv(ROOT_DIR / ".env")

GNANI_API_KEY: str = os.getenv("GNANI_API_KEY", "").strip()
GNANI_BASE_URL: str = os.getenv("GNANI_BASE_URL", "https://api.vachana.ai").rstrip("/")
GNANI_WS_BASE_URL: str = GNANI_BASE_URL.replace("https://", "wss://").replace("http://", "ws://")

STT_MODEL = "prisma-v3.0"
LLM_MODEL = "evon-v3.5"
TTS_MODEL = "timbre-v3.0"

ALLOWED_TTS_VOICES: tuple[str, ...] = (
    "Shivani",
    "Avinash",
    "Lakshmi",
    "Prakash",
    "Swathi",
    "Arko",
)
DEFAULT_TTS_VOICE = "Shivani"
ALLOWED_TTS_SPEEDS: tuple[float, ...] = (0.8, 1.0, 1.2)
DEFAULT_TTS_SPEED = 1.0
DEFAULT_TTS_SAMPLE_RATE = 24000
TIMBRE_NATIVE_PCM_RATE = 48000

SUPPORTED_LANGUAGES: list[dict[str, str]] = [
    {"code": "indic-auto", "label": "Auto-Detect (10 Indic + English)", "script": "Auto"},
    {"code": "hi-IN", "label": "Hindi (हिन्दी)", "script": "Devanagari"},
    {"code": "en-IN", "label": "English (India)", "script": "Latin"},
    {"code": "bn-IN", "label": "Bengali (বাংলা)", "script": "Bengali"},
    {"code": "gu-IN", "label": "Gujarati (ગુજરાતી)", "script": "Gujarati"},
    {"code": "kn-IN", "label": "Kannada (ಕನ್ನಡ)", "script": "Kannada"},
    {"code": "ml-IN", "label": "Malayalam (മലയാളം)", "script": "Malayalam"},
    {"code": "mr-IN", "label": "Marathi (मराठी)", "script": "Devanagari"},
    {"code": "pa-IN", "label": "Punjabi (ਪੰਜਾਬੀ)", "script": "Gurmukhi"},
    {"code": "ta-IN", "label": "Tamil (தமிழ்)", "script": "Tamil"},
    {"code": "te-IN", "label": "Telugu (తెలుగు)", "script": "Telugu"},
]

SUPPORTED_LANGUAGE_CODES: set[str] = {item["code"] for item in SUPPORTED_LANGUAGES}

AGRI_CONTEXT_HINTS: list[str] = [
    "dhaan",
    "dhana",
    "paddy",
    "rice",
    "wheat",
    "gehun",
    "moong",
    "brinjal",
    "acre",
    "bigha",
    "katha",
    "guntha",
    "hectare",
    "hafte",
    "saptaha",
    "mahina",
    "din",
    "yellowing",
    "peela",
    "peele",
    "haladia",
    "wilting",
    "murjha",
    "blight",
    "blast",
    "sheath blight",
    "bacterial blight",
    "brown planthopper",
    "stem borer",
    "gall midge",
    "leaf folder",
    "keede",
    "poka",
    "jhund",
    "locust",
    "armyworm",
    "tillering",
    "flowering",
    "panicle",
    "seedling",
    "harvest",
    "sowing",
    "ropai",
    "buai",
    "chasa",
    "khet",
    "patra",
]

LANGUAGE_PROMPT_INSTRUCTIONS: dict[str, str] = {
    "hi-IN": "Reply in natural spoken Hindi using Devanagari script (हिन्दी).",
    "en-IN": "Reply in clear, plain Indian English using Latin script.",
    "bn-IN": "Reply in natural spoken Bengali using Bengali script (বাংলা).",
    "gu-IN": "Reply in natural spoken Gujarati using Gujarati script (ગુજરાતી).",
    "kn-IN": "Reply in natural spoken Kannada using Kannada script (ಕನ್ನಡ).",
    "ml-IN": "Reply in natural spoken Malayalam using Malayalam script (മലയാളം).",
    "mr-IN": "Reply in natural spoken Marathi using Devanagari script (मराठी).",
    "pa-IN": "Reply in natural spoken Punjabi using Gurmukhi script (ਪੰਜਾਬੀ).",
    "ta-IN": "Reply in natural spoken Tamil using Tamil script (தமிழ்).",
    "te-IN": "Reply in natural spoken Telugu using Telugu script (తెలుగు).",
}


def gnani_headers(extra: dict[str, str] | None = None) -> dict[str, str]:
    if not GNANI_API_KEY:
        raise RuntimeError("GNANI_API_KEY is not set in .env")
    headers = {"X-API-Key-ID": GNANI_API_KEY}
    if extra:
        headers.update(extra)
    return headers


def load_json_data(filename: str) -> Any:
    path = DATA_DIR / filename
    if not path.exists():
        return []
    return json.loads(path.read_text(encoding="utf-8"))
