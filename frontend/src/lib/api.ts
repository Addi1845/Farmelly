import type { AppConfig, ReportsListResponse, SessionState } from '../types';

export const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');

export function apiUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `${API_BASE}${normalized}`;
}

export function wsApiUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  if (API_BASE) {
    const wsBase = API_BASE.replace(/^https:\/\//, 'wss://').replace(/^http:\/\//, 'ws://');
    return `${wsBase}${normalized}`;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}${normalized}`;
}

async function handleJson<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      if (typeof body?.detail === 'string') {
        message = body.detail;
      }
    } catch {
      // keep status text
    }
    throw new Error(message);
  }
  return res.json() as Promise<T>;
}

export async function fetchConfig(): Promise<AppConfig> {
  const res = await fetch(apiUrl('/api/config'));
  return handleJson<AppConfig>(res);
}

export async function createSession(params: {
  farmer_id: string;
  selected_language: string;
  voice: string;
  speed: number;
}): Promise<SessionState> {
  const res = await fetch(apiUrl('/api/session'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return handleJson<SessionState>(res);
}

export async function resetSession(sessionId: string, farmerId?: string): Promise<SessionState> {
  const res = await fetch(apiUrl(`/api/session/${encodeURIComponent(sessionId)}/reset`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ farmer_id: farmerId ?? null }),
  });
  return handleJson<SessionState>(res);
}

export async function sendVoiceTurn(params: {
  wavBlob: Blob;
  sessionId: string;
  languageCode: string;
  voice: string;
  speed: number;
  farmerId: string;
}): Promise<SessionState> {
  const form = new FormData();
  form.append('audio', params.wavBlob, 'recording.wav');
  form.append('session_id', params.sessionId);
  form.append('language_code', params.languageCode);
  form.append('voice', params.voice);
  form.append('speed', String(params.speed));
  form.append('farmer_id', params.farmerId);

  const res = await fetch(apiUrl('/api/voice-turn'), {
    method: 'POST',
    body: form,
  });
  return handleJson<SessionState>(res);
}

export async function sendTextTurn(params: {
  sessionId: string;
  transcript: string;
  languageCode: string;
  voice: string;
  speed: number;
  synthesizeTts?: boolean;
}): Promise<SessionState> {
  const res = await fetch(apiUrl('/api/text-turn'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      session_id: params.sessionId,
      transcript: params.transcript,
      language_code: params.languageCode,
      voice: params.voice,
      speed: params.speed,
      synthesize_tts: params.synthesizeTts ?? true,
    }),
  });
  return handleJson<SessionState>(res);
}

export async function patchSessionField(
  sessionId: string,
  patch: Record<string, string>,
): Promise<SessionState> {
  const res = await fetch(apiUrl(`/api/session/${encodeURIComponent(sessionId)}/fields`), {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  return handleJson<SessionState>(res);
}

export async function confirmSession(sessionId: string): Promise<SessionState> {
  const res = await fetch(apiUrl(`/api/session/${encodeURIComponent(sessionId)}/confirm`), {
    method: 'POST',
  });
  return handleJson<SessionState>(res);
}

export async function fetchReports(): Promise<ReportsListResponse> {
  const res = await fetch(apiUrl('/api/reports'));
  return handleJson<ReportsListResponse>(res);
}

export async function readbackSession(sessionId: string): Promise<SessionState> {
  const res = await fetch(apiUrl(`/api/session/${encodeURIComponent(sessionId)}/readback`), {
    method: 'POST',
  });
  return handleJson<SessionState>(res);
}

export async function seedDemoReports(): Promise<ReportsListResponse> {
  const res = await fetch(apiUrl('/api/reports/seed-demo'), {
    method: 'POST',
  });
  return handleJson<ReportsListResponse>(res);
}

export async function clearReports(): Promise<ReportsListResponse> {
  const res = await fetch(apiUrl('/api/reports'), {
    method: 'DELETE',
  });
  return handleJson<ReportsListResponse>(res);
}
