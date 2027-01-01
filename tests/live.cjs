// Giftfit live-mode tests T21 to T29 and R1 to R9, plus D1 to D3 (/demo with the visitor's own photo, tap by tap on
// both phones) and Q1 to Q6 (/demo's recorded gift).
// Every live server here talks to tests/fake-clothsy.cjs on 127.0.0.1. The real Clothsy AI is never called and no key is needed.
// Run after `npm run build`:  node tests/live.cjs [T21 R4 ...]
//   CDP_URL=http://127.0.0.1:<port>  attach to a running Chrome instead of starting one
//   PHOTO=<file.jpg>                 the selfie for D1 to D3 (default: a drawn person)
//   OUT=test-results/live            where pictures of the screens and results.json go
// Each test has its own fake, servers, databases and ports. At most 4 run at a time.
const { chromium } = require("playwright");
const { createClient } = require("@libsql/client");
const { spawn } = require("child_process");
const crypto = require("crypto");
const fs = require("fs"), net = require("net"), os = require("os"), path = require("path");
const sharp = require("sharp");
const { startFake } = require("./fake-clothsy.cjs");

const APP = path.resolve(__dirname, "..");
const OUT = path.resolve(process.env.OUT || path.join(APP, "test-results/live"));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "giftfit-live-"));
const SHORT = ["white-mandarin-shirt", "tan-overshirt", "grey-linen-henley"];
const WRAP = "burgundy-wrap-top";
const LABEL = "compositeWithTrainedAlgorithmicMedia"; // inside Clothsy's AI label
const ADDRESS = "203.0.113.7"; // a documentation address: nobody's
const SEC = 1000, MIN = 60 * SEC, DAY = 864e5;
const USED_UP = "Today's live try-ons are used up, so these are sample pictures.";
const DOWN = "The live try-on service is not available right now, so these are sample pictures.";
const SAMPLE = "Sample picture, not a real try-on";
const LIVE_CAPTION = "AI try-on - fit, colour and drape may differ";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
const utcDate = (t) => new Date(t).toISOString().slice(0, 10);
const noon = (t) => Date.parse(`${utcDate(t)}T12:00:00Z`); // the app's clock starts here, so no test runs over midnight
const freePort = () => new Promise((r) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: !!ok, detail: String(detail) });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail !== "" ? " :: " + detail : ""}`);
}

const drawn = (colour) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800"><rect width="600" height="800" fill="${colour}"/><circle cx="300" cy="170" r="80" fill="#6B6560"/><rect x="190" y="270" width="220" height="530" fill="#6B6560"/></svg>`)).jpeg({ quality: 92 }).toBuffer();
let photo; // the usual selfie
let browser;
const children = new Set(); // servers still running, stopped at the end whatever happens

/** One Giftfit server. `at`: the time its clock starts at. */
async function startApp(fake, env = {}, { at = noon(Date.now()), db = path.join(TMP, `${crypto.randomUUID()}.db`), young = false } = {}) {
  const fresh = !fs.existsSync(db);
  const port = await freePort(), log = [];
  let offset = Math.round(at - Date.now());
  const child = spawn("node", [path.join(APP, "node_modules/next/dist/bin/next"), "start", "-H", "127.0.0.1", "-p", String(port)], {
    cwd: APP,
    env: {
      ...process.env, NEXT_TELEMETRY_DISABLED: "1", CLOTHSY_MODE: "live", CLOTHSY_API_KEY: "fake_key_not_a_secret", CLOTHSY_BASE_URL: fake.base,
      GIFTFIT_TEST_HOOKS: "1", GIFTFIT_CLOCK_OFFSET_MS: String(offset), DATABASE_URL: `file:${db}`, MOCK_LATENCY_MS: "500", LIVE_VISITOR_HEADER: "x-test-visitor",
      LIVE_RESERVE: "0", LIVE_RESERVE_UNTIL: "", LIVE_DAILY_TRYONS: "50", LIVE_PER_VISITOR_TRYONS: "500", LIVE_STARTS_PER_MINUTE: "", LIVE_CREDIT_FLOOR: "", LIVE_BUDGET_FROM: "", LIVE_BUDGET_CREDITS: "", ...env,
    },
  });
  children.add(child);
  for (const s of [child.stdout, child.stderr]) s.on("data", (d) => log.push(String(d)));
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) {
    if (await fetch(url + "/api/log").catch(() => null)) break;
    if (i > 200) throw new Error(`server did not start: ${log.join("").slice(-300)}`);
    await sleep(100);
  }
  const call = async (method, p, body, visitor = ADDRESS) => {
    const form = body instanceof FormData;
    const r = await fetch(url + p, { method, body: form ? body : body && JSON.stringify(body), headers: { "x-test-visitor": visitor, ...(body && !form ? { "content-type": "application/json" } : {}) } });
    return { status: r.status, ...(await r.json().catch(() => ({}))) };
  };
  const app = {
    url, db, call,
    get offset() { return offset; },
    log: () => log.join(""),
    stop: () => new Promise((r) => { children.delete(child); child.on("exit", r); child.kill(); }),
    /** The server dies at once, like a restart of the host. */
    crash: () => new Promise((r) => { children.delete(child); child.on("exit", r); child.kill("SIGKILL"); }),
    /** Move the app's clock on by this much. */
    pass: (ms) => call("POST", "/api/test", { op: "clock", offsetMs: (offset += ms) }),
    gift: async (ids = SHORT, visitor) => {
      const g = await call("POST", "/api/gifts", { garmentIds: ids, recipientName: "Arjun", giverName: "Maya" }, visitor);
      return g.status === 201 ? { ...g, g: g.giverPath.slice(3), r: g.recipientPath.slice(3) } : g;
    },
    see: (tok, kind = "r", visitor) => call("GET", `/api/gifts/${kind}/${tok}`, null, visitor),
    yes: (tok, mode, visitor) => call("POST", `/api/gifts/r/${tok}/consent`, { consent: true, adult: true, mode }, visitor),
    selfie: (tok, visitor, bytes = photo) => { const f = new FormData(); f.append("photo", new Blob([bytes], { type: "image/jpeg" }), "me.jpg"); return call("POST", `/api/gifts/r/${tok}/fit`, f, visitor); },
    until: async (tok, states, ms = 30000) => { for (const end = Date.now() + ms; ; await sleep(500)) { const v = await app.see(tok); if (states.includes(v.state) || Date.now() > end) return v; } },
    /** Make a gift, say yes to its own text, send the selfie. */
    play: async (ids, visitor) => { const g = await app.gift(ids, visitor); await app.yes(g.r, g.mode, visitor); return { ...g, fit: await app.selfie(g.r, visitor) }; },
    /** play(), then wait for the end. */
    finish: async (ids, visitor) => { const g = await app.play(ids, visitor); return { ...g, end: await app.until(g.r, ["done", "rejected"]) }; },
    /** Everything in the database file, as text. */
    raw: () => ["", "-wal", "-journal"].map((s) => (fs.existsSync(db + s) ? fs.readFileSync(db + s).toString("latin1") : "")).join(""),
    sql: async (q) => { const c = createClient({ url: `file:${db}` }); try { await c.execute("PRAGMA busy_timeout=5000"); return (await c.execute(q)).rows; } finally { c.close(); } },
  };
  // Live starts nothing in the first two minutes of a new database (R10). The other tests begin after them.
  if (fresh && !young) await app.sql("UPDATE live_state SET at=at-120000 WHERE k='born'");
  return app;
}

/** A phone: one page with its own cookies, as wide as a phone. */
async function phone(app, p, width = 390) {
  const ctx = await browser.newContext({ viewport: { width, height: 844 }, reducedMotion: "reduce", extraHTTPHeaders: { "x-test-visitor": ADDRESS } });
  const page = await ctx.newPage();
  await page.goto(app.url + p, { waitUntil: "domcontentloaded" });
  return page;
}
const words = (page) => page.evaluate(() => document.body.innerText.replace(/\s+/g, " "));
const tid = (id) => `[data-testid="${id}"]`;
const upload = (where, bytes = photo) => where.locator(tid("upload")).setInputFiles({ name: "me.jpg", mimeType: "image/jpeg", buffer: bytes });
/** A picture of the screen at phone and at desktop width; also says whether the page is wider than the screen. */
async function shots(page, name) {
  const wide = [];
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate(() => Promise.all([...document.images].map((i) => i.decode().catch(() => {}))));
    await page.screenshot({ path: `${OUT}/${name}-${width}.png`, fullPage: true });
    if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) wide.push(width);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  check(`${name.split("-")[0].toUpperCase()} screen "${name.split("-").slice(1).join(" ")}" fits 390 px and 1280 px`, !wide.length, wide.length ? `wider than the screen at ${wide}` : "");
}
/** What is under and behind each result picture on the page. */
async function pictures(page, n = 3) {
  await page.waitForFunction((k) => document.querySelectorAll('[data-testid="result-img"]').length === k, n, { timeout: 30000 });
  return page.evaluate(() => [...document.querySelectorAll('[data-testid="result"]')].map((f) => ({ alt: f.querySelector("img").alt, caption: f.querySelector('[data-testid="caption"]').innerText, shown: f.querySelector('[data-testid="caption"]').getBoundingClientRect().height > 0 })));
}
const allSamples = (ps) => ps.length === 3 && ps.every((p) => p.shown && p.caption.startsWith(SAMPLE) && p.alt.startsWith("Sample picture:"));
const allLive = (ps) => ps.length === 3 && ps.every((p) => p.shown && p.caption.startsWith(LIVE_CAPTION) && p.alt.startsWith("AI-generated try-on preview"));
const at = (day, time = "12:00") => Date.parse(`${day}T${time}:00Z`);

