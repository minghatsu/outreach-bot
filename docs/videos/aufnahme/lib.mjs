// Kleine Aufnahme-Werkzeuge: spielt Schritte in der echten (lokal gestarteten) App ab und nimmt sie als Video auf.
// Eingeblendet werden nur ein Mauszeiger, Untertitel und Zwischenkarten. Keine echten Daten, keine Tonspur.
import { chromium } from "/home/user/outreach-bot/node_modules/playwright/index.mjs";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";

export const BASE = process.env.BASE || "http://127.0.0.1:3555";
const OVERLAY = `
(() => {
  if (window.__ov) return; window.__ov = 1;
  const css = document.createElement('style'); css.textContent = \`
  #ov-cur{position:fixed;z-index:2147483646;width:22px;height:22px;left:-40px;top:-40px;pointer-events:none;transition:transform .12s}
  #ov-cur svg{filter:drop-shadow(0 1px 2px rgba(0,0,0,.4))}
  #ov-cur.down{transform:scale(.8)}
  .ov-ripple{position:fixed;z-index:2147483645;width:34px;height:34px;margin:-17px 0 0 -17px;border-radius:50%;background:rgba(63,86,232,.35);pointer-events:none;animation:ovr .5s ease-out forwards}
  @keyframes ovr{from{transform:scale(.3);opacity:1}to{transform:scale(1.6);opacity:0}}
  #ov-cap{position:fixed;z-index:2147483647;left:50%;bottom:28px;transform:translate(-50%,12px);max-width:min(86vw,900px);padding:12px 22px;border-radius:14px;background:rgba(22,24,29,.92);color:#fff;font:600 20px/1.35 Inter,'Segoe UI',system-ui,sans-serif;text-align:center;opacity:0;transition:opacity .35s,transform .35s;pointer-events:none}
  #ov-cap.on{opacity:1;transform:translate(-50%,0)}
  .ov-m #ov-cap{font-size:16px;bottom:96px;max-width:88vw}
  #ov-card{position:fixed;inset:0;z-index:2147483647;background:linear-gradient(160deg,#f7f7f9,#eceffd);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;font-family:Inter,'Segoe UI',system-ui,sans-serif;color:#16181d;text-align:center;padding:40px;opacity:0;transition:opacity .45s;pointer-events:none}
  #ov-card.on{opacity:1}
  #ov-card .n{width:64px;height:64px;border-radius:18px;background:#3f56e8;color:#fff;font:700 30px/64px Inter,sans-serif}
  #ov-card h1{margin:0;font-size:44px;letter-spacing:-.02em;font-weight:700;max-width:900px}
  #ov-card p{margin:0;font-size:24px;line-height:1.45;color:#5d6270;max-width:760px;white-space:pre-line}
  .ov-m #ov-card h1{font-size:30px} .ov-m #ov-card p{font-size:18px}
  \`; document.head.append(css);
  const cur = document.createElement('div'); cur.id='ov-cur'; cur.innerHTML='<svg width="22" height="22" viewBox="0 0 22 22"><path d="M3 2l14 8-6 1.6L8.4 18z" fill="#fff" stroke="#16181d" stroke-width="1.5" stroke-linejoin="round"/></svg>'; document.body.append(cur);
  const cap = document.createElement('div'); cap.id='ov-cap'; document.body.append(cap);
  const card = document.createElement('div'); card.id='ov-card'; document.body.append(card);
  if (innerWidth < 600) document.documentElement.classList.add('ov-m');
  addEventListener('mousemove', e => { cur.style.left = e.clientX - 3 + 'px'; cur.style.top = e.clientY - 2 + 'px'; }, true);
  addEventListener('mousedown', e => { cur.classList.add('down'); const r = document.createElement('div'); r.className='ov-ripple'; r.style.left=e.clientX+'px'; r.style.top=e.clientY+'px'; document.body.append(r); setTimeout(()=>r.remove(),600); }, true);
  addEventListener('mouseup', () => cur.classList.remove('down'), true);
  window.__cap = t => { if (!t) { cap.classList.remove('on'); return; } cap.textContent = t; cap.classList.add('on'); };
  window.__card = (n, h, p) => { if (h == null) { card.classList.remove('on'); return; } card.innerHTML = (n ? '<div class="n">'+n+'</div>' : '') + '<h1>'+h+'</h1>' + (p ? '<p>'+p+'</p>' : ''); card.classList.add('on'); };
})();`;

