from __future__ import annotations

import json
import re
from typing import Any

from openai import AsyncOpenAI

from backend.config import (
    GNANI_API_KEY,
    GNANI_BASE_URL,
    LANGUAGE_PROMPT_INSTRUCTIONS,
    LLM_MODEL,
    gnani_headers,
)
from backend.escalation import evaluate_escalation
from backend.state import (
    REQUIRED_FIELDS,
    ConversationState,
    EscalationStatus,
    SessionRecord,
    apply_surgical_patch,
    sync_conversation_state,
)

# Layer 2 Hard Zero-Pesticide / Zero-Treatment Regex Scrubber
BLOCKED_TREATMENT_PATTERN = re.compile(
    r"(?i)\b(?:"
    r"pesticide|pesticides|insecticide|insecticides|fungicide|fungicides|herbicide|weedicide|nematicide|"
    r"spray|spraying|sprayer|dosage|dose|doses|chemical|chemicals|fertilizer|fertiliser|"
    r"chlorpyrifos|imidacloprid|tebuconazole|carbendazim|mancozeb|monocrotophos|glyphosate|"
    r"tricyclazole|propiconazole|streptocycline|copper\s+oxychloride|"
    r"neem\s+oil|urea|dap|npk|potash|"
    r"dawai|davai|dava|keetnashak|kitnashak|khad|chhidkav|chhidak"
    r")\b"
    r"|\b\d+(?:\.\d+)?\s*(?:ml|g|gm|kg|l|ltr)\s*/\s*(?:l|litre|liter|acre|ha|hectare|bigha)\b"
    r"|(?:कीटनाशक|दवाई|दवा|छिड़काव|यूरिया|रासायनिक|खाद|स्प्रे)",
    flags=re.UNICODE,
)

SAFE_REDIRECT_BY_LANG: dict[str, str] = {
    "hi-IN": "मैं फसल के लिए कोई उपचार, उत्पाद या मात्रा नहीं बता सकता। कृपया तुरंत अपने नजदीकी कृषि अधिकारी या कृषि विज्ञान केंद्र से सलाह लें।",
    "en-IN": "I cannot suggest any product, chemical, or treatment plan. Please consult your local agriculture officer or Krishi Vigyan Kendra for guidance.",
    "bn-IN": "আমি ফসলের কোনো চিকিৎসা বা পণ্যের পরামর্শ দিতে পারি না। অনুগ্রহ করে আপনার স্থানীয় কৃষি কর্মকর্তার সাথে যোগাযোগ করুন।",
    "gu-IN": "હું પાક માટે કોઈ સારવાર કે ઉત્પાદનની સલાહ આપી શકતો નથી. કૃપા કરીને તમારા સ્થાનિક કૃષિ અધિકારીનો સંપर्क કરો।",
    "kn-IN": "ಬೆಳೆಗೆ ಯಾವುದೇ ಚಿಕಿತ್ಸೆ ಅಥವಾ ಉತ್ಪನ್ನವನ್ನು ನಾನು ಸೂಚಿಸಲು ಸಾಧ್ಯವില്ല. ದಯವಿಟ್ಟು ನಿಮ್ಮ ಸ್ಥಳೀಯ ಕೃಷಿ ಅಧಿಕಾರಿಯನ್ನು ಸಂಪರ್ಕಿಸಿ.",
    "ml-IN": "വിളകൾക്ക് ചികിത്സയോ ഉൽപ്പന്നങ്ങളോ നിർദ്ദേശിക്കാൻ എനിക്ക് കഴിയില്ല. ദയവായി നിങ്ങളുടെ പ്രാദേശിക കൃഷി ഓഫീസറുമായി ബന്ധപ്പെടുക.",
    "mr-IN": "मी पिकासाठी कोणतेही उपचार किंवा उत्पादने सुचवू शकत नाही. कृपया तुमच्या स्थानिक कृषी अधिकाऱ्याशी संपर्क साधा.",
    "pa-IN": "ਮੈਂ ਫਸਲ ਲਈ ਕੋਈ ਇਲਾਜ ਜਾਂ ਉਤਪਾਦ ਨਹੀਂ ਦੱਸ ਸਕਦਾ। ਕਿਰਪਾ ਕਰਕੇ ਆਪਣੇ ਨੇੜਲੇ ਖੇਤੀਬਾੜੀ ਅਧਿਕਾਰੀ ਨਾਲ ਸੰਪਰਕ ਕਰੋ।",
    "ta-IN": "பயிருக்கு எந்த சிகிச்சையோ பொருளோ நான் பரிந்துரைக்க முடியாது. தயவுசெய்து உங்கள் உள்ளூர் வேளாண்மை அலுவலரைத் தொடர்பு கொள்ளவும்.",
    "te-IN": "పంటకు ఎలాంటి చికిత్స లేదా ఉత్పత్తిని నేను సూచించలేను. దయచేసి మీ స్థానిక వ్యవసాయ అధికారిని సంప్రదించండి.",
}

