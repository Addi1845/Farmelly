import { useCallback, useEffect, useState } from 'react';
import { Sprout } from 'lucide-react';
import {
  clearReports,
  confirmSession,
  createSession,
  fetchConfig,
  fetchReports,
  patchSessionField,
  readbackSession,
  resetSession,
  seedDemoReports,
  sendTextTurn,
  sendVoiceTurn,
} from './lib/api';
import type { AppConfig, CropHealthReport, ReportsListResponse, SessionState } from './types';
import NotebookLogCard from './components/NotebookLogCard';
import OfficerQueue from './components/OfficerQueue';
import VoiceDeck from './components/VoiceDeck';
import RubberSegment from './components/reactbits/RubberSegment';

type ActiveTab = 'voice' | 'queue';

function readUrlTab(): ActiveTab {
  if (typeof window === 'undefined') return 'voice';
  return new URLSearchParams(window.location.search).get('view') === 'queue' ? 'queue' : 'voice';
}

export function App() {
  const [tab, setTab] = useState<ActiveTab>(readUrlTab);
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [session, setSession] = useState<SessionState | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);

  const [turnBusy, setTurnBusy] = useState(false);
  const [busySource, setBusySource] = useState<'voice' | 'text' | 'edit' | null>(null);
  const [turnError, setTurnError] = useState<string | null>(null);

  const [reportsData, setReportsData] = useState<ReportsListResponse | null>(null);
  const [reportsLoading, setReportsLoading] = useState(false);
  const [reportsError, setReportsError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (tab === 'voice') {
      params.delete('view');
      params.delete('filter');
      params.delete('q');
    } else {
      params.set('view', 'queue');
    }
    const nextSearch = params.toString();
    const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}`;
    window.history.replaceState(null, '', nextUrl);
  }, [tab]);

  useEffect(() => {
    const onPopState = () => setTab(readUrlTab());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const loadReports = useCallback(async () => {
    setReportsLoading(true);
    setReportsError(null);
    try {
      const data = await fetchReports();
      setReportsData(data);
    } catch (err) {
      setReportsError(err instanceof Error ? err.message : 'Failed to load queue');
    } finally {
      setReportsLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const init = async () => {
      try {
        const cfg = await fetchConfig();
        if (!active) return;
        setConfig(cfg);
        const firstFarmer = cfg.synthetic_farmers[0]?.farmer_id || 'SYNTH-OD-001';
        const ses = await createSession({
          farmer_id: firstFarmer,
          selected_language: 'indic-auto',
          voice: cfg.voices[0] || 'Shivani',
          speed: 1.0,
        });
        if (!active) return;
        setSession(ses);
        void loadReports();
      } catch (err) {
        if (!active) return;
        setBootError(err instanceof Error ? err.message : 'Failed to connect to Farmilly server');
      }
    };
    void init();
    return () => {
      active = false;
    };
  }, [loadReports]);

  const handleChangeFarmer = async (farmerId: string) => {
    if (!session) return;
    setTurnBusy(true);
    setBusySource('edit');
    setTurnError(null);
    try {
      const next = await resetSession(session.session_id, farmerId);
      setSession(next);
    } catch (err) {
      setTurnError(err instanceof Error ? err.message : 'Could not switch farm plot');
    } finally {
      setTurnBusy(false);
      setBusySource(null);
    }
  };

  const handleSubmitVoice = async (wavBlob: Blob) => {
    if (!session) return;
    setTurnBusy(true);
    setBusySource('voice');
    setTurnError(null);
    try {
      const next = await sendVoiceTurn({
        wavBlob,
        sessionId: session.session_id,
        languageCode: session.selected_language,
        voice: session.voice,
        speed: session.speed,
        farmerId: session.farmer_id,
      });
      setSession(next);
      if (next.status === 'CONFIRMED') {
        void loadReports();
      }
    } catch (err) {
      setTurnError(err instanceof Error ? err.message : 'Voice processing failed');
    } finally {
      setTurnBusy(false);
      setBusySource(null);
    }
  };

  const handleSubmitText = async (transcript: string, detectedLang?: string) => {
    if (!session) return;
    setTurnBusy(true);
    setBusySource('text');
    setTurnError(null);
    try {
      const next = await sendTextTurn({
        sessionId: session.session_id,
        transcript,
        languageCode: detectedLang || session.selected_language,
        voice: session.voice,
        speed: session.speed,
        synthesizeTts: true,
      });
      setSession(next);
      if (next.status === 'CONFIRMED') {
        void loadReports();
      }
    } catch (err) {
      setTurnError(err instanceof Error ? err.message : 'Could not process note');
    } finally {
      setTurnBusy(false);
      setBusySource(null);
    }
  };

  const handleReadback = async () => {
    if (!session) return;
    setTurnBusy(true);
    setBusySource('edit');
    setTurnError(null);
    try {
      const next = await readbackSession(session.session_id);
      setSession(next);
    } catch (err) {
      setTurnError(err instanceof Error ? err.message : 'Could not read diary aloud');
    } finally {
      setTurnBusy(false);
      setBusySource(null);
    }
  };

  const handleSeedDemo = async () => {
    setReportsLoading(true);
    setReportsError(null);
    try {
      const data = await seedDemoReports();
      setReportsData(data);
    } catch (err) {
      setReportsError(err instanceof Error ? err.message : 'Could not load sample cases');
    } finally {
      setReportsLoading(false);
    }
  };

  const handleClearQueue = async () => {
    setReportsLoading(true);
    setReportsError(null);
    try {
      const data = await clearReports();
      setReportsData(data);
    } catch (err) {
      setReportsError(err instanceof Error ? err.message : 'Could not clear queue');
    } finally {
      setReportsLoading(false);
    }
  };

  const handlePatchField = async (field: keyof CropHealthReport, value: string) => {
    if (!session) return;
    setTurnBusy(true);
    setBusySource('edit');
    setTurnError(null);
    try {
      const next = await patchSessionField(session.session_id, { [field]: value });
      setSession(next);
    } catch (err) {
      setTurnError(err instanceof Error ? err.message : 'Could not update detail');
    } finally {
      setTurnBusy(false);
      setBusySource(null);
    }
  };

  const handleConfirm = async () => {
    if (!session) return;
    setTurnBusy(true);
    setBusySource('edit');
    setTurnError(null);
    try {
      const next = await confirmSession(session.session_id);
      setSession(next);
      await loadReports();
    } catch (err) {
      setTurnError(err instanceof Error ? err.message : 'Could not send report');
    } finally {
      setTurnBusy(false);
      setBusySource(null);
    }
  };

  const handleReset = async () => {
    if (!session) return;
    setTurnBusy(true);
    setBusySource('edit');
    setTurnError(null);
    try {
      const next = await resetSession(session.session_id);
      setSession(next);
    } catch (err) {
      setTurnError(err instanceof Error ? err.message : 'Could not clear diary');
    } finally {
      setTurnBusy(false);
      setBusySource(null);
    }
  };

  const urgentBadge = reportsData?.urgent_count ? ` (${reportsData.urgent_count})` : '';

  return (
    <div className="min-h-dvh flex flex-col">
      <a
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[var(--z-toast)] gkey gkey--sm"
        href="#main-work"
      >
        Skip to diary
      </a>

      <header className="shell-bar">
        <div className="container shell-bar__inner">
          <div className="flex flex-wrap items-baseline gap-3">
            <h1 className="wordmark">
              <Sprout size={24} aria-hidden="true" className="text-[var(--color-accent)]" />
              <span>Farmilly</span>
            </h1>
            <span className="wordmark__tag">Farmer crop-health voice diary</span>
          </div>

          <RubberSegment
            className="rubber-segment-responsive"
            aria-label="Workspace view"
            value={tab}
            onChange={(val) => {
              const nextTab = val as ActiveTab;
              setTab(nextTab);
              if (nextTab === 'queue') {
                void loadReports();
              }
            }}
            equalSlots={false}
            items={[
              { value: 'voice', label: 'Crop Diary' },
              { value: 'queue', label: `Officer Queue${urgentBadge}` },
            ]}
          />
        </div>
      </header>

      <main id="main-work" className="container app-main flex-1">
        {bootError ? (
          <div role="alert" className="escalation-banner max-w-xl">
            <p className="prose-copy font-medium">Unable to reach Farmilly server: {bootError}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="gkey gkey--sm self-start"
            >
              Try again
            </button>
          </div>
        ) : tab === 'queue' ? (
          <OfficerQueue
            data={reportsData}
            lanIp={config?.lan_ip}
            loading={reportsLoading}
            error={reportsError}
            onRefresh={loadReports}
            onSeedDemo={handleSeedDemo}
            onClearAll={handleClearQueue}
            onGoToLogger={() => setTab('voice')}
          />
        ) : !config || !session ? (
          <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading Farmilly diary">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="skeleton-line h-12 w-full" />
              <div className="skeleton-line h-12 w-full" />
            </div>
            <div className="skeleton-line h-52 w-full" />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="skeleton-line h-24 w-full" />
              <div className="skeleton-line h-24 w-full" />
              <div className="skeleton-line h-24 w-full" />
              <div className="skeleton-line h-24 w-full" />
            </div>
          </div>
        ) : (
          <>
            <VoiceDeck
              config={config}
              session={session}
              busy={turnBusy}
              busySource={busySource}
              errorMsg={turnError}
              onChangeFarmer={handleChangeFarmer}
              onChangeLanguage={(lang) =>
                setSession((prev) => (prev ? { ...prev, selected_language: lang } : prev))
              }
              onChangeVoice={(voice) =>
                setSession((prev) => (prev ? { ...prev, voice } : prev))
              }
              onChangeSpeed={(speed) =>
                setSession((prev) => (prev ? { ...prev, speed } : prev))
              }
              onSubmitVoice={handleSubmitVoice}
              onSubmitText={handleSubmitText}
            />

            <NotebookLogCard
              session={session}
              busy={turnBusy}
              onPatchField={handlePatchField}
              onConfirm={handleConfirm}
              onReset={handleReset}
              onReadback={handleReadback}
              onSubmitSample={handleSubmitText}
            />
          </>
        )}
      </main>

      <footer className="container py-6 border-t border-[var(--color-rule)] text-[var(--text-sm)] text-[var(--color-muted)] flex flex-wrap items-center justify-between gap-4">
        <p className="prose-copy">
          Farmilly uses synthetic demonstration farm profiles only and never recommends pesticides or dosages.
        </p>
        <p className="prose-copy">
          Crop outbreak alerts follow public{' '}
          <a
            href="https://icar-crri.in/wp-content/uploads/2025/10/AAS_Nov_2025_I_English.pdf"
            target="_blank"
            rel="noreferrer"
            className="underline"
          >
            ICAR CRRI
          </a>{' '}
          and{' '}
          <a
            href="https://www.fao.org/transboundary-plant-pests-diseases/news/detail/from-field-observations-to-early-warning--improving-pest-surveillance-for-faster-response/en"
            target="_blank"
            rel="noreferrer"
            className="underline"
          >
            FAO
          </a>{' '}
          extension guidance.
        </p>
      </footer>
    </div>
  );
}

export default App;
