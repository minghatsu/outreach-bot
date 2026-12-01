import { record } from "./lib.mjs";
await record("3-mail-und-inbox", { outDir: process.argv[2], run: async (a) => {
  await a.go("/mail.html");
  await a.card("3", "Mail und Inbox", "Alle Unterhaltungen an einer Stelle:\nE-Mails und LinkedIn-Nachrichten.", 3200);
  await a.cap("Das E-Mail-Programm zeigt deine Postfächer mit Ordnern, wie du es kennst.", 3400);
  await a.cap("Die Liste ist nach Jahr und Monat gruppiert. Der aktuelle Monat ist offen.", 3400);
  await a.click("text=Oktober 2026", 1200);
  await a.cap("Ein Klick klappt einen Monat auf oder zu. Der Bot merkt sich, was offen war.", 3600);
  await a.click("text=2025", 1200);
  await a.click(".mb-row >> nth=0", 1400).catch(() => {});
  await a.cap("Ein Klick auf eine Mail zeigt sie rechts. Doppelklick öffnet ein eigenes Fenster.", 3600);
  await a.uncap();
  await a.go("/inbox.html");
  await a.cap("In der Inbox stehen LinkedIn-Unterhaltungen mit komplettem Verlauf.", 3400);
  await a.click("text=Anna Weber", 1300);
  // Es gibt in der Beispiel-App keine LinkedIn-Verbindung: die Antwort auf „Reaktion setzen“ wird hier nachgestellt.
  await a.page.route(/\/messages\/(\d+)\/react$/, async (route) => {
    const [, cid, mid] = route.request().url().match(/conversations\/(\d+)\/messages\/(\d+)\/react/);
    const emoji = route.request().postDataJSON().emoji;
    const r = await (await route.fetch({ url: `${new URL(route.request().url()).origin}/api/inbox/conversations/${cid}?keepUnread=1`, method: "GET", postData: undefined })).json();
    for (const m of r.messages) if (String(m.id) === mid) m.reactions = { me: [emoji], them: m.reactions?.them ?? [] };
    await route.fulfill({ json: { ok: true, messages: r.messages } });
  });
  const b = await a.move(".msg.in >> nth=1", { fx: 0.5 });
  await a.wait(500);
  await a.cap("Fahre über eine Nachricht: Der Knopf mit dem Smiley setzt eine Emoji-Reaktion.", 3400);
  await a.click(".msg.in >> nth=1 >> .react-add", 900);
  await a.click(".react-pop button[data-pick='😂']", 1600);
  await a.cap("Die Reaktion erscheint unter der Nachricht. Ein Klick auf dein Emoji nimmt sie zurück.", 3800);
  await a.cap("Tastenkürzel: J springt zur nächsten Unterhaltung, K zur vorigen, E archiviert.", 2400);
  await a.page.mouse.move(700, 500);
  await a.key("j", 1600); await a.key("j", 1600); await a.key("k", 1600);
  await a.cap("Die Kürzel gelten nur, wenn du nicht gerade in ein Feld schreibst.", 3400);
  await a.uncap();
  await a.card("✓", "Alles an einem Ort", "Wer antwortet, wird in allen Kampagnen gestoppt.\nDu antwortest direkt aus der Inbox.", 3400);
}});
