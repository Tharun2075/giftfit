// A fake Clothsy API on 127.0.0.1 for live-mode tests. It never talks to the real service.
//
//   const { startFake } = require("./fake-clothsy.cjs");
//   const fake = await startFake({ delayMs: 500, credits: 100 });
//   ...start the app with CLOTHSY_MODE=live CLOTHSY_API_KEY=fake CLOTHSY_BASE_URL=fake.base
//   fake.set({ credits: 0 });  fake.starts;  await fake.close();
//
// Settings (startFake(...) or fake.set(...), at any time):
//   delayMs       time from an accepted start to its result
//   credits       what GET /account reports; a finished picture takes one
//   refuseKey     true: every call answers 401 INVALID_API_KEY
//   noAccount     true: GET /account answers 500, so the credits cannot be read
//   accountMs     GET /account answers only after this many ms
//   accountBlips  this many GET /account answer 502, then it works again
//   down          503 or 502: every POST /tryons answers that (uploads and /account still work)
//   busy          this many POST /tryons answer 429 with `retryAfter` seconds (it counts down)
//   fail          part of a garment title: that piece ends as "failed"
//   format        what a result file is: jpeg, png, webp, or html (a page instead of a picture)
//   broke         true: every POST /tryons answers 402 INSUFFICIENT_CREDITS
//   silent        "hang" or "cut": a POST /tryons is accepted and started, but its answer never arrives
//   uploadMs      time an upload takes
//   rejectPhoto   true: every POST /tryons answers 422 PERSON_PHOTO_REJECTED
// Read: fake.result (the picture bytes), fake.files (the same picture per format), fake.posts (every POST /tryons: at, key, body, status),
//   fake.starts (accepted ones, a repeated key once), fake.uploads, fake.calls (every request of any kind), fake.state (settings, with credits left).
// By hand: node tests/fake-clothsy.cjs 4010 '{"delayMs":9000}'; then POST /_set and GET /_state.
const http = require("node:http");
const sharp = require("sharp");

const XMP = `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about=""
 xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/"
 Iptc4xmpExt:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/compositeWithTrainedAlgorithmicMedia" xmp:CreatorTool="Clothsy AI"/></rdf:RDF></x:xmpmeta>
<?xpacket end="w"?>`;