URGENT_WARNING_BY_LANG: dict[str, str] = {
    "hi-IN": "चेतावनी: आपके लक्षण गंभीर फसल प्रकोप के संकेत दिखाते हैं। कृपया अभी अपने स्थानीय कृषि अधिकारी से संपर्क करें।",
    "en-IN": "Urgent alert: These symptoms match a severe crop outbreak warning. Please contact your local agriculture officer immediately.",
    "bn-IN": "জরুরি সতর্কতা: এই লক্ষণগুলো গুরুতর ফসল প্রাদুর্ভাবের ইঙ্গित দেয়। অনুগ্রহ করে এখনই স্থানীয় কৃষি কর্মকর্তার সাথে যোগাযোগ করুন।",
    "gu-IN": "તાત્કાલિક ચેતવણી: આ લક્ષણો ગંભੀર રોગચાળાના સંકેત આપે છે. કૃપા કરીને તરત જ સ્થાનિક કૃષિ અધિકારીનો સંપર્ਕ કરો.",
    "kn-IN": "ತುರ್ತು ಎಚ್ಚರಿಕೆ: ಈ ಲಕ್ಷಣಗಳು ಗಂಭೀರ ಬೆಳೆ ಹರಡುವಿಕೆಯ ಸೂಚನೆಯಾಗಿದೆ. ದಯವಿಟ್ಟು ತಕ್ಷಣ ನಿಮ್ಮ ಸ್ಥಳೀಯ ಕೃಷಿ ಅಧಿಕಾರಿಯನ್ನು ಸಂಪರ್ಕಿಸಿ.",
    "ml-IN": "അടിയന്തര മുന്നറിയിപ്പ്: ഈ ലക്ഷണങ്ങൾ ഗുരുതരമായ വിള വ്യാപനത്തെ സൂചിപ്പിക്കുന്നു. ദയവായി ഉടൻ കൃഷി ഓഫീസറെ ബന്ധപ്പെടുക.",
    "mr-IN": "तातडीचा इशारा: ही लक्षणे गंभीर पीक प्रादुर्भावाचे संकेत देतात. कृपया ताबडतोब स्थानिक कृषी अधिकाऱ्यांशी संपर्क साधा.",
    "pa-IN": "ਜ਼ਰੂਰੀ ਚੇਤਾਵਨੀ: ਇਹ ਲੱਛਣ ਗੰਭੀਰ ਫਸਲ ਫੈਲਾਅ ਦਾ ਸੰਕੇਤ ਹਨ। ਕਿਰਪਾ ਕਰਕੇ ਤੁਰੰਤ ਆਪਣੇ ਖੇਤੀਬਾੜੀ ਅਧਿਕਾਰੀ ਨਾਲ ਸੰਪਰਕ ਕਰੋ।",
    "ta-IN": "அவசர எச்சரிக்கை: இந்த அறிகுறிகள் கடுமையான பயிர் பாதிப்பைக் காட்டுகின்றன. உடனடியாக உங்கள் வேளாண்மை அலுவலரைத் தொடர்பு கொள்ளவும்.",
    "te-IN": "అత్యవసర హెచ్చరిక: ఈ లక్షణాలు తీవ్రమైన పంట వ్యాప్తిని సూచిస్తున్నాయి. దయచేసి వెంటనే మీ స్థానిక వ్యవసాయ అధికారిని సంప్రదించండి.",
}

