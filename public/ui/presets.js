/*
 * Fertige Kampagnenvorlagen für den Kampagnen-Editor (public/campaigns.html) und das Schnellstart-Menü.
 * Die ersten fünf sind startklar: Texte, Wartezeiten und Bedingungen sind fertig, nach der Auswahl fehlen nur die Kontakte.
 * Sie schreiben in der Sie-Form und verwenden nur Vorname und Nachname, damit auch unvollständige Kontakte sauber klingen.
 * Danach folgen schlichte Bausteine zum Weiterbauen.
 * Sprünge ("else") zeigen immer auf einen späteren Schritt; "end" beendet den Zweig.
 */
(function (g) {
  const H = "{Guten Tag|Hallo} {{Vorname}} {{Nachname}}";
  const G = "Guten Tag {{Vorname}} {{Nachname}}";

  const PRESETS = {
    kalt: {
      name: "Kaltkontakt B2B", group: "ready",
      desc: "Vernetzen, zwei kurze Nachrichten. Ohne Annahme eine E-Mail.",
      who: "Für Personen, die Sie noch nicht kennen",
      steps: [
        { type: "visit" }, { type: "wait", days: 1 },
        { type: "invite", note: `${H}, Ihr Profil ist mir aufgefallen. Ich würde mich gern mit Ihnen vernetzen.` },
        { type: "wait_accept", maxDays: 14 },
        { type: "if", cond: "accepted", then: "next", else: 9 },
        { type: "message", text: `${G}, danke für die Vernetzung.\n\nIch melde mich, weil ein kurzer Austausch für Sie interessant sein könnte. Darf ich Ihnen in zwei Sätzen schreiben, worum es geht?` },
        { type: "wait", days: 4 },
        { type: "message", text: `${G}, ich hake kurz nach, falls meine letzte Nachricht untergegangen ist.\n\nPasst das Thema bei Ihnen gerade nicht, genügt ein kurzes Wort. Dann melde ich mich nicht weiter.` },
        { type: "end" },
        { type: "email", subject: "Kurze Frage, {{Vorname}}", text: `${G},\n\nich habe Ihnen auf LinkedIn eine Einladung geschickt und versuche es deshalb auch kurz per E-Mail.\n\nIch glaube, dass ein kurzer Austausch für Sie interessant sein könnte. Darf ich Ihnen in zwei Sätzen schreiben, worum es geht?\n\nViele Grüße` },
      ],
    },
    messe: {
      name: "Messe nachfassen", group: "ready",
      desc: "Nach dem Gespräch vernetzen und nachfragen. Ohne Annahme per E-Mail.",
      who: "Für Personen, die Sie persönlich getroffen haben",
      steps: [
        { type: "invite", note: `${H}, schön, dass wir uns auf der Messe kennengelernt haben. Ich würde mich gern auch hier mit Ihnen vernetzen.` },
        { type: "wait_accept", maxDays: 7 },
        { type: "if", cond: "accepted", then: "next", else: 7 },
        { type: "message", text: `${G}, danke für die Vernetzung und das Gespräch auf der Messe.\n\nGibt es etwas aus unserem Gespräch, bei dem ich nachfassen oder Ihnen etwas schicken soll?` },
        { type: "wait", days: 5 },
        { type: "message", text: `${G}, ich wollte kurz nachfragen, ob sich seit der Messe etwas ergeben hat.\n\nWenn ein kurzes Telefonat hilft, nennen Sie mir einfach einen Zeitpunkt, der Ihnen passt.` },
        { type: "end" },
        { type: "email", subject: "Nachgefasst nach der Messe", text: `${G},\n\nschön, dass wir uns auf der Messe kennengelernt haben. Ich melde mich, um nachzufassen.\n\nGibt es etwas aus unserem Gespräch, bei dem ich Ihnen weiterhelfen kann? Wenn ein kurzes Telefonat passt, nennen Sie mir gern einen Zeitpunkt.\n\nViele Grüße` },
        { type: "wait", days: 7 },
        { type: "email", subject: "Re: Nachgefasst nach der Messe", text: `${G},\n\nich wollte nur sichergehen, dass meine letzte E-Mail angekommen ist. Wenn es gerade nicht passt, ist das völlig in Ordnung. Ein kurzes Wort genügt.\n\nViele Grüße` },
      ],
    },
    reaktiv: {
      name: "Wiederaktivierung", group: "ready",
      desc: "Zwei lockere Nachrichten an Kontakte, die lange still waren.",
      who: "Nur für bereits vernetzte Kontakte, alle anderen werden übersprungen",
      steps: [
        { type: "if", cond: "accepted", then: "next", else: "end" },
        { type: "visit" }, { type: "like" }, { type: "wait", days: 2 },
        { type: "message", text: `${G}, wir haben schon länger nichts voneinander gehört. Wie läuft es bei Ihnen?\n\nWenn es etwas gibt, bei dem ich helfen kann, melden Sie sich gern.` },
        { type: "wait", days: 7 },
        { type: "message", text: `${G}, ich frage nur noch einmal kurz nach. Falls gerade nicht der richtige Zeitpunkt ist, ist das völlig in Ordnung.\n\nSie erreichen mich hier jederzeit.` },
      ],
    },
    termin: {
      name: "Terminvereinbarung", group: "ready",
      desc: "Gesprächstermin vorschlagen, zweimal freundlich erinnern.",
      who: "Für Kontakte, die schon Interesse gezeigt haben",
      steps: [
        { type: "if", cond: "accepted", then: "next", else: 7 },
        { type: "message", text: `${G}, gern würde ich mit Ihnen ein kurzes Gespräch von 15 bis 20 Minuten vereinbaren, per Telefon oder Video.\n\nPasst Ihnen eher ein Vormittag oder ein Nachmittag in dieser oder der kommenden Woche? Gern auch ein anderer Zeitpunkt, nennen Sie mir einfach, was bei Ihnen geht.` },
        { type: "wait", days: 3 },
        { type: "message", text: `${G}, ich komme kurz auf meinen Terminvorschlag zurück. Wenn die nächsten Wochen voll sind, nennen Sie gern einen Zeitraum, der besser passt.` },
        { type: "wait", days: 4 },
        { type: "message", text: `${G}, ich nehme das Gespräch vorerst aus meiner Planung. Wenn es später passt, schreiben Sie mir einfach. Ich melde mich dann gern.` },
        { type: "end" },
        { type: "email", subject: "Kurzes Gespräch, {{Vorname}}?", text: `${G},\n\ngern würde ich mit Ihnen ein kurzes Gespräch von 15 bis 20 Minuten vereinbaren, per Telefon oder Video.\n\nPasst Ihnen eher ein Vormittag oder ein Nachmittag in dieser oder der kommenden Woche? Gern auch ein anderer Zeitpunkt, nennen Sie mir einfach, was bei Ihnen geht.\n\nViele Grüße` },
        { type: "wait", days: 3 },
        { type: "email", subject: "Re: Kurzes Gespräch, {{Vorname}}?", text: `${G},\n\nich komme kurz auf meinen Terminvorschlag zurück. Wenn die nächsten Wochen voll sind, nennen Sie gern einen Zeitraum, der besser passt.\n\nViele Grüße` },
      ],
    },
    event: {
      name: "Veranstaltung einladen", group: "ready",
      desc: "Vernetzen, Interesse erfragen, einmal erinnern. Einzelheiten folgen auf Antwort.",
      who: "Für Personen, die zu Ihrem Event passen könnten",
      steps: [
        { type: "visit" }, { type: "wait", days: 1 },
        { type: "invite", note: `${H}, ich würde mich gern mit Ihnen vernetzen. Wir planen eine Veranstaltung, die für Sie interessant sein könnte.` },
        { type: "wait_accept", maxDays: 10 },
        { type: "if", cond: "accepted", then: "next", else: 9 },
        { type: "message", text: `${G}, danke für die Vernetzung.\n\nIch möchte Sie zu einer Veranstaltung einladen, die zu Ihrer Arbeit passen könnte. Darf ich Ihnen Termin, Ort und Programm schicken?` },
        { type: "wait", days: 5 },
        { type: "message", text: `${G}, eine kurze Erinnerung an meine Einladung. Sagen Sie einfach Bescheid, wenn ich Ihnen die Einzelheiten schicken soll. Sonst lasse ich Sie in Ruhe.` },
        { type: "end" },
        { type: "email", subject: "Einladung, {{Vorname}}", text: `${G},\n\nich möchte Sie zu einer Veranstaltung einladen, die zu Ihrer Arbeit passen könnte. Darf ich Ihnen Termin, Ort und Programm schicken?\n\nEine kurze Antwort genügt.\n\nViele Grüße` },
      ],
    },

    // ---- schlichte Bausteine zum Weiterbauen ----
    li: {
      name: "LinkedIn klassisch", group: "basic", desc: "Besuch, Einladung, 2 Nachrichten",
      steps: [
        { type: "visit" }, { type: "wait", days: 1 },
        { type: "invite", note: `${H}, ich bin auf Ihr Profil gestoßen und würde mich gern mit Ihnen vernetzen.` },
        { type: "wait_accept", maxDays: 14 },
        { type: "message", text: `${G}, danke für die Vernetzung. Woran arbeiten Sie aktuell?` }, { type: "wait", days: 4 },
        { type: "message", text: `${G}, eine kurze Nachfrage zu meiner letzten Nachricht. Wenn es gerade nicht passt, sagen Sie einfach Bescheid.` }],
    },
    multi: {
      name: "Multichannel", group: "basic", desc: "LinkedIn, danach E-Mail",
      note: "Hinweis: Eine E-Mail an Kontakte ohne Einwilligung kann rechtlich heikel sein. Senden Sie sie nur, wenn die Person mit E-Mail-Kontakt rechnen darf.",
      steps: [
        { type: "visit" }, { type: "invite", note: "" }, { type: "wait_accept", maxDays: 10 },
        { type: "message", text: `${G}, danke für die Vernetzung. Ich freue mich auf den Austausch.` }, { type: "wait", days: 5 },
        { type: "email", subject: "Kurze Frage, {{Vorname}}", text: `${G},\n\nich hatte Ihnen auf LinkedIn geschrieben und fasse kurz per E-Mail nach. Wenn es gerade nicht passt, genügt ein kurzes Wort.\n\nViele Grüße` }],
    },
    mail: {
      name: "Nur E-Mail", group: "basic", desc: "3 E-Mails mit Abständen",
      steps: [
        { type: "email", subject: "Kurze Frage, {{Vorname}}", text: `${G},\n\nich habe eine kurze Frage an Sie. Darf ich Ihnen in zwei Sätzen schreiben, worum es geht?\n\nViele Grüße` }, { type: "wait", days: 3 },
        { type: "email", subject: "Re: Kurze Frage, {{Vorname}}", text: `${G},\n\nich hake kurz nach, falls meine letzte E-Mail untergegangen ist.\n\nViele Grüße` }, { type: "wait", days: 5 },
        { type: "email", subject: "Re: Kurze Frage, {{Vorname}}", text: `${G},\n\ndas ist meine letzte Nachricht dazu. Wenn das Thema für Sie später passt, melden Sie sich gern.\n\nViele Grüße` }],
    },
    invite: { name: "Nur vernetzen", group: "basic", desc: "Besuch und Einladung ohne Notiz", steps: [{ type: "visit" }, { type: "wait", days: 1 }, { type: "invite", note: "" }] },
    cond: {
      name: "Mit Bedingung", group: "basic",
      note: "Hinweis: Eine E-Mail an Kontakte ohne Einwilligung kann rechtlich heikel sein. Senden Sie sie nur, wenn die Person mit E-Mail-Kontakt rechnen darf.", desc: "Angenommen: Nachricht, sonst E-Mail",
      steps: [
        { type: "visit" }, { type: "follow" }, { type: "wait", days: 1 }, { type: "invite", note: "" }, { type: "wait_accept", maxDays: 10 },
        { type: "if", cond: "accepted", then: "next", else: 8 },
        { type: "message", text: `${G}, danke für die Vernetzung. Ich freue mich auf den Austausch.` }, { type: "end" },
        { type: "email", subject: "Kurze Frage, {{Vorname}}", text: `${G},\n\nich hatte Ihnen auf LinkedIn eine Einladung geschickt und schreibe deshalb kurz per E-Mail. Darf ich Ihnen in zwei Sätzen schreiben, worum es geht?\n\nViele Grüße` }],
    },
    ab: {
      name: "A/B-Test", group: "basic", desc: "Zwei Einladungs-Notizen im Vergleich",
      steps: [
        { type: "visit" }, { type: "wait", days: 1 },
        { type: "invite", note: `${H}, ich bin auf Ihr Profil gestoßen und würde mich gern vernetzen.`, noteB: `${G}, ich würde mich gern mit Ihnen austauschen und freue mich über eine Vernetzung.` },
        { type: "wait_accept", maxDays: 14 }, { type: "message", text: `${G}, danke für die Vernetzung. Ich freue mich auf den Austausch.` }],
    },
    empty: { name: "Leer", group: "basic", desc: "Eigene Sequenz bauen", steps: [] },
  };

  /** Längster Weg durch die Sequenz in Tagen (Warten und Warten bis angenommen), Zweige zählen einzeln. */
  function maxDays(steps) {
    const memo = new Map();
    const go = (i) => {
      if (i >= steps.length) return 0;
      if (memo.has(i)) return memo.get(i);
      const s = steps[i];
      const to = (t) => (t === "end" ? steps.length : Number.isInteger(t) && t > i ? t : i + 1);
      let r;
      if (s.type === "end") r = 0;
      else if (s.type === "if") r = Math.max(go(to(s.then)), go(to(s.else)));
      else r = (s.type === "wait" ? s.days : s.type === "wait_accept" ? s.maxDays : 0) + go(i + 1);
      memo.set(i, r);
      return r;
    };
    return go(0);
  }

  g.OB_PRESETS = PRESETS;
  g.OB_PRESET_DAYS = maxDays;
})(typeof window !== "undefined" ? window : globalThis);
