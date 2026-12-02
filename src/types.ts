export type ActionType = "visit" | "invite" | "message" | "email" | "follow" | "like" | "endorse" | "react";

/** Ein Schritt einer Kampagne. Die Schritte laufen nacheinander ab. */
export type Step =
  | { type: "visit" }
  /** noteB: zweite Fassung für den A/B-Test. */
  | { type: "invite"; note?: string; noteB?: string }
  /** Wartet, bis die Einladung angenommen ist; gibt nach maxDays auf. */
  | { type: "wait_accept"; maxDays: number }
  /** again: auch an Kontakte, die früher schon angeschrieben wurden (Wiederaktivierung). */
  | { type: "message"; text: string; textB?: string; again?: boolean }
  | { type: "email"; subject: string; text: string; subjectB?: string; textB?: string }
  | { type: "wait"; days: number }
  /** Folgt dem Profil (ohne Vernetzung). */
  | { type: "follow" }
  /** Liked den neuesten Beitrag der Person. */
  | { type: "like" }
  /** Bestätigt eine Fähigkeit der Person. */
  | { type: "endorse" }
  /** Beendet die Sequenz für diesen Kontakt (Ende eines Zweigs). */
  | { type: "end" }
  /** Bedingung: trifft sie zu, geht es bei "then" weiter, sonst bei "else". */
  | { type: "if"; cond: Condition; then: Target; else: Target };

/** Wohin eine Bedingung springt: nächster Schritt, Ende der Sequenz oder ein späterer Schritt (Nummer ab 0). */
export type Target = "next" | "end" | number;
export type Condition = "accepted" | "has_email" | "has_linkedin";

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
  /** A/B-Test: "A" oder "B", sobald ein Schritt mit zwei Fassungen drankommt. */
  variant?: string;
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
  /** Unklar, ob die Nachricht rausging (Verbindung brach beim Senden ab): nie automatisch wiederholen. */
  unsure?: boolean;
  /** Die Aktion ist erledigt, aber danach kam eine Warnung (z. B. Captcha): erst als erledigt buchen, dann anhalten. */
  delivered?: boolean;
  /** Nur eine Wartezeit (z. B. kein Internet): nicht als Fehler ins Protokoll schreiben. */
  silent?: boolean;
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
