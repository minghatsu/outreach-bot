export type ActionType = "visit" | "invite" | "message" | "email";

/** Ein Schritt einer Kampagne. Die Schritte laufen nacheinander ab. */
export type Step =
  | { type: "visit" }
  | { type: "invite"; note?: string }
  /** Wartet, bis die Einladung angenommen ist; gibt nach maxDays auf. */
  | { type: "wait_accept"; maxDays: number }
  | { type: "message"; text: string }
  | { type: "email"; subject: string; text: string }
  | { type: "wait"; days: number };

export interface Contact {
  id: number;
  first_name: string;
  last_name: string;
  company: string;
  position: string;
  linkedin_url: string | null;
  email: string | null;
  status?: string;
  connection?: string;
  messaged_at?: string;
  replied_at?: string;
  do_not_contact?: number;
}

export interface Enrollment {
  id: number;
  campaign_id: number;
  contact_id: number;
  step_index: number;
  state: string;
  next_run_at: string;
  step_started_at: string;
  attempts: number;
}

/** Ergebnis einer Aktion. "pause" stoppt den ganzen Planer (z. B. Captcha oder Warnung). */
export type StepResult = (
  | { kind: "done"; detail?: string }
  | { kind: "retry_later"; minutes: number; detail?: string }
  | { kind: "skip"; detail: string }
  | { kind: "fail"; detail: string }
  | { kind: "pause"; detail: string }
  /** Die Person hat geantwortet: Sequenz für sie beenden. */
  | { kind: "replied"; detail: string }
  /** Zu einem anderen Schritt springen (z. B. E-Mail, wenn die Einladung nicht angenommen wurde). */
  | { kind: "jump"; toIndex: number; detail: string }
) & {
  /**
   * Zählt die Aktion für die Limits? Standard: nur bei "done" und "jump".
   * true z. B. wenn beim Warten auf Annahme das Profil geöffnet wurde,
   * false wenn eine Einladung gar nicht gesendet wurde (schon vernetzt).
   */
  counts?: boolean;
};

// ---- E-Mail-Finder ----

/** Ergebnis einer E-Mail-Suche für einen Kontakt. */
export interface FinderResult {
  email: string | null;
  /** Vertrauenswert 0–100, soweit der Anbieter einen liefert. */
  score: number | null;
  /** z. B. "valid", "accept_all", "unknown" oder "not_found". */
  status: string;
  provider: string;
}

// ---- Integrationen (CSV-Export, Webhooks) ----

/** Ereignisse, die an Webhooks (Zapier, Make, n8n, HubSpot …) gemeldet werden können. */
export type IntegrationEventType =
  | "invite_sent"
  | "invite_accepted"
  | "message_sent"
  | "email_sent"
  | "replied"
  | "unsubscribed"
  | "sequence_finished";

export interface IntegrationEvent {
  type: IntegrationEventType;
  /** ISO-Zeitpunkt (UTC) */
  occurredAt: string;
  contactId: number;
  campaignId: number | null;
  detail: string | null;
  /** Bei Antworten: über welchen Kanal */
  channel?: "linkedin" | "email";
}

// ---- KI-Personalisierung (src/ai) ----

/** Wofür die KI einen Text vorschlägt. */
export type AiKind = "invite" | "message" | "followup" | "email";

/** Ein gespeicherter KI-Vorschlag für einen Kontakt. */
export interface AiSuggestion {
  id: number;
  contact_id: number;
  kind: AiKind;
  subject: string;
  text: string;
  chosen: number;
  created_at: string;
}
