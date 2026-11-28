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
export type StepResult =
  | { kind: "done"; detail?: string }
  | { kind: "retry_later"; minutes: number; detail?: string }
  | { kind: "skip"; detail: string }
  | { kind: "fail"; detail: string }
  | { kind: "pause"; detail: string }
  /** Die Person hat geantwortet: Sequenz für sie beenden. */
  | { kind: "replied"; detail: string }
  /** Zu einem anderen Schritt springen (z. B. E-Mail, wenn die Einladung nicht angenommen wurde). */
  | { kind: "jump"; toIndex: number; detail: string };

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
