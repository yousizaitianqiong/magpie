// Run with Node's test runner and Playwright on the module path; see README.md.
// #11186, solaraever: the Artifacts page's native <dialog>s opened in the
// window's top-left corner, under the macOS window buttons on a Mac. The
// page's quick bar opens New from template, Import shared URL and Share
// server, and a row's menu opens Storage & data; all are .art-dialog, a
// modal <dialog> centred by the user agent's `margin: auto`. app.css's
// `* { margin: 0 }` reset takes that margin away, so the dialog sits at
// 0,0 unless .art-dialog gives it back. Each is opened and its box is
// measured against the window's middle. Both engines, every language, a
// window and a narrow one. No backend: the API is faked here.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { chromium, webkit } = require("playwright");

const assets = path.resolve(__dirname, "../assets");
const A = "a".repeat(26);
const now = Date.now();
const atGateway = (id, n) => `http://127.0.0.1:3425/a/${id}${n ? "@" + n : ""}/`;
const artifacts = [
  {
    id: A, title: "Quarterly report", created: new Date(now - 3 * 864e5).toISOString(), updated: new Date(now - 2 * 36e5).toISOString(), url: atGateway(A),
    dbDocs: 2, dbBytes: 1200, assetFiles: 1, assetBytes: 512, totalBytes: 1900,
    versions: [{ n: 1, at: new Date(now - 3 * 864e5).toISOString(), agent: "codex", agentName: "Codex", files: 1, size: 400, url: atGateway(A, 1) }],
  },
];
const types = [{ id: "report", name: "Report", description: "A one-page report of what happened" }];

const words = {
  en: { template: "New from template", importUrl: "Import shared URL", server: "Share server", storage: "Storage & data…" },
  zh: { template: "从模板新建", importUrl: "导入分享链接", server: "分享服务器", storage: "存储与数据…" },
  "zh-TW": { template: "從範本新增", importUrl: "匯入分享連結", server: "分享伺服器", storage: "儲存與資料…" },
  ja: { template: "テンプレートから作成", importUrl: "共有 URL を取り込む", server: "共有サーバー", storage: "ストレージとデータ…" },
  de: { template: "Neu aus Vorlage", importUrl: "Geteilte URL importieren", server: "Freigabe-Server", storage: "Speicher & Daten…" },
};

function serve(lang) {
  const body = { artifacts, agents: [], types, shareSite: "" };
  return async (route) => {
    const req = route.request(), url = new URL(req.url());
    const json = (data) => route.fulfill({ json: data });
    if (url.pathname === "/boot.js") return route.fulfill({ contentType: "text/javascript", body: `window.bootPrefs = ${JSON.stringify({ lang, theme: "light", web: false })};` });
    if (url.pathname === "/wails/runtime.js") return route.fulfill({ contentType: "text/javascript", body: "export const Window = {};" });
    if (url.pathname === "/api/state") return json({ agents: [{ id: "codex", name: "Codex", fields: [] }], profiles: [], settings: { lang, theme: "light" } });
    if (url.pathname === "/api/plugins") return json({ plugins: [] });
    if (url.pathname === "/api/artifacts") return json(body);
    // an empty library, so Library's head is drawn
    if (url.pathname === "/api/library") return json({ dir: "/Users/me/.magpie/library", backups: "/Users/me/.magpie/backups", home: "/Users/me", agents: [], instructions: { agents: [], sets: [] }, servers: [], foundServers: [], projects: [], foundSkills: [], skills: [], problems: [], hooks: [] });
    if (url.pathname === "/api/providers") return json({ providers: [], gateway: { running: true } });
    if (url.pathname.startsWith("/api/")) return json({});
    const file = path.join(assets, url.pathname === "/" ? "index.html" : url.pathname);
    const contentType = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png" }[path.extname(file)];
    const data = await fs.readFile(file).catch(() => null);
    await (data ? route.fulfill({ body: data, contentType }) : route.fulfill({ status: 404, body: "" }));
  };
}