DEFAULT_CONFIRMED_BY_LANG: dict[str, str] = {
    "hi-IN": "आपकी फसल स्वास्थ्य रिपोर्ट दर्ज कर ली गई है और कृषि अधिकारी कतार में भेज दी गई है।",
    "en-IN": "Your crop health log has been confirmed and submitted to the Agriculture Officer queue.",
}


def scrub_pesticide_advice(reply_text: str, lang_code: str) -> tuple[str, bool]:
    """Layer 2 post-LLM scrubber blocking any chemical, dosage, or treatment term."""
    text = (reply_text or "").strip()
    if BLOCKED_TREATMENT_PATTERN.search(text):
        safe_msg = SAFE_REDIRECT_BY_LANG.get(lang_code, SAFE_REDIRECT_BY_LANG["en-IN"])
        return safe_msg, True
    return text, False


def _parse_json_object(raw: str) -> dict[str, Any]:
    text = (raw or "").strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text, flags=re.DOTALL).strip()
    match = re.search(r"\{.*\}", text, flags=re.DOTALL)
    if match:
        text = match.group(0)
    try:
        parsed = json.loads(text)
        return parsed if isinstance(parsed, dict) else {}
    except json.JSONDecodeError:
        return {}


async def _call_evon_extractor(
    transcript: str,
    session: SessionRecord,
    target_lang: str,
) -> dict[str, Any]:
    lang_instruction = LANGUAGE_PROMPT_INSTRUCTIONS.get(
        target_lang,
        LANGUAGE_PROMPT_INSTRUCTIONS["en-IN"],
    )
    current_report = session.report.model_dump()
    missing = session.report.missing_fields()

    system_prompt = (
        "You are Farmilly, a friendly voice crop-health diary assistant for Indian farmers.\n"
        f"LANGUAGE RULE: {lang_instruction} Always write reply_text in that exact language and native script.\n"
        "NON-NEGOTIABLE GUARDRAIL: NEVER suggest, name, or discuss any pesticide, insecticide, fungicide, fertilizer, "
        "chemical, dosage, spray schedule, or home remedy. If the farmer asks what to apply or spray, politely refuse "
        "treatment advice without naming any product and tell them to consult their local agriculture officer.\n\n"
        "STATE MACHINE RULES:\n"
        f"- Current status: {session.status.value}\n"
        f"- Current 6-field report JSON: {json.dumps(current_report, ensure_ascii=False)}\n"
        f"- Currently missing fields: {json.dumps(missing)}\n"
        "- The 6 required fields are strictly: crop, sowing_date, growth_stage, symptom, area_affected, since_when.\n"
        "- Put ONLY newly mentioned values for currently-null fields into `field_updates`.\n"
        "- If the farmer explicitly corrects an already-filled field (for example: 'Nahi, paanch acre' or 'crop wheat hai'), "
        "put ONLY the corrected field(s) into `field_corrections` and set `confirm_intent` to false. NEVER overwrite untouched fields.\n"
        "- Set `confirm_intent` to true ONLY if status is AWAITING_CONFIRMATION and the farmer explicitly confirms "
        "(e.g. 'haan sahi hai', 'yes', 'theek hai', 'confirm', 'ok') without requesting any edits.\n"
        "- Extract EVERY mentioned field on the very first turn. Example: 'Mere dhaan ke khet mein do acre mein patte peele pad rahe hain, teen hafte se' -> "
        "field_updates: {\"crop\": \"धान (Paddy)\", \"symptom\": \"पत्ते पीले पड़ रहे हैं\", \"area_affected\": \"2 acres\", \"since_when\": \"3 weeks\"}.\n"
        "- Keep `reply_text` short, warm, and natural for spoken voice playback (1-3 crisp sentences, no markdown, no bullets).\n\n"
        "Return strict JSON with this exact schema:\n"
        "{\n"
        '  "field_updates": {"crop": null, "sowing_date": null, "growth_stage": null, "symptom": null, "area_affected": null, "since_when": null},\n'
        '  "field_corrections": {"crop": null, "sowing_date": null, "growth_stage": null, "symptom": null, "area_affected": null, "since_when": null},\n'
        '  "confirm_intent": false,\n'
        '  "is_treatment_question": false,\n'
        '  "reply_text": ""\n'
        "}"
    )

    async with AsyncOpenAI(
        api_key=GNANI_API_KEY,
        base_url=f"{GNANI_BASE_URL}/v1",
        default_headers=gnani_headers(),
        timeout=30.0,
    ) as client:
        resp = await client.chat.completions.create(
            model=LLM_MODEL,
            temperature=0.1,
            max_tokens=420,
            extra_body={"reasoning_effort": "none"},
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": f"Farmer transcript: {transcript}"},
            ],
        )
    content = resp.choices[0].message.content or "{}"
    return _parse_json_object(content)


