// Muss als erster Import in Tests stehen: ESM-Importe laufen vor dem restlichen Code,
// eine Zuweisung im Testfile selbst käme zu spät und die Tests schrieben in data/outreach.db.
process.env.DATA_DIR = ".test-data/ai";
