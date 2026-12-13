import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  QrCode,
  RefreshCw,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import type { ReportsListResponse, SubmittedReport } from '../types';
import QrCodeImage from './QrCodeImage';
import CountUp from './reactbits/CountUp';
import RubberSegment from './reactbits/RubberSegment';

interface OfficerQueueProps {
  data: ReportsListResponse | null;
  lanIp?: string;
  loading: boolean;
  error: string | null;
  onRefresh: () => Promise<void>;
  onSeedDemo: () => Promise<void>;
  onClearAll: () => Promise<void>;
  onGoToLogger: () => void;
}

type QueueFilter = 'all' | 'urgent' | 'standard';
type QrMode = 'mobile' | 'report';

function readUrlFilter(): QueueFilter {
  if (typeof window === 'undefined') return 'all';
  const f = new URLSearchParams(window.location.search).get('filter');
  return f === 'urgent' || f === 'standard' ? f : 'all';
}

function readUrlQuery(): string {
  if (typeof window === 'undefined') return '';
  return new URLSearchParams(window.location.search).get('q') || '';
}

function formatTimestamp(iso: string): string {
  try {
    const dt = new Date(iso);
    return dt.toLocaleString(undefined, {
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export default function OfficerQueue({
  data,
  lanIp,
  loading,
  error,
  onRefresh,
  onSeedDemo,
  onClearAll,
  onGoToLogger,
}: OfficerQueueProps) {
  const [filter, setFilter] = useState<QueueFilter>(readUrlFilter);
  const [query, setQuery] = useState<string>(readUrlQuery);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [qrMode, setQrMode] = useState<QrMode>('mobile');
  const [useLanUrl, setUseLanUrl] = useState(true);
  const [copiedUrl, setCopiedUrl] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (filter === 'all') params.delete('filter');
    else params.set('filter', filter);
    if (query.trim()) params.set('q', query.trim());
    else params.delete('q');
    const nextSearch = params.toString();
    const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}`;
    window.history.replaceState(null, '', nextUrl);
  }, [filter, query]);

  const filteredReports = useMemo(() => {
    const list = data?.reports ?? [];
    const q = query.trim().toLowerCase();
    return list.filter((item) => {
      if (filter === 'urgent' && !item.escalation.required) return false;
      if (filter === 'standard' && item.escalation.required) return false;
      if (!q) return true;
      const haystack = [
        item.report_id,
        item.farmer_id,
        item.farmer_profile.label || '',
        item.farmer_profile.district || '',
        item.report.crop || '',
        item.report.symptom || '',
        item.escalation.matched_rules.map((r) => `${r.rule_id} ${r.title}`).join(' '),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [data, filter, query]);

  const activeReport: SubmittedReport | null = useMemo(() => {
    const list = data?.reports ?? [];
    if (!list.length) return null;
    if (selectedId) {
      const hit = list.find((r) => r.report_id === selectedId);
      if (hit) return hit;
    }
    return list[0];
  }, [data, selectedId]);

  const mobileQrUrl = useMemo(() => {
    if (typeof window === 'undefined') return 'http://127.0.0.1:8000';
    const { protocol, port, hostname, origin } = window.location;
    if (useLanUrl && lanIp && (hostname === '127.0.0.1' || hostname === 'localhost')) {
      return `${protocol}//${lanIp}${port ? `:${port}` : ''}`;
    }
    return origin;
  }, [lanIp, useLanUrl]);

  const reportQrPayload = useMemo(() => {
    if (!activeReport) return mobileQrUrl;
    const lines = [
      `Farmilly Report: ${activeReport.report_id}`,
      `Status: ${activeReport.escalation.required ? 'URGENT ESCALATION' : 'Routine Log'}`,
      `Plot: ${activeReport.farmer_profile.label || activeReport.farmer_id}`,
      `Crop: ${activeReport.report.crop || '-'} (${activeReport.report.growth_stage || '-'})`,
      `Sown: ${activeReport.report.sowing_date || '-'}`,
      `Symptom: ${activeReport.report.symptom || '-'}`,
      `Area: ${activeReport.report.area_affected || '-'} | Since: ${activeReport.report.since_when || '-'}`,
    ];
    if (activeReport.escalation.matched_rules.length > 0) {
      lines.push(
        `Rules: ${activeReport.escalation.matched_rules.map((r) => r.rule_id).join(', ')}`,
      );
    }
    return lines.join('\n');
  }, [activeReport, mobileQrUrl]);

  const qrValue = qrMode === 'report' && activeReport ? reportQrPayload : mobileQrUrl;

  const handleCopyQrTarget = async () => {
    try {
      await navigator.clipboard.writeText(qrValue);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleSelectPreset = async (reportId: string) => {
    let targetList = data?.reports ?? [];
    if (!targetList.some((r) => r.report_id === reportId)) {
      await onSeedDemo();
    }
    setFilter('all');
    setQuery('');
    setSelectedId(reportId);
    setExpandedId(reportId);
    setQrMode('report');
  };

  const total = data?.total ?? 0;
  const urgentCount = data?.urgent_count ?? 0;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-3">
          <h2 className="text-[var(--text-2xl)] font-semibold text-[var(--color-ink)]">
            Agriculture Officer Alert Queue
          </h2>
          <div className="flex flex-wrap items-baseline gap-8">
            <div>
              <span className="block text-[var(--text-sm)] text-[var(--color-muted)]">
                Farmer reports
              </span>
              <span className="num text-[var(--text-3xl)] font-medium text-[var(--color-ink)]">
                <CountUp to={total} duration={0.45} trigger="load" />
              </span>
            </div>
            <div>
              <span className="block text-[var(--text-sm)] text-[var(--color-muted)]">
                Priority alerts
              </span>
              <span
                className={`num text-[var(--text-3xl)] font-medium ${
                  urgentCount > 0 ? 'text-[var(--color-error)]' : 'text-[var(--color-ink)]'
                }`}
              >
                <CountUp to={urgentCount} duration={0.45} trigger="load" />
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <RubberSegment
            className="rubber-segment-responsive"
            aria-label="Filter officer alert queue"
            value={filter}
            onChange={(val) => setFilter(val as QueueFilter)}
            equalSlots={false}
            items={[
              { value: 'all', label: 'All reports' },
              { value: 'urgent', label: 'Urgent' },
              { value: 'standard', label: 'Routine' },
            ]}
          />
          <button
            type="button"
            onClick={() => void onRefresh()}
            disabled={loading}
            aria-busy={loading}
            className="gkey gkey--sm"
          >
            <RefreshCw size={16} aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Officer's Desk: One-Click Premeditated Cases + Direct QR Code Station */}
      <section aria-label="Officer desk quick cases and QR station" className="officer-desk-well">
        <div className="flex flex-col gap-4">
          <div>
            <h3 className="text-[var(--text-xl)] font-semibold text-[var(--color-ink)]">
              Officer desk quick inspection
            </h3>
            <p className="prose-copy text-[var(--text-sm)] text-[var(--color-ink-2)] mt-1">
              Click any sample farmer case below to open its complete 6-field diary record, advisory citation, and scannable field slip QR code.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={loading}
              onClick={() => void handleSelectPreset('REP-DEMO-001')}
              className="gkey gkey--sm"
            >
              <AlertTriangle size={15} aria-hidden="true" />
              <span>Cuttack yellowing</span>
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={() => void handleSelectPreset('REP-DEMO-002')}
              className="gkey gkey--sm"
            >
              <AlertTriangle size={15} aria-hidden="true" />
              <span>Balasore BPH swarm</span>
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={() => void handleSelectPreset('REP-DEMO-003')}
              className="gkey gkey--sm"
            >
              <span>Puri leaf spots</span>
            </button>
          </div>

          {activeReport && (
            <div className="pt-3 border-t border-[var(--color-rule-2)] flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="num text-[var(--text-sm)] font-medium text-[var(--color-ink)]">
                  Selected: {activeReport.report_id}
                </span>
                <span
                  className={`status-chip ${
                    activeReport.escalation.required ? 'status-chip--urgent' : 'status-chip--leaf'
                  }`}
                >
                  {activeReport.escalation.required ? 'Urgent alert' : 'Routine check'}
                </span>
              </div>
              <p className="prose-copy text-[var(--text-md)] font-medium text-[var(--color-ink)]">
                {activeReport.report.crop}: {activeReport.report.symptom}
              </p>
              <p className="prose-copy text-[var(--text-sm)] text-[var(--color-ink-2)]">
                Land affected: {activeReport.report.area_affected}, since {activeReport.report.since_when}, stage {activeReport.report.growth_stage}.
              </p>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              disabled={loading}
              onClick={() => void onSeedDemo()}
              className="gkey gkey--sm"
            >
              <RotateCcw size={15} aria-hidden="true" />
              <span>Load 3 sample cases</span>
            </button>
            {total > 0 && (
              <button
                type="button"
                disabled={loading}
                onClick={() => {
                  setSelectedId(null);
                  setExpandedId(null);
                  void onClearAll();
                }}
                className="gkey gkey--sm"
              >
                <Trash2 size={15} aria-hidden="true" />
                <span>Clear queue</span>
              </button>
            )}
          </div>
        </div>

        {/* Scannable QR Code right on the Officer's Desk */}
        <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4 p-4 rounded-[var(--radius-card)] bg-[var(--color-paper)]">
          <QrCodeImage
            value={qrValue}
            size={156}
            alt={
              qrMode === 'report' && activeReport
                ? `QR code slip for report ${activeReport.report_id}`
                : 'QR code to open Farmilly Crop Diary on a phone'
            }
          />

          <div className="flex flex-col gap-2 min-w-0 flex-1">
            <div className="flex items-center gap-2 text-[var(--text-md)] font-medium text-[var(--color-ink)]">
              <QrCode size={18} aria-hidden="true" />
              <span>{qrMode === 'report' && activeReport ? 'Report slip QR' : 'Phone diary QR'}</span>
            </div>

            <p className="prose-copy text-[var(--text-sm)] text-[var(--color-ink-2)]">
              {qrMode === 'report' && activeReport
                ? `Scan to read ${activeReport.report_id} summary and urgency flag.`
                : 'Scan from a mobile phone on the same Wi-Fi to test voice logging outdoors.'}
            </p>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setQrMode('mobile')}
                className={`gkey gkey--sm ${qrMode === 'mobile' ? 'gkey--confirm' : ''}`}
              >
                Phone link
              </button>
              <button
                type="button"
                disabled={!activeReport}
                onClick={() => setQrMode('report')}
                className={`gkey gkey--sm ${qrMode === 'report' ? 'gkey--confirm' : ''}`}
              >
                Report slip
              </button>
            </div>

            {qrMode === 'mobile' && lanIp && (
              <label className="inline-flex items-center gap-2 text-[var(--text-xs)] text-[var(--color-muted)] cursor-pointer min-h-[36px]">
                <input
                  type="checkbox"
                  checked={useLanUrl}
                  onChange={(e) => setUseLanUrl(e.target.checked)}
                  className="w-4 h-4 accent-[var(--color-accent)]"
                />
                <span className="num">Use LAN IP ({lanIp})</span>
              </label>
            )}

            <button type="button" onClick={() => void handleCopyQrTarget()} className="gkey gkey--sm self-start">
              {copiedUrl ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
              <span>{copiedUrl ? 'Copied' : qrMode === 'report' ? 'Copy slip text' : 'Copy phone link'}</span>
            </button>
          </div>
        </div>
      </section>

      <div className="max-w-md g-field">
        <label htmlFor="queue-search">Search crop, district, or symptom</label>
        <input
          id="queue-search"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Cuttack, paddy, yellowing"
        />
      </div>

      {loading && !data && (
        <div className="ledger-sheet py-4 flex flex-col gap-4" aria-busy="true" aria-label="Loading queue">
          <div className="skeleton-line w-2/3" />
          <div className="skeleton-line w-full" />
          <div className="skeleton-line w-5/6" />
        </div>
      )}

      {!loading && error && (
        <div role="alert" className="escalation-banner">
          <p className="prose-copy font-medium">Could not load the Officer Queue: {error}</p>
          <div>
            <button type="button" onClick={() => void onRefresh()} className="gkey gkey--sm">
              Retry loading queue
            </button>
          </div>
        </div>
      )}

      {!loading && !error && filteredReports.length === 0 && (
        <div className="p-6 rounded-[var(--radius-card)] bg-[var(--color-paper-2)] flex flex-col items-start gap-4">
          <h3 className="text-[var(--text-xl)] font-semibold">
            {total === 0 ? 'No farmer reports submitted yet' : 'No reports match your filter'}
          </h3>
          <p className="prose-copy text-[var(--text-md)] text-[var(--color-muted)]">
            {total === 0
              ? 'Confirmed farmer diary entries appear here immediately, or click Load 3 sample cases above.'
              : 'Clear the search box or switch back to All reports to see every entry.'}
          </p>
          <div className="flex flex-wrap gap-3">
            {total === 0 ? (
              <>
                <button type="button" onClick={onGoToLogger} className="gkey gkey--primary">
                  Open Crop Diary
                </button>
                <button type="button" onClick={() => void onSeedDemo()} className="gkey">
                  Load 3 sample cases
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setFilter('all');
                  setQuery('');
                }}
                className="gkey gkey--sm"
              >
                Show all reports
              </button>
            )}
          </div>
        </div>
      )}

      {!error && filteredReports.length > 0 && (
        <div className="ledger-sheet">
          <table className="ledger-table">
            <thead>
              <tr>
                <th>Priority & ID</th>
                <th>Farm & Language</th>
                <th>Crop & Stage</th>
                <th>Symptom & Land</th>
                <th>Advisory match</th>
                <th>Submitted</th>
              </tr>
            </thead>
            <tbody>
              {filteredReports.map((item: SubmittedReport) => {
                const isExpanded = expandedId === item.report_id;
                return (
                  <tr
                    key={item.report_id}
                    className={item.escalation.required ? 'is-urgent' : ''}
                  >
                    <td data-label="Priority & ID">
                      <div className="flex flex-col items-start gap-1.5">
                        {item.escalation.required ? (
                          <span className="status-chip status-chip--urgent">
                            <AlertTriangle size={14} aria-hidden="true" />
                            <span>Urgent alert</span>
                          </span>
                        ) : (
                          <span className="status-chip status-chip--leaf">Routine check</span>
                        )}
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            onClick={() => {
                              setExpandedId(isExpanded ? null : item.report_id);
                              setSelectedId(item.report_id);
                            }}
                            className="num inline-flex items-center gap-1.5 min-h-[44px] text-[var(--text-sm)] font-medium underline cursor-pointer bg-transparent border-0 px-1 -mx-1 text-left active:translate-y-px"
                          >
                            <span>{item.report_id}</span>
                            {isExpanded ? (
                              <ChevronUp size={15} aria-hidden="true" />
                            ) : (
                              <ChevronDown size={15} aria-hidden="true" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedId(item.report_id);
                              setQrMode('report');
                            }}
                            aria-label={`Show QR slip for ${item.report_id}`}
                            className="inline-flex items-center gap-1 min-h-[44px] px-2 text-[var(--text-xs)] font-medium text-[var(--color-muted)] hover:text-[var(--color-ink)] bg-transparent border-0 cursor-pointer"
                          >
                            <QrCode size={14} aria-hidden="true" />
                            <span>QR</span>
                          </button>
                        </div>
                      </div>
                    </td>

                    <td data-label="Farm & Language">
                      <div className="font-medium">
                        {item.farmer_profile.label || item.farmer_id}
                      </div>
                      <div className="text-[var(--text-sm)] text-[var(--color-muted)]">
                        {item.farmer_profile.district || 'Odisha'}, {item.detected_language}
                      </div>
                    </td>

                    <td data-label="Crop & Stage">
                      <div className="font-medium">{item.report.crop}</div>
                      <div className="text-[var(--text-sm)] text-[var(--color-muted)]">
                        {item.report.growth_stage}, sown {item.report.sowing_date}
                      </div>
                    </td>

                    <td data-label="Symptom & Land">
                      <div className="font-medium">{item.report.symptom}</div>
                      <div className="text-[var(--text-sm)] text-[var(--color-muted)]">
                        {item.report.area_affected}, for {item.report.since_when}
                      </div>
                      {isExpanded && item.transcript_history.length > 0 && (
                        <div className="prose-copy mt-2 pt-2 border-t border-[var(--color-rule)] text-[var(--text-sm)] text-[var(--color-muted)]">
                          Farmer spoke: {item.transcript_history.join(' / ')}
                        </div>
                      )}
                    </td>

                    <td data-label="Advisory match">
                      {item.escalation.matched_rules.length > 0 ? (
                        <ul className="flex flex-col gap-1 text-[var(--text-sm)]">
                          {item.escalation.matched_rules.map((r) => (
                            <li key={r.rule_id}>
                              <span className="num font-medium">{r.rule_id}</span>{' '}
                              <a
                                href={r.citation_url}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 underline min-h-[44px]"
                              >
                                <span>{r.citation_title}</span>
                                <ExternalLink size={13} aria-hidden="true" />
                              </a>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <span className="text-[var(--text-sm)] text-[var(--color-muted)]">
                          No urgent sign matched
                        </span>
                      )}
                    </td>

                    <td data-label="Submitted" className="num text-[var(--text-sm)] whitespace-nowrap">
                      {formatTimestamp(item.created_at)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