const T = {
  async T21() {
    const fake = await startFake(), app = await startApp(fake);
    const g = await app.gift(), page = await phone(app, g.recipientPath);
    await page.waitForSelector(tid("retention"));
    await shots(page, "t21-live-consent");
    await page.click(tid("consent"));
    await page.waitForSelector(tid("upload"), { state: "attached" });
    await upload(page);
    const ps = await pictures(page);
    check("T21 live gift: 3 pictures, each with the visible AI caption and alt text", g.mode === "live" && allLive(ps), ps[0].caption);
    const giver = await phone(app, g.giverPath, 1280);
    check("T21 the same on the giver's page", allLive(await pictures(giver)));
    await shots(page, "t21-live-results");
    await shots(giver, "t21-live-giver");
    const said = (await words(page)) + (await words(giver));
    check("T21 no live page says sample", !/sample/i.test(said), (said.match(/.{30}sample.{30}/i) || [""])[0]);
    const served = [];
    for (const k of ["r", "g"]) for (const f of (await app.see(g[k], k)).fittings) {
      const r = await fetch(app.url + f.result.src);
      served.push({ b: Buffer.from(await r.arrayBuffer()), type: r.headers.get("content-type"), name: r.headers.get("content-disposition") });
    }
    check("T21 all 6 served pictures have the sha256 of the file Clothsy sent, AI label inside", served.length === 6 && served.every((s) => sha(s.b) === sha(fake.result) && s.b.includes(LABEL)), sha(served[0].b).slice(0, 16));
    check("T21 served as image/jpeg, saved as .jpg", served.every((s) => s.type === "image/jpeg" && /filename="giftfit-ai-try-on\.jpg"/.test(s.name)), served[0].name);
    for (const [format, ext] of [["png", "png"], ["webp", "webp"]]) {
      fake.set({ format });
      const { end } = await app.finish([SHORT[0]]);
      const r = await fetch(app.url + end.fittings[0].result?.src), b = Buffer.from(await r.arrayBuffer());
      check(`T21 a ${format} result: same bytes, right type and ending, whatever the header said`, sha(b) === sha(fake.files[format]) && r.headers.get("content-type") === `image/${format}` && r.headers.get("content-disposition").includes(`.${ext}"`), r.headers.get("content-disposition"));
    }
    fake.set({ format: "html" });
    const { end } = await app.finish([SHORT[0]]);
    check("T21 a file that is no picture is not shown or stored", end.state === "rejected" && end.rejectCode === "RESULT_DOWNLOAD_FAILED" && !app.raw().includes("Not a picture"), `${end.state} ${end.rejectCode}`);
    await app.stop(); await fake.close();
  },

  async T22() {
    const cases = [["credits 0", { credits: 0 }, USED_UP], ["a refused key (401)", { refuseKey: true }, DOWN], ["503 on every start", { down: 503 }, DOWN], ["502 on every start", { down: 502 }, DOWN]];
    await Promise.all(cases.map(async ([name, set, notice]) => {
      const fake = await startFake(set), app = await startApp(fake);
      let first = null;
      if (set.down) { // the account looks fine, so the first gift finds out
        first = await app.play();
        check(`T22 ${name}: the gift that meets it says so, and that no credit was used`, first.mode === "live" && first.fit.state === "rejected" && first.fit.liveFailed === "down" && first.fit.noCredit, `${first.fit.state} ${first.fit.liveFailed}`);
      }
      const posts = fake.posts.length, uploads = fake.uploads;
      const g = await app.finish(), page = await phone(app, g.recipientPath), giver = await phone(app, g.giverPath), home = await phone(app, "/");
      const both = [await pictures(page), await pictures(giver)];
      check(`T22 ${name}: a sample gift, every picture says sample on both phones`, g.mode === "mock" && both.every(allSamples), both[0][0]?.caption);
      const said = [await words(page), await words(giver), await words(home)];
      check(`T22 ${name}: both phones and the home page give the reason`, said.every((s) => s.includes(notice)), notice);
      check(`T22 ${name}: no page credits Clothsy AI with these pictures`, !said.some((s) => s.includes(LIVE_CAPTION) || s.includes("Try-on by Clothsy AI")));
      const inside = await Promise.all(g.end.fittings.map(async (f) => Buffer.from(await (await fetch(app.url + f.result.src)).arrayBuffer())));
      check(`T22 ${name}: nothing sent to Clothsy after live is off, no AI label in a sample`, fake.posts.length === posts && fake.uploads === uploads && !inside.some((b) => b.includes(LABEL)), `${posts} starts tried before, ${fake.posts.length - posts} after`);
      if (set.credits === 0) { await shots(home, "t22-home-used-up"); await shots(page, "t22-samples-used-up"); }
      await app.stop(); await fake.close();
    }));
  },

  async T23() {
    const fake = await startFake(), app = await startApp(fake);
    const g = await app.gift(), h = await app.gift();
    const page = await phone(app, g.recipientPath);
    await page.waitForSelector(tid("retention"));
    const before = await words(page);
    // The second phone keeps showing the live text it has: its polls are answered with the old answer until the tap.
    const old = await app.see(h.r);
    const late = await (await browser.newContext({ viewport: { width: 390, height: 844 }, extraHTTPHeaders: { "x-test-visitor": ADDRESS } })).newPage();
    let frozen = true;
    await late.route(`**/api/gifts/r/${h.r}`, (r) => (frozen ? r.fulfill({ json: old }) : r.continue()));
    await late.goto(app.url + h.recipientPath, { waitUntil: "domcontentloaded" });
    await late.waitForSelector(tid("retention"));
    fake.set({ refuseKey: true });
    await app.pass(61 * SEC); // the credits are asked again after a minute
    await page.waitForSelector(tid("mode-note"), { timeout: 15000 });
    const after = await words(page);
    check("T23 opened before the yes while live goes off: the live text becomes the sample text", before.includes("train its AI") && !after.includes("train its AI") && after.includes("your selfie is not sent to Clothsy AI") && after.includes(DOWN));
    await shots(page, "t23-sample-consent");
    frozen = false;
    const [answer] = await Promise.all([late.waitForResponse((r) => r.url().endsWith("/consent")), late.click(tid("consent"))]);
    await late.waitForSelector(tid("msg"));
    await late.waitForSelector(tid("mode-note"));
    const told = await words(late);
    check("T23 a yes to the old text gets 409, and the page then shows the new text", answer.status() === 409 && told.includes("Please read the new text first") && told.includes("your selfie is not sent to Clothsy AI"), answer.status());
    const no = await app.yes(h.r, "live"), sent = await app.selfie(h.r), now = await app.see(h.r);
    check("T23 no photo can be sent on that yes, and nothing reached Clothsy", no.status === 409 && no.code === "MODE_CHANGED" && sent.status === 403 && now.state === "created" && now.consentAt === null && fake.uploads === 0 && fake.posts.length === 0, `${no.status} ${sent.status} ${now.state}`);
    const bare = await app.call("POST", `/api/gifts/r/${h.r}/consent`, { consent: true, adult: true, mode: "mock" });
    check("T23 a yes to the sample text works", bare.status === 200 && bare.state === "consented" && bare.mode === "mock", bare.status);
    await app.stop();
    // The other way round: a yes that does not say which text, or says sample, never opens a live gift.
    const fake2 = await startFake(), app2 = await startApp(fake2), k = await app2.gift();
    const wrong = [await app2.yes(k.r, "mock"), await app2.yes(k.r, undefined)];
    check("T23 a yes to the sample text does not count for a live gift", k.mode === "live" && wrong.every((w) => w.status === 409) && (await app2.selfie(k.r)).status === 403 && fake2.uploads === 0, wrong.map((w) => w.status).join());
    await app2.stop(); await fake.close(); await fake2.close();
  },

  async T24() {
    const fake = await startFake({ down: 503 }), app = await startApp(fake);
    const red = await drawn("#9B1C1C"), green = await drawn("#2E6B3F");
    const [a, b] = [await app.gift(), await app.gift()]; // both made while live still looked fine
    const pages = await Promise.all([phone(app, a.recipientPath), phone(app, b.recipientPath)]);
    for (const p of pages) await p.click(tid("consent"));
    for (const p of pages) await p.waitForSelector(tid("upload"), { state: "attached" });
    await Promise.all(pages.map((p) => upload(p, red)));
    for (const p of pages) await p.waitForSelector(tid("live-failed"), { timeout: 15000 }); // also when the retries of both fill the start queue
    const told = await pages[0].locator(tid("live-failed")).innerText();
    check("T24 service fails after the selfie: the page says so, that the photo went to Clothsy AI, and no credit was used", told.includes("The live try-on did not work") && told.includes("You sent a photo to Clothsy AI") && told.includes("No credit was used.") && fake.starts.length === 0);
    await shots(pages[0], "t24-live-failed");
    const giver = await phone(app, a.giverPath);
    await giver.waitForSelector(tid("live-failed"));
    await shots(giver, "t24-live-failed-giver");
    await sleep(4500); // two polls
    check("T24 it never changes to samples by itself", (await app.see(a.r)).mode === "live" && (await pages[0].locator(tid("live-samples")).count()) === 1);

    fake.set({ refuseKey: true });
    await pages[0].click(tid("live-retry"));
    await pages[0].waitForSelector(tid("msg"));
    check("T24 Try again while it is still off says so and keeps both buttons", (await words(pages[0])).includes("It still does not work") && (await pages[0].locator(tid("live-samples")).count()) === 1);
    fake.set({ refuseKey: false, down: 0 });
    await pages[0].click(tid("live-retry"));
    await pages[0].waitForSelector(tid("upload"), { state: "attached" });
    const ups = fake.uploads;
    await sleep(2500);
    check("T24 Try again when it works asks for a new selfie, and sends nothing before that", fake.uploads === ups && fake.starts.length === 0);
    await app.pass(63 * SEC); // the refused calls filled this minute's start queue
    await upload(pages[0], green);
    check("T24 and then it finishes live", allLive(await pictures(pages[0])) && fake.starts.length === 3, `${fake.starts.length} starts`);

    const before = [fake.uploads, fake.posts.length];
    await pages[1].click(tid("live-samples"));
    await pages[1].waitForSelector(tid("consent"));
    const text = await words(pages[1]), v = await app.see(b.r);
    check("T24 See sample pictures instead: the consent page again, with the sample text and where the first photo went", v.state === "created" && v.mode === "mock" && v.consentAt === null && text.includes("your selfie is not sent to Clothsy AI") && text.includes("The photo you sent earlier went to Clothsy AI"));
    await shots(pages[1], "t24-samples-consent");
    check("T24 no photo is taken before the new yes", (await app.selfie(b.r)).status === 403);
    await pages[1].click(tid("consent"));
    await pages[1].waitForSelector(tid("upload"), { state: "attached" });
    await sleep(2500);
    const held = await app.call("POST", "/api/test", { op: "photos", kind: "r", token: b.r, marker: "none-such" });
    check("T24 after the yes it waits for a new selfie: the first one is not there and not used", (await app.see(b.r)).state === "consented" && held.fileFound && held.total === 0, `${held.total} photos held`);
    await upload(pages[1], green);
    const ps = await pictures(pages[1]);
    const pic = Buffer.from(await (await fetch(app.url + (await app.see(b.r)).fittings[0].result.src)).arrayBuffer());
    const px = await sharp(pic).removeAlpha().raw().toBuffer();
    let R = 0, B = 0; // background pixels of the first (red) and the second (green) selfie
    const near = (i, c) => c.every((v, k) => Math.abs(px[i + k] - v) < 25);
    for (let i = 0; i < px.length; i += 3) { if (near(i, [155, 28, 28])) R++; if (near(i, [46, 107, 63])) B++; }
    check("T24 then three samples made from the new selfie, nothing sent to Clothsy", allSamples(ps) && B > 10000 && R === 0 && fake.uploads === before[0] && fake.posts.length === before[1], `${B} pixels of the new photo, ${R} of the first`);
    await app.stop(); await fake.close();
  },

  async T25() {
    for (const [what, env] of [["day limit 3", { LIVE_DAILY_TRYONS: "3" }], ["visitor limit 3", { LIVE_PER_VISITOR_TRYONS: "3" }]]) {
      const fake = await startFake({ delayMs: 1500 }), app = await startApp(fake, env);
      const two = [await app.gift(), await app.gift()];
      for (const g of two) await app.yes(g.r, "live");
      const fits = await Promise.all(two.map((g) => app.selfie(g.r)));
      const lost = fits.filter((f) => f.liveFailed === "used_up" && !f.photoSent && f.noCredit);
      check(`T25 ${what}, two gifts of 3 at once: exactly 3 live starts, the other is told before its photo leaves`, two.every((g) => g.mode === "live") && fake.starts.length === 3 && lost.length === 1, `${fake.starts.length} starts`);
      const same = await app.gift(), other = await app.gift(SHORT, "198.51.100.9");
      const want = env.LIVE_PER_VISITOR_TRYONS ? "mock,live" : "mock,mock";
      check(`T25 ${what}: after that the same visitor gets samples, another visitor gets ${want.split(",")[1]}`, `${same.mode},${other.mode}` === want && same.modeNote === "used_up", `${same.mode},${other.mode}`);
      const rows = await app.sql("SELECT visitor FROM live_starts"), raw = app.raw();
      check(`T25 ${what}: the database holds a keyed hash, never the address or its plain hash`, rows.length === 3 && rows.every((r) => /^[0-9a-f]{64}$/.test(r.visitor)) && !raw.includes(ADDRESS) && !raw.includes(sha(ADDRESS)), `${rows.length} rows`);
      await app.pass(DAY + 60 * SEC);
      const next = await app.gift();
      const left = await app.sql("SELECT COUNT(*) AS n FROM live_starts WHERE visitor IS NOT NULL");
      check(`T25 ${what}: 24 hours later the hash is gone and live is open again`, Number(left[0].n) === 0 && next.mode === "live", `${left[0].n} hashes, ${next.mode}`);
      await app.stop(); await fake.close();
    }
  },

  async T26() {
    const fake = await startFake({ delayMs: 300, credits: 500, busy: 2 }), app = await startApp(fake);
    const gs = [];
    for (let i = 0; i < 5; i++) { const g = await app.gift(); await app.yes(g.r, "live"); gs.push(g); }
    // The app's clock jumps on, so each call is noted in the app's time, the one its limit goes by.
    const times = [], push = fake.posts.push.bind(fake.posts);
    fake.posts.push = (p) => { times.push(p.at + app.offset); return push(p); };
    await Promise.all(gs.map((g) => app.selfie(g.r)));
    for (let i = 0; i < 3; i++) { await Promise.all(gs.map((g) => app.see(g.r))); await sleep(2600); }
    const held = (await Promise.all(gs.map((g) => app.see(g.r)))).flatMap((v) => v.fittings).filter((f) => f.waiting).length;
    check("T26 15 pieces at once: 12 calls leave, the rest wait their turn", times.length === 12 && held >= 3, `${times.length} calls, ${held} waiting`);
    const gift = (await Promise.all(gs.map((g) => app.see(g.r)))).findIndex((v) => v.state === "fitting" && v.fittings.some((f) => f.waiting));
    const page = await phone(app, gs[gift].recipientPath);
    await page.waitForSelector(tid("fitlist"));
    check("T26 such a piece says it is waiting its turn", (await page.locator(tid("fitlist")).innerText()).includes("waiting its turn"));
    await shots(page, "t26-waiting-turn");
    await app.pass(40 * SEC);
    for (let i = 0; i < 2; i++) { await Promise.all(gs.map((g) => app.see(g.r))); await sleep(2600); }
    check("T26 40 seconds later still no 13th call", times.length === 12, `${times.length} calls`);
    await app.pass(62 * SEC);
    const end = await Promise.all(gs.map((g) => app.until(g.r, ["done", "rejected"])));
    const most = Math.max(...times.map((t) => times.filter((x) => x >= t && x < t + 60 * SEC).length));
    check("T26 never more than 12 calls in any 60 seconds", most === 12, `most ${most}, ${times.length} calls in all`);
    check("T26 all 15 pieces finish, each started once", end.every((v) => v.fittings.length === 3 && v.fittings.every((f) => f.result)) && fake.starts.length === 15 && times.length === 17, `${fake.starts.length} starts`);
    const bodies = {};
    for (const p of fake.posts) (bodies[p.key] ??= new Set()).add(p.body);
    check("T26 a repeated key always has the same body", Object.keys(bodies).length === 15 && Object.values(bodies).every((s) => s.size === 1));
    await app.stop(); await fake.close();
  },

  async T27() {
    const db = path.join(TMP, "old.db"), c = createClient({ url: `file:${db}`, timeout: 5000 });
    await c.executeMultiple(fs.readFileSync(path.join(__dirname, "old-db-6e85d12.sql"), "utf8"));
    const made = Number((await c.execute("SELECT MIN(created_at) AS t FROM gifts")).rows[0].t);
    const rows = (await c.execute("SELECT * FROM gifts")).rows;
    c.close();
    const fake = await startFake(), app = await startApp(fake, {}, { db, at: made + 3600 * SEC });
    const by = Object.fromEntries(rows.map((r) => [r.state, r])), v = {};
    for (const s of ["created", "consented", "done"]) v[s] = await app.see(by[s].recipient_token);
    check("T27 a database made by the app at 6e85d12 opens, and had no mode", !("mode" in rows[0]) && Object.values(v).every((x) => x.status === 200 && x.mode === "mock" && x.shortlist.length === 3), Object.values(v).map((x) => x.state).join());
    const page = await phone(app, `/r/${by.done.recipient_token}`), giver = await phone(app, `/g/${by.done.giver_token}`);
    check("T27 its finished gift still shows 3 samples and the pick on both phones", allSamples(await pictures(page)) && allSamples(await pictures(giver)) && v.done.pick === 1 && (await giver.locator(tid("picked-badge")).count()) === 1);
    check("T27 a yes from before, with no word of which text, is asked again", v.created.state === "created" && v.consented.state === "created" && v.consented.consentAt === null, v.consented.state);
    await app.yes(by.created.recipient_token, "mock"); await app.selfie(by.created.recipient_token);
    const end = await app.until(by.created.recipient_token, ["done", "rejected"]);
    check("T27 its open gift can still be played, as a sample", end.state === "done" && end.mode === "mock" && end.fittings.length === 3 && fake.posts.length === 0, end.state);
    await app.stop();
    const again = await startApp(fake, {}, { db, at: made + 7200 * SEC });
    check("T27 and it opens a second time", (await again.see(by.done.recipient_token)).state === "done" && (await again.gift()).mode === "live");
    await again.stop(); await fake.close();
  },

  async T28() {
    const fake = await startFake({ delayMs: 12000 }), app = await startApp(fake), g = await app.gift();
    await app.yes(g.r, "live");
    const page = await phone(app, g.recipientPath);
    await page.waitForSelector(tid("upload"), { state: "attached" });
    await upload(page);
    await page.waitForSelector(tid("progress"));
    const bar = async () => Number(await page.locator('[role="progressbar"]').getAttribute("aria-valuenow"));
    const steps = (await page.locator(".steps").innerText()).replace(/\s+/g, " ");
    check("T28 the wait names only what has happened", /Photo received/.test(steps) && /Fitting the pieces/.test(steps) && !/drape|label|ready/i.test(steps), steps);
    const early = await page.locator(tid("slow")).count();
    await app.pass(35 * SEC);
    await page.waitForSelector(tid("slow"), { timeout: 8000 });
    const at35 = [await page.locator(tid("slow")).innerText(), await page.locator(tid("secs")).innerText(), await bar()];
    check("T28 not before 30 s; at 35 s: taking longer than usual", early === 0 && at35[0] === "This is taking longer than usual.", at35.join(" | "));
    await shots(page, "t28-slow-35s");
    await app.pass(30 * SEC);
    await page.waitForFunction(() => /leave it open/.test(document.querySelector('[data-testid="slow"]')?.textContent ?? ""), null, { timeout: 8000 });
    const at65 = [await page.locator(tid("secs")).innerText(), await bar()];
    check("T28 at 65 s: the page keeps checking and can be left open; the bar is not full", parseInt(at65[0]) >= 65 && at35[2] < 100 && at65[1] < 100, at65.join(" | "));
    await shots(page, "t28-slow-65s");
    check("T28 and then the pictures come", allLive(await pictures(page)));
    await app.stop(); await fake.close();
  },

  async T29() {
    const fake = await startFake({ fail: "overshirt" }), app = await startApp(fake), g = await app.finish();
    const page = await phone(app, g.recipientPath), giver = await phone(app, g.giverPath);
    const shown = [await pictures(page, 2), await pictures(giver, 2)], missed = await page.locator(tid("missed")).allInnerTexts();
    check("T29 one of three fails: two shown on both phones, the third is named", shown.every((s) => s.length === 2) && missed.length === 1 && missed[0].startsWith("The tan overshirt with chest pockets could not be tried on"), missed[0]);
    const said = [await words(page), await words(giver)];
    check("T29 it was started, so nobody is told that no credit was used", fake.starts.length === 3 && !said.some((s) => /no credit/i.test(s)) && said[1].includes("could not be tried on"));
    await shots(page, "t29-one-missing");
    fake.set({ rejectPhoto: true, fail: "" });
    const h = await app.play(), retake = await phone(app, h.recipientPath);
    await retake.waitForSelector(tid("retake"));
    check("T29 a refused photo never started: asked for another, and no credit is true here", h.fit.state === "rejected" && !h.fit.liveFailed && (await retake.locator(tid("retake")).innerText()).includes("No credit was used.") && fake.starts.length === 3);
    await app.stop(); await fake.close();
  },

  async R1() {
    const fake = await startFake({ credits: 130, delayMs: 200 }), day = "2027-01-05";
    const env = { LIVE_RESERVE: "", LIVE_DAILY_TRYONS: "", LIVE_BUDGET_FROM: day, LIVE_BUDGET_CREDITS: "130", LIVE_STARTS_PER_MINUTE: "100" };
    const modes = [];
    // Three servers one after the other, each with an empty database, as after a restart on free hosting.
    for (const lists of [[3, 3], [3, 3, 1], [1, 3]]) {
      const app = await startApp(fake, env, { at: at(day) });
      for (const n of lists) modes.push(`${n}:${(await app.finish(SHORT.slice(0, n))).mode}`);
      if (modes.length === 2) check("R1 no warning in the log when the budget is set", !app.log().includes("LIVE_BUDGET_FROM"));
      await app.stop();
    }
    check("R1 database lost twice in a day: exactly the day's 10 are started", fake.starts.length === 10 && fake.state.credits === 120, `${modes.join(" ")}, ${fake.state.credits} of 130 left`);
    const next = await startApp(fake, env, { at: at("2027-01-06") });
    for (const n of [3, 3, 3, 1, 1]) await next.finish(SHORT.slice(0, n));
    check("R1 the next day 10 more, not one over", fake.starts.length === 20 && fake.state.credits === 110, `${fake.starts.length} starts, ${fake.state.credits} left`);
    await next.stop();
    const bare = await startApp(fake, { LIVE_RESERVE: "" }, { at: at(day) });
    await bare.gift();
    check("R1 budget missing: one clear warning in the log", bare.log().split("LIVE_BUDGET_FROM or LIVE_BUDGET_CREDITS is missing").length === 2);
    await bare.stop(); await fake.close();
  },

  async R2() {
    const fake = await startFake({ credits: 100, delayMs: 200 }), env = { LIVE_RESERVE: "", LIVE_DAILY_TRYONS: "", LIVE_STARTS_PER_MINUTE: "100" };
    const app = await startApp(fake, env, { at: at("2027-01-21", "23:50") }), early = await app.finish([SHORT[0]]);
    check("R2 100 credits at 23:50 on 21 January: samples, no start", early.mode === "mock" && early.modeNote === "used_up" && fake.posts.length === 0, `${early.mode} ${early.modeNote}`);
    await app.pass(20 * 60 * SEC);
    for (const n of [3, 3, 3, 1, 1]) await app.finish(SHORT.slice(0, n));
    check("R2 at 00:10 on 22 January live starts again, 10 that day", fake.starts.length === 10 && fake.state.credits === 90, `${fake.starts.length} starts, ${fake.state.credits} left`);
    await app.stop();
    const again = await startApp(fake, env, { at: at("2027-01-22", "15:00") });
    check("R2 still 10 after a restart with an empty database", (await again.finish([SHORT[0]])).mode === "mock" && fake.starts.length === 10);
    await again.pass(DAY);
    for (const n of [3, 3, 3, 1, 1]) await again.finish(SHORT.slice(0, n));
    check("R2 10 more on 23 January", fake.starts.length === 20 && fake.state.credits === 80, `${fake.starts.length} starts, ${fake.state.credits} left`);
    await again.stop(); await fake.close();
  },

  async R3b() {
    const fake = await startFake({ accountBlips: 2 }), app = await startApp(fake), g = await app.gift();
    check("R3b two failed credit answers in a row: the new gift is still live", g.mode === "live" && fake.state.accountBlips === 0, `${g.mode} ${g.modeNote ?? ""}`);
    await app.pass(61 * SEC);
    fake.set({ accountBlips: 1 });
    await app.yes(g.r, "live");
    check("R3b one failed answer at the yes: the gift stays live", fake.state.accountBlips === 0);
    await app.pass(61 * SEC);
    fake.set({ noAccount: true });
    const off = await app.gift();
    fake.set({ noAccount: false });
    await app.pass(16 * SEC);
    const on = await app.gift();
    check("R3b after a longer failure, new gifts are live again 16 seconds after it ends", off.mode === "mock" && off.modeNote === "down" && on.mode === "live", `${off.mode}, ${on.mode}`);
    await app.pass(61 * SEC);
    fake.set({ accountMs: 20000 });
    const took = async () => { const t = Date.now(); await (await fetch(app.url + "/", { headers: { "x-test-visitor": ADDRESS } })).text(); return Date.now() - t; };
    const first = await took(), second = await took();
    check("R3b Clothsy does not answer at all: the home page waits 6 seconds at most, and the next visitor not at all", first > 3000 && first < 6000 && second < 1000, `${first} ms, ${second} ms`);
    await app.stop(); await fake.close();
  },

  async R3() {
    const fake = await startFake({ noAccount: true }), app = await startApp(fake), g = await app.finish();
    check("R3 credits cannot be read: labelled samples with the reason, no start", g.mode === "mock" && g.modeNote === "down" && g.end.state === "done" && g.end.fittings.every((f) => f.result?.alt.startsWith("Sample picture:")) && fake.posts.length === 0 && fake.uploads === 0, `${g.mode} ${g.modeNote}`);
    await app.stop();
    fake.set({ noAccount: false });
    const app2 = await startApp(fake), h = await app2.gift();
    await app2.yes(h.r, "live");
    fake.set({ noAccount: true });
    await app2.pass(61 * SEC);
    const f = await app2.selfie(h.r);
    check("R3 not readable between the yes and the selfie: the photo stays here, no start", f.state === "rejected" && f.liveFailed === "down" && !f.photoSent && f.noCredit && fake.uploads === 0 && fake.posts.length === 0, `${f.state} ${f.liveFailed}`);
    await app2.stop(); await fake.close();
  },

  async R4() {
    const fake = await startFake({ credits: 104, delayMs: 1500 }), app = await startApp(fake, { LIVE_RESERVE: "" }, { at: at("2027-01-10") });
    await app.pass(16 * MIN); // no longer a new database (R9)
    const two = [await app.gift(), await app.gift()];
    for (const g of two) await app.yes(g.r, "live");
    const fits = await Promise.all(two.map((g) => app.selfie(g.r)));
    const third = await app.gift([SHORT[0], SHORT[1]]); // while the first is still running and not charged yet
    await Promise.all(two.map((g) => app.until(g.r, ["done", "rejected"])));
    check("R4 two gifts of 3 at once with 4 free: 3 starts, the line of 100 holds", two.every((g) => g.mode === "live") && fits.filter((f) => f.liveFailed === "used_up").length === 1 && fake.starts.length === 3 && fake.state.credits === 101, `${fake.starts.length} starts, ${fake.state.credits} left`);
    check("R4 running try-ons count as used before they are charged", third.mode === "mock" && third.modeNote === "used_up", third.mode);
    await app.pass(61 * SEC);
    const last = await app.finish([SHORT[0]]), over = await app.finish([SHORT[0]]);
    check("R4 the last one above the line is given out, the next is not", last.mode === "live" && over.mode === "mock" && fake.state.credits === 100, `${last.mode},${over.mode}, ${fake.state.credits} left`);
    await app.stop(); await fake.close();
  },

  async R5() {
    const fake = await startFake({ credits: 102 }), app = await startApp(fake, { LIVE_RESERVE: "" }, { at: at("2027-01-10") });
    await app.pass(16 * MIN); // no longer a new database (R9)
    const g = await app.finish(), page = await phone(app, g.recipientPath);
    check("R5 a shortlist of 3 with 2 left: all three are samples, with the reason", g.mode === "mock" && allSamples(await pictures(page)) && (await words(page)).includes(USED_UP) && fake.posts.length === 0);
    const two = await app.finish(SHORT.slice(0, 2));
    check("R5 a shortlist of 2 is still live, both pieces", two.mode === "live" && two.end.fittings.filter((f) => f.result).length === 2 && fake.starts.length === 2 && fake.state.credits === 100, two.mode);
    await app.stop(); await fake.close();
  },

  async R6() {
    const fake = await startFake(), app = await startApp(fake), sample = await startApp(fake, { CLOTHSY_MODE: "mock" });
    const offers = async (a) => { const p = await phone(a, "/"); return p.locator("[data-garment]").evaluateAll((els) => els.map((e) => e.dataset.garment)); };
    const [live, mock] = [await offers(app), await offers(sample)];
    check("R6 the wrap top is not offered in live mode and is in sample mode", live.length === 5 && !live.includes(WRAP) && mock.length === 6 && mock.includes(WRAP), `${live.length} live, ${mock.length} sample`);
    const direct = [await app.gift([WRAP]), await app.gift([SHORT[0], WRAP])];
    check("R6 a direct request for it in live mode is refused", direct.every((d) => d.status === 400 && d.code === "GARMENT_NOT_LIVE") && fake.posts.length === 0, direct.map((d) => d.code).join());
    const s = await sample.finish([WRAP]);
    check("R6 in sample mode it gets its picture", s.end.state === "done" && s.end.mode === "mock", s.end.state);
    await app.stop(); await sample.stop(); await fake.close();
  },

  // Three starts reach Clothsy but their answers do not reach us. Whatever comes next, credits may have been used.
  async R7() {
    const claims = (v) => v.noCredit || v.fittings.some((f) => f.noCredit);
    const places = async (app) => Number((await app.sql("SELECT COUNT(*) n FROM live_starts"))[0].n);
    await Promise.all(["402", "decline", "erase"].map(async (then) => {
      const fake = await startFake({ silent: "hang", delayMs: 60000 }), app = await startApp(fake), g = await app.gift();
      await app.yes(g.r, "live");
      app.selfie(g.r).catch(() => {});
      for (let i = 0; i < 100 && fake.starts.length < 3; i++) await sleep(100);
      await app.crash();
      fake.set({ silent: "", broke: then === "402" });
      const app2 = await startApp(fake, {}, { db: app.db, at: Date.now() + app.offset + 16 * SEC });
      if (then !== "402") await app2.call("POST", `/api/gifts/r/${g.r}/${then}`, {});
      const v = await app2.until(g.r, ["rejected", "declined", "expired"]), giver = await app2.see(g.g, "g");
      check(`R7 server killed while 3 starts are on their way, then ${then}: no claim that no credit was used, the places stay taken`, fake.starts.length === 3 && v.state === { 402: "rejected", decline: "declined", erase: "expired" }[then] && !claims(v) && !claims(giver) && (await places(app2)) === 3, `${fake.starts.length} starts, ${v.state}, ${await places(app2)} places`);
      await app2.stop(); await fake.close();
    }));
    const fake = await startFake({ silent: "cut", delayMs: 60000 }), app = await startApp(fake), g = await app.play();
    await app.call("POST", `/api/gifts/r/${g.r}/decline`, {});
    const v = await app.see(g.r);
    check("R7 answers lost on the way back, then decline: the same", fake.starts.length === 3 && v.state === "declined" && !claims(v) && (await places(app)) === 3, `${fake.starts.length} starts, ${v.state}`);
    fake.set({ silent: "" });
    const h = await app.gift();
    await app.yes(h.r, "live");
    await app.call("POST", `/api/gifts/r/${h.r}/decline`, {});
    check("R7 declined before any photo: it does say so", (await app.see(h.r)).noCredit === true);
    await app.stop(); await fake.close();
  },

  async R8() {
    for (const kind of ["live", "mock"]) {
      const fake = await startFake({ uploadMs: kind === "live" ? 5000 : 0 }), env = { CLOTHSY_MODE: kind }, app = await startApp(fake, env), g = await app.gift();
      await app.yes(g.r, kind);
      if (kind === "live") { app.selfie(g.r).catch(() => {}); await sleep(1500); await app.crash(); }
      else { // the stand-in takes the photo at once, so the same state is written by hand
        await app.crash();
        await app.sql("UPDATE gifts SET state='fitting', attempt=1, version=version+1, fit_started_at=" + Math.round(Date.now() + app.offset));
      }
      fake.set({ uploadMs: 0 });
      const app2 = await startApp(fake, env, { db: app.db, at: Date.now() + app.offset + MIN });
      const early = await app2.see(g.r);
      await app2.pass(3 * MIN);
      const v = await app2.until(g.r, ["rejected"], 10000);
      check(`R8 server killed during the upload (${kind}): after 3 minutes the page asks for the photo again, nothing was started`, early.state === "fitting" && v.state === "rejected" && v.rejectCode === "UPLOAD_LOST" && v.noCredit && fake.posts.length === 0, `${early.state}, ${v.state} ${v.rejectCode}`);
      await app2.selfie(g.r);
      const end = await app2.until(g.r, ["done", "rejected"]);
      check(`R8 the photo sent again (${kind}): three pictures`, end.state === "done" && end.fittings.filter((f) => f.result).length === 3 && fake.starts.length === (kind === "live" ? 3 : 0), end.state);
      await app2.stop(); await fake.close();
    }
  },

  async R10() {
    const limits = { LIVE_RESERVE: "100", LIVE_DAILY_TRYONS: "10", LIVE_PER_VISITOR_TRYONS: "12" }, young = { young: true };
    const day = { ...limits, LIVE_BUDGET_FROM: utcDate(Date.now()), LIVE_BUDGET_CREDITS: "200" };
    const fake = await startFake({ credits: 200, delayMs: 15000 }), app = await startApp(fake, day);
    for (let i = 0; i < 3; i++) await app.play(SHORT, `v${i}`);
    await app.crash();
    const before = [fake.starts.length, fake.uploads], app2 = await startApp(fake, day, young), g = await app2.gift(SHORT, "v4"); // an empty disk, 9 try-ons still running
    await app2.yes(g.r, "live", "v4");
    const f = await app2.selfie(g.r, "v4"), s = await app2.see(g.r);
    check("R10 empty disk while 9 try-ons run: the photo is not sent on, nothing starts, the yes stays", before[0] === 9 && g.mode === "live" && f.status === 409 && f.code === "JUST_STARTED" && f.waitMs > 0 && f.waitMs <= 120000 && s.state === "consented" && !s.photoSent && fake.uploads === before[1] && fake.starts.length === 9, `${f.status} ${f.code}, ${fake.starts.length} starts`);
    await sleep(Math.max(0, fake.posts.at(-1).at + 15500 - Date.now()));
    await app2.pass(2 * MIN);
    const late = await app2.selfie(g.r, "v4"), one = await app2.finish([SHORT[0]], "v5"), more = await app2.finish([SHORT[0]], "v6");
    check("R10 two minutes later the credits are read anew: 10 starts that day, not one over", late.liveFailed === "used_up" && one.mode === "live" && more.mode === "mock" && fake.starts.length === 10 && fake.state.credits === 190, `${late.liveFailed}, ${one.mode}, ${more.mode}, ${fake.starts.length} starts, ${fake.state.credits} left`);
    await app2.stop(); await fake.close();

    const few = await startFake({ credits: 113, delayMs: 60000 });
    for (let i = 0; i < 5; i++) {
      const a = await startApp(few, limits, young);
      await a.play(SHORT, `w${i}`);
      await a.crash();
    }
    check("R10 five empty disks in a row within one try-on's time, 113 credits: the 100 held back stay whole", 113 - few.starts.length >= 100, `${few.starts.length} starts`);
    await few.close();

    // The page: the photo waits on the phone and goes by itself; "no thanks" still works and drops it.
    const shop = await startFake(), live = await startApp(shop, {}, young), two = [await live.gift(), await live.gift()], pages = [];
    for (const x of two) { await live.yes(x.r, "live"); pages.push(await phone(live, x.recipientPath)); }
    await live.pass(110 * SEC - (Date.now() + live.offset - Number((await live.sql("SELECT at FROM live_state WHERE k='born'"))[0].at)));
    for (const p of pages) await upload(p);
    const said = await Promise.all(pages.map((p) => p.locator(tid("held")).innerText({ timeout: 6000 }).catch(() => "")));
    await shots(pages[0], "r10-held");
    await pages[1].getByRole("button", { name: "Changed my mind, no thanks" }).click();
    await pages[1].locator(tid("declined")).waitFor();
    const quiet = shop.uploads === 0;
    await pages[0].locator(tid("result")).nth(2).waitFor({ timeout: 40000 });
    check("R10 on the phone: it says the photo waits, then sends it by itself; a no during the wait sends nothing", said.every((t) => /waits on this phone.*about \d+ s/.test(t)) && quiet && shop.starts.length === 3 && (await live.see(two[1].r)).state === "declined", `${said[0]} ${shop.starts.length} starts`);
    await live.stop(); await shop.close();
  },

  async R11() {
    const fake = await startFake(), app = await startApp(fake, { LIVE_PER_VISITOR_TRYONS: "3" }), heavy = ADDRESS, other = "198.51.100.9";
    const unread = await app.gift(SHORT, other), agreed = await app.gift(SHORT, other);
    await app.yes(agreed.r, "live", other);
    await app.finish(SHORT, heavy); // this visitor's own limit is used up now
    const seen = [await app.see(unread.r, "r", heavy), await app.see(agreed.r, "r", heavy)];
    check("R11 a visitor over their limit opens somebody else's link: the gift stays live, before and after the yes", seen[0].mode === "live" && seen[0].state === "created" && seen[1].state === "consented", seen.map((v) => `${v.mode} ${v.state}`).join());
    const late = await app.yes(unread.r, "live", heavy);
    check("R11 their own yes still meets their limit", late.code === "MODE_CHANGED" && fake.starts.length === 3, late.code);
    await app.stop(); await fake.close();
  },

  async R9() {
    const fake = await startFake({ credits: 104, delayMs: 20000 }), env = { LIVE_RESERVE: "", LIVE_DAILY_TRYONS: "" }, app = await startApp(fake, env, { at: at("2027-01-10") });
    await app.pass(16 * MIN);
    const g = await app.play();
    await app.crash();
    const app2 = await startApp(fake, env, { at: at("2027-01-10", "12:17") }), h = await app2.play(); // an empty disk
    check("R9 restart with an empty disk, 3 try-ons still running, 104 credits: no more starts, labelled samples", g.mode === "live" && h.mode === "mock" && h.modeNote === "used_up" && fake.starts.length === 3, `${g.mode}, ${h.mode}, ${fake.starts.length} starts`);
    await app2.pass(16 * MIN);
    check("R9 fifteen minutes later the last ones above the line are given out again", (await app2.gift()).mode === "live");
    await app2.stop();
    fake.set({ credits: 130 });
    const app3 = await startApp(fake, env, { at: at("2027-01-10") });
    check("R9 a new database well above the line: live at once", (await app3.gift()).mode === "live");
    await app3.stop();
    fake.set({ credits: 60 });
    const app4 = await startApp(fake, env, { at: at("2027-01-27") });
    check("R9 a new database during judging, the reserve given out: live at once", (await app4.gift()).mode === "live");
    await app4.stop(); await fake.close();
  },
};

