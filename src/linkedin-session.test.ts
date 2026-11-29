import test from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, rmSync } from "node:fs";
import type { BrowserContext } from "playwright";
import { restoreSession, SESSION_FILE } from "./linkedin.ts";

type C = Awaited<ReturnType<BrowserContext["cookies"]>>[number];
const cookie = (name: string, value: string, expires: number, domain = ".www.linkedin.com"): C =>
  ({ name, value, domain, path: "/", expires, httpOnly: true, secure: true, sameSite: "None" });

function fakeCtx(initial: C[]) {
  const jar = [...initial];
  return { jar, ctx: { cookies: async () => jar, addCookies: async (cs: C[]) => void jar.push(...cs) } as unknown as BrowserContext };
}

test("LinkedIn-Anmeldung wird aus der Sicherung wiederhergestellt, wenn Chrome sie verloren hat", async () => {
  const future = Date.now() / 1000 + 86400 * 300;
  writeFileSync(SESSION_FILE(), JSON.stringify({ cookies: [cookie("li_at", "TOKEN", future), cookie("JSESSIONID", "x", future), cookie("other", "y", future, ".example.com")] }));
  try {
    const empty = fakeCtx([]);
    assert.equal(await restoreSession(empty.ctx), true);
    assert.deepEqual(empty.jar.map((c) => c.name).sort(), ["JSESSIONID", "li_at"], "nur LinkedIn-Cookies");

    const loggedIn = fakeCtx([cookie("li_at", "NEU", future)]);
    assert.equal(await restoreSession(loggedIn.ctx), false, "vorhandene Anmeldung nicht überschreiben");
    assert.equal(loggedIn.jar.length, 1);

    writeFileSync(SESSION_FILE(), JSON.stringify({ cookies: [cookie("li_at", "ALT", Date.now() / 1000 - 10)] }));
    assert.equal(await restoreSession(fakeCtx([]).ctx), false, "abgelaufene Sicherung nicht einsetzen");
  } finally {
    rmSync(SESSION_FILE(), { force: true });
  }
});