async function startFake(settings = {}, port = 0) {
  const state = { delayMs: 500, credits: 100, refuseKey: false, noAccount: false, accountBlips: 0, accountMs: 0, down: 0, busy: 0, retryAfter: 1, fail: "", format: "jpeg", rejectPhoto: false, broke: false, silent: "", uploadMs: 0, ...settings };
  const result = await sharp({ create: { width: 600, height: 800, channels: 3, background: "#A8A09A" } })
    .composite([{ input: Buffer.from('<svg width="600" height="800"><circle cx="300" cy="200" r="90" fill="#B8A26A"/><rect x="170" y="310" width="260" height="380" rx="40" fill="#f4f1ea"/><text x="300" y="770" font-size="34" text-anchor="middle" fill="#fff">FAKE CLOTHSY RESULT</text></svg>') }])
    .jpeg({ quality: 88 }).withXmp(XMP).toBuffer();
  const picture = sharp(result).keepMetadata();
  const files = { jpeg: result, png: await picture.clone().png().toBuffer(), webp: await picture.clone().webp().toBuffer(), html: Buffer.from("<!doctype html><p>Not a picture</p>") };
  const posts = [], starts = [], jobs = new Map();
  let uploads = 0, calls = 0;
  const fails = (job) => !!state.fail && job.title.toLowerCase().includes(state.fail.toLowerCase());
  const end = (job) => { if (!job.ended) { job.ended = true; if (!fails(job)) state.credits--; } };
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    const json = (status, o, h = {}) => { res.writeHead(status, { "content-type": "application/json", ...h }); res.end(JSON.stringify(o)); return status; };
    const p = new URL(req.url, "http://x").pathname.replace(/^\/api\/v1/, "");
    if (p === "/_set") { Object.assign(state, JSON.parse(body.toString() || "{}")); return json(200, state); }
    if (p === "/_state") return json(200, { ...state, uploads, starts: starts.length, posts: posts.map(({ at, key, status }) => ({ at, key, status })) });
    calls++;
    if (p.startsWith("/results/")) { const b = files[state.format]; res.writeHead(200, { "content-type": "image/jpeg", "content-length": b.length }); return res.end(b); } // the header always says JPEG: the app must look at the bytes
    if (state.refuseKey) return json(401, { error: "This API key is not valid.", code: "INVALID_API_KEY" });
    if (p === "/account") for (const j of jobs.values()) if (Date.now() >= j.readyAt) end(j); // charged when it ends, whether or not anybody asks for the picture
    if (p === "/account" && state.accountMs) await new Promise((r) => setTimeout(r, state.accountMs));
    if (p === "/account" && state.accountBlips > 0) { state.accountBlips--; return json(502, { error: "Bad gateway.", code: "UNAVAILABLE" }); }
    if (p === "/account") return state.noAccount ? json(500, { error: "No answer.", code: "INTERNAL_ERROR" }) : json(200, { credits: state.credits, scope: "key" });
    if (req.method === "POST" && p === "/images") { if (state.uploadMs) await new Promise((r) => setTimeout(r, state.uploadMs)); uploads++; return json(201, { id: `img_${uploads}`, expiresAt: new Date(Date.now() + 864e5).toISOString() }); }
    if (req.method === "POST" && p === "/tryons") {
      const key = req.headers["idempotency-key"], text = body.toString();
      const post = { at: Date.now(), key, body: text, status: 0 };
      posts.push(post);
      const no = (status, code, h) => (post.status = json(status, { error: `Fake ${code}.`, code }, h));
      if (state.busy > 0) { state.busy--; return no(429, "RATE_LIMITED", { "retry-after": String(state.retryAfter) }); }
      if (state.down) return no(state.down, state.down === 502 ? "START_FAILED" : "UNAVAILABLE");
      if (state.rejectPhoto) return no(422, "PERSON_PHOTO_REJECTED");
      if (state.broke) return no(402, "INSUFFICIENT_CREDITS");
      let job = [...jobs.values()].find((j) => j.key === key);
      if (!job) {
        if (state.credits - [...jobs.values()].filter((j) => !j.ended).length <= 0) return no(402, "INSUFFICIENT_CREDITS");
        job = { id: `try_${jobs.size + 1}`, key, title: String(JSON.parse(text).title ?? ""), readyAt: Date.now() + state.delayMs, ended: false };
        jobs.set(job.id, job);
        starts.push(post);
      }
      post.status = 202;
      if (state.silent) return state.silent === "cut" ? req.socket.destroy() : undefined;
      return json(202, { id: job.id, status: "pending", pollUrl: `/api/v1/tryons/${job.id}` });
    }
    const job = jobs.get(p.replace("/tryons/", ""));
    if (!job) return json(404, { error: "Not found.", code: "NOT_FOUND" });
    if (Date.now() < job.readyAt) return json(200, { id: job.id, status: "pending" });
    const failed = fails(job);
    end(job);
    return json(200, failed ? { id: job.id, status: "failed", message: "The try-on could not be created." } : { id: job.id, status: "success", resultUrl: `http://127.0.0.1:${server.address().port}/results/${job.id}.jpg` });
  });
  await new Promise((r) => server.listen(port, "127.0.0.1", r));
  return {
    base: `http://127.0.0.1:${server.address().port}/api/v1`, result, files, posts, starts, state,
    get uploads() { return uploads; },
    get calls() { return calls; },
    set: (o) => Object.assign(state, o),
    close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }),
  };
}
module.exports = { startFake };

if (require.main === module)
  startFake(JSON.parse(process.argv[3] || "{}"), Number(process.argv[2]) || 4010).then((f) => console.log(`fake Clothsy: CLOTHSY_BASE_URL=${f.base}`));
