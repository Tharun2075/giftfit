// Giftfit end-to-end tests T1, T2a-d, T3 against a running server (mock adapter).
// Run: URL=http://host:port ADMIN=<LOG_ADMIN_TOKEN> node tests/e2e.cjs   (CDP_URL=http://... to attach to a running Chrome)
// Needs the server started with GIFTFIT_TEST_HOOKS=1, CLOTHSY_MODE=mock and LOG_ADMIN_TOKEN=<same as ADMIN>.
// Covers T1 (3-garment shortlist, two phones), T2a-g, T3, T9-T20. T8 is a build grep (see README).
// T11-T12 read the database files, so run this on the same machine as the server. T12 and T16 start their own live-mode servers, each with a fake Clothsy, so no real one is called.
const { chromium } = require("playwright");
const fs = require("fs");
const os = require("os");
const path = require("path");
const net = require("net");
const http = require("http");
const { spawn } = require("child_process");
const { createClient } = require("@libsql/client");
const sharp = require("sharp");
const ADMIN = process.env.ADMIN || "";
const SHORT = ["white-mandarin-shirt", "tan-overshirt", "grey-linen-henley"]; // the /demo gift
const OTHERS = ["printed-tunic", "leather-jacket", "burgundy-wrap-top"];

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

// Drawn person with a face the stand-in can find (r = half the face width, turn = tilt in degrees). Not a real person.
const drawPerson = (w, h, cx, cy, r, turn = 0) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><filter id="b"><feGaussianBlur stdDeviation="${r * 0.03}"/></filter></defs><rect width="${w}" height="${h}" fill="#5B6B7A"/><g filter="url(#b)" transform="translate(${cx} ${cy}) rotate(${turn}) scale(${r / 100})">
  <rect x="-230" y="190" width="460" height="1200" rx="80" fill="#6B6560"/><rect x="-45" y="90" width="90" height="120" fill="#6B6560"/><ellipse cy="-25" rx="112" ry="140" fill="#16120F"/>
  <ellipse rx="96" ry="130" fill="#FAF6F1"/><ellipse rx="96" ry="130" fill="#6B6560" fill-opacity=".25"/><path d="M-96 -60 Q0 -110 96 -60 L90 -140 L-90 -140Z" fill="#16120F"/>
  <g fill="#6B6560" fill-opacity=".6"><ellipse cx="-42" cy="-20" rx="30" ry="20"/><ellipse cx="42" cy="-20" rx="30" ry="20"/><ellipse cy="32" rx="22" ry="9"/></g>
  <g fill="#16120F"><rect x="-66" y="-42" width="46" height="11" rx="5"/><rect x="20" y="-42" width="46" height="11" rx="5"/><ellipse cx="-42" cy="-16" rx="19" ry="10"/><ellipse cx="42" cy="-16" rx="19" ry="10"/><rect x="-32" y="62" width="64" height="12" rx="6"/></g></g></svg>`)).jpeg({ quality: 95 }).toBuffer();

async function hook(req, body) {
  const r = await req.post(`${URL}/api/test`, { data: body });
  return r.json();
}
async function newGift(req, name = "Arjun", garmentIds = ["printed-tunic"]) {
  const r = await req.post(`${URL}/api/gifts`, { data: { garmentIds, recipientName: name, giverName: "Maya" } });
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
  const person = await drawPerson(900, 1200, 450, 330, 100);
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
    await giver.fill("#rn", "Arjun");
    await giver.fill("#gn", "Maya");
    for (const id of SHORT) await giver.click(`[data-garment="${id}"]`);
    const fourthDisabled = await giver.locator('[data-garment="printed-tunic"]').isDisabled();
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
    await uploadPhoto(phone, person);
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
    // Start each phone at the top edge of the picked card, so no line of text is cut in half.
    const cardTop = (el) => { el.style.scrollMarginTop = "16px"; el.scrollIntoView({ block: "start", behavior: "instant" }); };
    await giverPhone.locator('[data-testid="giver-fit-1"]').evaluate(cardTop);
    await phone.locator(".pickcard.picked").evaluate(cardTop);
    await phone.waitForTimeout(300);
    const a = await phone.screenshot();
    const b = await giverPhone.screenshot();
    const W = 390 * 2, H = 844 * 2; // device scale may be 2 or 3; normalise both to 780x1688
    const left = await sharp(a).resize(W, H, { fit: "cover", position: "top" }).extract({ left: 0, top: 0, width: W, height: 812 * 2 }).toBuffer(); // both stop just above the next button, so it is not cut in half
    const right = await sharp(b).resize(W, H, { fit: "cover", position: "top" }).extract({ left: 0, top: 0, width: W, height: 812 * 2 }).toBuffer();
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
    const raw = bytes.toString("latin1");
    const xmp = raw.includes("digitalsourcetype/compositeCapture") && raw.includes("Not a real try-on") && !raw.includes("compositeWithTrainedAlgorithmicMedia");
    fs.writeFileSync(`${OUT}/t1-result.jpg`, bytes);
    fs.writeFileSync(`${OUT}/log-t1.json`, (await scopedLog(req, giverTok)).text);
    check("T1 giver can shortlist 3 (4th disabled)", fourthDisabled);
    check("T1 3 results on both screens within 90 s", secs <= 90, `${secs.toFixed(1)} s`);
    check("T1 every result is paired with its source garment (thumbnail + name), both screens", pairsP.length === 3 && pairsG.length === 3 && [...pairsP, ...pairsG].every((x) => x.name.length > 2 && x.imgOk && x.hasRes && x.sameRow) && new Set(pairsP.map((x) => x.name)).size === 3 && JSON.stringify(pairsP.map((x) => x.name)) === JSON.stringify(pairsG.map((x) => x.name)), pairsP.map((x) => x.name).join(" | "));
    check("T1 recipient result screen has no horizontal scroll", noHScroll);
    check("T1 caption on every result, both screens: mock wording, no AI claim, no seconds", capsG.length === 3 && capsP.length === 3 && [...capsG, ...capsP].every((c) => c.trim() === "Sample picture, not a real try-on."), capsG[0]);
    check("T1 alt text on every result says sample, not a real try-on", alts.length === 3 && alts.every((t) => /^Sample picture/.test(t || "") && /Not a real try-on/.test(t || "") && !/AI/.test(t || "")), alts[0]);
    check("T1 3 POST /tryons (one per garment), each consent true + own Idempotency-Key, all 202", cr.length === 3 && cr.every((c) => c.consent === 1 && c.status === 202 && c.attempt === 1) && keys.size === 3 && [...keys].every((k) => new RegExp(`^gf-${info.id}-a1-g[0-2]$`).test(k)), [...keys].join(" "));
    check("T1 one selfie upload, 3 charges, 3 logged result downloads", info.log.filter((l) => l.path === "/images").length === 4 && info.charged === 3 && downloads(info).length === 3 && downloads(info).every((d) => d.status === 200), `uploads(person+3 garments)=${info.log.filter((l) => l.path === "/images").length} charged=${info.charged} downloads=${downloads(info).map((d) => d.status).join(",")}`);
    check("T1 recipient pick shows on giver screen", pickedCard === 1 && /pick/.test(pickTxt), pickTxt);
    check("T1 result is JPEG with our XMP label for a sample picture (no AI claim)", img.headers()["content-type"] === "image/jpeg" && xmp);
    check("T1 the saved picture's file name says sample picture, not AI try-on", img.headers()["content-disposition"] === 'inline; filename="giftfit-sample-picture.jpg"', img.headers()["content-disposition"]);
    check("T1 retention lines shown before consent, mock wording (held by our stand-in, 10 minutes, not sent to Clothsy)", /not sent to Clothsy AI/.test(retention) && /within 10 minutes/.test(retention) && !/35 days|does not store/.test(retention) && /24 hours/.test(retention) && /training/.test(retention));
    globalThis.t1 = { giverTok, recipientTok: recipientLink.split("/r/")[1], src, id: info.id, bytes };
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
    check("T3 giver result is not the selfie bytes", Buffer.compare(res, person) !== 0);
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
    const screen = () => p.locator('[data-testid="recipient"]').innerText();
    const inMock = await screen();
    // Live, twice: the service proved that nothing was started (noCredit), and it did not.
    let noCredit = true;
    await p.route("**/api/gifts/r/*", async (route) => { const res = await route.fetch(); await route.fulfill({ response: res, json: { ...(await res.json()), mode: "live", noCredit } }); });
    await p.reload();
    await p.waitForSelector('[data-testid="recipient"][data-state="rejected"]');
    const inLive = await screen();
    noCredit = false;
    await p.reload();
    await p.waitForSelector('[data-testid="recipient"][data-state="rejected"]');
    const notProven = await screen();
    check("T2b live without proof says nothing about a credit", /try another photo/i.test(notProven) && !/credit/i.test(notProven));
    await p.unroute("**/api/gifts/r/*");
    await p.reload();
    await p.waitForSelector('[data-testid="recipient"][data-state="rejected"]');
    check("T2b the credit sentence shows in live mode only", /try another photo/i.test(inMock) && !/credit/i.test(inMock) && /No credit was used\./.test(inLive));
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
    check("T2e recipient told which piece failed; giver gets generic note only", /There is no sample picture for the .+: No picture can be made from this garment photo/.test(missed) && !/virtually|garment photo/.test(JSON.stringify(g)), missed.slice(0, 100));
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

  // ---------- T11 the selfie is gone from the database after every ending ----------
  // The photo carries a marker, so the test can also search the raw database files for it.
  const MARK = "GIFTFIT-TEST-PHOTO-BYTES";
  const marked = Buffer.concat([fixture, Buffer.from(MARK.repeat(4000))]);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const get = async (k, tok) => (await req.get(`${URL}/api/gifts/${k}/${tok}`)).json();
  const act = async (tok, a, data) => (await req.post(`${URL}/api/gifts/r/${tok}/${a}`, data ? { data } : {})).json();
  const photos = (tok) => hook(req, { op: "photos", kind: "r", token: tok, marker: MARK });
  const otherVisit = () => req.get(`${URL}/api/gifts/g/${globalThis.t1.giverTok}`); // someone else's gift
  const send = (tok) => req.post(`${URL}/api/gifts/r/${tok}/fit`, { multipart: { photo: { name: "me.jpg", mimeType: "image/jpeg", buffer: marked } }, timeout: 60000 });
  async function fitted(ids, faults = {}) {
    const gft = await newGift(req, "Lata", ids);
    await act(gft.r, "consent", { consent: true, adult: true });
    await hook(req, { op: "faults", faults: [], ...faults });
    await send(gft.r);
    return gft;
  }
  const shown = (p) => `rows=${p.rows} files=[${p.inFiles}]`;
  const gone = (p) => p.rows === 0 && p.fileFound && p.inFiles.length === 0;
  async function ending(name, fn) {
    try {
      const { before, after, ok, detail } = await fn();
      const held = !before || (before.rows === 1 && before.inFiles.length > 0); // proves the search can find it
      check(`T11 ${name}: selfie gone (0 rows, no bytes in the database files)`, held && gone(after) && ok, `${before ? `during ${shown(before)} -> ` : ""}after ${shown(after)} ${detail || ""}`);
    } catch (e) {
      check(`T11 ${name}`, false, String(e).slice(0, 300));
    }
  }
  await ending("done", async () => {
    const x = await fitted(SHORT);
    const before = await photos(x.r);
    const fin = await waitState(req, "r", x.r, ["done", "rejected"]);
    const imgs = [];
    for (const f of fin.fittings) imgs.push(f.result ? (await req.get(URL + f.result.src)).status() : 0);
    return { before, after: await photos(x.r), ok: fin.state === "done" && imgs.join() === "200,200,200", detail: `results=${imgs}` };
  });
  await ending("photo rejected", async () => {
    const x = await fitted(["printed-tunic"], { faults: ["PERSON_PHOTO_REJECTED"] });
    return { after: await photos(x.r), ok: (await get("r", x.r)).state === "rejected" };
  });
  await ending("declined after a rejected photo", async () => {
    const x = await fitted(["printed-tunic"], { faults: ["PERSON_PHOTO_REJECTED"] });
    const d = await act(x.r, "decline");
    const p = await phoneCtx.newPage();
    await p.goto(`${URL}/r/${x.r}`);
    const txt = await p.locator('[data-testid="declined"]').innerText();
    await p.close();
    return { after: await photos(x.r), ok: d.state === "declined" && /photo you sent has been deleted/.test(txt) && !/No photo was taken/.test(txt), detail: txt.replace(/\n+/g, " ") };
  });
  await ending("erased while fitting", async () => {
    const x = await fitted(SHORT);
    const before = await photos(x.r);
    const e = await act(x.r, "erase");
    return { before, after: await photos(x.r), ok: e.state === "expired" };
  });
  await ending("expired while fitting, link never reopened", async () => {
    const x = await fitted(SHORT);
    const before = await photos(x.r);
    await hook(req, { op: "expire", kind: "r", token: x.r });
    await otherVisit();
    const after = await photos(x.r);
    const info = await hook(req, { op: "gift", kind: "r", token: x.r });
    return { before, after, ok: info.state === "expired" && info.fittings.every((f) => f.state === "rejected"), detail: `state=${info.state}` };
  });
  await ending("every piece failed", async () => {
    const x = await fitted(SHORT, { resultFaults: ["RESULT_404", "RESULT_404", "RESULT_404"] });
    const before = await photos(x.r);
    const fin = await waitState(req, "r", x.r, ["done", "rejected"]);
    return { before, after: await photos(x.r), ok: fin.state === "rejected" && fin.fittings.every((f) => f.state === "rejected") };
  });
  await ending("abandoned past the 9 minute limit, link never reopened", async () => {
    const x = await fitted(SHORT);
    await hook(req, { op: "age-photo", token: x.r, ms: 8 * 60000 });
    await otherVisit();
    const before = await photos(x.r); // 8 minutes old: still allowed
    await hook(req, { op: "age-photo", token: x.r, ms: 61000 });
    await otherVisit();
    const after = await photos(x.r);
    const info = await hook(req, { op: "gift", kind: "r", token: x.r });
    const v = await get("r", x.r);
    return { before, after, ok: info.state === "rejected" && info.fittings.every((f) => f.reject_code === "FITTING_TIMED_OUT") && /photo was deleted/.test(v.rejectReason || ""), detail: `state=${info.state}` };
  });
  await ending("abandoned past the limit with no visits at all (30 s timer)", async () => {
    const x = await fitted(["printed-tunic"]);
    const before = await photos(x.r);
    await hook(req, { op: "age-photo", token: x.r, ms: 10 * 60000 });
    await sleep(33000);
    return { before, after: await photos(x.r), ok: true };
  });
  await ending("erased during a slow download", async () => {
    const x = await fitted(["printed-tunic"], { resultFaults: ["RESULT_SLOW"] });
    await sleep(5800);
    const inflight = get("r", x.r); // starts the 4 s download
    await sleep(1500);
    const before = await photos(x.r);
    await act(x.r, "erase");
    const atClose = await photos(x.r);
    const late = await inflight;
    await sleep(500);
    const info = await hook(req, { op: "gift", kind: "r", token: x.r });
    return { before, after: await photos(x.r), ok: gone(atClose) && late.state === "expired" && downloads(info)[0]?.status === 200 && info.fittings.every((f) => !f.has_bytes), detail: `at close ${shown(atClose)}` };
  });
  try {
    const x = await fitted(["printed-tunic"]);
    await act(x.r, "erase");
    const again = await send(x.r); // a photo sent to a closed gift is refused and not stored
    const p = await photos(x.r);
    check("T11 a photo sent after the gift closed is not stored, and no photo of any gift is left", again.status() === 410 && gone(p) && p.total === 0, `${again.status()} total=${p.total}`);
  } catch (e) {
    check("T11 late photo", false, String(e).slice(0, 300));
  }

  // ---------- T15 a stored gift whose garment has left the catalogue: opens, and can always be deleted ----------
  const wiped = (i) => i.fittings.length > 0 && i.fittings.every((f) => !f.has_bytes && !f.has_alt && f.state !== "fitting");
  const infoOf = (tok) => hook(req, { op: "gift", kind: "r", token: tok });
  // Selfie AND at least one finished picture stored, the other pieces still fitting.
  async function halfDone() {
    const x = await fitted(SHORT);
    for (let i = 0; i < 40; i++) {
      const v = await get("r", x.r);
      if (v.fittings.some((f) => f.state === "done")) break;
      await sleep(500);
    }
    const before = await photos(x.r), b = await infoOf(x.r);
    await hook(req, { op: "retire-garment", token: x.r });
    return { x, before, stored: b.state === "fitting" && b.fittings.some((f) => f.has_bytes) };
  }
  async function retired(name, fn) {
    try {
      const { ok, detail } = await fn();
      check(`T15 retired garment: ${name}`, ok, detail);
    } catch (e) {
      check(`T15 retired garment: ${name}`, false, String(e).slice(0, 300));
    }
  }
  for (const [a, state] of [["erase", "expired"], ["decline", "declined"]])
    await retired(`${a} while fitting deletes the selfie and the stored pictures`, async () => {
      const { x, before, stored } = await halfDone();
      const res = await req.post(`${URL}/api/gifts/r/${x.r}/${a}`);
      const after = await photos(x.r), i = await infoOf(x.r);
      const again = await req.post(`${URL}/api/gifts/r/${x.r}/${a}`);
      return { ok: stored && before.rows === 1 && before.inFiles.length > 0 && res.status() === 200 && again.status() === 200 && i.state === state && gone(after) && wiped(i), detail: `stored=${stored} during ${shown(before)} -> ${res.status()} ${i.state} after ${shown(after)} pictures=${i.fittings.filter((f) => f.has_bytes).length}` };
    });
  for (const [a, state] of [["erase", "expired"], ["decline", "declined"]])
    await retired(`finished gift: both pages open with a plain message, pictures and picks are closed, ${a} works`, async () => {
      const x = await fitted(SHORT);
      const fin = await waitState(req, "r", x.r, ["done", "rejected"]);
      const had = (await infoOf(x.r)).fittings.filter((f) => f.has_bytes).length;
      await hook(req, { op: "retire-garment", token: x.r });
      const errors = [], said = [];
      const open = async (link) => {
        const p = await phoneCtx.newPage();
        p.on("pageerror", (e) => errors.push(String(e)));
        await p.goto(URL + link);
        said.push(await p.locator('[data-testid="unavailable"]').innerText({ timeout: 15000 }));
        return p;
      };
      const giverPg = await open(`/g/${x.g}`), p = await open(`/r/${x.r}`);
      const codes = [(await req.get(URL + fin.fittings[1].result.src)).status(), (await req.post(`${URL}/api/gifts/r/${x.r}/pick`, { data: { pick: 1 } })).status()];
      if (a === "erase") await p.click('[data-testid="erase"]');
      else await act(x.r, "decline");
      const box = p.locator(`[data-testid="${state}"]`);
      const end = await box.innerText({ timeout: 15000 });
      await giverPg.waitForSelector(`[data-testid="giver-watch"][data-state="${state}"]`, { timeout: 15000 });
      await p.close(); await giverPg.close();
      const i = await infoOf(x.r);
      return { ok: had === 3 && said.length === 2 && said.every((s) => /One of these pieces is no longer available\./.test(s)) && codes.join() === "404,410" && i.state === state && wiped(i) && !errors.length && /deleted/.test(end), detail: `had=${had} picture,pick=${codes} ${i.state} pictures=${i.fittings.filter((f) => f.has_bytes).length} errors=${errors.length} "${end.replace(/\n+/g, " ")}"` };
    });
  await retired("opening the link mid-fitting stops the fitting and deletes the selfie", async () => {
    const x = await fitted(SHORT);
    const before = await photos(x.r);
    await hook(req, { op: "retire-garment", token: x.r });
    const res = await req.get(`${URL}/api/gifts/g/${x.g}`);
    const i = await infoOf(x.r), after = await photos(x.r);
    return { ok: before.rows === 1 && res.status() === 200 && i.state === "rejected" && gone(after) && i.fittings.every((f) => f.reject_code === "GARMENT_UNAVAILABLE"), detail: `${res.status()} ${i.state} during ${shown(before)} -> after ${shown(after)}` };
  });
  await retired("expiry and the 9 minute limit still delete everything when nobody opens the link", async () => {
    const one = await halfDone();
    await hook(req, { op: "expire", kind: "r", token: one.x.r });
    await otherVisit();
    const a1 = await photos(one.x.r), i1 = await infoOf(one.x.r);
    const two = await fitted(SHORT);
    await hook(req, { op: "retire-garment", token: two.r });
    await hook(req, { op: "age-photo", token: two.r, ms: 10 * 60000 });
    await otherVisit();
    const a2 = await photos(two.r), i2 = await infoOf(two.r);
    return { ok: one.stored && one.before.rows === 1 && i1.state === "expired" && gone(a1) && wiped(i1) && i2.state === "rejected" && gone(a2), detail: `${i1.state} ${shown(a1)}; ${i2.state} ${shown(a2)}` };
  });
  await retired("an unopened gift takes no consent and no photo, and No thanks works", async () => {
    const x = await newGift(req);
    await hook(req, { op: "retire-garment", token: x.r });
    const yes = await req.post(`${URL}/api/gifts/r/${x.r}/consent`, { data: { consent: true, adult: true } });
    const y = await newGift(req);
    await act(y.r, "consent", { consent: true, adult: true });
    await hook(req, { op: "retire-garment", token: y.r });
    const sent = await send(y.r), after = await photos(y.r);
    const p = await phoneCtx.newPage();
    await p.goto(`${URL}/r/${x.r}`);
    const txt = await p.locator('[data-testid="unavailable"]').innerText({ timeout: 15000 });
    await p.click('[data-testid="decline"]');
    await p.waitForSelector('[data-testid="declined"]', { timeout: 15000 });
    await p.close();
    return { ok: yes.status() === 410 && sent.status() === 410 && gone(after) && /This piece is no longer available/.test(txt) && (await infoOf(x.r)).state === "declined", detail: `consent=${yes.status()} photo=${sent.status()} ${shown(after)}` };
  });
  await ending("declined while fitting (consent withdrawn)", async () => {
    const x = await fitted(SHORT);
    const before = await photos(x.r);
    const d = await act(x.r, "decline");
    return { before, after: await photos(x.r), ok: d.state === "declined" && wiped(await infoOf(x.r)) };
  });

  // ---------- T13 mock picture: a flat, opaque sticker below the chin, nothing else changed ----------
  const EDGE = 9; // lib/sticker.ts
  /** Reads the finished picture only: finds the white cut line, then compares inside and outside it with the sources. */
  async function readSticker(jpg, photo, chin, garmentFile) {
    const { data, info } = await sharp(jpg).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const W = info.width, H = info.height, at = (x, y) => (y * W + x) * 3;
    const caption = H - Math.round(W * 0.11);
    // Photo width in the picture: a close-up is made smaller, with page colour at both sides.
    let m = 0; while (m < 200 && data[at(m, 8)] > 170) m++;
    const pw = W - 2 * m;
    const small = await sharp(photo).resize({ width: pw }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    // The cut line is pure white; the page colour and every drawn colour are not.
    const cols = new Array(W).fill(0), rows = new Array(H).fill(0);
    for (let y = 0; y < caption; y++) for (let x = 0; x < W; x++) { const i = at(x, y); if (Math.abs(x - m) > 5 && Math.abs(x - m - pw) > 5 && Math.min(data[i], data[i + 1], data[i + 2]) >= 249) { cols[x]++; rows[y]++; } }
    const x0 = cols.findIndex((n) => n > 3), x1 = cols.findLastIndex((n) => n > 3), y0 = rows.findIndex((n) => n > 3), y1 = rows.findLastIndex((n) => n > 3);
    if (x0 < 0 || x1 - x0 < 60 || y1 - y0 < 60) return { ok: false, s: "no sticker found" };
    const w = x1 - x0 + 1 - 2 * EDGE, h = y1 - y0 + 1 - 2 * EDGE;
    // The source without its empty margin (a product photo has none).
    const file = await sharp(garmentFile).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const FW = file.info.width, b = { l: FW, t: file.info.height, r: 0, b: 0 };
    for (let y = 0; y < file.info.height; y++) for (let x = 0; x < FW; x++) if (file.data[(y * FW + x) * 4 + 3] > 127) { b.l = Math.min(b.l, x); b.r = Math.max(b.r, x); b.t = Math.min(b.t, y); b.b = Math.max(b.b, y); }
    const src = { left: b.l, top: b.t, width: b.r - b.l + 1, height: b.b - b.t + 1 };
    const shape = Math.abs(h / w / (src.height / src.width) - 1); // never warped
    const cut = await sharp(garmentFile).ensureAlpha().extract(src).resize(w, h, { fit: "fill" }).raw().toBuffer();
    const alpha = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : cut[(y * w + x) * 4 + 3]);
    // Inside: the garment itself, fully opaque (8 px blocks, so weave and JPEG noise average out).
    let inside = 0, blocks = 0;
    for (let y = 0; y + 8 <= h; y += 8) for (let x = 0; x + 8 <= w; x += 8) {
      const sum = [0, 0, 0]; let full = true;
      for (let v = 0; v < 8 && full; v++) for (let u = 0; u < 8; u++) { if (alpha(x + u, y + v) < 250) { full = false; break; } const i = at(x0 + EDGE + x + u, y0 + EDGE + y + v), j = ((y + v) * w + x + u) * 4; for (let c = 0; c < 3; c++) sum[c] += data[i + c] - cut[j + c]; }
      if (full) { inside += (Math.abs(sum[0]) + Math.abs(sum[1]) + Math.abs(sum[2])) / 192; blocks++; }
    }
    inside /= blocks;
    // Cut line: distance of every pixel to the garment's outline (up to 14 px). All round, 5 to 6 px
    // out must be white and 12 to 14 px out must not be: one even line, no gaps, no halo.
    const P = 16, dw = w + 2 * P, dist = new Float32Array(dw * (h + 2 * P)).fill(99);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (alpha(x, y) < 128) continue;
      dist[(y + P) * dw + x + P] = 0;
      if (Math.min(alpha(x - 1, y), alpha(x + 1, y), alpha(x, y - 1), alpha(x, y + 1)) > 127) continue;
      for (let v = -14; v <= 14; v++) for (let u = -14; u <= 14; u++) { const q = (y + P + v) * dw + x + P + u; dist[q] = Math.min(dist[q], Math.hypot(u, v)); }
    }
    let white = 0, tried = 0, far = 0, farTried = 0;
    for (let y = -P; y < h + P; y++) for (let x = -P; x < w + P; x++) {
      const d = dist[(y + P) * dw + x + P], X = x0 + EDGE + x, Y = y0 + EDGE + y;
      if (X < 0 || X >= W || Y >= caption - 2) continue;
      const i = at(X, Y), low = Math.min(data[i], data[i + 1], data[i + 2]);
      if (d >= 5 && d <= 6) { tried++; if (low > 232) white++; }
      if (d >= 12 && d <= 14) { farTried++; if (low >= 249) far++; }
    }
    // Outside the sticker and its shadow every pixel is still the photo or the page colour.
    let worst = 0, changed = 0;
    for (let y = 0; y < caption - 8; y++) for (let x = 0; x < W; x++) {
      if ((x > x0 - 26 && x < x1 + 26 && y > y0 - 26 && y < y1 + 26) || Math.abs(x - m) < 6 || Math.abs(x - m - pw) < 6 || Math.abs(y - small.info.height) < 6) continue;
      const inPhoto = x >= m && x < m + pw && y < small.info.height, j = (y * pw + x - m) * 3;
      const d = [0, 1, 2].reduce((a, c) => a + Math.abs(data[at(x, y) + c] - (inPhoto ? small.data[j + c] : [250, 246, 241][c])), 0) / 3;
      worst = Math.max(worst, d); if (d > 24) changed++;
    }
    // Caption: height of the white letters, in pixels of a 768 px wide picture.
    let t0 = H, t1 = 0; for (let y = caption + 2; y < H; y++) for (let x = 0; x < W; x++) if (data[at(x, y)] > 200) { t0 = Math.min(t0, y); t1 = Math.max(t1, y); }
    const letters = t1 - t0 + 1, chinY = chin * (pw / (await sharp(photo).metadata()).width);
    const parts = { shape: shape < 0.02, inside: inside < 8, edge: white / tried > 0.98 && far / farTried < 0.05, outside: changed < 20, belowChin: y0 >= chinY, caption: letters >= 28 && letters < 60 };
    const bad = Object.keys(parts).filter((k) => !parts[k]);
    return { ok: W === 768 && H === 1024 && !bad.length, s: `${bad.length ? `BAD ${bad}: ` : ""}shape ${(shape * 100).toFixed(1)}% inside ${inside.toFixed(1)} edge white ${((100 * white) / tried).toFixed(1)}% (beyond it ${((100 * far) / farTried).toFixed(1)}%) changed outside ${changed} px, ${Math.round(y0 - chinY)} px below chin, letters ${letters} px` };
  }
  /** The layout for a photo with no findable face: the whole photo, smaller, and the sticker fully outside it. Reads the finished picture only. */
  async function readBeside(jpg, photo) {
    const { data, info } = await sharp(jpg).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const W = info.width, at = (x, y) => (y * W + x) * 3, caption = info.height - Math.round(W * 0.11);
    const box = (hit) => { // where at least 12 pixels of a row or column match
      const cols = new Array(W).fill(0), rows = new Array(caption).fill(0);
      for (let y = 0; y < caption - 2; y++) for (let x = 0; x < W; x++) { const i = at(x, y); if (hit(data[i], data[i + 1], data[i + 2], i)) { cols[x]++; rows[y]++; } }
      const f = (a) => [a.findIndex((n) => n >= 12), a.findLastIndex((n) => n >= 12)];
      const [l, r] = f(cols), [t, b] = f(rows);
      return { l, r, t, b, w: r - l + 1, h: b - t + 1 };
    };
    const ph = box((r, g, b) => Math.abs(r - 91) + Math.abs(g - 107) + Math.abs(b - 122) < 40); // the drawn background, up to every edge
    const white = (i) => Math.min(data[i], data[i + 1], data[i + 2]) >= 249;
    const st = box((r, g, b, i) => white(i) && white(i + 9) && white(i + 9 * W)); // the white edge, 9 px wide; a 1 px JPEG halo does not count
    if (ph.l < 0 || st.l < 0 || ph.w < 40 || ph.h < 40) return { ok: false, s: "photo or sticker not found" };
    const meta = await sharp(photo).metadata();
    const small = await sharp(photo).resize(ph.w, ph.h, { fit: "fill" }).removeAlpha().raw().toBuffer();
    // Every pixel of the photo, the face included, against the photo at that size (3 px of resampling at the border left out).
    let changed = 0;
    for (let y = 3; y < ph.h - 3; y++) for (let x = 3; x < ph.w - 3; x++) { const i = at(ph.l + x, ph.t + y), j = (y * ph.w + x) * 3; if ((Math.abs(data[i] - small[j]) + Math.abs(data[i + 1] - small[j + 1]) + Math.abs(data[i + 2] - small[j + 2])) / 3 > 24) changed++; }
    const gap = Math.max(st.l - ph.r, st.t - ph.b);
    const parts = { whole: Math.abs(ph.w - (ph.h * meta.width) / meta.height) < 3, unchanged: changed < 20, apart: gap > 8, onPage: Math.min(ph.l, ph.t, st.l, st.t) > 8 && Math.max(ph.r, st.r) < W - 8 && Math.max(ph.b, st.b) < caption - 4, sticker: st.w > 120 && st.h > 60 };
    const bad = Object.keys(parts).filter((k) => !parts[k]);
    return { ok: !bad.length, box: ph, scale: ph.w / meta.width, s: `${bad.length ? `BAD ${bad}: ` : ""}photo ${ph.w}x${ph.h}, ${changed} px changed, sticker ${st.w}x${st.h}, ${gap} px away` };
  }
  async function sampleOf(ids, photo, noCutout) {
    const gft = await newGift(req, "Arjun", ids);
    await act(gft.r, "consent", { consent: true, adult: true });
    await req.post(`${URL}/api/gifts/r/${gft.r}/fit`, { multipart: { photo: { name: "me.jpg", mimeType: "image/jpeg", buffer: photo } }, timeout: 60000 });
    if (noCutout) await hook(req, { op: "no-cutout", kind: "r", token: gft.r });
    const fin = await waitState(req, "r", gft.r, ["done", "rejected"]);
    const out = [];
    for (const f of fin.fittings) { const jpg = await (await req.get(URL + f.result.src)).body(); fs.writeFileSync(`${OUT}/t13-${noCutout ? "no-cutout" : f.garment.id}.jpg`, jpg); out.push([f.garment, jpg]); }
    return out;
  }
  try {
    const pub = path.join(__dirname, "../public");
    const standing = await drawPerson(900, 1200, 450, 330, 100), close = await drawPerson(900, 1200, 470, 560, 260);
    const rows = [];
    for (const [ids, photo, chin] of [[SHORT, standing, 460], [OTHERS, standing, 460], [["white-mandarin-shirt"], close, 898]])
      for (const [g, jpg] of await sampleOf(ids, photo)) rows.push({ id: chin === 898 ? "close-up" : g.id, ...(await readSticker(jpg, photo, chin, `${pub}/cutouts/${g.id}.webp`)) });
    check("T13 mock picture: opaque unwarped cut-out, even white edge, below the chin, nothing outside it changed, readable caption (6 garments, close-up)", rows.length === 7 && rows.every((r) => r.ok), rows.map((r) => `${r.id}: ${r.s}`).join(" | "));
    const [[g, jpg]] = await sampleOf(["white-mandarin-shirt"], standing, true);
    const card = await readSticker(jpg, standing, 460, pub + g.image);
    check("T13 a garment without a cut-out becomes a photo card in the same place", card.ok, card.s);
    const hidden = { "tilted 45": await drawPerson(900, 1200, 450, 420, 120, 45), "face at the bottom edge": await drawPerson(900, 1200, 450, 1090, 130), "tilted 90": await drawPerson(900, 1200, 450, 420, 120, 90), "upside down": await drawPerson(900, 1200, 450, 700, 130, 180), "500x4000": await drawPerson(500, 4000, 250, 2600, 90), "wide, tilted 45": await drawPerson(1600, 900, 800, 400, 100, 45) };
    const seen = [];
    for (const [name, photo] of Object.entries(hidden)) { const [[, pic]] = await sampleOf(["white-mandarin-shirt"], photo); fs.writeFileSync(`${OUT}/t13-${name.replace(/\W+/g, "-")}.jpg`, pic); seen.push({ name, ...(await readBeside(pic, photo)) }); }
    check("T13 a face the finder misses is never covered: whole photo, no pixel of it changed, sticker fully outside it", seen.length === 6 && seen.every((x) => x.ok), seen.map((x) => `${x.name}: ${x.s}`).join(" | "));
  } catch (e) {
    check("T13", false, String(e).slice(0, 300));
  }

  // ---------- T14 step focus, no speed claims in mock, whole head in frame, demo names ----------
  const page390 = (reducedMotion) => browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion });
  for (const motion of ["no-preference", "reduce"]) {
    const ctx = await page390(motion);
    try {
      const gft = await newGift(req, "Arjun", SHORT);
      const p = await ctx.newPage();
      await p.addInitScript(() => { const o = window.scrollTo.bind(window); window.__how = []; window.scrollTo = (a) => { window.__how.push(a.behavior); o(a); };
        // The first frames of each new step: is its heading above the screen, so the page shows its end?
        window.__off = []; let was = null, frames = 0; const look = () => { const el = document.querySelector("[data-testid=recipient]"), h = document.querySelector("[data-step]"); if (el && h) { if (el.dataset.state !== was) { was = el.dataset.state; frames = 0; } const b = h.getBoundingClientRect(); if (frames++ < 12 && b.top < 0) window.__off.push(`${was} frame ${frames} top ${Math.round(b.top)}`); } requestAnimationFrame(look); }; requestAnimationFrame(look); });
      await p.goto(`${URL}/r/${gft.r}`);
      await p.locator('[data-testid="consent"]').scrollIntoViewIfNeeded();
      const seen = [];
      const at = async (want) => {
        await p.waitForSelector(`[data-testid="recipient"][data-state="${want}"]`, { timeout: 60000 });
        await p.waitForTimeout(1200);
        seen.push(await p.evaluate(() => { const h = document.querySelector("[data-step]"), b = h.getBoundingClientRect(); return { text: h.textContent, top: Math.round(b.top), ok: b.top >= 0 && b.bottom < innerHeight / 2 && document.activeElement === h, y: Math.round(scrollY), header: Math.round(document.querySelector("header.top").getBoundingClientRect().bottom) }; }));
      };
      const y0 = await p.evaluate(() => Math.round(scrollY));
      // The first screen has a marked heading too, and this test itself has just scrolled past it: measure from the tap on.
      await p.evaluate(() => new Promise((ok) => { let n = 0; const f = () => (++n > 15 ? ((window.__off = []), ok()) : requestAnimationFrame(f)); f(); }));
      await p.click('[data-testid="consent"]');
      await at("consented");
      await uploadPhoto(p, fixture);
      await at("fitting");
      const wait = await p.locator('[data-testid="progress"]').innerText();
      if (motion === "reduce") check("T14 mock wait screen: no seconds, no speed claim, no AI wording", !/\d+ ?s\b|second|\bAI\b|Fitting the garments/i.test(wait) && /Making 3 sample pictures/.test(wait), wait.replace(/\s+/g, " ").slice(0, 160));
      if (motion === "reduce") {
        const gap = await p.evaluate(() => Math.round(document.querySelector(".facts").getBoundingClientRect().top - document.querySelector(".fitlist li:last-child").getBoundingClientRect().bottom));
        const lines = await p.evaluate(() => { const m = document.querySelector(".fitlist .mono"), t = m.textContent; m.textContent = "✓ ready"; const r = document.createRange(); r.selectNodeContents(m); const n = new Set([...r.getClientRects()].map((b) => Math.round(b.top))).size; m.textContent = t; return n; });
        check("T14 '✓ ready' stays on one line on a phone", lines === 1, `${lines} line(s)`);
        check("T14 the last wait row does not touch the line below it", gap >= 10, `gap ${gap} px`);
        // Every state the strip passes through: chips and bar must agree with the rows, one piece at a time.
        const states = [];
        for (const t0 = Date.now(); Date.now() - t0 < 60000; await p.waitForTimeout(150)) {
          const now = await p.evaluate(() => { const s = document.querySelector('[data-testid="progress"]'); return s && { chips: [...s.querySelectorAll(".steps span")].map((e) => e.textContent), ready: s.querySelectorAll(".fitlist li.done").length, bar: +s.querySelector(".bar").getAttribute("aria-valuenow") }; });
          if (!now) break;
          if (JSON.stringify(now) !== JSON.stringify(states.at(-1))) states.push(now);
        }
        const want = [0, 1, 2].map((n) => ({ chips: ["✓ Photo received", n ? "✓ Making the pictures" : "Making the pictures", ...(n ? [`${n} of 3 ready`] : [])], ready: n, bar: 25 * (1 + n) }));
        check("T14 mock wait strip: shows only real states, pieces turn ready one by one", JSON.stringify(states) === JSON.stringify(want), states.map((x) => `${x.chips.at(-1)} (${x.ready} rows, bar ${x.bar})`).join(" -> "));
      }
      await at("done");
      await p.locator('[data-testid="erase"]').scrollIntoViewIfNeeded();
      await p.click('[data-testid="erase"]');
      await at("expired");
      const how = await p.evaluate(() => window.__how); // before the next page load clears it
      const off = await p.evaluate(() => window.__off);
      check(`T14 the page never jumps past the new heading to the footer (motion: ${motion})`, seen.length === 4 && !off.length, off.slice(0, 5).join(", "));
      const cut = seen.filter((x) => x.header > 0 && x.y > 0);
      check(`T14 each step stops on a clean edge: site header whole or out of view (motion: ${motion})`, seen.length === 4 && !cut.length, seen.map((x) => `scroll ${x.y}, header ends ${x.header}`).join(" | "));
      if (motion === "reduce") {
        const mine = await p.locator('[data-testid="expired"]').innerText();
        await p.goto(`${URL}/g/${gft.g}`);
        const theirs = await p.locator('[data-testid="expired"]').innerText();
        const old = await newGift(req, "Arjun", ["printed-tunic"]);
        await hook(req, { op: "expire", kind: "r", token: old.r });
        await p.goto(`${URL}/r/${old.r}`);
        const timedOut = await p.locator('[data-testid="expired"]').innerText();
        check("T14 deleted results are called deleted on both screens, a timed-out gift still says expired", /Your results were deleted/.test(mine) && /These results were deleted/.test(theirs) && !/expired/i.test(mine + theirs) && /has expired/.test(timedOut), [mine, theirs, timedOut].map((x) => x.replace(/\s+/g, " ")).join(" | "));
      }
      check(`T14 each new step's heading is in view and focused (motion: ${motion})`, y0 > 200 && seen.length === 4 && seen.every((s) => s.ok) && how.length === 4 && how.every((b) => b === (motion === "reduce" ? "auto" : "smooth")), `start y=${y0}; ${seen.map((s) => `"${s.text}" top=${s.top}`).join(", ")}; ${how}`);
    } catch (e) {
      check(`T14 step focus (${motion})`, false, String(e).slice(0, 300));
    }
    await ctx.close();
  }
  try {
    // Live wording of the wait and result screens, shown by changing only `mode` in the server's answer (no Clothsy call).
    const x = await fitted(SHORT);
    const p = await phoneCtx.newPage();
    await p.route(`**/api/gifts/r/${x.r}`, async (route) => { const res = await route.fetch(); await route.fulfill({ response: res, json: { ...(await res.json()), mode: "live" } }); });
    await p.goto(`${URL}/r/${x.r}`);
    const wait = await p.locator('[data-testid="progress"]').innerText();
    await p.waitForSelector('[data-testid="result-img"]', { timeout: 60000 });
    const cap = await p.locator('[data-testid="caption"]').first().innerText();
    await p.close();
    check("T14 live screens: cited speed line and measured seconds are shown", /most results are ready in under 30 seconds/.test(wait) && !/15 to 30/.test(wait) && /\d+ s\b/.test(wait) && /AI try-on - .*Fitted in [\d.]+\ss\./.test(cap), cap);
  } catch (e) {
    check("T14 live screens", false, String(e).slice(0, 300));
  }
  try {
    const draw = (w, h, cx, cy, rad) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="#5B6B7A"/><circle cx="${cx}" cy="${cy}" r="${rad}" fill="#9B1C1C"/></svg>`)).jpeg({ quality: 95 }).toBuffer();
    // Head close to the top edge, as in a phone photo; drawn shapes, not a person.
    const cases = { tall: await draw(900, 1950, 450, 110, 90), wide: await draw(1600, 900, 800, 130, 110), "wide, head at the side": await draw(1600, 900, 1450, 130, 110), "turned by EXIF": await sharp(await draw(900, 1950, 450, 110, 90)).rotate(-90).withMetadata({ orientation: 6 }).jpeg({ quality: 95 }).toBuffer() };
    const want = { tall: 90, wide: 110, "wide, head at the side": 110, "turned by EXIF": 90 };
    const out = [];
    for (const [name, photo] of Object.entries(cases)) {
      const gft = await newGift(req, "Arjun", ["white-mandarin-shirt"]);
      await act(gft.r, "consent", { consent: true, adult: true });
      await req.post(`${URL}/api/gifts/r/${gft.r}/fit`, { multipart: { photo: { name: "me.jpg", mimeType: "image/jpeg", buffer: photo } }, timeout: 60000 });
      const fin = await waitState(req, "r", gft.r, ["done", "rejected"]);
      const jpg = await (await req.get(URL + fin.fittings[0].result.src)).body();
      // No face in these drawings: the whole photo is on the page, smaller, with nothing over it.
      const whole = await readBeside(jpg, await sharp(photo).autoOrient().toBuffer());
      const { data, info } = await sharp(jpg).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      let x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1;
      for (let y = 0; y < 930; y++) for (let x = 0; x < info.width; x++) { const i = (y * info.width + x) * 3; if (data[i] > 120 && data[i + 1] < 90 && data[i + 2] < 90) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } }
      const d = 2 * whole.scale * want[name];
      out.push({ name, ok: whole.ok && x0 > whole.box.l && x1 < whole.box.r && y0 > whole.box.t && Math.abs(x1 - x0 - d) < 6 && Math.abs(y1 - y0 - d) < 6, s: `${name} head ${x1 - x0}x${y1 - y0} expected ${d.toFixed(0)}, ${whole.s}` });
    }
    // The same with a face that is found: the photo keeps its top edge at full width, the sticker below the chin.
    const tallP = await drawPerson(900, 1950, 450, 190, 100), wideP = await drawPerson(1600, 1000, 1000, 330, 200);
    const turned = await sharp(tallP).rotate(-90).withMetadata({ orientation: 6 }).jpeg({ quality: 95 }).toBuffer();
    for (const [name, photo, upright, chin] of [["tall with a face", tallP, tallP, 320], ["wide with a face", wideP, wideP, 590], ["turned by EXIF with a face", turned, tallP, 320]]) {
      const [[g, jpg]] = await sampleOf(["white-mandarin-shirt"], photo);
      const r = await readSticker(jpg, upright, chin, path.join(__dirname, `../public/cutouts/${g.id}.webp`));
      out.push({ name, ok: r.ok, s: `${name}: ${r.s}` });
    }
    check("T14 mock picture keeps the whole head, not stretched (tall, wide, off-centre, rotated photos)", out.length === 7 && out.every((o) => o.ok), out.map((o) => o.s).join(" | "));
  } catch (e) {
    check("T14 framing", false, String(e).slice(0, 300));
  }
  // ---------- T17 keyboard only: the photo step ----------
  try {
    const p = await giverCtx.newPage(); // desktop size, no touch
    const x = await newGift(req, "Arjun", ["white-mandarin-shirt"]);
    await p.goto(`${URL}/r/${x.r}`);
    await p.click('[data-testid="consent"]');
    await p.waitForSelector('[data-testid="upload"]', { state: "attached" });
    p.on("filechooser", () => {}); // keeps the browser reporting pickers for the whole block
    const seen = [];
    let sent = false;
    for (let i = 0; i < 25 && !sent; i++) {
      await p.keyboard.press("Tab");
      const at = await p.evaluate(() => {
        const el = document.activeElement;
        if (!el || el.type !== "file") return null;
        const box = el.closest("label"), s = getComputedStyle(box), r = box.getBoundingClientRect();
        return { label: box.innerText.trim(), outline: `${s.outlineStyle} ${s.outlineWidth}`, inView: r.top >= 0 && r.bottom <= innerHeight };
      });
      if (!at) continue;
      const picker = p.waitForEvent("filechooser", { timeout: 5000 }).catch(() => null);
      await p.evaluate(() => 0); // one round trip, so the browser is already watching for the picker
      await p.keyboard.press("Enter");
      const chooser = await picker;
      seen.push({ ...at, opens: !!chooser });
      if (at.label === "Upload a photo" && chooser) { await chooser.setFiles({ name: "me.jpg", mimeType: "image/jpeg", buffer: person }); sent = true; }
    }
    check("T17 keyboard: Tab reaches both photo buttons, focus is visible on the button, Enter opens the picker", seen.length === 2 && seen[0].label === "Take a selfie" && seen[1].label === "Upload a photo" && seen.every((s) => s.opens && s.inView && s.outline === "solid 3px"), JSON.stringify(seen));
    const st = sent ? await waitState(req, "r", x.r, ["done", "rejected"]) : { state: "no photo sent" };
    check("T17 keyboard: a photo chosen that way is fitted", st.state === "done", st.state);
    await p.close();
  } catch (e) {
    check("T17", false, String(e).slice(0, 300));
  }

  // ---------- T18 sample mode says so: home, /demo, and one full gift on both pages ----------
  try {
    const said = [];
    const SAYS_CLOTHSY = /try-on by clothsy|AI-generated|made by clothsy ai(?! did)/i;
    const p = await phone2Ctx.newPage();
    const look = async (where) => {
      const t = (await p.locator("body").innerText()) + " " + (await p.locator('meta[name="description"]').getAttribute("content"));
      const bad = t.replace(/not by Clothsy AI|Clothsy AI did not make them/g, "").match(SAYS_CLOTHSY);
      said.push({ where, ok: !bad, s: bad ? bad[0] : "" });
    };
    for (const url of ["/", "/demo"]) {
      await p.goto(URL + url);
      const n = p.locator('[data-testid="sample-notice"]');
      const box = (await n.count()) ? await n.boundingBox() : null;
      const text = box ? await n.innerText() : "";
      // /demo plays the recorded gift, so its notice says that; it says samples once "Use my own photo instead" is tapped.
      const says = url === "/demo" ? /replays one gift with real Clothsy AI try-ons, recorded on 1 January 2027\. Nothing is sent to Clothsy AI/ : /samples made by our stand-in/;
      said.push({ where: `${url} notice`, ok: !!box && box.y + box.height < 844 && says.test(text), s: box ? `ends at ${Math.round(box.y + box.height)} px` : "missing" });
      if (url === "/demo") {
        await p.click('[data-testid="demo-own"]');
        await p.waitForSelector("iframe", { state: "attached" });
        said.push({ where: "/demo, own photo: notice", ok: /samples made by our stand-in/.test(await n.innerText()), s: "" });
        await p.evaluate(() => (document.querySelector('meta[name="description"]').content = "")); // it describes the recorded gift
      }
      await look(url);
    }
    const x = await newGift(req, "Arjun", SHORT);
    await p.goto(`${URL}/r/${x.r}`);
    await p.waitForSelector('[data-testid="consent"]');
    await look("gift, before the yes");
    await p.click('[data-testid="consent"]');
    await p.waitForSelector('[data-testid="upload"]', { state: "attached" });
    await look("gift, photo step");
    await uploadPhoto(p, person);
    await p.waitForSelector('[data-testid="progress"]');
    await look("gift, waiting");
    for (const [who, url] of [["recipient", `/r/${x.r}`], ["giver", `/g/${x.g}`]]) {
      await waitState(req, "r", x.r, ["done", "rejected"]);
      await p.goto(URL + url);
      await p.waitForFunction(() => document.querySelectorAll('[data-testid="result-img"]').length === 3);
      await look(`${who}, pictures`);
      const pics = await p.locator('[data-testid="result"]').evaluateAll((els) => els.map((e) => ({ cap: e.querySelector('[data-testid="caption"]').textContent, alt: e.querySelector("img").alt })));
      said.push({ where: `${who} labels`, ok: pics.length === 3 && pics.every((c) => /^Sample picture, not a real try-on/.test(c.cap) && /^Sample picture/.test(c.alt)), s: `${pics.length} pictures` });
    }
    await p.close();
    check("T18 sample mode: home, /demo and a full gift never credit Clothsy AI, the notice is on the first phone screen, all pictures say sample", said.every((s) => s.ok), said.map((s) => `${s.where}: ${s.ok ? "ok" : "BAD"} ${s.s}`).join(" | "));
  } catch (e) {
    check("T18", false, String(e).slice(0, 300));
  }

  // Nobody is dressed in sample mode, so no screen and no server answer may say so.
  try {
    const DRESSED = /tried on|on themselves|\bon you\b|\bon them\b|one try-on|try (it|them|all)\b|give a try-on|(finished|the) try-ons are not|finished try-ons|AI try-on/i;
    const seen = [], p = await phone2Ctx.newPage(), g = await phone2Ctx.newPage();
    const read = async (pg, where) => {
      const t = ((await pg.locator("body").innerText()) + " " + (await pg.locator('meta[name="description"]').getAttribute("content"))).replace(/\s+/g, " ").replace(/It is not a real AI try-on\./g, ""); // the honest "no" is wanted
      const bad = t.match(DRESSED);
      seen.push({ where, s: bad ? t.slice(Math.max(0, bad.index - 40), bad.index + 40) : t.length > 200 ? "" : "page is empty" });
    };
    const answer = async (where, res, status) => { const e = (await res.json()).error || ""; seen.push({ where, s: res.status() === status && e && !DRESSED.test(e) ? "" : `${res.status()} ${e}` }); };
    await p.goto(URL + "/"); await read(p, "/");
    await p.goto(`${URL}/demo`); // the sample gift is behind "Use my own photo instead"; the page before it is about the recorded gift
    await p.click('[data-testid="demo-own"]');
    await p.waitForSelector("iframe", { state: "attached" });
    await p.evaluate(() => (document.querySelector('meta[name="description"]').content = ""));
    await read(p, "/demo");
    const one = await newGift(req, "Arjun", ["printed-tunic"]);
    await p.goto(`${URL}/r/${one.r}`); await p.waitForSelector('[data-testid="consent"]'); await read(p, "yes page, 1 piece");
    await g.goto(`${URL}/g/${one.g}`); await g.waitForSelector('[data-testid="recipient-link"]'); await read(g, "giver, link, 1 piece");
    await hook(req, { op: "retire-garment", token: one.r });
    for (const [pg, url] of [[p, `/r/${one.r}`], [g, `/g/${one.g}`]]) { await pg.goto(URL + url); await pg.waitForSelector('[data-testid="unavailable"]'); await read(pg, `${url.slice(0, 2)} piece gone`); }
    const x = await newGift(req, "Arjun", SHORT);
    const send = () => req.post(`${URL}/api/gifts/r/${x.r}/fit`, { multipart: { photo: { name: "me.jpg", mimeType: "image/jpeg", buffer: person } } });
    await p.goto(`${URL}/r/${x.r}`); await p.waitForSelector('[data-testid="consent"]'); await read(p, "yes page, 3 pieces");
    await g.goto(`${URL}/g/${x.g}`); await g.waitForSelector('[data-testid="recipient-link"]'); await read(g, "giver, link");
    await p.click('[data-testid="consent"]'); await p.waitForSelector('[data-testid="upload"]', { state: "attached" }); await read(p, "photo step");
    await hook(req, { op: "faults", faults: Array(3).fill("PERSON_PHOTO_REJECTED") }); // one per piece
    await send(); await waitState(req, "r", x.r, ["rejected"], 30000);
    await p.waitForSelector('[data-testid="retake"]'); await read(p, "retake");
    await g.waitForSelector('[data-state="rejected"]'); await read(g, "giver, retake");
    await hook(req, { op: "faults", faults: ["GARMENT_REJECTED"] }); // one of the three pieces gets no picture
    await send();
    await p.waitForSelector('[data-testid="progress"]'); await read(p, "waiting");
    await g.waitForSelector('[data-testid="progress"]'); await read(g, "giver, waiting");
    await answer("pick too early", await req.post(`${URL}/api/gifts/r/${x.r}/pick`, { data: { pick: 0 } }), 409);
    await answer("photo twice", await send(), 409);
    await waitState(req, "r", x.r, ["done"]);
    for (const [pg, w] of [[p, "pictures"], [g, "giver, pictures"]]) { await pg.waitForFunction(() => document.querySelectorAll('[data-testid="result-img"]').length === 2); await read(pg, w); }
    await answer("no such piece", await req.post(`${URL}/api/gifts/r/${x.r}/pick`, { data: { pick: 9 } }), 400);
    await p.close(); await g.close();
    check("T18 sample mode: no page and no server answer says the clothes were tried on or shown on the person", seen.length === 18 && seen.every((x) => !x.s), `${seen.length} places; ` + seen.filter((x) => x.s).map((x) => `${x.where}: ${x.s}`).join(" | "));
  } catch (e) {
    check("T18 wording", false, String(e).slice(0, 300));
  } finally {
    await hook(req, { op: "faults", faults: [] });
  }

  // ---------- T19 "Wrap it" does what it says ----------
  try {
    const x = await newGift(req, "Arjun", ["printed-tunic", "tan-overshirt"]);
    await req.post(`${URL}/api/gifts/r/${x.r}/consent`, { data: { consent: true, adult: true } });
    await req.post(`${URL}/api/gifts/r/${x.r}/fit`, { multipart: { photo: { name: "me.jpg", mimeType: "image/jpeg", buffer: person } } });
    await waitState(req, "r", x.r, ["done"]);
    const pick = (n) => req.post(`${URL}/api/gifts/r/${x.r}/pick`, { data: { pick: n } });
    await pick(1);
    const p = await phone2Ctx.newPage();
    await p.goto(`${URL}/g/${x.g}`);
    const btn = p.locator('[data-testid="wrap"]'), status = p.getByRole("status");
    await btn.waitFor();
    const before = [(await btn.innerText()).trim(), await status.count(), (await status.allInnerTexts()).join("").trim()];
    await btn.focus();
    await p.keyboard.press("Enter");
    await p.waitForTimeout(300);
    const after = [(await btn.innerText()).trim(), (await status.allInnerTexts()).join("").trim()];
    const fits = await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    await btn.scrollIntoViewIfNeeded();
    await p.screenshot({ path: `${OUT}/t19-wrapped.png` });
    await p.waitForTimeout(4000); // the page asks for news every few seconds: the state must stay
    const stays = (await btn.innerText()).trim();
    await pick(0); // he changes his mind: the new pick is not wrapped yet
    const again = await p.waitForFunction(() => /^Wrap it/.test(document.querySelector('[data-testid="wrap"]')?.textContent || ""), null, { timeout: 10000 }).then(() => true, () => false);
    await p.close();
    check("T19 Wrap it: one press (keyboard too) shows Wrapped, a status region says it and that nothing was bought, a new pick starts unwrapped", /^Wrap it \(/.test(before[0]) && before[1] === 1 && before[2] === "" && /Wrapped$/.test(after[0]) && /^Wrapped: the tan overshirt.* for Arjun\. .*nothing was bought/.test(after[1]) && /Wrapped$/.test(stays) && fits && again, JSON.stringify({ before, after, stays, again }));
  } catch (e) {
    check("T19", false, String(e).slice(0, 300));
  }

  // ---------- T20 a broken request body is the sender's mistake: 400, never 500 ----------
  try {
    const x = await newGift(req), json = { "Content-Type": "application/json" }, got = [];
    for (const path of ["", `/r/${x.r}/consent`, `/r/${x.r}/pick`]) for (const data of ["{broken", "null", ""]) {
      const r = await fetch(`${URL}/api/gifts${path}`, { method: "POST", headers: json, body: data });
      const j = await r.json();
      got.push({ ok: r.status === 400 && j.code === "BAD_JSON" && j.error.length < 60, s: `${path.split("/").pop() || "gifts"} ${JSON.stringify(data)}: ${r.status}` });
    }
    const f = await fetch(`${URL}/api/gifts/r/${x.r}/fit`, { method: "POST", headers: json, body: "{broken" });
    got.push({ ok: f.status === 400 && (await f.json()).code === "PHOTO_REQUIRED", s: `fit: ${f.status}` });
    const st = await (await req.get(`${URL}/api/gifts/r/${x.r}`)).json();
    check("T20 broken, null or empty bodies to the POST routes answer 400 with a short message, and the gift is untouched", got.every((g) => g.ok) && st.state === "created", got.map((g) => g.s).join(" | "));
  } catch (e) {
    check("T20", false, String(e).slice(0, 300));
  }

  try {
    const p = await phoneCtx.newPage();
    let body = null;
    p.on("request", (q) => { if (q.method() === "POST" && q.url().endsWith("/api/gifts")) body = q.postDataJSON(); });
    await p.goto(`${URL}/demo`);
    const intro = await p.locator("main").innerText();
    await p.click('[data-testid="demo-start"]');
    await p.waitForSelector("iframe", { state: "attached" });
    const main = await p.locator("main").innerText();
    await p.close();
    check("T14 /demo: Maya shortlists the white shirt, overshirt and henley for Arjun, no speed claim", body?.giverName === "Maya" && body?.recipientName === "Arjun" && JSON.stringify(body?.garmentIds) === JSON.stringify(SHORT) && /Maya shortlisted three pieces for Arjun/.test(intro) && !/Priya|Tharun|60 seconds/.test(intro + main), JSON.stringify(body));
  } catch (e) {
    check("T14 demo", false, String(e).slice(0, 300));
  }

  // ---------- T12 a second server: old leftovers purged at start, live wording, key not exposed ----------
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "giftfit-t12-"));
  let srv, shop; // shop: a fake Clothsy, because live words are shown only while the credits can be read
  try {
    shop = await require(path.join(__dirname, "fake-clothsy.cjs")).startFake();
    const file = path.join(tmp, "old.db");
    const old = createClient({ url: `file:${file}` });
    await old.execute("PRAGMA journal_mode=WAL");
    await old.execute("CREATE TABLE mock_images (id TEXT PRIMARY KEY, bytes BLOB NOT NULL, created_at INTEGER NOT NULL)");
    await old.execute({ sql: "INSERT INTO mock_images VALUES('img_old',?,1)", args: [marked] });
    const has = () => ["", "-wal", "-journal"].some((s) => fs.existsSync(file + s) && fs.readFileSync(file + s).includes(MARK));
    const hadIt = has();
    old.close();
    const port = await new Promise((r) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });
    const KEY = "clothsy_live_SENTINEL_T12";
    srv = spawn(process.execPath, [path.join(__dirname, "../node_modules/next/dist/bin/next"), "start", "-H", "127.0.0.1", "-p", String(port)], {
      cwd: path.join(__dirname, ".."), stdio: "ignore",
      env: { ...process.env, CLOTHSY_MODE: "live", CLOTHSY_API_KEY: KEY, CLOTHSY_BASE_URL: shop.base, LIVE_RESERVE: "0", DATABASE_URL: `file:${file}`, DATABASE_AUTH_TOKEN: "", GIFTFIT_TEST_HOOKS: "0" },
    });
    const B = `http://127.0.0.1:${port}`;
    for (let i = 0; i < 60; i++) { if (await req.get(B + "/").then((r) => r.ok(), () => false)) break; await sleep(500); }
    for (let i = 0; i < 20 && has(); i++) await sleep(250); // no gift request yet: the start-up sweep does it
    const purged = !has();
    const check2 = createClient({ url: `file:${file}` });
    const table = (await check2.execute("SELECT name FROM sqlite_master WHERE name='mock_images'")).rows.length;
    check2.close();
    check("T12 photos left by the old version are purged at server start (table and file bytes)", hadIt && purged && table === 0, `before=${hadIt} bytesLeft=${!purged} oldTable=${table}`);
    const made = await (await req.post(`${B}/api/gifts`, { data: { garmentIds: SHORT, recipientName: "Arjun", giverName: "Maya" } })).json();
    const p = await phoneCtx.newPage();
    const served = [];
    p.on("response", (r) => served.push(r.text().catch(() => "")));
    await p.goto(B + made.recipientPath);
    const live = await p.locator('[data-testid="retention"]').innerText();
    const foot = [];
    // A gift page's footer follows its own gift, which the browser learns: read that page as shown. The others as served.
    const html = async (u) => {
      if (!u.includes("/r/")) return (await req.get(u)).text();
      const q = await phoneCtx.newPage();
      await q.goto(u);
      await q.waitForFunction(() => document.querySelector('[data-testid="footer-mode"]')?.textContent.trim(), null, { timeout: 15000 });
      const h = await q.evaluate(() => document.head.querySelector('meta[name="description"]').content + " " + document.body.innerText);
      await q.close();
      return h;
    };
    const RECORDED_FOOT = (h) => /Recorded demo: real try-ons made by Clothsy AI on 1 January 2027/.test(h) && !/Sample mode|Every result is AI-generated|made by our stand-in, not by/.test(h);
    for (const u of [B + made.recipientPath, B + "/", B + "/demo", B + "/log"]) {
      const h = await html(u);
      if (u === B + "/demo") foot.push(RECORDED_FOOT(h)); // in both modes /demo plays the recorded gift
      else foot.push(/Try-on by Clothsy AI\. Every result is AI-generated/.test(h) && !/Sample mode/.test(h));
    }
    const footMock = [];
    for (const u of ["/", "/demo", "/log", `/r/${globalThis.t1.recipientTok}`]) {
      const h = await html(URL + u);
      if (u === "/demo") footMock.push(RECORDED_FOOT(h));
      else footMock.push(/made by our stand-in, not by Clothsy AI/.test(h) && !/Try-on by Clothsy AI|AI try-on by|Every result is AI-generated/.test(h));
    }
    check("T12 footer, page description and log text follow the mode on every page (same build, both modes)", foot.length === 4 && foot.every(Boolean) && footMock.length === 4 && footMock.every(Boolean), `live=${foot} mock=${footMock}`);
    // A finished picture keeps the file name of the mode that made it, whatever mode the server is in now.
    const names = [];
    let made2;
    const aiPic = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#FAF6F1" } }).jpeg().withXmp('<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/" Iptc4xmpExt:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/compositeWithTrainedAlgorithmicMedia"/></rdf:RDF></x:xmpmeta>').toBuffer();
    for (const pic of [aiPic, globalThis.t1.bytes]) {
      const done = await (await req.post(`${B}/api/gifts`, { data: { garmentIds: ["printed-tunic"], recipientName: "Arjun", giverName: "Maya" } })).json();
      made2 = done;
      const tok = done.recipientPath.split("/").pop();
      const c = createClient({ url: `file:${file}` });
      const id = (await c.execute({ sql: "SELECT id FROM gifts WHERE recipient_token=?", args: [tok] })).rows[0].id;
      await c.execute({ sql: "UPDATE gifts SET state='done', attempt=1 WHERE id=?", args: [id] });
      await c.execute({ sql: "INSERT INTO fittings(id,gift_id,attempt,idx,garment_id,state,version,idempotency_key,started_at,result_jpeg) VALUES(?,?,1,0,'printed-tunic','done',1,?,1,?)", args: [`${id}-a1-g0`, id, `gf-${id}-a1-g0`, pic] });
      c.close();
      const got = await req.get(`${B}/api/gifts/r/${tok}/result?f=0`);
      names.push(`${got.status()} ${got.headers()["content-disposition"]}`);
    }
    check("T12 file name of a saved picture: AI try-on for a live picture, sample picture for a mock one", names[0] === '200 inline; filename="giftfit-ai-try-on.jpg"' && names[1] === '200 inline; filename="giftfit-sample-picture.jpg"', names.join(" | "));
    const card = await p.locator('[data-testid="recipient"]').innerText();
    const btn = (await p.locator('[data-testid="consent"]').innerText()).trim();
    const mp = await phoneCtx.newPage();
    const mg = await (await req.post(`${URL}/api/gifts`, { data: { garmentIds: SHORT, recipientName: "Arjun", giverName: "Maya" } })).json();
    await mp.goto(URL + mg.recipientPath);
    const btnMock = (await mp.locator('[data-testid="consent"]').innerText()).trim();
    await mp.close();
    check("T12 the consent button itself names AI training by Clothsy in live mode, and only there", btn === "I am 18 or over, agree to try them on, and agree that Clothsy AI may train its AI on my photo and results" && btnMock === "I am 18 or over and agree that my photo is used to make the sample pictures", `live="${btn}" mock="${btnMock}"`);
    // The same build in live mode keeps its own words, letter for letter.
    const lp = await phoneCtx.newPage();
    await lp.goto(B + "/");
    const words = async (pg) => (await pg.locator("main").innerText()).replace(/\s+/g, " ");
    const homeLive = (await words(lp)) + " " + (await lp.locator('meta[name="description"]').getAttribute("content"));
    await lp.goto(B + made.giverPath);
    await lp.locator('[data-testid="recipient-link"]').waitFor();
    const giverLive = await words(lp);
    await lp.close();
    const lost = [
      ...["Gift clothes they have already tried on. Shortlist up to three pieces", "They tap once, take one selfie on their own phone, see every piece on themselves and pick a favourite. You see the results and their pick before you pay.", "0 of 3 picked. They try all of them with one selfie and choose a favourite.", "The selfie itself is never shown to you. Each piece is one try-on.", "Gift clothes they have already tried on. AI try-on by Clothsy AI."].filter((t) => !homeLive.includes(t)),
      ...["They choose whether to try them on; nothing happens without their yes."].filter((t) => !giverLive.includes(t)),
      ...["See them on you before Maya buys. You take one selfie; an AI makes a try-on preview of each piece. You pick a favourite, and Maya sees the results and your pick."].filter((t) => !card.replace(/\s+/g, " ").includes(t)),
    ];
    check("T12 live mode: home, the giver's page and the yes page keep the live words", lost.length === 0, lost.join(" | "));
    const fits = () => p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    const before = await p.locator('[data-testid="retention"]').evaluate((ul) => !!(ul.compareDocumentPosition(document.querySelector('[data-testid="consent"]')) & Node.DOCUMENT_POSITION_FOLLOWING));
    const wide = [await fits()];
    await p.screenshot({ path: `${OUT}/t12-live-consent.png`, fullPage: true });
    // The closed screens after a photo was sent: declined, erased, timed out.
    const ends = [], giverEnds = [];
    for (const [state, code] of [["declined", null], ["expired", "ERASED"], ["expired", null]]) {
      const c = createClient({ url: `file:${file}`, timeout: 5000 });
      await c.execute({ sql: "UPDATE gifts SET state=?, reject_code=?, attempt=1, live_photo_at=1, version=version+1 WHERE recipient_token=?", args: [state, code, made.recipientPath.split("/").pop()] });
      c.close();
      await p.goto(B + made.recipientPath);
      ends.push(await p.locator(`[data-testid="${state}"]`).innerText());
      if (state === "expired") {
        const gp = await phone2Ctx.newPage();
        await gp.goto(B + made.giverPath);
        giverEnds.push(await gp.locator('[data-testid="expired"]').innerText());
        if (code) await gp.screenshot({ path: `${OUT}/t12-live-giver-erased.png` });
        await gp.close();
      }
      wide.push(await fits());
      await p.screenshot({ path: `${OUT}/t12-live-${code || state}.png`.toLowerCase(), fullPage: false });
    }
    check("T12 live mode: declined, erased and expired screens say what Giftfit deleted, that Clothsy AI may keep its copies up to 90 days and train on them, and whom to ask; nothing wider than a phone",
      /^Your results were deleted/.test(ends[1]) && /^This fitting has expired/.test(ends[2]) && ends.every((t) => /Giftfit (did not store your photo and )?has deleted any results it had/.test(t) && /Clothsy AI may keep its copies for up to 90 days and use them to train its AI\. To ask for earlier deletion, write to info@thatched\.ai\./.test(t) && !/35 days/.test(t)) && wide.length === 4 && wide.every(Boolean), `fits=${wide}`);
    // The giver's page must not say the pictures are gone everywhere: Clothsy may keep its copies.
    const doneTok = made2.giverPath, dg = await phone2Ctx.newPage();
    await dg.goto(B + doneTok);
    await dg.locator('[data-testid="giver-fit-0"]').waitFor();
    const doneText = await dg.locator('[data-testid="giver-watch"]').innerText();
    await dg.close();
    // The recipient's delete buttons, with results on the page and after a piece has left the catalogue.
    const dr = await phone2Ctx.newPage(), buttons = [];
    await dr.goto(B + made2.recipientPath);
    buttons.push((await dr.locator('[data-testid="erase"]').innerText()).trim());
    const rc = createClient({ url: `file:${file}`, timeout: 5000 });
    await rc.execute({ sql: `UPDATE gifts SET shortlist='["no-longer-sold"]', live_photo_at=1 WHERE recipient_token=?`, args: [made2.recipientPath.split("/").pop()] });
    rc.close();
    await dr.goto(B + made2.recipientPath);
    const goneText = await dr.locator('[data-testid="unavailable"]').innerText();
    buttons.push((await dr.locator('[data-testid="erase"]').innerText()).trim());
    wide.push(await dr.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await dr.screenshot({ path: `${OUT}/t12-live-unavailable.png` });
    await dr.close();
    check("T12 live mode: the recipient's delete buttons promise only Giftfit's copy, and the page of a retired piece says before the tap that Clothsy AI may keep its copies", buttons.length === 2 && buttons.every((t) => t === "Delete my results from Giftfit now") && !/Delete my photo/.test(goneText) && /Clothsy AI may keep its copies for up to 90 days and use them to train its AI\./.test(goneText) && wide.at(-1), `${buttons.join(" | ")} | ${goneText}`);
    check("T12 live mode: the giver's erased, expired and finished pages say Clothsy AI may keep copies up to 90 days, never that nobody can open them", giverEnds.length === 2 && /^These results were deleted from Giftfit\s+Arjun deleted them, so this link no longer shows them\./.test(giverEnds[0]) && /^This fitting has expired/.test(giverEnds[1]) && [...giverEnds, doneText].every((t) => /up to 90 days/.test(t) && !/Nobody can open them|results disappear/.test(t)), giverEnds.join(" | ").replace(/\s+/g, " "));
    await p.waitForTimeout(500);
    const all = (await Promise.all(served)).join("\n") + (await p.content());
    await p.close();
    check("T12 live mode: before consent the page says Clothsy AI keeps photo and results 90 days and trains its AI on them, unused uploads 2 days, Giftfit's copy 24 hours; no demo wording", /goes only to the try-on service \(Clothsy AI\)/.test(live) && /Giftfit does not store it/.test(live) && /Clothsy AI keeps your photo, the product image and the try-on results for 90 days, then deletes them\. This also covers a try-on that fails or is refused\. In that time it uses them to check quality and to train its AI\. Deleting them does not undo that training\./.test(live) && /If no try-on starts, Clothsy AI deletes the uploaded photo within 2 days\./.test(live) && /Giftfit keeps the results for 24 hours/.test(live) && before && /an AI makes a try-on preview/.test(card) && !/Sample mode|10 minutes|not a real AI/.test(card));
    check("T12 live mode: the key is not in anything sent to the page", all.length > 1000 && !all.includes("SENTINEL") && !all.includes("CLOTHSY_API_KEY"), `${all.length} chars searched`);
  } catch (e) {
    check("T12", false, String(e).slice(0, 300));
  } finally {
    if (srv) { srv.kill(); await new Promise((r) => (srv.exitCode !== null || srv.signalCode ? r() : srv.once("exit", r))); }
    if (shop) await shop.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  // ---------- T16 live mode: a gift closed while something is slow never starts a paid try-on ----------
  // A live-mode server talks to a fake Clothsy on this machine, which can hold or refuse any kind of call.
  const tmp16 = fs.mkdtempSync(path.join(os.tmpdir(), "giftfit-t16-"));
  const vendor = { calls: [], hold: "", refuse: "", refusals: 0, waiting: [] };
  let srv16, fake;
  try {
    const pic = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#FAF6F1" } }).jpeg().toBuffer();
    fake = http.createServer((q, s) => {
      const parts = [];
      q.on("data", (d) => parts.push(d));
      q.on("end", async () => {
        if (q.url.endsWith("/account")) { s.writeHead(200, { "Content-Type": "application/json" }); return s.end('{"credits":500,"scope":"key"}'); }
        const kind = q.method === "GET" ? "get" : q.url.endsWith("/tryons") ? "job" : Buffer.concat(parts).includes('filename="me.jpg"') ? "selfie" : "garment";
        vendor.calls.push({ kind, key: q.headers["idempotency-key"] });
        const json = (status, body, h = {}) => { s.writeHead(status, { "Content-Type": "application/json", ...h }); s.end(JSON.stringify(body)); };
        if (vendor.refuse === kind && vendor.refusals-- > 0) return json(429, { error: "Slow down.", code: "RATE_LIMITED" }, { "Retry-After": "3" });
        if (vendor.hold === kind) await new Promise((r) => vendor.waiting.push(r));
        const n = vendor.calls.length;
        if (kind === "job") return json(202, { id: `job-${n}`, status: "pending", pollUrl: `/api/v1/tryons/job-${n}` });
        if (kind !== "get") return json(201, { id: `img_fake_${kind}_${n}`, expiresAt: new Date(Date.now() + 864e5).toISOString() });
        if (q.url.endsWith("/pic")) { s.writeHead(200, { "Content-Type": "image/jpeg" }); return s.end(pic); }
        json(200, { id: q.url.split("/").pop(), status: "success", resultUrl: `http://127.0.0.1:${fake.address().port}/pic` });
      });
    });
    await new Promise((r) => fake.listen(0, "127.0.0.1", r));
    const port = await new Promise((r) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });
    const file = path.join(tmp16, "live.db");
    srv16 = spawn(process.execPath, [path.join(__dirname, "../node_modules/next/dist/bin/next"), "start", "-H", "127.0.0.1", "-p", String(port)], {
      cwd: path.join(__dirname, ".."), stdio: "ignore",
      env: { ...process.env, CLOTHSY_MODE: "live", CLOTHSY_API_KEY: "clothsy_live_SENTINEL_T16", CLOTHSY_BASE_URL: `http://127.0.0.1:${fake.address().port}/api/v1`, LIVE_RESERVE: "0", LIVE_DAILY_TRYONS: "500", LIVE_PER_VISITOR_TRYONS: "500", LIVE_STARTS_PER_MINUTE: "500", DATABASE_URL: `file:${file}`, DATABASE_AUTH_TOKEN: "", GIFTFIT_TEST_HOOKS: "0" },
    });
    const B = `http://127.0.0.1:${port}`;
    for (let i = 0; i < 60; i++) { if (await req.get(B + "/").then((r) => r.ok(), () => false)) break; await sleep(500); }
    const sql = async (q, args = []) => { const c = createClient({ url: `file:${file}`, timeout: 5000 }); try { return (await c.execute({ sql: q, args })).rows; } finally { c.close(); } };
    await sql("UPDATE live_state SET at=at-120000 WHERE k='born'"); // a new database starts nothing live for two minutes (R10 in live.cjs)
    const until = async (what, ok) => { for (let i = 0; i < 400; i++) { if (ok()) return; await sleep(50); } throw new Error(`waited 20 s for ${what}`); };
    const seen = (kind, from = 0) => vendor.calls.slice(from).filter((c) => c.kind === kind).length;
    const post = async (tok, a, opt = {}) => (await req.post(`${B}/api/gifts/r/${tok}/${a}`, { timeout: 60000, ...opt })).json();
    // A consented gift of three pieces. `crashed`: the server stopped after the selfie upload, before any try-on.
    async function start({ hold = "", refuse = "", refusals = 0, crashed = false } = {}) {
      await sql("DELETE FROM garment_uploads"); // so each case uploads its garments again
      Object.assign(vendor, { calls: [], hold, refuse, refusals, waiting: [] });
      const made = await (await req.post(`${B}/api/gifts`, { data: { garmentIds: SHORT, recipientName: "Lata", giverName: "Maya" } })).json();
      const tok = made.recipientPath.split("/").pop();
      await post(tok, "consent", { data: { consent: true, adult: true, mode: "live" } });
      const id = (await sql("SELECT id FROM gifts WHERE recipient_token=?", [tok]))[0].id;
      if (!crashed) return { tok, id, busy: post(tok, "fit", { multipart: { photo: { name: "me.jpg", mimeType: "image/jpeg", buffer: marked } } }) };
      const at = Date.now() - 20000; // past the 15 s after which a status read resumes it
      for (const [i, gm] of SHORT.entries()) await sql("INSERT INTO fittings(id,gift_id,attempt,idx,garment_id,state,version,idempotency_key,started_at) VALUES(?,?,1,?,?,'fitting',0,?,?)", [`${id}-a1-g${i}`, id, i, gm, `gf-${id}-a1-g${i}`, at]);
      await sql("UPDATE gifts SET state='fitting', attempt=1, person_image_id='img_fake_before', fit_started_at=? WHERE id=?", [at, id]);
      return { tok, id, busy: req.get(`${B}/api/gifts/r/${tok}`, { timeout: 60000 }).then((r) => r.json()) };
    }
    const cases = [
      ["a slow selfie upload", { hold: "selfie" }, "selfie", 1],
      ["a slow garment upload", { hold: "garment" }, "garment", 3],
      ["the wait before a try-on is retried", { refuse: "job", refusals: 9 }, "job", 3],
      ["the wait before the selfie upload is retried", { refuse: "selfie", refusals: 9 }, "selfie", 1],
      ["a slow garment upload after a server restart", { hold: "garment", crashed: true }, "garment", 3],
    ];
    for (const [name, opt, kind, n] of cases) for (const how of ["decline", "erase"]) {
      const label = `T16 ${how} during ${name}: no POST /tryons and no selfie sent after it, nothing stored`;
      try {
        const x = await start(opt);
        x.busy.catch(() => {});
        await until(`${n} ${kind} call(s)`, () => seen(kind) >= n);
        const closed = await post(x.tok, how);
        const mark = vendor.calls.length;
        vendor.hold = vendor.refuse = ""; // from here the vendor says yes to everything
        vendor.waiting.forEach((r) => r());
        const answer = await x.busy; // the request that was still working has finished, retries included
        await sleep(300);
        const jobs = seen("job", mark), selfies = seen("selfie", mark);
        const want = how === "erase" ? "expired" : "declined";
        const g = (await sql("SELECT state, person_image_id FROM gifts WHERE id=?", [x.id]))[0];
        const left = (await sql("SELECT COUNT(*) AS n FROM fittings WHERE gift_id=? AND (state='fitting' OR job_id IS NOT NULL OR result_jpeg IS NOT NULL OR result_alt IS NOT NULL)", [x.id]))[0].n;
        const bytes = ["", "-wal", "-journal"].some((s) => fs.existsSync(file + s) && fs.readFileSync(file + s).includes(MARK));
        const stored = Number(left) + (g.person_image_id ? 1 : 0) + (bytes ? 1 : 0);
        check(label, jobs === 0 && selfies === 0 && stored === 0 && closed.state === want && answer.state === want && g.state === want, `after the close: tryons=${jobs} selfies=${selfies} stored=${stored} state=${g.state}`);
      } catch (e) {
        vendor.hold = vendor.refuse = "";
        vendor.waiting.forEach((r) => r());
        check(label, false, String(e).slice(0, 300));
      }
    }
    // The same vendor and the same faults with nobody closing the gift: everything still goes through.
    const out = [];
    for (const opt of [{ refuse: "job", refusals: 3 }, { refuse: "selfie", refusals: 1 }, { crashed: true }]) {
      const x = await start(opt);
      await x.busy;
      let st;
      for (let i = 0; i < 30; i++) { st = await (await req.get(`${B}/api/gifts/r/${x.tok}`)).json(); if (st.state !== "fitting") break; await sleep(1000); }
      const jobs = vendor.calls.filter((c) => c.kind === "job");
      out.push({ ok: st.state === "done" && st.fittings.filter((f) => f.result).length === 3 && new Set(jobs.map((c) => c.key)).size === 3 && jobs.length === (opt.refuse === "job" ? 6 : 3), s: `${st.state} tryons=${jobs.length}` });
    }
    check("T16 a gift left open still gets its 3 try-ons after a retried try-on, a retried selfie and a restart", out.length === 3 && out.every((o) => o.ok), out.map((o) => o.s).join(" | "));
  } catch (e) {
    check("T16", false, String(e).slice(0, 300));
  } finally {
    vendor.waiting.forEach((r) => r());
    if (srv16) { srv16.kill(); await new Promise((r) => (srv16.exitCode !== null || srv16.signalCode ? r() : srv16.once("exit", r))); }
    if (fake) { fake.closeAllConnections(); fake.close(); }
    fs.rmSync(tmp16, { recursive: true, force: true });
  }

  // Sample mode sends nothing to Clothsy, so the giver's page after an erase may say the results are gone.
  try {
    const x = await newGift(req, "Arjun", SHORT);
    await act(x.r, "consent", { consent: true, adult: true });
    await act(x.r, "erase");
    const gp = await phone2Ctx.newPage();
    await gp.goto(`${URL}/g/${x.g}`);
    const t = (await gp.locator('[data-testid="expired"]').innerText()).replace(/\s+/g, " ").trim();
    await gp.close();
    check("T12 sample mode: the giver's page after an erase reads as before", t === "These results were deleted Arjun deleted them. Nobody can open them any more.", t);
  } catch (e) {
    check("T12 sample mode giver page", false, String(e).slice(0, 300));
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
