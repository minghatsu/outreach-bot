// Wird vor allen Tests geladen: Tests nutzen eine temporäre Datenbank, nie data/.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "outreach-test-"));