export async function record(name, { mobile = false, outDir, run }) {
  const exe = ["/opt/pw-browsers/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell", "/opt/pw-browsers/chromium"].find(existsSync);
  const vp = mobile ? { width: 390, height: 844 } : { width: 1280, height: 800 };
  const tmp = path.join(outDir, `.tmp-${name}`); rmSync(tmp, { recursive: true, force: true }); mkdirSync(tmp, { recursive: true });
  const br = await chromium.launch(exe ? { executablePath: exe } : {});
  const ctx = await br.newContext({ viewport: vp, deviceScaleFactor: mobile ? 2 : 1, hasTouch: mobile, isMobile: mobile });
  if (!mobile) await ctx.addInitScript("try{localStorage.setItem('ob-desktop','1')}catch(e){}");
  await ctx.addInitScript(`document.addEventListener('DOMContentLoaded',()=>{${OVERLAY}})`);
  const page = await ctx.newPage();
  const errs = []; page.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); }); page.on("pageerror", (e) => errs.push(e.message));
  const frames = []; let stop = false; let t0 = Date.now(); let grab = Promise.resolve(); let started = false;
  const startGrab = () => { if (started) return; started = true; t0 = Date.now(); grab = (async () => { let n = 0; while (!stop) { const t = Date.now() - t0; try { const f = path.join(tmp, `f${String(n++).padStart(6, "0")}.jpg`); await page.screenshot({ path: f, type: "jpeg", quality: 88, timeout: 5000 }); frames.push([f, t]); } catch { await new Promise((r) => setTimeout(r, 40)); } } })(); };
  const wait = (ms) => page.waitForTimeout(ms);
  const ov = async () => { await page.evaluate(OVERLAY).catch(() => {}); };
  const api = {
    page, wait,
    async go(url, ms = 900) { await page.goto(BASE + url, { waitUntil: "networkidle" }); await ov(); startGrab(); await wait(ms); },
    async cap(t, ms = 2200) { await ov(); await page.evaluate((x) => window.__cap(x), t); await wait(ms); },
    async uncap() { await page.evaluate(() => window.__cap(null)); await wait(350); },
    async card(n, h, p, ms = 3200) { await ov(); await page.evaluate(([a, b, c]) => window.__card(a, b, c), [n, h, p]); await wait(ms); await page.evaluate(() => window.__card(null)); await wait(500); },
    async move(sel, opts = {}) { const el = page.locator(sel).first(); await el.waitFor({ state: 'visible', timeout: 8000 }).catch(() => { throw new Error('nicht sichtbar: ' + sel); }); { const bb0 = await el.boundingBox(); if (!bb0 || bb0.y < 0 || bb0.y + bb0.height > vp.height) await el.scrollIntoViewIfNeeded({ timeout: 8000 }); } const b = await el.boundingBox(); await page.mouse.move(b.x + b.width * (opts.fx ?? 0.5), b.y + b.height * (opts.fy ?? 0.5), { steps: 22 }); await wait(250); return b; },
    async click(sel, ms = 900) { await api.move(sel); await page.mouse.down(); await wait(70); await page.mouse.up(); await wait(ms); },
    async nav(sel, url, ms = 1200) { try { const el = page.locator(sel).first(); await el.waitFor({ state: 'visible', timeout: 2500 }); await api.click(sel, ms); await page.waitForLoadState('networkidle'); await ov(); } catch { await api.go(url, ms); } },
    async type(sel, text, ms = 500) { await api.click(sel, 200); await page.keyboard.type(text, { delay: 70 }); await wait(ms); },
    async key(k, ms = 900) { await page.keyboard.press(k); await wait(ms); },
    async scroll(sel, y, ms = 900) { await page.evaluate(([s, v]) => { (document.querySelector(s) || window).scrollBy ? (document.querySelector(s) || window).scrollBy({ top: v, behavior: "smooth" }) : 0; }, [sel, y]); await wait(ms); },
  };
  let runErr; try { await run(api); } catch (e) { runErr = e; console.error('FEHLER im Ablauf:', e.message.split('\n')[0]); } finally {
    stop = true; await grab; await ctx.close(); await br.close(); if (runErr) return;
    console.log('erste Bilder bei ms:', frames.slice(0,3).map(f=>f[1]).join(','), 'Bilder:', frames.length, 'Dauer', ((Date.now()-t0)/1000).toFixed(1), 'größte Lücke ms', Math.max(...frames.map((f,i)=>(frames[i+1]?.[1]??Date.now()-t0)-f[1])));
    const out = path.join(outDir, `${name}.mp4`);
    const list = path.join(tmp, "list.txt");
    const end = Date.now() - t0;
    writeFileSync(list, frames.map(([f, t], i) => `file '${f}'\nduration ${(((frames[i + 1]?.[1] ?? end) - t) / 1000).toFixed(3)}`).join("\n") + `\nfile '${frames.at(-1)[0]}'\n`);
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", list, "-vf", mobile ? "fps=25,scale=780:1688:flags=lanczos,format=yuv420p" : "fps=25,scale=-2:1080:flags=lanczos,pad=1920:1080:(ow-iw)/2:0:color=0xf7f7f9,format=yuv420p", "-c:v", "libx264", "-preset", "slow", "-crf", "23", "-movflags", "+faststart", out]);
    rmSync(tmp, { recursive: true, force: true });
    const dur = execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", out]).toString().trim();
    console.log(name, `${Number(dur).toFixed(1)} s`, errs.length ? `Konsolenfehler: ${errs.join(" | ")}` : "ohne Konsolenfehler");
  }
}
