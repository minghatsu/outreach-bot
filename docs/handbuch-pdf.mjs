// Erzeugt docs/HANDBUCH.pdf aus docs/HANDBUCH.md (braucht pandoc und Playwright mit Chromium).
// Aufruf im Hauptordner: node docs/handbuch-pdf.mjs
import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";

const css = `body{font:11pt/1.5 Inter,"Segoe UI",system-ui,sans-serif;color:#16181d;max-width:none}
h1{font-size:22pt;letter-spacing:-.01em;margin:0 0 6pt}h2{font-size:15pt;margin:20pt 0 6pt;padding-top:8pt;border-top:1px solid #e3e5eb;break-after:avoid}
h2:first-of-type{border:0}a{color:#3f56e8}code{background:#f3f4f7;padding:0 3pt;border-radius:3pt;font-size:.92em}
table{border-collapse:collapse;width:100%;margin:8pt 0;break-inside:avoid}th,td{border:1px solid #e3e5eb;padding:4pt 7pt;text-align:left;vertical-align:top}th{background:#f3f4f7}
img{max-width:100%;border:1px solid #e3e5eb;border-radius:6pt;margin:6pt 0;break-inside:avoid}hr{border:0;border-top:1px solid #e3e5eb}li{margin:2pt 0}`;
writeFileSync("/tmp/handbuch-kopf.html", `<style>${css}</style>`);
const html = execFileSync("pandoc", ["docs/HANDBUCH.md", "-f", "gfm", "-t", "html5", "-s", "--metadata", "lang=de", "-M", "pagetitle=Handbuch Outreach-Bot", "--resource-path=docs", "--embed-resources", "-H", "/tmp/handbuch-kopf.html"], { maxBuffer: 1 << 28 }).toString();
writeFileSync("/tmp/handbuch.html", html);
const exe = ["/opt/pw-browsers/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell"].find(existsSync);
const br = await chromium.launch(exe ? { executablePath: exe } : {});
const p = await br.newPage();
await p.goto("file:///tmp/handbuch.html");
await p.pdf({ path: "docs/HANDBUCH.pdf", format: "A4", margin: { top: "18mm", bottom: "18mm", left: "18mm", right: "18mm" }, printBackground: true, displayHeaderFooter: true, headerTemplate: "<span></span>", footerTemplate: `<div style="font:8pt sans-serif;color:#5d6270;width:100%;text-align:center"><span class="pageNumber"></span> / <span class="totalPages"></span></div>` });
await br.close();
