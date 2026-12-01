/**
 * Vom Planer aufgerufen, damit auch Kampagnen-Nachrichten sofort im Verlauf stehen,
 * nicht erst nach dem nächsten Abruf.
 */
import { lastSentTo } from "../email/store.ts";
import * as store from "./store.ts";
import type { Contact } from "../types.ts";

const fullName = (c: Contact) => `${c.first_name} ${c.last_name}`.trim();

export function recordCampaignEmail(c: Contact, subject: string, text: string): void {
  if (!c.email) return;
  const sent = lastSentTo(c.email);
  const messageId = sent?.messageId ?? null;
  let conv = messageId ? store.conversationOfMessageIds([messageId, ...(sent?.references ?? [])]) : undefined;
  conv ??= store.createConversation({
    channel: "email",
    threadKey: `email:${sent?.references?.[0] ?? messageId ?? `contact:${c.id}:${Date.now()}`}`,
    contactId: c.id,
    account: sent?.account ?? null,
    accountId: store.accountOfContact(c.id),
    name: fullName(c) || c.email,
    address: c.email.toLowerCase(),
    subject: subject.replace(/^\s*(re|aw)\s*:\s*/i, ""),
  });
  store.addMessage(conv.id, {
    externalId: `mail:${messageId ?? `campaign:${c.id}:${store.sha(subject + text)}`}`,
    direction: "out",
    senderName: sent?.account ?? "",
    senderAddress: sent?.account ?? null,
    subject,
    body: text,
    messageId,
    at: new Date(),
  });
}

export function recordCampaignLinkedIn(c: Contact, text: string): void {
  const existing = store.listConversations({ channel: "linkedin", contactId: c.id, limit: 1, bulk: true, anyArchive: true })[0] as
    | { id: number }
    | undefined;
  const conv =
    (existing && store.getConversation(existing.id)) ??
    store.conversationByKey(`li:contact:${c.id}`) ??
    store.createConversation({
      channel: "linkedin",
      threadKey: `li:contact:${c.id}`,
      contactId: c.id,
      accountId: store.accountOfContact(c.id),
      name: fullName(c),
      address: c.linkedin_url,
    });
  store.addMessage(conv.id, {
    externalId: `li:campaign:${c.id}:${store.sha(text)}:${Date.now()}`,
    direction: "out",
    senderName: "",
    body: text,
    at: new Date(),
  });
}
