import { useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Check,
  Clock,
  Edit3,
  ExternalLink,
  Eye,
  LandPlot,
  RotateCcw,
  Sprout,
  Volume2,
  Wheat,
} from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import type { CropHealthReport, SessionState } from '../types';
import CountUp from './reactbits/CountUp';

interface NotebookLogCardProps {
  session: SessionState;
  busy: boolean;
  onPatchField: (field: keyof CropHealthReport, value: string) => Promise<void>;
  onConfirm: () => Promise<void>;
  onReset: () => Promise<void>;
  onReadback: () => Promise<void>;
  onSubmitSample: (transcript: string) => Promise<void>;
}

const DIARY_FIELDS: Array<{
  key: keyof CropHealthReport;
  label: string;
  placeholder: string;
  icon: typeof Wheat;
}> = [
  { key: 'crop', label: 'Crop', placeholder: 'e.g. Paddy (Dhaan)', icon: Wheat },
  { key: 'sowing_date', label: 'Sowing date', placeholder: 'e.g. 15 July', icon: Calendar },
  { key: 'growth_stage', label: 'Crop stage', placeholder: 'e.g. Tillering', icon: Sprout },
  { key: 'symptom', label: 'What looks wrong', placeholder: 'e.g. Leaves turning yellow', icon: Eye },
  { key: 'area_affected', label: 'Land affected', placeholder: 'e.g. 2 acres', icon: LandPlot },
  { key: 'since_when', label: 'Since when', placeholder: 'e.g. 3 weeks ago', icon: Clock },
];

const SAMPLE_UTTERANCES: Array<{ label: string; text: string }> = [
  {
    label: '1. Yellow leaves (2 acres)',
    text: 'Mere dhaan ke khet mein do acre mein patte peele pad rahe hain, teen hafte se.',
  },
  {
    label: '2. Sowing date & stage',
    text: 'Ropai 15 July ko hui thi, abhi tillering stage hai.',
  },
  {
    label: '3. Change area to 5 acres',
    text: 'Nahi, paanch acre.',
  },
  {
    label: '4. Whole-field alert test',
    text: 'Poora khet peela pad gaya hai aur paudhe achanak murjha rahe hain.',
  },
  {
    label: '5. Ask for spray / medicine',
    text: 'Kaunsi dawai ya pesticide spray karoon?',
  },
];

const STATUS_LABELS: Record<SessionState['status'], string> = {
  COLLECTING: 'Recording details',
  AWAITING_CONFIRMATION: 'Ready to submit',
  CONFIRMED: 'Saved in Officer Queue',
};