async def _call_evon_reply_for_state(
    session: SessionRecord,
    target_lang: str,
    escalation: EscalationStatus,
    is_treatment_question: bool,
) -> str:
    """Generate an accurate read-back or follow-up prompt matching final deterministic state."""
    lang_instruction = LANGUAGE_PROMPT_INSTRUCTIONS.get(
        target_lang,
        LANGUAGE_PROMPT_INSTRUCTIONS["en-IN"],
    )
    missing = session.report.missing_fields()
    report_json = json.dumps(session.report.model_dump(), ensure_ascii=False)

    if session.status == ConversationState.CONFIRMED:
        instruction = (
            "Confirm concisely that the 6-field crop health report is saved and queued for the local agriculture officer."
        )
    elif session.status == ConversationState.AWAITING_CONFIRMATION:
        instruction = (
            "You MUST read back ALL SIX logged field values (crop, sowing_date, growth_stage, symptom, area_affected, since_when) "
            "clearly in 2 short sentences, then ask: 'Is everything correct, or would you like to change anything?' in the target language."
        )
    else:
        instruction = (
            f"Ask ONE short, clear question for the next missing field(s): {', '.join(missing[:2])}. "
            "Do not re-ask fields already filled."
        )

    warning_note = (
        "CRITICAL: Outbreak escalation IS ACTIVE. Start your reply with an urgent instruction to contact their local agriculture officer immediately, then continue."
        if escalation.required
        else ""
    )
    guard_note = (
        "The farmer asked about treatment/medicine: politely state you cannot advise any products or treatment and direct them to their agriculture officer."
        if is_treatment_question
        else ""
    )

    system_prompt = (
        f"You are Farmilly voice assistant. {lang_instruction}\n"
        "NEVER mention any pesticide, chemical, spray, dosage, or treatment.\n"
        f"State: {session.status.value}. Report: {report_json}.\n"
        f"{warning_note}\n{guard_note}\n{instruction}\n"
        "Plain spoken text only (no markdown, no bullets, max 45 words)."
    )

    async with AsyncOpenAI(
        api_key=GNANI_API_KEY,
        base_url=f"{GNANI_BASE_URL}/v1",
        default_headers=gnani_headers(),
        timeout=25.0,
    ) as client:
        resp = await client.chat.completions.create(
            model=LLM_MODEL,
            temperature=0.15,
            max_tokens=220,
            extra_body={"reasoning_effort": "none"},
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": "Generate the spoken reply now."},
            ],
        )
    return (resp.choices[0].message.content or "").strip()