// /demo, "Use my own photo instead": play both phones.
async function demo(id, { set, env, prepare, live, notice, samples }) {
  const fake = await startFake(set), app = await startApp(fake, env);
  await prepare?.(app);
  const before = fake.posts.length;
  const selfie = process.env.PHOTO ? fs.readFileSync(process.env.PHOTO) : photo;
  const page = await phone(app, "/demo", 1280);
  if (notice) await shots(page, `${id.toLowerCase()}-demo-start`);
  await page.setViewportSize({ width: 1280, height: 844 });
  await page.click(tid("demo-own"));
  const arjun = page.frameLocator('iframe[title^="Arjun"]'), maya = page.frameLocator('iframe[title^="Maya"]');
  await arjun.locator(tid("consent")).click();
  await arjun.locator(tid("upload")).waitFor({ state: "attached" });
  await upload(arjun, selfie);
  const caps = [];
  for (const f of [arjun, maya]) {
    await f.locator(tid("result")).nth(2).waitFor({ timeout: 30000 });
    caps.push(await f.locator(tid("caption")).allInnerTexts());
  }
  const want = live ? LIVE_CAPTION : SAMPLE;
  check(`${id} /demo: three ${live ? "live" : "sample"} pictures on both phones, each with its caption`, caps.every((c) => c.length === 3 && c.every((t) => t.startsWith(want))) && fake.posts.length - before === (live ? 3 : 0), caps[0][0]);
  const notes = await Promise.all([arjun, maya].map((f) => f.locator(tid("mode-note")).allInnerTexts()));
  check(`${id} /demo: ${notice ? "both phones say why" : samples ? "the top of the page says samples" : "no sample notice"}`, (!samples || /samples made by our stand-in/.test(await page.locator(tid("sample-notice")).innerText())) && notes.every((n) => (notice ? n.length === 1 && n[0] === notice : n.length === 0)), notes.flat()[0] ?? "");
  await arjun.locator(tid("pick-1")).click();
  await maya.locator(tid("picked-badge")).waitFor({ timeout: 15000 });
  check(`${id} /demo: Arjun's pick arrives on Maya's phone`, (await maya.locator(tid("pick-status")).innerText()) === "Arjun's pick");
  const all = await allWords(page);
  check(`${id} /demo with my own photo: no word about a recording`, !/recorded|replay/i.test(all), (all.match(/.{30}(recorded|replay).{20}/i) || [""])[0]);
  await shots(page, `${id.toLowerCase()}-demo-end`);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("tab", { name: "Maya's phone" }).click();
  await page.screenshot({ path: `${OUT}/${id.toLowerCase()}-demo-maya-390.png`, fullPage: true });
  await app.stop(); await fake.close();
}
T.D1 = () => demo("D1", { live: true });
T.D2 = () => demo("D2", { set: { credits: 0 }, notice: USED_UP });
T.D3 = async () => demo("D3", { env: { LIVE_DAILY_TRYONS: "3" }, notice: USED_UP, prepare: async (app) => { await app.finish(); } });

