# Farmilly — Voice Crop-Health Diary for Farmers (Hack Odisha 6.0 · PS1)

Farmilly is a simple, outdoor-ready multilingual voice crop-health diary and Agriculture Officer triage queue built with **FastAPI**, **React + Vite + Tailwind CSS**, and the **Gnani Vachana API Platform** (`prisma-v3.0`, `evon-v3.5`, `timbre-v3.0`).

## Architecture & Key Safeguards

- **Voice Pipeline (`Gnani Vachana`):**
  - **STT (`prisma-v3.0`):** `POST /stt/v3` (`audio_file` multipart WAV with agriculture context hints and `indic-auto` or explicit Indic language code) and Realtime WebSocket proxy `WS /ws/stt` -> `wss://api.vachana.ai/stt/v3/stream` (`x-model: prisma-v3.0`).
  - **LLM (`evon-v3.5`):** `POST /v1/chat/completions` (`reasoning_effort: "none"`) driving a deterministic 3-state machine (`COLLECTING -> AWAITING_CONFIRMATION -> CONFIRMED`) over the 6 required crop-health fields (`crop`, `sowing_date`, `growth_stage`, `symptom`, `area_affected`, `since_when`) with surgical single-field voice patches.
  - **TTS (`timbre-v3.0`):** `POST /api/v1/tts/inference` (`voice` in `Shivani`, `Avinash`, `Lakshmi`, `Prakash`, `Swathi`, `Arko`; `speed` in `0.8`, `1.0`, `1.2`) wrapped cleanly as 48 kHz mono 16-bit RIFF WAV for instant browser playback.
- **Outdoor Wind-Filtered Capture:** Browser Push-to-Talk uses Web Audio API `BiquadFilterNode` (`highpass` at `180 Hz`) with `noiseSuppression`, `echoCancellation`, and `autoGainControl`, encoded locally to 16 kHz mono WAV.
- **Dual-Layer High-Recall Outbreak Escalation:** Runs on every turn (including Turn 1) combining Layer 1 deterministic multilingual/code-mix keyword + co-occurrence matching (`data/escalation_rules.json`) with Layer 2 `evon-v3.5` semantic classification (`escalation.required = layer1_match OR layer2_match`).
- **2-Layer Zero-Pesticide Guardrail:** System prompt forbids chemical/dosage/remedy advice, reinforced by a Python post-LLM regex scrubber (`backend/gnani_llm.py`) redirecting treatment queries to the local agriculture officer.
- **Synthetic Data Only:** All farmer plot profiles in `data/synthetic_farmers.json` (`SYNTH-OD-001` through `SYNTH-OD-005`) are strictly synthetic demonstration plots with zero real personal data, phone numbers, or identifiers.

## Public Agri-Extension Citations

Outbreak escalation triggers (`ESC-01` through `ESC-04` in `data/escalation_rules.json`) are grounded in the following public agricultural extension advisories:

1. **`ESC-01` — Whole-plot yellowing / widespread chlorosis:**
   [ICAR–CRRI Cuttack (Odisha) Agro-Advisory Service](https://icar-crri.in/wp-content/uploads/2025/10/AAS_Nov_2025_I_English.pdf)
2. **`ESC-02` — Sudden wilting / rapid plant collapse:**
   [ICAR Kharif Agro-Advisories for Farmers 2025](https://icar.org.in/sites/default/files/Circulars/ICAR-En-Kharif-Agro-Advisories-for-Farmers-2025.pdf)
3. **`ESC-03` — Pest swarm / heavy rapid infestation:**
   [ICAR–NRIIPM ICT-Based Pest Surveillance & Advisory System](https://nriipm.res.in/NCIPMPDFs/successstories/ICTBasedPestSurveillance.pdf)
4. **`ESC-04` — Rapid field-wide disease spread / blight / severe rot:**
   [FAO Plant Pest Surveillance & Early Warning](https://www.fao.org/transboundary-plant-pests-diseases/news/detail/from-field-observations-to-early-warning--improving-pest-surveillance-for-faster-response/en)

## Project Structure

```text
Farmelle/
├── .env                         # Local GNANI_API_KEY & GNANI_BASE_URL (gitignored)
├── .env.example                 # Safe template without secret key
├── .gitignore
├── README.md
├── requirements.txt
├── data/
│   ├── synthetic_farmers.json   # SYNTH-OD-001 .. SYNTH-OD-005
│   ├── escalation_rules.json    # ESC-01 .. ESC-04 with ICAR/FAO citations
│   └── submitted_reports.json   # Persisted confirmed logs + officer escalation queue
├── backend/
│   ├── config.py                # Env, models, supported languages, allowed Timbre v3.0 voices
│   ├── state.py                 # 6-field Pydantic schema, surgical patcher, state machine
│   ├── escalation.py            # Dual-layer deterministic + Evon v3.5 outbreak detector
│   ├── gnani_stt.py             # Prisma v3.0 REST & WS proxy
│   ├── gnani_llm.py             # Evon v3.5 extraction, surgical patches & zero-pesticide scrubber
│   ├── gnani_tts.py             # Timbre v3.0 TTS WAV synthesizer
│   ├── main.py                  # FastAPI API + built React SPA static server
│   └── test_gnani.py            # 3-model live Gnani smoke test
├── tests/
│   └── test_backend.py          # Unit tests for state, surgical edits, escalation, scrubber
└── frontend/
    ├── index.html
    ├── package.json
    ├── vite.config.ts
    └── src/
        ├── tokens.css           # Hallmark Furrow OKLCH tokens
        ├── base.css             # Hallmark base rules
        ├── index.css            # App shell & Furrow waterproof notebook / ledger rules
        ├── App.tsx              # Dual-tab Field Voice Log & Officer Alert Queue shell
        └── components/
            ├── SurveyMap.tsx    # Marching-squares parcel contour survey canvas
            ├── NotebookLogCard.tsx
            ├── VoiceDeck.tsx    # 180 Hz wind-filtered Push-to-Talk + keyboard fallback
            ├── OfficerQueue.tsx
            └── reactbits/       # CountUp & RubberSegment components
```

## Setup & Run Commands

1. **Verify `.env` and Python dependencies:**
   ```powershell
   pip install -r requirements.txt
   ```
   Ensure `.env` contains `GNANI_API_KEY=...` and `GNANI_BASE_URL=https://api.vachana.ai`.

2. **Run the 3-model Gnani API smoke test:**
   ```powershell
   python backend/test_gnani.py
   ```

3. **Run unit tests:**
   ```powershell
   python -m pytest -v tests/test_backend.py
   ```

4. **Build frontend (if making UI edits):**
   ```powershell
   cd frontend
   npm install
   npm run build
   cd ..
   ```

5. **Start the Farmilly server (API + compiled React UI on port 8000):**
   ```powershell
   uvicorn backend.main:app --host 127.0.0.1 --port 8000 --reload
   ```
   Then open `http://127.0.0.1:8000`.
