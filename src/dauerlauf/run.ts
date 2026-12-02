// Dauerlauf von Hand: npm run dauerlauf -- --hours 72 --contacts 10000
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const arg = (n: string, d: number) => { const i = process.argv.indexOf("--" + n); return i > 0 ? Number(process.argv[i + 1]) : d; };
const dir = mkdtempSync(path.join(tmpdir(), "outreach-dauerlauf-"));
process.env.DATA_DIR = dir;
const { runSoak } = await import("./sim.ts");
const report = await runSoak({ hours: arg("hours", 72), contacts: arg("contacts", 10000) });
const out = process.argv.includes("--out") ? process.argv[process.argv.indexOf("--out") + 1] : null;
if (out) writeFileSync(out, JSON.stringify(report, null, 2));
console.log(JSON.stringify({ ...report, samples: report.samples.map((s) => ({ h: s.hour, heapMB: +s.heapMB.toFixed(1), rssMB: +s.rssMB.toFixed(0), dbMB: +s.dbMB.toFixed(1), walMB: +s.walMB.toFixed(1), actions: s.actions, active: s.active })) }, null, 1));
rmSync(dir, { recursive: true, force: true });
process.exit(report.sends.duplicates.length || report.weeklyViolations.length ? 1 : 0);