// Q1 to Q6: the recorded gift of /demo (mode "recorded"). It replays the files in public/recorded and asks Clothsy AI nothing.
const REC = path.join(APP, "public/recorded");
const listing = () => JSON.parse(fs.readFileSync(path.join(REC, "recorded.json"), "utf8"));
const REC_CAPTION = "Real Clothsy AI try-on, recorded 1 January 2027. Fit, colour and drape may differ.";
const DEMO_ASK = { garmentIds: SHORT, recipientName: "Arjun", giverName: "Maya", mode: "recorded" };
const WRONG_WORDS = /\blive\b|sample|stand-in/i; // no screen of a recorded gift may say these
const allRecorded = (caps) => caps.length === 3 && caps.every((c) => c.startsWith(REC_CAPTION));
const recorded = async (app, ask = DEMO_ASK) => { const g = await app.call("POST", "/api/gifts", ask); return g.status === 201 ? { ...g, g: g.giverPath.slice(3), r: g.recipientPath.slice(3) } : g; };
const send = (app, tok) => app.call("POST", `/api/gifts/r/${tok}/fit`);
/** A recorded gift played to its end over the API. */
const replayed = async (app) => { const g = await recorded(app); await app.yes(g.r, "recorded"); await send(app, g.r); await app.pass(17 * SEC); return { ...g, end: await app.see(g.r) }; };
const servedFiles = (app, v) => Promise.all((v.fittings ?? []).map(async (f) => (f.result ? sha(Buffer.from(await (await fetch(app.url + f.result.src)).arrayBuffer())) : "none")));
const shippedFiles = () => listing().pieces.map((p) => sha(fs.readFileSync(path.join(REC, p.file))));
/** All words on the screen: the page and, on /demo, both phones in it. */
const allWords = async (page) => (await Promise.all(page.frames().map((f) => f.evaluate(() => { const b = document.body.cloneNode(true); b.querySelectorAll("script, style").forEach((x) => x.remove()); return b.textContent.replace(/\s+/g, " "); }).catch(() => "")))).join(" ");

