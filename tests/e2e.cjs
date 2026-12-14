// Giftfit end-to-end tests T1, T2a-d, T3 against a running server (mock adapter).
// Run: URL=http://host:port node tests/e2e.cjs   (CDP_URL=ws://... to attach to an own-browser)
// Needs the server started with GIFTFIT_TEST_HOOKS=1 and CLOTHSY_MODE=mock.
const { chromium } = require("playwright");
const fs = require("fs");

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
async function newGift(req, name = "Priya") {
  const r = await req.post(`${URL}/api/gifts`, { data: { garmentId: "kurta", recipientName: name, giverName: "Tharun" } });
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

  // ---------- T1 thin path: two phones ----------
  try {
    const t0 = Date.now();
    await giver.fill("#rn", "Priya");
    await giver.fill("#gn", "Tharun");
    await giver.click('[data-garment="kurta"]');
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
    await Promise.all([
      phone.waitForSelector('[data-testid="result-img"]', { timeout: 90000 }),
      giver.waitForSelector('[data-testid="result-img"]', { timeout: 90000 }),
    ]);
    const secs = (Date.now() - t0) / 1000;
    const capG = await giver.locator('[data-testid="caption"]').innerText();
    const capP = await phone.locator('[data-testid="caption"]').innerText();
    const altG = await giver.locator('[data-testid="result-img"]').getAttribute("alt");
    await giver.waitForTimeout(900); // let the unwrap finish
    await giver.screenshot({ path: `${OUT}/t1-giver.png`, fullPage: true });
    await phone.screenshot({ path: `${OUT}/t1-recipient.png`, fullPage: true });
    const info = await hook(req, { op: "gift", kind: "g", token: giverTok });
    const creates = info.log.filter((l) => l.method === "POST" && l.path === "/tryons");
    const src = await giver.locator('[data-testid="result-img"]').getAttribute("src");
    const img = await req.get(URL + src);
    const bytes = await img.body();
    const xmp = bytes.toString("latin1").includes("compositeWithTrainedAlgorithmicMedia");
    fs.writeFileSync(`${OUT}/t1-result.jpg`, bytes);
    check("T1 result on both screens within 90 s", secs <= 90, `${secs.toFixed(1)} s`);
    check("T1 caption on both screens", /AI try-on - fit, colour and drape may differ/.test(capG) && /may differ/.test(capP), capG);
    check("T1 alt text says AI + may differ", /AI-generated/.test(altG || "") && /may differ/.test(altG || ""), altG);
    check("T1 exactly one POST /tryons with consent true + Idempotency-Key", creates.length === 1 && creates[0].consent === 1 && /^gf-[\w-]+-a1$/.test(creates[0].idempotency_key || "") && creates[0].status === 202, JSON.stringify(creates));
    check("T1 result is JPEG with our XMP AI label", img.headers()["content-type"] === "image/jpeg" && xmp);
    check("T1 retention lines shown before consent", /35 days/.test(retention) && /24 hours/.test(retention) && /training/.test(retention));
    // keep for T2d / T3
    globalThis.t1 = { giverTok, recipientTok: recipientLink.split("/r/")[1], src };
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
    const same = Buffer.compare(res, fixture) === 0;
    const probes = [];
    for (const p of ["selfie", "photo", "person", "upload", "original"]) {
      const r = await req.get(`${URL}/api/gifts/g/${giverTok}/${p}`);
      const ct = r.headers()["content-type"] || "";
      probes.push(`${p}:${r.status()}`);
      if (ct.startsWith("image/")) probes.push("IMAGE!");
    }
    const cols = (await hook(req, { op: "selfie-bytes-in-our-tables" })).columns;
    check("T3 giver JSON has no selfie fields/ids", !leaks);
    check("T3 giver result is not the selfie bytes", !same);
    check("T3 no giver URL serves an image other than the result", !probes.includes("IMAGE!"), probes.join(" "));
    check("T3 gifts table has no selfie column (only result_jpeg blob)", !cols.some((c) => /selfie|photo_bytes|person_bytes/.test(c)) && cols.includes("person_image_id"), cols.filter((c) => /image|jpeg/.test(c)).join(","));
  } catch (e) {
    check("T3", false, String(e).slice(0, 300));
  }

  // ---------- T2a double consent within 1 s on two devices -> one API call ----------
  try {
    const gft = await newGift(req, "Meera");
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
    await a.waitForSelector('[data-testid="result-img"]', { timeout: 30000 });
    await b.waitForSelector('[data-testid="result-img"]', { timeout: 30000 });
    const info = await hook(req, { op: "gift", kind: "r", token: gft.r });
    const creates = info.log.filter((l) => l.method === "POST" && l.path === "/tryons");
    const uploads = info.log.filter((l) => l.method === "POST" && l.path === "/images");
    check("T2a two taps within 1 s -> one POST /tryons, one result", tapGap < 1000 && creates.length === 1 && fin.state === "done" && info.charged === 1, `taps ${tapGap} ms, creates=${creates.length}, person uploads=${uploads.length}, charged=${info.charged}`);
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
    const creates = info.log.filter((l) => l.method === "POST" && l.path === "/tryons");
    check("T2b PERSON_PHOTO_REJECTED -> retake prompt with the API reason", /clear photo of one adult/i.test(txt), txt.slice(0, 120));
    check("T2b retake succeeds with a new key, one charge", creates.length === 2 && creates[0].status === 422 && creates[0].code === "PERSON_PHOTO_REJECTED" && creates[1].status === 202 && creates[0].idempotency_key !== creates[1].idempotency_key && info.charged === 1, creates.map((c) => `${c.idempotency_key}:${c.status}`).join(" "));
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
    const creates = info.log.filter((l) => l.method === "POST" && l.path === "/tryons");
    const keys = new Set(creates.map((c) => c.idempotency_key));
    check("T2c 429,429,202 with the same Idempotency-Key, one charge", fin.state === "done" && creates.length === 3 && keys.size === 1 && creates.map((c) => c.status).join(",") === "429,429,202" && info.charged === 1 && credits0 - info.credits === 1, `${creates.map((c) => `${c.status}#${c.attempt}`).join(" ")} key=${[...keys][0]} charged=${info.charged} creditsSpent=${credits0 - info.credits}`);
  } catch (e) {
    check("T2c", false, String(e).slice(0, 300));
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
    const rr = await req.get(`${URL}/api/gifts/r/${recipientTok}/result`);
    check("T2d expired: state expired, UI says 'This fitting has expired'", st.state === "expired" && /This fitting has expired/.test(exText) && st.result === null);
    check("T2d expired: result URLs return 410 JSON, no image bytes", r.status() === 410 && !ct.startsWith("image/") && body.length < 200 && rr.status() === 410, `${r.status()} ${ct} ${body.length}B; recipient ${rr.status()}`);
  } catch (e) {
    check("T2d", false, String(e).slice(0, 300));
  }

  // log viewer renders
  try {
    const lp = await giverCtx.newPage();
    await lp.goto(`${URL}/log`);
    await lp.waitForSelector('[data-testid="log"] tbody tr');
    await lp.screenshot({ path: `${OUT}/log-viewer.png`, fullPage: false });
    const t = await lp.locator('[data-testid="log"]').innerText();
    check("Log viewer lists calls with Idempotency-Key and retries", /gf-/.test(t) && /retry 1/.test(t) && /RATE_LIMITED/.test(t));
  } catch (e) {
    check("log viewer", false, String(e).slice(0, 200));
  }

  fs.writeFileSync(`${OUT}/results.json`, JSON.stringify(results, null, 1));
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  await browser.close().catch(() => {});
  process.exit(failed ? 1 : 0);
})();