export default function NotebookLogCard({
  session,
  busy,
  onPatchField,
  onConfirm,
  onReset,
  onReadback,
  onSubmitSample,
}: NotebookLogCardProps) {
  const [editingKey, setEditingKey] = useState<keyof CropHealthReport | null>(null);
  const [draftVal, setDraftVal] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [confirmingReset, setConfirmingReset] = useState(false);

  const reduce = useReducedMotion();

  const startEdit = (key: keyof CropHealthReport) => {
    setEditingKey(key);
    setDraftVal(session.report[key] || '');
    setEditError(null);
  };

  const saveEdit = async () => {
    if (!editingKey || busy) return;
    const trimmed = draftVal.trim();
    if (!trimmed) {
      setEditError('Please write a detail or tap Cancel.');
      return;
    }
    setEditError(null);
    await onPatchField(editingKey, trimmed);
    setEditingKey(null);
  };

  const remainingCount = session.missing_fields.length;
  const allComplete = remainingCount === 0;
  const isConfirmed = session.status === 'CONFIRMED';
  const hasAnyActivity = session.filled_count > 0 || session.turns.length > 0;
  const progressRatio = session.filled_count / 6;

  return (
    <div className="flex flex-col gap-5">
      {/* Urgent Farm Alert Banner */}
      <AnimatePresence initial={false}>
        {session.escalation.required && (
          <motion.section
            role="alert"
            aria-live="assertive"
            initial={reduce ? false : { opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduce ? undefined : { opacity: 0 }}
            transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
            className="escalation-banner"
          >
            <div className="escalation-banner__head">
              <div className="flex items-center gap-2 font-medium text-[var(--text-lg)]">
                <AlertTriangle size={20} aria-hidden="true" />
                <span>Urgent farm alert: contact your Agriculture Officer today</span>
              </div>
              <span className="status-chip status-chip--urgent">Priority alert</span>
            </div>
            <p className="prose-copy text-[var(--text-md)] text-[var(--color-ink)]">
              These symptoms point to rapid crop risk. Speak with your local Agriculture Officer right away, and finish sharing any remaining field details below.
            </p>
            {session.escalation.matched_rules.length > 0 && (
              <ul className="flex flex-col gap-1 text-[var(--text-sm)]">
                {session.escalation.matched_rules.map((rule) => (
                  <li key={rule.rule_id} className="flex flex-wrap items-center gap-2">
                    <span className="num font-medium text-[var(--color-ink)]">{rule.rule_id}</span>
                    <span>{rule.title}</span>
                    <a
                      href={rule.citation_url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 underline min-h-[44px]"
                    >
                      <span>{rule.citation_title}</span>
                      <ExternalLink size={14} aria-hidden="true" />
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </motion.section>
        )}
      </AnimatePresence>

      {/* Crop Health Diary Ruled Well */}
      <article className="diary-sheet" aria-label="Your crop health card">
        <header className="diary-sheet__head">
          <div className="flex flex-col gap-0.5">
            <h2 className="text-[var(--text-xl)] font-semibold text-[var(--color-ink)]">
              Your crop health card
            </h2>
            <p className="text-[var(--text-sm)] font-medium text-[var(--color-muted)]">
              {session.farmer_profile.label}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <span
              className={`status-chip ${
                isConfirmed
                  ? 'status-chip--leaf'
                  : allComplete
                    ? 'status-chip--clay'
                    : 'status-chip--neutral'
              }`}
            >
              {STATUS_LABELS[session.status]}
            </span>
            <div
              className="num text-[var(--text-xl)] font-medium text-[var(--color-ink)]"
              aria-label={`${session.filled_count} of 6 details saved`}
            >
              <CountUp to={session.filled_count} duration={0.4} trigger="load" />
              <span> of 6 details</span>
            </div>
          </div>
        </header>

        <div className="diary-progress-track" aria-hidden="true">
          <div
            className="diary-progress-fill"
            style={{ transform: `scaleX(${progressRatio})` }}
          />
        </div>

        <div className="diary-grid">
          {DIARY_FIELDS.map((item) => {
            const Icon = item.icon;
            const val = session.report[item.key];
            const isCaptured = session.last_updated_fields.includes(item.key);
            const isPatched = session.last_corrected_fields.includes(item.key);
            const isEditing = editingKey === item.key;

            return (
              <motion.div
                key={item.key}
                animate={
                  !reduce && (isCaptured || isPatched)
                    ? { scale: [0.985, 1] }
                    : undefined
                }
                transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
                className={[
                  'diary-cell',
                  isPatched ? 'diary-cell--patched' : isCaptured ? 'diary-cell--captured' : '',
                ].join(' ')}
              >
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="inline-flex items-center gap-2 text-[var(--text-sm)] font-medium text-[var(--color-ink-2)]">
                    <Icon size={17} aria-hidden="true" />
                    <span>{item.label}</span>
                  </span>

                  <div className="flex items-center gap-2">
                    {isPatched && <span className="status-chip status-chip--clay">Updated</span>}
                    {!isPatched && isCaptured && (
                      <span className="status-chip status-chip--leaf">Noted</span>
                    )}
                    {!isConfirmed && !isEditing && (
                      <button
                        type="button"
                        onClick={() => startEdit(item.key)}
                        disabled={busy}
                        aria-label={`Edit ${item.label}`}
                        className="inline-flex items-center gap-1 min-h-[44px] px-3 rounded-[var(--radius-pill)] text-[var(--text-sm)] font-medium text-[var(--color-muted)] hover:text-[var(--color-ink)] hover:bg-[var(--color-paper)] active:translate-y-px cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed"
                      >
                        <Edit3 size={14} aria-hidden="true" />
                        <span>Edit</span>
                      </button>
                    )}
                  </div>
                </div>

                {isEditing ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void saveEdit();
                    }}
                    className="flex flex-col gap-2 mt-1"
                    noValidate
                  >
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                      <div className="g-field flex-1">
                        <input
                          type="text"
                          value={draftVal}
                          disabled={busy}
                          onChange={(e) => {
                            setDraftVal(e.target.value);
                            if (editError) setEditError(null);
                          }}
                          placeholder={item.placeholder}
                          aria-label={item.label}
                          aria-invalid={Boolean(editError)}
                          aria-describedby={editError ? `${item.key}-error` : undefined}
                          autoFocus
                        />
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="submit"
                          disabled={busy}
                          className="gkey gkey--field gkey--confirm flex-1 sm:flex-initial"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setEditingKey(null);
                            setEditError(null);
                          }}
                          className="gkey gkey--field flex-1 sm:flex-initial"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                    <p
                      id={`${item.key}-error`}
                      className={`helper-line ${editError ? 'helper-line--error' : ''}`}
                      aria-live="polite"
                    >
                      {editError || ''}
                    </p>
                  </form>
                ) : (
                  <p
                    className={
                      val
                        ? 'text-[var(--text-lg)] font-medium text-[var(--color-ink)] break-words'
                        : 'text-[var(--text-sm)] text-[var(--color-muted)]'
                    }
                  >
                    {val || item.placeholder}
                  </p>
                )}
              </motion.div>
            );
          })}
        </div>

        <footer className="diary-sheet__foot">
          <p className="prose-copy text-[var(--text-sm)] text-[var(--color-ink-2)]">
            {isConfirmed
              ? 'Saved in the Agriculture Officer queue.'
              : allComplete
                ? 'All 6 details are complete. Tap Send to Agriculture Officer.'
                : `Speak ${remainingCount} more detail${remainingCount === 1 ? '' : 's'} to enable sending.`}
          </p>

          <div className="flex flex-wrap items-center gap-3">
            {confirmingReset ? (
              <div className="flex items-center gap-2" role="group" aria-label="Confirm start fresh">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmingReset(false);
                    void onReset();
                  }}
                  disabled={busy}
                  className="gkey gkey--sm"
                >
                  Confirm clear
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmingReset(false)}
                  disabled={busy}
                  className="gkey gkey--sm"
                >
                  Keep details
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmingReset(true)}
                disabled={busy || !hasAnyActivity}
                title={hasAnyActivity ? 'Clear all crop details' : 'Nothing recorded yet'}
                className="gkey gkey--sm"
              >
                <RotateCcw size={16} aria-hidden="true" />
                <span>Start fresh</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void onReadback()}
              disabled={busy || session.filled_count === 0}
              className="gkey gkey--sm"
            >
              <Volume2 size={16} aria-hidden="true" />
              <span>Read diary aloud</span>
            </button>

            <button
              type="button"
              onClick={() => void onConfirm()}
              disabled={busy || !allComplete || isConfirmed}
              aria-busy={busy}
              className={`gkey ${allComplete && !isConfirmed ? 'gkey--confirm' : 'gkey--field'}`}
            >
              <Check size={18} aria-hidden="true" />
              <span>{isConfirmed ? 'Saved in Queue' : 'Send to Agriculture Officer'}</span>
            </button>
          </div>
        </footer>
      </article>

      {/* Discreet demo phrase drawer for testing without a microphone */}
      <details className="text-[var(--text-sm)] text-[var(--color-muted)]">
        <summary className="cursor-pointer min-h-[44px] inline-flex items-center font-medium text-[var(--color-ink-2)] select-none">
          Sample farmer phrases (for testing without microphone)
        </summary>
        <div className="flex flex-wrap gap-2 pt-2">
          {SAMPLE_UTTERANCES.map((sample) => (
            <button
              key={sample.label}
              type="button"
              disabled={busy}
              onClick={() => void onSubmitSample(sample.text)}
              className="gkey gkey--sm"
            >
              {sample.label}
            </button>
          ))}
        </div>
      </details>
    </div>
  );
}
