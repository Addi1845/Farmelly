import { useEffect, useRef, useState } from 'react';
import { Keyboard, Mic, MicOff, Send, ShieldCheck, SlidersHorizontal, Volume2 } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { startWindFilteredRecording, unlockMobileAudio, type WindFilteredRecorder } from '../lib/audio';
import type { AppConfig, SessionState } from '../types';
import CropGrowthStrip from './CropGrowthStrip';

interface VoiceDeckProps {
  config: AppConfig;
  session: SessionState;
  busy: boolean;
  busySource: 'voice' | 'text' | 'edit' | null;
  errorMsg: string | null;
  onChangeFarmer: (farmerId: string) => Promise<void>;
  onChangeLanguage: (langCode: string) => void;
  onChangeVoice: (voice: string) => void;
  onChangeSpeed: (speed: number) => void;
  onSubmitVoice: (wavBlob: Blob) => Promise<void>;
  onSubmitText: (transcript: string, detectedLang?: string) => Promise<void>;
}

const BAR_WEIGHTS = [0.45, 0.72, 0.95, 1.0, 0.85, 0.68, 0.42];

export default function VoiceDeck({
  config,
  session,
  busy,
  busySource,
  errorMsg,
  onChangeFarmer,
  onChangeLanguage,
  onChangeVoice,
  onChangeSpeed,
  onSubmitVoice,
  onSubmitText,
}: VoiceDeckProps) {
  const [recording, setRecording] = useState(false);
  const [tapMode, setTapMode] = useState(false);
  const [showAudioPrefs, setShowAudioPrefs] = useState(false);
  const [showTyping, setShowTyping] = useState(false);
  const [level, setLevel] = useState(0);
  const [liveTranscript, setLiveTranscript] = useState('');
  const [streamReady, setStreamReady] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [manualText, setManualText] = useState('');
  const [audioPlaying, setAudioPlaying] = useState(false);

  const reduce = useReducedMotion();
  const recorderRef = useRef<WindFilteredRecorder | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const streamTextRef = useRef<string>('');
  const streamLangRef = useRef<string | undefined>(undefined);
  const lastPlayedSignatureRef = useRef<string>('');

  useEffect(() => {
    const sig = `${session.turns.length}:${session.audio_base64?.slice(0, 32) || ''}`;
    if (session.audio_base64 && sig !== lastPlayedSignatureRef.current) {
      lastPlayedSignatureRef.current = sig;
      const el = audioRef.current;
      if (el) {
        el.src = `data:${session.audio_mime || 'audio/wav'};base64,${session.audio_base64}`;
        void el.play().catch(() => undefined);
      }
    }
  }, [session.audio_base64, session.audio_mime, session.turns.length]);

  const closeStreamSocket = () => {
    const ws = wsRef.current;
    wsRef.current = null;
    setStreamReady(false);
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
      try {
        ws.close();
      } catch {
        // ignore
      }
    }
  };

  const beginRecording = async () => {
    if (busy || recording) return;
    setMicError(null);
    setLiveTranscript('');
    streamTextRef.current = '';
    streamLangRef.current = undefined;
    unlockMobileAudio(audioRef.current);

    // Connect live Streaming STT WebSocket to Prisma v3.0 (/ws/stt)
    try {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${proto}//${window.location.host}/ws/stt?language_code=${encodeURIComponent(
        session.selected_language,
      )}`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;
      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data));
          if (msg.type === 'connected') {
            setStreamReady(true);
          } else if (typeof msg.text === 'string' && msg.text.trim()) {
            if (msg.is_final) {
              const joined = [streamTextRef.current, msg.text.trim()].filter(Boolean).join(' ').trim();
              streamTextRef.current = joined;
              setLiveTranscript(joined);
            } else {
              const preview = [streamTextRef.current, msg.text.trim()].filter(Boolean).join(' ').trim();
              setLiveTranscript(preview);
            }
            if (typeof msg.detected_language_code === 'string' && msg.detected_language_code) {
              streamLangRef.current = msg.detected_language_code;
            }
          }
        } catch {
          // ignore non-JSON frame
        }
      };
      ws.onerror = () => {
        setStreamReady(false);
      };
    } catch {
      // REST fallback remains active
    }

    try {
      const rec = await startWindFilteredRecording(
        (rms) => setLevel(rms),
        (pcmChunk) => {
          const ws = wsRef.current;
          if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send(pcmChunk);
          }
        },
      );
      recorderRef.current = rec;
      setRecording(true);
    } catch (err) {
      closeStreamSocket();
      setMicError(
        err instanceof Error
          ? err.message
          : 'Could not open your microphone. Allow microphone access or type your note.',
      );
      setRecording(false);
    }
  };

  const finishRecording = async () => {
    const rec = recorderRef.current;
    if (!rec) return;
    recorderRef.current = null;
    setRecording(false);
    setLevel(0);

    try {
      const { wavBlob, durationSec } = await rec.stop();
      // Give streaming VAD 250ms of trailing silence before closing WS
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(new Uint8Array(6400).buffer);
        await new Promise((resolve) => setTimeout(resolve, 260));
      }
      closeStreamSocket();

      if (durationSec < 0.35) {
        setMicError('Too short. Keep holding the button while you speak.');
        setLiveTranscript('');
        return;
      }

      const streamed = streamTextRef.current.trim();
      if (streamed.length >= 4) {
        await onSubmitText(streamed, streamLangRef.current);
      } else {
        await onSubmitVoice(wavBlob);
      }
      setLiveTranscript('');
    } catch (err) {
      closeStreamSocket();
      setMicError(err instanceof Error ? err.message : 'Recording failed. Please try again.');
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = manualText.trim();
    if (!text || busy) return;
    unlockMobileAudio(audioRef.current);
    setManualText('');
    await onSubmitText(text);
  };

  const replayReply = () => {
    const el = audioRef.current;
    if (!el || !session.audio_base64) return;
    el.src = `data:${session.audio_mime || 'audio/wav'};base64,${session.audio_base64}`;
    el.currentTime = 0;
    void el.play().catch(() => undefined);
  };

  const latestTurn = session.turns[session.turns.length - 1] ?? null;

  const promptHeading =
    session.status === 'CONFIRMED'
      ? 'Your crop report is saved in the queue'
      : session.filled_count === 6
        ? 'All 6 details noted, please review below'
        : session.filled_count > 0
          ? `${6 - session.filled_count} more detail${6 - session.filled_count === 1 ? '' : 's'} to finish`
          : 'Speak naturally about your crop';

  const buttonIdleLabel = tapMode ? 'Tap to speak' : 'Hold to talk';
  const buttonActiveLabel = tapMode ? 'Listening, tap to stop' : 'Listening, release to send';
  const buttonBusyLabel =
    busySource === 'voice'
      ? 'Processing voice…'
      : busySource === 'text'
        ? 'Saving note…'
        : 'Updating diary…';

  return (
    <section aria-label="Farmer voice diary controls" className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end gap-4">
        <div className="g-field flex-1 min-w-[220px]">
          <label htmlFor="farmer-select">Your farm plot</label>
          <select
            id="farmer-select"
            value={session.farmer_id}
            disabled={busy || recording}
            onChange={(e) => void onChangeFarmer(e.target.value)}
          >
            {config.synthetic_farmers.map((f) => (
              <option key={f.farmer_id} value={f.farmer_id}>
                {f.label}
              </option>
            ))}
          </select>
        </div>

        <div className="g-field flex-1 min-w-[220px]">
          <label htmlFor="lang-select">Your language</label>
          <select
            id="lang-select"
            value={session.selected_language}
            disabled={busy || recording}
            onChange={(e) => onChangeLanguage(e.target.value)}
          >
            {config.languages.map((lang) => (
              <option key={lang.code} value={lang.code}>
                {lang.label}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          aria-expanded={showAudioPrefs}
          onClick={() => setShowAudioPrefs((prev) => !prev)}
          className="gkey gkey--field"
        >
          <SlidersHorizontal size={16} aria-hidden="true" />
          <span>Voice settings</span>
        </button>
      </div>

      <AnimatePresence initial={false}>
        {showAudioPrefs && (
          <motion.div
            initial={reduce ? false : { opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduce ? undefined : { opacity: 0, y: -4 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 rounded-[var(--radius-card)] bg-[var(--color-paper-2)]"
          >
            <div className="g-field">
              <label htmlFor="voice-select">Assistant voice</label>
              <select
                id="voice-select"
                value={session.voice}
                disabled={busy || recording}
                onChange={(e) => onChangeVoice(e.target.value)}
              >
                {config.voices.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </div>

            <div className="g-field">
              <label htmlFor="speed-select">Speaking speed</label>
              <select
                id="speed-select"
                value={String(session.speed)}
                disabled={busy || recording}
                onChange={(e) => onChangeSpeed(Number(e.target.value))}
              >
                {config.speeds.map((sp) => (
                  <option key={sp} value={String(sp)}>
                    {sp === 0.8 ? 'Slower (0.8x)' : sp === 1.2 ? 'Faster (1.2x)' : 'Normal (1.0x)'}
                  </option>
                ))}
              </select>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="voice-stage">
        <CropGrowthStrip currentStage={session.report.growth_stage} />

        <div className="flex flex-col items-center text-center gap-4 py-2">
          <div className="flex flex-col items-center gap-1">
            <h2 className="text-[var(--text-2xl)] font-semibold text-[var(--color-ink)]">
              {promptHeading}
            </h2>
            <p className="prose-prompt text-[var(--text-md)] text-[var(--color-ink-2)]">
              Share your crop, sowing date, growth stage, what looks wrong, land affected, and since when.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-3 w-full max-w-md">
            <button
              type="button"
              data-recording={recording ? 'true' : 'false'}
              disabled={busy}
              aria-busy={busy}
              aria-pressed={recording}
              onPointerDown={() => {
                if (!tapMode) void beginRecording();
              }}
              onPointerUp={() => {
                if (!tapMode && recording) void finishRecording();
              }}
              onPointerCancel={() => {
                if (!tapMode && recording) void finishRecording();
              }}
              onClick={() => {
                if (!tapMode) return;
                if (recording) void finishRecording();
                else void beginRecording();
              }}
              onKeyDown={(e) => {
                if (e.key === ' ' && !e.repeat && !tapMode) {
                  e.preventDefault();
                  void beginRecording();
                } else if (e.key === 'Enter' && !e.repeat && !tapMode) {
                  e.preventDefault();
                  if (recording) void finishRecording();
                  else void beginRecording();
                }
              }}
              onKeyUp={(e) => {
                if (e.key === ' ' && !tapMode && recording) {
                  e.preventDefault();
                  void finishRecording();
                }
              }}
              className="gkey gkey--primary flex-1 justify-center select-none"
            >
              {recording ? (
                <MicOff size={20} aria-hidden="true" />
              ) : (
                <Mic size={20} aria-hidden="true" />
              )}
              <span>
                {busy ? buttonBusyLabel : recording ? buttonActiveLabel : buttonIdleLabel}
              </span>
              {recording && (
                <span className="wave-bars" aria-hidden="true">
                  {BAR_WEIGHTS.map((weight, idx) => (
                    <span
                      key={idx}
                      className="wave-bar"
                      style={{
                        transform: `scaleY(${Math.max(0.22, Math.min(1, level * weight * 1.4 + 0.15))})`,
                      }}
                    />
                  ))}
                </span>
              )}
            </button>
          </div>

          {recording && (
            <div className="prose-copy text-[var(--text-sm)] font-medium text-[var(--color-ink)]" aria-live="polite">
              {liveTranscript
                ? `Hearing live: "${liveTranscript}"`
                : streamReady
                  ? 'Streaming voice live to Prisma STT…'
                  : 'Recording with outdoor wind filter…'}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-center gap-4 text-[var(--text-sm)] text-[var(--color-ink-2)]">
            <label className="inline-flex items-center gap-2 cursor-pointer select-none min-h-[44px] px-2">
              <input
                type="checkbox"
                checked={tapMode}
                onChange={(e) => setTapMode(e.target.checked)}
                className="w-4 h-4 accent-[var(--color-accent)]"
              />
              <span>Tap mode instead of hold</span>
            </label>

            <button
              type="button"
              aria-expanded={showTyping}
              onClick={() => setShowTyping((prev) => !prev)}
              className="gkey gkey--sm"
            >
              <Keyboard size={16} aria-hidden="true" />
              <span>{showTyping ? 'Hide typing box' : 'Type instead'}</span>
            </button>
          </div>

          <p className={`prose-copy helper-line ${micError || errorMsg ? 'helper-line--error' : ''}`} aria-live="polite">
            {micError ||
              errorMsg ||
              'Outdoor wind filter is active automatically. Speak in any Indian language or English.'}
          </p>
        </div>

        <AnimatePresence initial={false}>
          {showTyping && (
            <motion.form
              initial={reduce ? false : { opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduce ? undefined : { opacity: 0, y: -4 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              onSubmit={(e) => void handleManualSubmit(e)}
              className="flex flex-col sm:flex-row items-stretch sm:items-end gap-3 pt-4 border-t border-[var(--color-rule-2)]"
            >
              <div className="g-field flex-1">
                <label htmlFor="manual-transcript">Write what happened to your crop</label>
                <input
                  id="manual-transcript"
                  type="text"
                  value={manualText}
                  disabled={busy}
                  onChange={(e) => setManualText(e.target.value)}
                  placeholder="Mere dhaan ke khet mein do acre mein patte peele pad rahe hain"
                />
              </div>
              <button
                type="submit"
                disabled={busy || !manualText.trim()}
                className="gkey gkey--field"
              >
                <Send size={17} aria-hidden="true" />
                <span>Send note</span>
              </button>
            </motion.form>
          )}
        </AnimatePresence>

        <AnimatePresence mode="wait" initial={false}>
          {latestTurn ? (
            <motion.div
              key={latestTurn.turn_index}
              initial={reduce ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
              className="exchange-well"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <span className="text-[var(--text-sm)] font-medium text-[var(--color-muted)]">
                    You said ({latestTurn.detected_language})
                  </span>
                  <p className="prose-copy text-[var(--text-md)] font-medium text-[var(--color-ink)] mt-0.5">
                    {latestTurn.user_transcript}
                  </p>
                </div>
                <span className="num text-[var(--text-xs)] text-[var(--color-muted)]">
                  Turn {latestTurn.turn_index}
                </span>
              </div>

              <div className="pt-3 border-t border-[var(--color-rule)] flex flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[var(--text-sm)] font-medium text-[var(--color-muted)]">
                    Farmilly replied ({session.voice})
                  </span>
                  {session.audio_base64 && (
                    <button type="button" onClick={replayReply} className="gkey gkey--sm">
                      <Volume2 size={16} aria-hidden="true" />
                      <span>{audioPlaying ? 'Playing…' : 'Listen again'}</span>
                    </button>
                  )}
                </div>
                <p className="prose-copy text-[var(--text-md)] text-[var(--color-ink)]">
                  {latestTurn.reply_text}
                </p>
                {latestTurn.guardrail_triggered && (
                  <div className="inline-flex items-center gap-2 text-[var(--text-sm)] text-[var(--color-ink)] font-medium">
                    <ShieldCheck size={16} aria-hidden="true" />
                    <span>No medicine or dosage suggested. Please ask your local Agriculture Officer.</span>
                  </div>
                )}
              </div>
            </motion.div>
          ) : (
            <div className="exchange-well">
              <p className="text-[var(--text-sm)] font-medium text-[var(--color-muted)]">
                Example you can speak
              </p>
              <p className="prose-copy text-[var(--text-md)] text-[var(--color-ink)]">
                &ldquo;Mere dhaan ke khet mein do acre mein patte peele pad rahe hain, teen hafte se.&rdquo;
              </p>
            </div>
          )}
        </AnimatePresence>
      </div>

      <audio
        ref={audioRef}
        onPlay={() => setAudioPlaying(true)}
        onEnded={() => setAudioPlaying(false)}
        onPause={() => setAudioPlaying(false)}
        className="visually-hidden"
      />
    </section>
  );
}
