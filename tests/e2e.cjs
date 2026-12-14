// Giftfit end-to-end tests T1, T2a-d, T3 against a running server (mock adapter).
// Run: URL=http://host:port ADMIN=<LOG_ADMIN_TOKEN> node tests/e2e.cjs   (CDP_URL=http://... to attach to a running Chrome)
// Needs the server started with GIFTFIT_TEST_HOOKS=1, CLOTHSY_MODE=mock and LOG_ADMIN_TOKEN=<same as ADMIN>.
// Covers T1 (3-garment shortlist, two phones), T2a-f, T3, T9. T8 is a build grep (see README).
const { chromium } = require("playwright");
const fs = require("fs");
const sharp = require("sharp");
const ADMIN = process.env.ADMIN || "";
const SHORT = ["printed-tunic", "white-mandarin-shirt", "burgundy-wrap-top"];

const URL = (process.env.URL || "http://127.0.0.1:3000").replace(/\/$/, "");
const OUT = process.env.OUT || "test-results";
fs.mkdirSync(OUT, { recursive: true });
const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " :: " + detail : ""}`);
}

// Synthetic test person (drawn shapes, not a real person), generated at run time, never committed.
async function makeFixture(page) {
  const dataUrl = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 600; c.height = 800;
    const x = c.getContext("2d");
    x.fillStyle = "#FAF6F1"; x.fillRect(0, 0, 600, 800);
    x.fillStyle = "#6B6560"; x.beginPath(); x.arc(300, 170, 80, 0, Math.PI * 2); x.fill();
    x.fillRect(190, 270, 220, 360); x.fillRect(140, 280, 50, 260); x.fillRect(410, 280, 50, 260);
    x.fillRect(205, 630, 80, 170); x.fillRect(315, 630, 80, 170);
    return c.toDataURL("image/jpeg", 0.9);
  });
  return Buffer.from(dataUrl.split(",")[1], "base64");
}

async function hook(req, body) {
  const r = await req.post(`${URL}/api/test`, { data: body });
  return r.json();
}
async function newGift(req, name = "Priya", garmentIds = ["printed-tunic"]) {
  const r = await req.post(`${URL}/api/gifts`, { data: { garmentIds, recipientName: name, giverName: "Tharun" } });
  const j = await r.json();
  return { g: j.giverPath.split("/").pop(), r: j.recipientPath.split("/").pop(), ...j };
}
async function waitState(req, kind, tok, states, ms = 90000) {
  const t0 = Date.now();
  for (;;) {
    const j = await (await req.get(`${URL}/api/gifts/${kind}/${tok}`)).json();
    if (states.includes(j.state)) return j;
    if (Date.now() - t0 > ms) return j;
    await new Promise((r) => setTimeout(r, 1500));
  }
}
async function uploadPhoto(page, fixture) {
  await page.locator('[data-testid="upload"]').setInputFiles({ name: "me.jpg", mimeType: "image/jpeg", buffer: fixture });
}

(async () => {
  const browser = process.env.CDP_URL ? await chromium.connectOverCDP(process.env.CDP_URL) : await chromium.launch();
  const giverCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const phone2Ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const req = giverCtx.request;
  const giver = await giverCtx.newPage();
  await giver.goto(URL + "/", { waitUntil: "domcontentloaded" });
  const fixture = await makeFixture(giver);
  await hook(req, { op: "faults", faults: [] });

  
const creates = (info) => info.log.filter((l) => l.method === "POST" && l.path === "/tryons");
const downloads = (info) => info.log.filter((l) => l.method === "GET" && l.path === "/result-download");
async function scopedLog(req, tok) {
  const r = await req.get(`${URL}/api/log?token=${tok}`);
  return { status: r.status(), text: await r.text() };
}

  // ---------- T1 thin path: 3-garment shortlist on two phones ----------
  try {
    const t0 = Date.now();
    await giver.fill("#rn", "Priya");
    await giver.fill("#gn", "Tharun");
    for (const id of SHORT) await giver.click(`[data-garment="${id}"]`);
    const fourthDisabled = await giver.locator('[data-garment="leather-jacket"]').isDisabled();
    await giver.screenshot({ path: `${OUT}/docs-giver.png`, fullPage: true });
    await giver.click('[data-testid="make-link"]');
    await giver.waitForURL(/\/g\//);
    const giverTok = giver.url().split("/g/")[1];
    const recipientLink = (await giver.locator('[data-testid="recipient-link"]').innerText()).trim();
    const phone = await phoneCtx.newPage();
    await phone.goto(recipientLink, { waitUntil: "domcontentloaded" });
    const retention = await phone.locator('[data-testid="retention"]').innerText();
    await phone.click('[data-testid="consent"]');
    await phone.waitForSelector('[data-testid="upload"]', { state: "attached" });
    await uploadPhoto(phone, fixture);
    await phone.waitForSelector('[data-testid="progress"]', { timeout: 15000 }).then(async () => {
      await phone.waitForTimeout(2200);
      await phone.screenshot({ path: `${OUT}/docs-recipient-wait.png`, fullPage: false });
    }).catch(() => {});
    await Promise.all([
      phone.waitForFunction(() => document.querySelectorAll('[data-testid="result-img"]').length === 3, null, { timeout: 90000 }),
      giver.waitForFunction(() => document.querySelectorAll('[data-testid="result-img"]').length === 3, null, { timeout: 90000 }),
    ]);
    const secs = (Date.now() - t0) / 1000;
    const capsG = await giver.locator('[data-testid="caption"]').allInnerTexts();
    const capsP = await phone.locator('[data-testid="caption"]').allInnerTexts();
    const alts = await giver.locator('[data-testid="result-img"]').evaluateAll((els) => els.map((e) => e.getAttribute("alt")));
    const pairs = async (pg) => pg.locator('[data-testid="pair"]').evaluateAll((els) => els.map((e) => ({ name: (e.querySelector('[data-testid="source-name"]') || {}).textContent || "", imgOk: !!(e.querySelector('[data-testid="source-img"]') || {}).naturalWidth, hasRes: !!e.querySelector('[data-testid="result-img"]'), sameRow: (() => { const a = e.querySelector('[data-testid="source"]').getBoundingClientRect(), b = e.querySelector('[data-testid="result"]').getBoundingClientRect(); return Math.abs(a.top - b.top) < 40 || a.bottom <= b.top + 2; })() })));
    const pairsP = await pairs(phone), pairsG = await pairs(giver);
    const noHScroll = await phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    await phone.click('[data-testid="pick-1"]');
    await giver.waitForSelector('[data-testid="picked-badge"]', { timeout: 10000 });
    const pickTxt = await giver.locator('[data-testid="pick-status"]').innerText();
    const pickedCard = await giver.locator('[data-testid="giver-fit-1"] [data-testid="picked-badge"]').count();
    await giver.waitForTimeout(900);
    await giver.screenshot({ path: `${OUT}/t1-giver.png`, fullPage: true });
    await phone.screenshot({ path: `${OUT}/t1-recipient.png`, fullPage: true });
    // Docs shot: both phones side by side (giver view opened at phone size too).
    const giverPhone = await phone2Ctx.newPage();
    await giverPhone.goto(`${URL}/g/${giverTok}`);
    await giverPhone.waitForSelector('[data-testid="picked-badge"]');
    await giverPhone.waitForTimeout(1200);
    await giverPhone.locator('[data-testid="giver-fit-1"]').scrollIntoViewIfNeeded();
    await phone.locator('[data-testid="pick-1"]').scrollIntoViewIfNeeded();
    const a = await phone.screenshot();
    const b = await giverPhone.screenshot();
    const W = 390 * 2, H = 844 * 2; // device scale may be 2 or 3; normalise both to 780x1688
    const left = await sharp(a).resize(W, H, { fit: "cover", position: "top" }).toBuffer();
    const right = await sharp(b).resize(W, H, { fit: "cover", position: "top" }).toBuffer();
    await sharp({ create: { width: W * 2 + 120, height: H + 80, channels: 3, background: "#FAF6F1" } })
      .composite([{ input: left, left: 40, top: 40 }, { input: right, left: W + 80, top: 40 }])
      .png().toFile(`${OUT}/docs-result-both-phones.png`);
    await giverPhone.close();
    const info = await hook(req, { op: "gift", kind: "g", token: giverTok });
    const cr = creates(info);
    const keys = new Set(cr.map((c) => c.idempotency_key));
    const src = await giver.locator('[data-testid="result-img"]').first().getAttribute("src");
    const img = await req.get(URL + src);
    const bytes = await img.body();
    const xmp = bytes.toString("latin1").includes("compositeWithTrainedAlgorithmicMedia");
    fs.writeFileSync(`${OUT}/t1-result.jpg`, bytes);
    fs.writeFileSync(`${OUT}/log-t1.json`, (await scopedLog(req, giverTok)).text);
    check("T1 giver can shortlist 3 (4th disabled)", fourthDisabled);
    check("T1 3 results on both screens within 90 s", secs <= 90, `${secs.toFixed(1)} s`);
    check("T1 every result is paired with its source garment (thumbnail + name), both screens", pairsP.length === 3 && pairsG.length === 3 && [...pairsP, ...pairsG].every((x) => x.name.length > 2 && x.imgOk && x.hasRes && x.sameRow) && new Set(pairsP.map((x) => x.name)).size === 3 && JSON.stringify(pairsP.map((x) => x.name)) === JSON.stringify(pairsG.map((x) => x.name)), pairsP.map((x) => x.name).join(" | "));
    check("T1 recipient result screen has no horizontal scroll", noHScroll);
    check("T1 caption on every result, both screens", capsG.length === 3 && capsP.length === 3 && [...capsG, ...capsP].every((c) => /AI try-on - fit, colour and drape may differ/.test(c)), capsG[0]);
    check("T1 alt text says AI + may differ on every result", alts.length === 3 && alts.every((t) => /AI-generated/.test(t || "") && /may differ/.test(t || "")), alts[0]);
    check("T1 3 POST /tryons (one per garment), each consent true + own Idempotency-Key, all 202", cr.length === 3 && cr.every((c) => c.consent === 1 && c.status === 202 && c.attempt === 1) && keys.size === 3 && [...keys].every((k) => new RegExp(`^gf-${info.id}-a1-g[0-2]$`).test(k)), [...keys].join(" "));
    check("T1 one selfie upload, 3 charges, 3 logged result downloads", info.log.filter((l) => l.path === "/images").length === 4 && info.charged === 3 && downloads(info).length === 3 && downloads(info).every((d) => d.status === 200), `uploads(person+3 garments)=${info.log.filter((l) => l.path === "/images").length} charged=${info.charged} downloads=${downloads(info).map((d) => d.status).join(",")}`);
    check("T1 recipient pick shows on giver screen", pickedCard === 1 && /pick/.test(pickTxt), pickTxt);
    check("T1 result is JPEG with our XMP AI label", img.headers()["content-type"] === "image/jpeg" && xmp);
    check("T1 retention lines shown before consent", /35 days/.test(retention) && /24 hours/.test(retention) && /training/.test(retention));
    globalThis.t1 = { giverTok, recipientTok: recipientLink.split("/r/")[1], src, id: info.id };
  } catch (e) {
    check("T1 thin path", false, String(e).slice(0, 300));
  }

  // ---------- T3 consent refusal before adapter, giver never gets selfie ----------
  try {
    const gft = await newGift(req, "Asha");
    const noConsent = await req.post(`${URL}/api/gifts/r/${gft.r}/fit`, { multipart: { photo: { name: "me.jpg", mimeType: "image/jpeg", buffer: fixture } } });
    const nc = await noConsent.json();
    const adultFalse = await req.post(`${URL}/api/gifts/r/${gft.r}/consent`, { data: { consent: true, adult: false } });
    const af = await adultFalse.json();
    const info = await hook(req, { op: "gift", kind: "r", token: gft.r });
    const st = await (await req.get(`${URL}/api/gifts/r/${gft.r}`)).json();
    check("T3 no consent -> 403 CONSENT_REQUIRED, zero Clothsy calls", noConsent.status() === 403 && nc.code === "CONSENT_REQUIRED" && info.log.length === 0, `${noConsent.status()} ${nc.code}, calls=${info.log.length}`);
    check("T3 18+ unchecked -> refused, state stays created", adultFalse.status() === 403 && af.code === "CONSENT_REQUIRED" && st.state === "created");
    const { giverTok, src } = globalThis.t1;
    const gj = await (await req.get(`${URL}/api/gifts/g/${giverTok}`)).text();
    const leaks = /img_|person_image|selfie|data:image/i.test(gj);
    const res = await (await req.get(URL + src)).body();
    const probes = [];
    for (const p of ["selfie", "photo", "person", "upload", "original"]) {
      const r = await req.get(`${URL}/api/gifts/g/${giverTok}/${p}`);
      probes.push(`${p}:${r.status()}`);
      if ((r.headers()["content-type"] || "").startsWith("image/")) probes.push("IMAGE!");
    }
    const cols = (await hook(req, { op: "selfie-bytes-in-our-tables" })).columns;
    check("T3 giver JSON has no selfie fields/ids", !leaks);
    check("T3 giver result is not the selfie bytes", Buffer.compare(res, fixture) !== 0);
    check("T3 no giver URL serves an image other than the results", !probes.includes("IMAGE!"), probes.join(" "));
    check("T3 no selfie column in gifts/fittings (only captioned result_jpeg)", !cols.some((c) => /selfie|photo_bytes|person_bytes/.test(c)) && cols.includes("person_image_id"), cols.filter((c) => /image|jpeg/.test(c)).join(","));
  } catch (e) {
    check("T3", false, String(e).slice(0, 300));
  }

  // ---------- T2a double consent within 1 s on two devices, 3-garment shortlist ----------
  try {
    const gft = await newGift(req, "Meera", SHORT);
    const a = await phoneCtx.newPage();
    const b = await phone2Ctx.newPage();
    await Promise.all([a.goto(`${URL}/r/${gft.r}`), b.goto(`${URL}/r/${gft.r}`)]);
    await Promise.all([a.waitForSelector('[data-testid="consent"]'), b.waitForSelector('[data-testid="consent"]')]);
    const t0 = Date.now();
    await Promise.all([a.click('[data-testid="consent"]'), b.click('[data-testid="consent"]')]);
    const tapGap = Date.now() - t0;
    await Promise.all([a.waitForSelector('[data-testid="upload"]', { state: "attached" }), b.waitForSelector('[data-testid="upload"]', { state: "attached" })]);
    await Promise.all([uploadPhoto(a, fixture), uploadPhoto(b, fixture)]);
    const fin = await waitState(req, "r", gft.r, ["done", "rejected"]);
    const info = await hook(req, { op: "gift", kind: "r", token: gft.r });
    const cr = creates(info);
    const uploads = info.log.filter((l) => l.method === "POST" && l.path === "/images").length; // 1 selfie + up to 3 garments (garment ids are cached)
    check("T2a two taps within 1 s, 3 garments -> exactly 3 POST /tryons, 3 keys, 3 charges", tapGap < 1000 && cr.length === 3 && new Set(cr.map((c) => c.idempotency_key)).size === 3 && fin.state === "done" && info.charged === 3 && uploads <= 4, `taps ${tapGap} ms, creates=${cr.length}, charged=${info.charged}, image uploads=${uploads}`);
  } catch (e) {
    check("T2a", false, String(e).slice(0, 300));
  }

  // ---------- T2b PERSON_PHOTO_REJECTED -> retake prompt with reason ----------
  try {
    const gft = await newGift(req, "Kavya");
    await hook(req, { op: "faults", faults: ["PERSON_PHOTO_REJECTED"] });
    const p = await phoneCtx.newPage();
    await p.goto(`${URL}/r/${gft.r}`);
    await p.click('[data-testid="consent"]');
    await p.waitForSelector('[data-testid="upload"]', { state: "attached" });
    await uploadPhoto(p, fixture);
    const retake = await p.waitForSelector('[data-testid="retake"]', { timeout: 20000 });
    const txt = await retake.innerText();
    await p.screenshot({ path: `${OUT}/t2b-retake.png`, fullPage: true });
    await uploadPhoto(p, fixture);
    await p.waitForSelector('[data-testid="result-img"]', { timeout: 60000 });
    const info = await hook(req, { op: "gift", kind: "r", token: gft.r });
    const cr = creates(info);
    fs.writeFileSync(`${OUT}/log-t2b.json`, (await scopedLog(req, gft.r)).text);
    check("T2b PERSON_PHOTO_REJECTED -> retake prompt with the API reason", /clear photo of one adult/i.test(txt), txt.slice(0, 120));
    check("T2b retake succeeds with a new key, one charge", cr.length === 2 && cr[0].status === 422 && cr[0].code === "PERSON_PHOTO_REJECTED" && cr[1].status === 202 && /-a1-g0$/.test(cr[0].idempotency_key) && /-a2-g0$/.test(cr[1].idempotency_key) && info.charged === 1, cr.map((c) => `${c.idempotency_key.slice(-6)}:${c.status}`).join(" "));
  } catch (e) {
    check("T2b", false, String(e).slice(0, 300));
  }

  // ---------- T2c RATE_LIMITED x2 then success -> same key, one charge ----------
  try {
    const gft = await newGift(req, "Divya");
    await hook(req, { op: "faults", faults: ["RATE_LIMITED", "RATE_LIMITED"] });
    await req.post(`${URL}/api/gifts/r/${gft.r}/consent`, { data: { consent: true, adult: true } });
    const credits0 = (await hook(req, { op: "gift", kind: "r", token: gft.r })).credits;
    await req.post(`${URL}/api/gifts/r/${gft.r}/fit`, { multipart: { photo: { name: "me.jpg", mimeType: "image/jpeg", buffer: fixture } }, timeout: 60000 });
    const fin = await waitState(req, "r", gft.r, ["done", "rejected"]);
    const info = await hook(req, { op: "gift", kind: "r", token: gft.r });
    const cr = creates(info);
    const keys = new Set(cr.map((c) => c.idempotency_key));
    fs.writeFileSync(`${OUT}/log-t2c.json`, (await scopedLog(req, gft.r)).text);
    globalThis.t2c = gft.r;
    check("T2c 429,429,202 with the same Idempotency-Key, one charge", fin.state === "done" && cr.length === 3 && keys.size === 1 && cr.map((c) => c.status).join(",") === "429,429,202" && info.charged === 1 && credits0 - info.credits === 1, `${cr.map((c) => `${c.status}#${c.attempt}`).join(" ")} key=...${[...keys][0].slice(-6)} charged=${info.charged} creditsSpent=${credits0 - info.credits}`);
  } catch (e) {
    check("T2c", false, String(e).slice(0, 300));
  }

  // ---------- T2e partial failure: 3 garments, one GARMENT_REJECTED, two done ----------
  try {
    const gft = await newGift(req, "Neha", SHORT);
    await hook(req, { op: "faults", faults: ["GARMENT_REJECTED"] });
    const p = await phoneCtx.newPage();
    await p.goto(`${URL}/r/${gft.r}`);
    await p.click('[data-testid="consent"]');
    await p.waitForSelector('[data-testid="upload"]', { state: "attached" });
    await uploadPhoto(p, fixture);
    await p.waitForFunction(() => document.querySelectorAll('[data-testid="result-img"]').length === 2, null, { timeout: 60000 });
    const missed = await p.locator('[data-testid="missed"]').innerText();
    const g = await (await req.get(`${URL}/api/gifts/g/${gft.g}`)).json();
    const info = await hook(req, { op: "gift", kind: "r", token: gft.r });
    const cr = creates(info);
    check("T2e one garment rejected, two done -> gift done with 2 results, 2 charges", g.state === "done" && g.fittings.filter((f) => f.state === "done").length === 2 && g.fittings.filter((f) => f.state === "rejected").length === 1 && cr.length === 3 && cr.filter((c) => c.code === "GARMENT_REJECTED").length === 1 && info.charged === 2, `fittings=${g.fittings.map((f) => f.state).join(",")} charged=${info.charged}`);
    check("T2e recipient told which piece failed; giver gets generic note only", /could not be tried on/.test(missed) && !JSON.stringify(g).includes("virtually"), missed.slice(0, 100));
  } catch (e) {
    check("T2e", false, String(e).slice(0, 300));
  }

  // ---------- T2f result download 404 -> fitting rejected + needs_review, never stuck ----------
  try {
    const gft = await newGift(req, "Isha");
    await hook(req, { op: "faults", faults: [], resultFaults: ["RESULT_404"] });
    await req.post(`${URL}/api/gifts/r/${gft.r}/consent`, { data: { consent: true, adult: true } });
    await req.post(`${URL}/api/gifts/r/${gft.r}/fit`, { multipart: { photo: { name: "me.jpg", mimeType: "image/jpeg", buffer: fixture } }, timeout: 60000 });
    const fin = await waitState(req, "r", gft.r, ["done", "rejected"], 30000);
    const info = await hook(req, { op: "gift", kind: "r", token: gft.r });
    const dl = downloads(info);
    check("T2f RESULT_404 on the logged download -> gift rejected (retake), needs_review set, not stuck", fin.state === "rejected" && /RESULT_DOWNLOAD_FAILED/.test(info.needsReview || "") && dl.length === 1 && dl[0].status === 404, `state=${fin.state} review=${(info.needsReview || "").slice(0, 60)} download=${dl.map((d) => d.status)}`);
  } catch (e) {
    check("T2f", false, String(e).slice(0, 300));
  }

  // ---------- T2g gift expires while a result download is still in flight ----------
  try {
    const gft = await newGift(req, "Ritu");
    await hook(req, { op: "faults", faults: [], resultFaults: ["RESULT_SLOW"] });
    await req.post(`${URL}/api/gifts/r/${gft.r}/consent`, { data: { consent: true, adult: true } });
    await req.post(`${URL}/api/gifts/r/${gft.r}/fit`, { multipart: { photo: { name: "me.jpg", mimeType: "image/jpeg", buffer: fixture } }, timeout: 60000 });
    await new Promise((r) => setTimeout(r, 5800)); // mock job finishes after 5 s
    const inflight = req.get(`${URL}/api/gifts/r/${gft.r}`, { timeout: 30000 }); // starts the slow (4 s) download
    await new Promise((r) => setTimeout(r, 1500));
    await hook(req, { op: "expire", kind: "r", token: gft.r });
    const after = await (await req.get(`${URL}/api/gifts/r/${gft.r}`)).json();
    await inflight;
    await new Promise((r) => setTimeout(r, 500));
    const late = await (await req.get(`${URL}/api/gifts/g/${gft.g}`)).json();
    const info = await hook(req, { op: "gift", kind: "r", token: gft.r });
    const res = await req.get(`${URL}/api/gifts/g/${gft.g}/result?f=0&v=99`);
    const dl = downloads(info);
    globalThis.t2g = gft;
    check("T2g expiry during an in-flight download: late result writes nothing (no bytes, no alt, fitting closed)", after.state === "expired" && late.state === "expired" && info.fittings.length === 1 && info.fittings.every((f) => f.state === "rejected" && f.reject_code === "GIFT_CLOSED" && !f.has_bytes && !f.has_alt) && dl.length === 1 && dl[0].status === 200 && res.status() === 410, `state=${late.state} fittings=${info.fittings.map((f) => `${f.state}/${f.reject_code}/bytes=${f.has_bytes}`).join(",")} lateDownload=${dl.map((d) => d.status)} result=${res.status()}`);
  } catch (e) {
    check("T2g", false, String(e).slice(0, 300));
  }

  // ---------- T10 cold start: first POST /api/gifts fails at network level, client retries calmly ----------
  try {
    const pg = await phoneCtx.newPage();
    let n = 0;
    await pg.route("**/api/gifts", (route) => (route.request().method() === "POST" && n++ < 2 ? route.abort("failed") : route.continue()));
    const errs = [];
    pg.on("pageerror", (e) => errs.push(String(e)));
    await pg.goto(`${URL}/demo`);
    await pg.click('[data-testid="demo-start"]');
    const wake = await pg.waitForFunction(() => /Waking up/.test(document.body.innerText), null, { timeout: 5000 }).then(() => true, () => false);
    const ok = await pg.waitForSelector("iframe", { state: "attached", timeout: 20000 }).then(() => true, () => false);
    check("T10 transient network failure: calm 'waking up' text, retried, demo starts, no page error", wake && ok && n >= 3 && errs.length === 0, `posts=${n} wake=${wake} errs=${errs.length}`);
    await pg.close();
  } catch (e) {
    check("T10", false, String(e).slice(0, 300));
  }

  // ---------- T9 request log is scoped: anonymous 404, gift token -> only that gift, no image ids ----------
  try {
    const anon = await req.get(`${URL}/api/log`);
    const wrong = await req.get(`${URL}/api/log`, { headers: { "x-admin-token": "x".repeat(ADMIN.length || 24) } });
    const bogus = await req.get(`${URL}/api/log?token=notarealtoken123`);
    const { giverTok, id } = globalThis.t1;
    const scoped = await req.get(`${URL}/api/log?token=${giverTok}`);
    const sj = await scoped.json();
    const onlyThis = sj.rows.length > 0 && sj.rows.every((r) => r.idempotency_key === null || r.idempotency_key.startsWith(`gf-${id}-`)) && !("gift_id" in sj.rows[0]);
    const hookInfo = await hook(req, { op: "gift", kind: "g", token: giverTok });
    const adm = ADMIN ? await req.get(`${URL}/api/log`, { headers: { "x-admin-token": ADMIN } }) : null;
    const admText = adm ? await adm.text() : "";
    const anyImg = /img_/.test(JSON.stringify(sj)) || /img_/.test(admText) || ["log-t1.json", "log-t2b.json", "log-t2c.json"].some((f) => fs.existsSync(`${OUT}/${f}`) && /img_/.test(fs.readFileSync(`${OUT}/${f}`, "utf8")));
    check("T9 anonymous, wrong admin token and unknown gift token -> 404", anon.status() === 404 && wrong.status() === 404 && bogus.status() === 404, `${anon.status()} ${wrong.status()} ${bogus.status()}`);
    check("T9 gift token -> only that gift's rows (count matches)", scoped.status() === 200 && onlyThis && sj.rows.length === hookInfo.log.length, `rows=${sj.rows.length} expected=${hookInfo.log.length}`);
    check("T9 admin header -> all gifts", !!adm && adm.status() === 200 && JSON.parse(admText).scope === "all" && new Set(JSON.parse(admText).rows.map((r) => r.gift_id)).size > 3);
    check("T9 no /img_/ in any log response", !anyImg);
    // No secret link in any log row or API response: no resultUrl, no gift token.
    const tokens = [globalThis.t1.giverTok, globalThis.t1.recipientTok, globalThis.t2c, globalThis.t2g?.g, globalThis.t2g?.r].filter(Boolean);
    const logTexts = [JSON.stringify(sj), admText, ...["log-t1.json", "log-t2b.json", "log-t2c.json"].filter((f) => fs.existsSync(`${OUT}/${f}`)).map((f) => fs.readFileSync(`${OUT}/${f}`, "utf8"))];
    const giftTexts = [await (await req.get(`${URL}/api/gifts/g/${giverTok}`)).text(), await (await req.get(`${URL}/api/gifts/r/${globalThis.t1.recipientTok}`)).text(), await (await req.get(`${URL}/api/gifts/r/${globalThis.t2c}`)).text()];
    const urlRe = /mock\.clothsy\.invalid|clothsy[^"]*\/i\/|resultUrl|https?:\/\//i;
    const tokenInLog = logTexts.some((t) => tokens.some((k) => t.includes(k)));
    const urlInAny = [...logTexts, ...giftTexts].some((t) => urlRe.test(t));
    check("T9 no result URL in any log row or gift response, no gift token in any log response", !tokenInLog && !urlInAny && JSON.parse(admText).rows.some((r) => r.path === "/result-download"), `tokenInLog=${tokenInLog} urlInAny=${urlInAny}`);
    const lp = await giverCtx.newPage();
    await lp.goto(`${URL}/log`);
    await lp.waitForSelector('[data-testid="log-denied"]');
    await lp.goto(`${URL}/log?token=${globalThis.t2c}`);
    await lp.waitForSelector('[data-testid="log"] tbody tr');
    await lp.screenshot({ path: `${OUT}/log-viewer.png`, fullPage: false });
    const t = await lp.locator('[data-testid="log"]').innerText();
    check("T9 /log page: private without token; with token lists keys and retries", /gf-/.test(t) && /retry 1/.test(t) && /RATE_LIMITED/.test(t));
  } catch (e) {
    check("T9", false, String(e).slice(0, 300));
  }

  // ---------- T2d poll after expiry -> "this fitting has expired", no bytes ----------
  try {
    const { giverTok, recipientTok, src } = globalThis.t1;
    await hook(req, { op: "expire", kind: "g", token: giverTok });
    const st = await (await req.get(`${URL}/api/gifts/g/${giverTok}`)).json();
    const r = await req.get(URL + src);
    const ct = r.headers()["content-type"] || "";
    const body = await r.body();
    await giver.goto(`${URL}/g/${giverTok}`);
    const ex = await giver.waitForSelector('[data-testid="expired"]', { timeout: 10000 });
    const exText = await ex.innerText();
    const rr = await req.get(`${URL}/api/gifts/r/${recipientTok}/result?f=2`);
    check("T2d expired: state expired, UI says 'This fitting has expired', no results listed", st.state === "expired" && /This fitting has expired/.test(exText) && st.fittings.length === 0);
    check("T2d expired: result URLs return 410 JSON, no image bytes", r.status() === 410 && !ct.startsWith("image/") && body.length < 200 && rr.status() === 410, `${r.status()} ${ct} ${body.length}B; recipient ${rr.status()}`);
  } catch (e) {
    check("T2d", false, String(e).slice(0, 300));
  }

  fs.writeFileSync(`${OUT}/results.json`, JSON.stringify(results, null, 1));
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  await browser.close().catch(() => {});
  process.exit(failed ? 1 : 0);
})();
