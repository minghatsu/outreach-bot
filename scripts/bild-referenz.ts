// Erzeugt die Referenzbilder für den Bildvergleich neu (nur nach gewollter Design-Änderung): npm run bild-referenz
import { spawnSync } from "node:child_process";
const r = spawnSync(process.execPath, ["--import", "tsx", "--import", "./src/test-setup.ts", "--test", "src/visual.test.ts"], { stdio: "inherit", env: { ...process.env, BILD_REFERENZ: "1" } });
process.exit(r.status ?? 1);