async function recordedDemo(id, app, width, { motion = "reduce" } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 844 }, reducedMotion: motion, extraHTTPHeaders: { "x-test-visitor": ADDRESS } });
  const page = await ctx.newPage(), said = [];
  const wide = width >= 900, name = `${id.toLowerCase()}-recorded`;
  const tab = async (who) => { if (!wide) await page.getByRole("tab", { name: `${who}'s phone` }).click(); };
  const snap = async (step, seen) => {
    if (seen) await seen.scrollIntoViewIfNeeded();
    await page.waitForTimeout(motion === "reduce" ? 150 : 1200);
    said.push(await allWords(page));
    await page.screenshot({ path: `${OUT}/${name}-${step}-${width}.png` });
  };
  await page.goto(app.url + "/demo", { waitUntil: "load" });
  const notice = await page.locator(tid("sample-notice")).innerText();
  await page.screenshot({ path: `${OUT}/${name}-1-start-${width}.png`, fullPage: true });
  check(`${id} ${width} px: the notice at the top says it replays, sends nothing and uses no credit`, /replays one gift with real Clothsy AI try-ons/.test(notice) && /Nothing is sent to Clothsy AI and no credit is used/.test(notice) && !WRONG_WORDS.test(notice), notice);
  await page.click(tid("demo-start"));
  const arjun = page.frameLocator('iframe[title^="Arjun"]'), maya = page.frameLocator('iframe[title^="Maya"]');
  await arjun.locator(tid("consent")).waitFor();
  await snap("2-consent", arjun.locator(tid("consent")));
  await arjun.locator(tid("consent")).click();
  await arjun.locator(tid("chosen-selfie")).waitFor();
  await snap("3-selfie", arjun.locator(tid("send-selfie")));
  const label = await arjun.locator(tid("chosen-selfie")).innerText(), inputs = await arjun.locator("input").count();
  const selfie = await (await fetch(new URL(await arjun.locator(`${tid("chosen-selfie")} img`).getAttribute("src"), app.url))).arrayBuffer();
  check(`${id} ${width} px: Arjun's selfie is shown, labelled "AI-generated person", with no way to add a photo`, label.trim() === "AI-generated person" && inputs === 0 && sha(Buffer.from(selfie)) === listing().person.sha256, `${label}, ${inputs} inputs`);
  const t0 = Date.now();
  await arjun.locator(tid("send-selfie")).click();
  await arjun.locator(tid("measured")).nth(1).waitFor({ timeout: 15000 });
  const two = Date.now() - t0, lines = await arjun.locator(tid("measured")).allInnerTexts();
  await snap("4-wait", arjun.locator(tid("fitlist")));
  check(`${id} ${width} px: overshirt (6.4 s) and shirt (9.2 s) are ready after their own time, the henley is not yet`, two >= 8700 && two < 12000 && JSON.stringify(lines) === JSON.stringify([9.2, 6.4].map((s) => `Recorded on 1 January 2027: ${s} s`)), `${two} ms, ${lines}`);
  await arjun.locator(tid("result")).nth(2).waitFor({ timeout: 20000 });
  const three = Date.now() - t0;
  check(`${id} ${width} px: all three try-ons are on Arjun's phone within 16 s of sending, and not before 12 s`, three >= 11500 && three <= 16000, `${three} ms`);
  await snap("5-results", arjun.locator(tid("result")).first());
  await tab("Maya");
  await maya.locator(tid("result")).nth(2).waitFor({ timeout: 15000 });
  await snap("6-maya-results", maya.locator(tid("result")).first());
  const caps = [await arjun.locator(tid("caption")).allTextContents(), await maya.locator(tid("caption")).allTextContents()];
  check(`${id} ${width} px: the three recorded captions are on both phones`, caps.every(allRecorded), caps[0][0]);
  const shas = [];
  for (const f of [arjun, maya]) for (const src of await f.locator(tid("result-img")).evaluateAll((els) => els.map((e) => e.currentSrc || e.src))) shas.push(sha(Buffer.from(await (await fetch(src)).arrayBuffer())));
  const want = shippedFiles();
  check(`${id} ${width} px: all 6 pictures are byte for byte the shipped files`, JSON.stringify(shas) === JSON.stringify([...want, ...want]) && JSON.stringify(want) === JSON.stringify(listing().pieces.map((p) => p.sha256)), `${shas.length} pictures`);
  await tab("Arjun");
  await arjun.locator(tid("pick-1")).click();
  await snap("7-picked", arjun.locator(tid("pick-1")));
  // On a phone a button leads to Maya's screen; with both screens side by side it is not there.
  const lead = page.locator(tid("see-maya"));
  if (wide) await page.waitForTimeout(500); else await lead.waitFor({ timeout: 5000 });
  const led = wide ? !(await lead.isVisible()) : await lead.evaluate((e) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; });
  if (!wide) { // it goes when the pick is taken back, and returns with a new pick
    await arjun.locator(tid("pick-none")).click();
    await lead.waitFor({ state: "detached", timeout: 5000 });
    await arjun.locator(tid("pick-1")).click();
    await lead.click();
  }
  await maya.locator(tid("picked-badge")).waitFor({ timeout: 15000 });
  await snap("8-maya-pick", maya.locator(tid("picked-badge")));
  check(`${id} ${width} px: the pick arrives on Maya's phone${wide ? "" : ", one tap on the button that appears after it"}`, led && (await maya.locator(tid("pick-status")).innerText()) === "Arjun's pick");
  const bad = said.map((s) => s.match(/.{0,40}(\blive\b|sample|stand-in).{0,20}/i)?.[0]).filter(Boolean);
  check(`${id} ${width} px: no screen says live, sample or stand-in`, said.length === 7 && !bad.length, bad[0] ?? `${said.length} screens read`);
  const over = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth) || await arjun.locator("html").evaluate((h) => h.scrollWidth > h.clientWidth);
  check(`${id} ${width} px: nothing is wider than the screen`, !over);
  return { page, arjun, maya };
}

