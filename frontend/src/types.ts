export type ConversationState = 'COLLECTING' | 'AWAITING_CONFIRMATION' | 'CONFIRMED';

export interface CropHealthReport {
  crop: string | null;
  sowing_date: string | null;
  growth_stage: string | null;
  symptom: string | null;
  area_affected: string | null;
  since_when: string | null;
}

export interface MatchedRule {
  rule_id: string;
  title: string;
  citation_title: string;
  citation_url: string;
  matched_terms: string[];
}

export interface EscalationStatus {
  required: boolean;
  layer1_match: boolean;
  layer2_match: boolean;
  matched_rules: MatchedRule[];
  reason: string;
  early_warning_issued: boolean;
}

export interface TurnEntry {
  turn_index: number;
  user_transcript: string;
  detected_language: string;
  reply_text: string;
  updated_fields: string[];
  corrected_fields: string[];
  escalation_triggered: boolean;
  guardrail_triggered: boolean;
  timestamp: string;
}

export interface SyntheticFarmer {
  farmer_id: string;
  label: string;
  block: string;
  district: string;
  parcel_area_acres: number;
  primary_crop: string;
  soil_type: string;
  irrigation: string;
  survey_seed: number;
  preferred_language: string;
}

export interface LanguageOption {
  code: string;
  label: string;
  script: string;
}

export interface EscalationRuleDef {
  rule_id: string;
  title: string;
  severity: string;
  citation_title: string;
  citation_url: string;
  description: string;
}

export interface AppConfig {
  languages: LanguageOption[];
  voices: string[];
  speeds: number[];
  synthetic_farmers: SyntheticFarmer[];
  escalation_rules: EscalationRuleDef[];
  lan_ip?: string;
}

export interface SessionState {
  session_id: string;
  farmer_id: string;
  farmer_profile: SyntheticFarmer;
  selected_language: string;
  detected_language: string;
  voice: string;
  speed: number;
  status: ConversationState;
  report: CropHealthReport;
  missing_fields: string[];
  filled_count: number;
  last_updated_fields: string[];
  last_corrected_fields: string[];
  escalation: EscalationStatus;
  turns: TurnEntry[];
  submitted_report_id: string | null;
  transcript?: string;
  reply_text?: string;
  audio_base64?: string;
  audio_mime?: string;
  guardrail_triggered?: boolean;
  stt_latency_seconds?: number | null;
  tts_error?: string;
  submitted_report?: SubmittedReport | null;
}

export interface SubmittedReport {
  report_id: string;
  session_id: string;
  farmer_id: string;
  farmer_profile: Partial<SyntheticFarmer>;
  detected_language: string;
  report: CropHealthReport;
  escalation: EscalationStatus;
  urgent_badge: string | null;
  transcript_history: string[];
  created_at: string;
}

export interface ReportsListResponse {
  total: number;
  urgent_count: number;
  reports: SubmittedReport[];
}