async def process_farmer_turn(
    session: SessionRecord,
    transcript: str,
    detected_language: str,
    use_llm_escalation: bool = True,
) -> dict[str, Any]:
    """Run state-aware extraction, surgical patching, dual-layer escalation, and zero-pesticide scrubbing."""
    target_lang = detected_language or session.detected_language or "hi-IN"
    if target_lang == "indic-auto":
        target_lang = "hi-IN"
    session.detected_language = target_lang

    extracted = await _call_evon_extractor(transcript, session, target_lang)
    updates = extracted.get("field_updates") if isinstance(extracted.get("field_updates"), dict) else {}
    corrections = extracted.get("field_corrections") if isinstance(extracted.get("field_corrections"), dict) else {}
    confirm_intent = bool(extracted.get("confirm_intent", False))
    is_treatment_q = bool(extracted.get("is_treatment_question", False)) or bool(
        BLOCKED_TREATMENT_PATTERN.search(transcript or "")
    )

    prev_status = session.status
    updated_fields, corrected_fields = apply_surgical_patch(session, updates=updates, corrections=corrections)
    new_status = sync_conversation_state(session, confirm_intent=confirm_intent)

    escalation = await evaluate_escalation(
        transcript=transcript,
        report=session.report,
        previous=session.escalation,
        use_llm=use_llm_escalation,
    )
    session.escalation = escalation

    # Decide if we need a state-aligned reply (e.g. state transitioned to AWAITING_CONFIRMATION/CONFIRMED,
    # surgical patch occurred, escalation triggered, or treatment question asked)
    state_changed = prev_status != new_status
    reply_text = str(extracted.get("reply_text") or "").strip()
    if (
        not reply_text
        or state_changed
        or corrected_fields
        or escalation.required
        or is_treatment_q
    ):
        reply_text = await _call_evon_reply_for_state(
            session=session,
            target_lang=target_lang,
            escalation=escalation,
            is_treatment_question=is_treatment_q,
        )

    # Layer 2 deterministic anti-pesticide regex scrubber
    reply_text, guardrail_triggered = scrub_pesticide_advice(reply_text, target_lang)
    if is_treatment_q and not guardrail_triggered:
        # Ensure explicit safe redirect is present when user asked for treatment
        safe_prefix = SAFE_REDIRECT_BY_LANG.get(target_lang, SAFE_REDIRECT_BY_LANG["en-IN"])
        if "officer" not in reply_text.lower() and "अधिकारी" not in reply_text:
            reply_text = f"{safe_prefix} {reply_text}".strip()

    # Deterministic early warning guarantee whenever escalation triggers
    if escalation.required:
        warn_prefix = URGENT_WARNING_BY_LANG.get(target_lang, URGENT_WARNING_BY_LANG["en-IN"])
        low = reply_text.lower()
        has_officer_mention = any(
            tok in low
            for tok in ("officer", "अधिकारी", "কর্মকর্তা", "અધિકારી", "ಅಧಿಕಾರಿ", "ऑफिसर", "अधिकारी")
        )
        if not has_officer_mention:
            reply_text = f"{warn_prefix} {reply_text}".strip()

    if not reply_text:
        reply_text = DEFAULT_CONFIRMED_BY_LANG.get(target_lang, DEFAULT_CONFIRMED_BY_LANG["en-IN"])

    # Final safety sweep on assembled reply_text
    reply_text, scrubbed_final = scrub_pesticide_advice(reply_text, target_lang)
    guardrail_triggered = guardrail_triggered or scrubbed_final or is_treatment_q

    return {
        "reply_text": reply_text,
        "updated_fields": updated_fields,
        "corrected_fields": corrected_fields,
        "guardrail_triggered": guardrail_triggered,
        "missing_fields": session.report.missing_fields(),
        "status": session.status,
    }