Object.assign(T, {
  async Q1() {
    const fake = await startFake(), app = await startApp(fake);
    const small = await recordedDemo("Q1", app, 390);
    // Results deleted after the pick: nothing is left to see on Maya's phone, so the button to it goes too.
    small.page.on("dialog", (x) => x.accept());
    await small.page.getByRole("tab", { name: "Arjun's phone" }).click();
    await small.arjun.locator(tid("pick-none")).click(); // the button went when it was used: a new pick brings it back
    await small.arjun.locator(tid("pick-1")).click();
    await small.page.locator(tid("see-maya")).waitFor({ timeout: 5000 });
    await small.arjun.locator(tid("erase")).click();
    await small.arjun.locator(tid("expired")).waitFor({ timeout: 15000 });
    const went = await small.page.locator(tid("see-maya")).waitFor({ state: "detached", timeout: 8000 }).then(() => true, () => false);
    await small.page.screenshot({ path: `${OUT}/q1-recorded-deleted-in-demo-390.png` });
    check("Q1 390 px: after Arjun deletes the results the button to Maya's phone is gone", went);
    const { page } = await recordedDemo("Q1", app, 1280, { motion: "no-preference" });
    const log = page.locator('a[href^="/log"]'), tok = new URL(await log.getAttribute("href"), app.url).searchParams.get("token");
    const sheet = await phone(app, `/log?token=${tok}`);
    await sheet.waitForSelector(tid("log"));
    await shots(sheet, "q1-recorded-9-log");
    const text = await words(sheet), rows = (await app.call("GET", `/api/log?token=${tok}`)).rows;
    check("Q1 the log page says its rows are a replay, and no row looks like a request", /These rows are a replay, not requests/.test(text) && !WRONG_WORDS.test(text) && rows.length === 3 && rows.every((r) => r.mode === "recorded" && r.method === "REPLAY" && r.status === null && r.idempotency_key === null && /^recorded 2027-01-01T/.test(r.note)), JSON.stringify(rows.map((r) => [r.method, r.path, r.ms])));
    const g = await replayed(app);
    for (const [who, p] of [["arjun", g.recipientPath], ["maya", g.giverPath]]) { const one = await phone(app, p); await pictures(one); await shots(one, `q1-recorded-whole-${who}`); }
    await app.stop(); await fake.close();
  },

  async H1() {
    const fake = await startFake();
    for (const [name, env] of [["live", {}], ["live, none left today", { LIVE_DAILY_TRYONS: "0" }]]) {
      const app = await startApp(fake, env), calls = fake.starts.length;
      for (const width of [390, 768, 1440]) {
        const page = await (await browser.newContext({ viewport: { width, height: 844 } })).newPage();
        await page.goto(app.url + "/", { waitUntil: "load" });
        const fig = page.locator(tid("home-result")), text = await fig.innerText(), box = await fig.boundingBox(), sub = await page.locator(".hero-sub").boundingBox();
        const srcs = await fig.locator("img").evaluateAll((els) => els.map((e) => (e.naturalWidth ? new URL(e.src).pathname : "broken")));
        const same = sha(Buffer.from(await (await fetch(app.url + srcs[1])).arrayBuffer())) === listing().pieces.find((p) => p.garment === "tan-overshirt").sha256;
        check(`H1 ${name}, ${width} px: the home page shows the garment, then the recorded try-on as Clothsy sent it, with the pick marked`, srcs.join() === "/garments/tan-overshirt.jpg,/recorded/tan-overshirt.jpg" && same && /Arjun's pick/.test(text), srcs.join());
        check(`H1 ${name}, ${width} px: it says who made it, when, and that the person is AI-generated; never live or sample`, /Real Clothsy AI try-on, recorded 1 January 2027\. Arjun is an AI-generated person\. Fit, colour and drape may differ/.test(text) && !/\blive\b|sample|stand-in/i.test(text));
        check(`H1 ${name}, ${width} px: it stands ${width < 760 ? "under" : "beside"} the text, and nothing is wider than the screen`, (width < 760 ? box.y > sub.y + sub.height : box.x >= sub.x + sub.width && box.y < sub.y) && await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await page.screenshot({ path: `${OUT}/h1-home-${name.replace(/\W+/g, "-")}-${width}.png`, fullPage: true });
        await page.context().close();
      }
      check(`H1 ${name}: opening the home page starts no try-on`, fake.starts.length === calls);
      await app.stop();
    }
    const app = await startApp(fake, { CLOTHSY_MODE: "mock" }), page = await phone(app, "/");
    check("H1 sample mode: the picture is not there, because no page may credit Clothsy AI", (await page.locator(tid("home-result")).count()) === 0 && !/Clothsy AI try-on/.test(await page.locator("main").innerText()));
    await app.stop();
    await fake.close();
  },

  async H2() {
    const fake = await startFake(), app = await startApp(fake, { CLOTHSY_MODE: "mock" });
    // Our code comes 3 s after the page, as on a slow line or a host that has just woken up.
    const late = async (p) => {
      const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage(), errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.route(/_next\/static\/.*\.js/, async (r) => { await sleep(3 * SEC); await r.continue().catch(() => {}); });
      await page.goto(app.url + p, { waitUntil: "commit" });
      return { page, errors };
    };
    const gifts = async () => Number((await app.sql("SELECT count(*) n FROM gifts"))[0].n);
    const demo = await late("/demo");
    for (let i = 0; i < 3; i++) await demo.page.click(tid("demo-start"));
    check("H2 /demo: a tap before the page is ready shows on the button", (await demo.page.locator(`${tid("demo-start")}[data-early]`).count()) === 1);
    await demo.page.locator("iframe").first().waitFor({ state: "attached", timeout: 20 * SEC });
    await sleep(SEC);
    check("H2 /demo: it then starts the demo by itself, once for three taps", (await gifts()) === 1 && !demo.errors.length, demo.errors.join());
    const { page, errors } = await late("/");
    for (const g of SHORT.slice(0, 2)) await page.click(`[data-garment="${g}"]`);
    await page.fill("#rn", "Arjun");
    await page.fill("#gn", "Maya");
    await page.click(tid("make-link"));
    await page.waitForURL(/\/g\//, { timeout: 20 * SEC });
    await page.waitForSelector(tid("recipient-link"));
    const [made] = await app.sql("SELECT * FROM gifts ORDER BY rowid DESC LIMIT 1"), got = [made.recipient_name, made.giver_name, ...JSON.parse(made.shortlist)].join();
    check("H2 home page: two pieces, both names and the button, all before it is ready, make one right gift", (await gifts()) === 2 && got === ["Arjun", "Maya", ...SHORT.slice(0, 2)].join() && !errors.length, got + errors.join());
    const undo = await late("/");
    for (const g of [SHORT[0], SHORT[1], SHORT[0]]) await undo.page.click(`[data-garment="${g}"]`);
    await undo.page.waitForFunction(() => !window.giftfitEarly, null, { timeout: 20 * SEC });
    await sleep(300);
    const pressed = await undo.page.locator('[data-garment][aria-pressed="true"]').evaluateAll((els) => els.map((e) => e.dataset.garment));
    check("H2 home page: a garment tapped twice before the page is ready stays out", pressed.join() === SHORT[1], pressed.join());
    const half = await late("/");
    await half.page.fill("#rn", "Arjun");
    await half.page.waitForFunction(() => !window.giftfitEarly, null, { timeout: 20 * SEC });
    await sleep(300);
    await half.page.click(`[data-garment="${SHORT[0]}"]`);
    check("H2 home page: a name typed early is still there, and later taps work as always", (await half.page.inputValue("#rn")) === "Arjun" && /^1 of 3/.test(await half.page.locator(tid("counter")).innerText()));
    await app.stop();
    await fake.close();
  },

  async Q2() {
    for (const [name, env] of [["live mode on", {}], ["live mode on, no try-ons left for today", { LIVE_DAILY_TRYONS: "0" }], ["live mode off", { CLOTHSY_MODE: "mock" }]]) {
      const fake = await startFake(), app = await startApp(fake, env);
      const counts = async () => JSON.stringify([await app.sql("SELECT * FROM live_starts"), await app.sql("SELECT * FROM live_posts"), await app.sql("SELECT * FROM live_state"), await app.sql("SELECT count(*) n FROM mock_jobs")]);
      const before = await counts(), calls = fake.calls;
      const start = await phone(app, "/demo");
      const g = await recorded(app);
      const a = await phone(app, g.recipientPath), m = await phone(app, g.giverPath);
      await a.click(tid("consent"));
      await a.click(tid("send-selfie"));
      await a.waitForSelector(tid("progress"));
      await app.pass(17 * SEC);
      const shown = [await pictures(a), await pictures(m)];
      await a.click(tid("pick-0"));
      await m.waitForSelector(tid("picked-badge"));
      const l = await phone(app, `/log?token=${g.g}`);
      await l.waitForSelector(tid("log"));
      const foots = await Promise.all([start, a, m, l].map((p) => p.locator(tid("footer-mode")).innerText()));
      await app.call("POST", `/api/gifts/r/${g.r}/erase`);
      check(`Q2 ${name}: a whole recorded gift, its four pages and its delete make 0 calls to Clothsy`, g.mode === "recorded" && shown.every((s) => allRecorded(s.map((x) => x.caption))) && fake.calls === calls && calls === 0, `${fake.calls - calls} calls`);
      check(`Q2 ${name}: day count, start list, credits and stand-in jobs are unchanged`, (await counts()) === before && fake.state.credits === 100, before);
      check(`Q2 ${name}: the footer of all four pages is the recorded one`, foots.every((f) => f.startsWith("Recorded demo: real try-ons made by Clothsy AI on 1 January 2027")), foots[0]);
      if (!Object.keys(env).length) { await phone(app, "/"); check(`Q2 ${name}: the spy works: the home page does ask for the credits`, fake.calls > calls, `${fake.calls} call`); }
      const forged = await (await fetch(app.url + "/", { headers: { "x-giftfit-page": "/demo" } })).text();
      check(`Q2 ${name}: a page name sent by a visitor does not turn the home page footer into the recorded one`, forged.includes("footer-mode") && !/footer-mode[^>]*>\s*Recorded demo/.test(forged));
      await app.stop(); await fake.close();
    }
    // Recorded gifts take nothing from the limits of a normal gift.
    const fake = await startFake(), app = await startApp(fake, { LIVE_DAILY_TRYONS: "3", LIVE_PER_VISITOR_TRYONS: "3" });
    const ends = [];
    for (let i = 0; i < 4; i++) ends.push((await replayed(app)).end.state);
    const own = await app.finish();
    check("Q2 after four recorded gifts a visitor still has the whole limit of 3", ends.every((s) => s === "done") && own.mode === "live" && own.end.state === "done" && fake.starts.length === 3, `${ends}; ${own.mode} ${own.end.state}`);
    await app.stop(); await fake.close();
  },

  async Q3() {
    const fake = await startFake(), app = await startApp(fake);
    const g = await recorded(app), early = await send(app, g.r), wrong = await app.yes(g.r, "live");
    check("Q3 no replay without a yes, and only a yes to the recorded text counts", early.status === 403 && wrong.status === 409 && (await app.see(g.r)).state === "created", `${early.status} ${wrong.status}`);
    const yes = await app.yes(g.r, "recorded"), sent = await app.selfie(g.r);
    const json = await app.call("POST", `/api/gifts/r/${g.r}/fit`, { photo: "abc" });
    const raw = await fetch(`${app.url}/api/gifts/r/${g.r}/fit`, { method: "POST", body: photo, headers: { "content-type": "image/jpeg" } });
    const now = await app.see(g.r);
    check("Q3 a photo posted to a recorded gift is refused, in any form, and nothing starts", yes.state === "consented" && sent.status === 400 && sent.code === "NO_PHOTO_HERE" && json.status === 400 && raw.status === 400 && now.state === "consented" && now.photoSent === false && fake.calls === 0, `${sent.status} ${json.status} ${raw.status} ${now.state}`);
    check("Q3 no photo bytes are in the database", !app.raw().includes(photo.subarray(200, 260).toString("latin1")) && (await app.sql("SELECT count(*) n FROM fittings WHERE gift_id IN (SELECT id FROM gifts WHERE mode='recorded')"))[0].n === 0);
    const asks = { "other garments": { garmentIds: [WRAP] }, "two of the three": { garmentIds: SHORT.slice(0, 2) }, "another order": { garmentIds: [...SHORT].reverse() }, "another name": { recipientName: "Sam" }, "another giver": { giverName: "Sam" }, "no garments": { garmentIds: undefined } };
    const got = [];
    for (const [what, change] of Object.entries(asks)) got.push([what, (await recorded(app, { ...DEMO_ASK, ...change })).status]);
    check("Q3 asking for a recorded gift with anything but the demo's own is refused", got.every(([, s]) => s === 400), got.map((x) => x.join(" ")).join(", "));
    const normal = [];
    for (const mode of [undefined, "live", "mock", "RECORDED", ["recorded"], { recorded: true }]) normal.push((await recorded(app, { ...DEMO_ASK, mode })).mode);
    check("Q3 a normal gift never becomes recorded, whatever else it asks for", normal.every((m) => m === "live"), normal.join(" "));
    fake.set({ down: 503 });
    const failed = await app.play(), samples = await app.gift();
    check("Q3 a failed live gift never falls back to the recording, nor does the next gift", failed.fit.state === "rejected" && failed.fit.mode === "live" && samples.mode === "mock", `${failed.fit.state} ${failed.fit.mode}, then ${samples.mode}`);
    await app.stop(); await fake.close();
  },

  async Q4() {
    await demo("Q4", { live: true });
    await demo("Q4", { env: { CLOTHSY_MODE: "mock" }, notice: null, samples: true });
  },

  async Q5() {
    const fake = await startFake(), app = await startApp(fake);
    // Decline
    const d = await recorded(app), dp = await phone(app, d.recipientPath), dm = await phone(app, d.giverPath);
    await dp.click(tid("decline"));
    await dp.waitForSelector(tid("declined"));
    await dm.waitForFunction(() => /no thanks|declined|said no|not to/i.test(document.body.innerText), null, { timeout: 15000 }).catch(() => {});
    const no = await send(app, d.r);
    check("Q5 decline works and closes the gift on both phones", (await app.see(d.g, "g")).state === "declined" && no.status >= 400 && (await dm.locator(tid("result")).count()) === 0, no.status);
    await shots(dp, "q5-recorded-declined");
    // Erase
    const e = await replayed(app), src = e.end.fittings?.[0]?.result?.src;
    const ep = await phone(app, e.recipientPath), em = await phone(app, e.giverPath);
    await pictures(ep); await pictures(em);
    ep.on("dialog", (x) => x.accept());
    await ep.click(tid("erase"));
    await ep.waitForSelector(tid("expired"));
    await em.waitForSelector(tid("expired"), { timeout: 15000 });
    const gone = await fetch(app.url + src), still = await fetch(`${app.url}/recorded/${listing().pieces[0].file}`), texts = [await words(ep), await words(em)];
    check("Q5 delete removes the gift on both phones; its picture link is dead", !gone.ok && (await app.see(e.r)).erased === true && (await ep.locator(tid("result")).count()) + (await em.locator(tid("result")).count()) === 0, gone.status);
    check("Q5 both phones say the recorded pictures stay, and they do", still.ok && texts.every((t) => /This demo gift was deleted/.test(t) && /The recorded pictures are part of the demo and stay in it/.test(t) && !/results were deleted|pictures (were|are) deleted/i.test(t)), still.status);
    await shots(ep, "q5-recorded-deleted"); await shots(em, "q5-recorded-deleted-maya");
    // Reload in the middle of the wait, two tabs, and a server that dies meanwhile
    const r = await recorded(app), one = await phone(app, r.recipientPath), two = await phone(app, r.recipientPath);
    await one.click(tid("consent"));
    await Promise.all([one, two].map((p) => p.waitForSelector(tid("send-selfie"))));
    await Promise.all([one, two].map((p) => p.click(tid("send-selfie"))));
    await Promise.all([one, two].map((p) => p.waitForSelector(tid("progress"))));
    await one.locator(tid("measured")).nth(1).waitFor({ timeout: 15000 });
    await one.reload();
    await one.waitForSelector(tid("progress"));
    const kept = await one.locator(tid("measured")).count();
    const both = [await pictures(one), await pictures(two)];
    const tries = await app.sql(`SELECT attempt FROM fittings WHERE gift_id=(SELECT id FROM gifts WHERE recipient_token='${r.r}')`), rows = (await app.call("GET", `/api/log?token=${r.r}`)).rows;
    check("Q5 a reload in the middle of the wait goes on where it was", kept === 2 && allRecorded(both[0].map((x) => x.caption)), `${kept} pieces still ready`);
    check("Q5 two tabs that both send make one replay, seen in both", both.every((b) => allRecorded(b.map((x) => x.caption))) && tries.length === 3 && tries.every((t) => t.attempt === 1) && rows.length === 3, `${tries.length} pieces, ${rows.length} log rows`);
    await one.click(tid("pick-2"));
    await app.until(r.r, ["never"], 1500);
    check("Q5 a pick after all that reaches Maya", (await app.see(r.g, "g")).pick === 2);
    // Expiry, and a restart of the server in the middle of the wait
    const c = await recorded(app); await app.yes(c.r, "recorded"); await send(app, c.r);
    await app.crash();
    const again = await startApp(fake, {}, { db: app.db, at: Date.now() + app.offset + 17 * SEC }), back = await again.see(c.r);
    check("Q5 a server restart in the middle of the wait loses nothing", back.state === "done" && JSON.stringify(await servedFiles(again, back)) === JSON.stringify(shippedFiles()), back.state);
    await again.pass(25 * 60 * MIN);
    const old = await again.see(c.r), oldPic = await fetch(again.url + back.fittings[0].result.src);
    check("Q5 the gift still expires after 24 hours", old.state === "expired" && !oldPic.ok && fake.calls === 0, `${old.state} ${oldPic.status}`);
    await again.stop(); await fake.close();
  },

  async Q6() {
    const fake = await startFake(), app = await startApp(fake);
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 844 }, reducedMotion: "reduce", extraHTTPHeaders: { "x-test-visitor": ADDRESS } });
    const page = await ctx.newPage(), moving = [];
    const still = async () => { for (const f of page.frames()) moving.push(await f.evaluate(() => document.getAnimations().filter((a) => a.playState === "running" && a.effect.getComputedTiming().duration > 20).length)); };
    /** Tab until this control has the focus, see that the focus shows, press Enter. */
    const press = async (id) => {
      for (let i = 0; i < 60; i++) {
        for (const f of page.frames()) {
          const ring = await f.evaluate((want) => { const a = document.activeElement; if (!document.hasFocus() || a?.dataset?.testid !== want) return null; const s = getComputedStyle(a); return s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0; }, id);
          if (ring !== null) { await page.keyboard.press("Enter"); return ring; }
        }
        await page.keyboard.press("Tab");
      }
      throw new Error(`${id} cannot be reached with the Tab key`);
    };
    await page.goto(app.url + "/demo", { waitUntil: "load" });
    const arjun = page.frameLocator('iframe[title^="Arjun"]'), maya = page.frameLocator('iframe[title^="Maya"]'), rings = [];
    rings.push(await press("demo-start"));
    await arjun.locator(tid("consent")).waitFor(); await still();
    rings.push(await press("consent"));
    await arjun.locator(tid("send-selfie")).waitFor(); await still();
    rings.push(await press("send-selfie"));
    await arjun.locator(tid("progress")).waitFor(); await still();
    await app.pass(17 * SEC);
    await arjun.locator(tid("result")).nth(2).waitFor({ timeout: 15000 }); await still();
    const seen = await arjun.locator(tid("result-img")).evaluateAll((els) => els.map((e) => getComputedStyle(e).opacity));
    rings.push(await press("pick-1"));
    await maya.locator(tid("picked-badge")).waitFor({ timeout: 15000 });
    check("Q6 the whole recorded demo works with Tab and Enter alone, and the focus always shows", rings.length === 4 && rings.every(Boolean), rings.join(" "));
    check("Q6 with reduced motion nothing moves, and the pictures are there at once", moving.every((n) => n === 0) && seen.every((o) => o === "1"), `${moving.join("")} running, opacity ${seen}`);
    await app.stop(); await fake.close();
  },
});

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const asked = process.argv.slice(2), unknown = asked.filter((a) => !T[a]);
  if (unknown.length) throw new Error(`no such test: ${unknown}`);
  photo = await drawn("#FAF6F1");
  browser = process.env.CDP_URL ? await chromium.connectOverCDP(process.env.CDP_URL) : await chromium.launch();
  const first = ["R1", "R2", "T24", "T22"]; // the long ones
  const todo = (asked.length ? asked : Object.keys(T)).sort((a, b) => first.includes(b) - first.includes(a));
  const t0 = Date.now();
  await Promise.all([1, 2, 3, 4].map(async () => {
    for (let id; (id = todo.shift()); ) {
      const t = Date.now();
      await T[id]().catch((e) => check(`${id} ran to its end`, false, String(e.stack || e).slice(0, 600)));
      console.log(`     ${id} took ${Math.round((Date.now() - t) / 1000)} s`);
    }
  }));
  for (const c of children) c.kill();
  await browser.close();
  fs.rmSync(TMP, { recursive: true, force: true });
  fs.writeFileSync(`${OUT}/results.json`, JSON.stringify(results, null, 1));
  const bad = results.filter((r) => !r.ok);
  console.log(`${results.length - bad.length}/${results.length} checks pass in ${Math.round((Date.now() - t0) / 1000)} s`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); for (const c of children) c.kill(); process.exit(1); });