// the dialog's box in the window, and the styles that place it
const box = (page) => page.evaluate(() => {
  const d = document.querySelector("dialog.art-dialog");
  const r = d.getBoundingClientRect(), c = getComputedStyle(d);
  return { x: r.x, y: r.y, w: r.width, h: r.height, vw: innerWidth, vh: innerHeight, margin: c.margin, position: c.position };
});

// A modal dialog is centred in the window: its middle is the window's
// middle, whichever way the reset moved it. The message keeps the box so a
// red names where it landed (#11186 left it at x=0, y=0).
function centred(b, at) {
  const dx = b.x + b.w / 2 - b.vw / 2, dy = b.y + b.h / 2 - b.vh / 2;
  assert.ok(Math.abs(dx) <= 1.5 && Math.abs(dy) <= 1.5,
    `${at}: the dialog is centred in the window, not at its top-left corner (middle off by ${dx}, ${dy}): ${JSON.stringify(b)}`);
  assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= b.vw && b.y + b.h <= b.vh, `${at}: the dialog is inside the window: ${JSON.stringify(b)}`);
}

// measure the dialog that is open, then close it with its own Cancel/Close
// button in .art-dacts (the template, prompt and storage dialogs all have one)
async function measureAndClose(page, at) {
  const dlg = page.locator("dialog.art-dialog");
  await dlg.waitFor();
  await page.waitForFunction(() => document.querySelector("dialog.art-dialog")?.open === true);
  // its laid-out box, once the dialog is drawn
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  const b = await box(page);
  centred(b, at);
  await dlg.locator(".art-dacts button").first().click();
  await dlg.waitFor({ state: "detached" });
  return b;
}

for (const engine of process.env.BROWSER ? [process.env.BROWSER] : ["chromium", "webkit"]) {
  for (const lang of Object.keys(words)) {
    const w = words[lang];
    test(`${engine} ${lang}: the Artifacts dialogs open centred in the window, not at its top-left corner`, async (t) => {
      const browser = await (engine === "webkit" ? webkit.launch() : chromium.launch({ channel: "chromium" }));
      t.after(() => browser.close());
      for (const [width, height] of [[1280, 800], [420, 800]]) {
        const where = `${width}x${height}`;
        const context = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce" });
        const page = await context.newPage();
        page.setDefaultTimeout(5000);
        page.setDefaultNavigationTimeout(60000);
        const errors = [];
        page.on("pageerror", (e) => errors.push(e.message));
        await page.route("**/*", serve(lang));
        await page.goto("http://magpie.test/?view=artifacts");
        const quick = page.locator("#view-artifacts #artQuick");
        await quick.waitFor();
        const qbtn = (text) => quick.locator(".art-qbtn", { hasText: text });

        const measured = {};
        await qbtn(w.template).click();
        measured.template = await measureAndClose(page, `${where}: New from template`);
        await qbtn(w.importUrl).click();
        measured.importUrl = await measureAndClose(page, `${where}: Import shared URL`);
        await qbtn(w.server).click();
        measured.server = await measureAndClose(page, `${where}: Share server`);

        // Storage & data is the same .art-dialog, opened from a row's menu
        const row = page.locator("#view-artifacts .art-row").first();
        await row.locator(".art-more").click();
        await page.locator(".row-menu .rm-item", { hasText: w.storage }).click();
        measured.storage = await measureAndClose(page, `${where}: Storage & data`);

        // each dialog is drawn at its own size, centred: the repeat of the
        // check above is what a dialog held by a stale margin loses
        assert.deepEqual(errors, [], `${where}: page errors`);
        for (const [name, b] of Object.entries(measured)) assert.ok(b.w > 100 && b.h > 20, `${where} ${name}: drawn at a real size: ${JSON.stringify(b)}`);
        await context.close();
      }
    });
  }
}
