// Every on-screen text that is true in only one mode. The server sends the mode.
// live: the photo goes to Clothsy AI, which makes the try-on; Giftfit only passes it through.
// mock: Clothsy AI is never called; our stand-in holds the photo (mock_uploads in lib/db.ts)
//       and puts a garment picture on it, or beside it when no face is found. Never claim AI, a fit or a speed here.
// recorded: /demo only. Nothing is sent anywhere: real Clothsy AI results of RECORDED_ON, shipped with the app, are shown
//       again after the time each one took. The person in them is AI-generated. Never say "live" here.
// Put any new claim about the photo, the pictures or the service in this file, for every mode.
export type Mode = "mock" | "live" | "recorded";
export const RECORDED_ON = "1 January 2027"; // the day of every run in public/recorded/recorded.json
type Copy = {
  site: string; // page description
  headline: [string, string]; // home page, two lines
  pitch: string; // under the headline
  counter: string; // after "2 of 3 picked."
  perPiece: string; // under the "Make the gift link" button
  /** Consent page, first sentence. */
  invite: (n: number, giver: string) => string;
  /** Giver's page before the recipient has answered, and while a rejected photo is retaken. */
  choice: (n: number) => string;
  retake: string;
  /** One piece without a finished picture; the reason follows on the recipient's page. */
  missed: (garment: string) => string;
  gone: string; // a piece has left the catalogue: "can't be ... any more"
  /** Short answers from the server, shown as they are. */
  busy: string;
  notReady: string;
  badPick: string;
  // Why one piece has no picture: the garment was refused, the call did not start or finish, and what the giver is told.
  garmentNo: string;
  noStart: string;
  noFinish: string;
  noResult: string; // the service never finished it
  pieceNo: string;
  notice?: string; // first thing on the home page and /demo, before any picture
  footer: string;
  log: string;
  how: (n: number) => string;
  /** Keep the 10 minutes in step with PHOTO_LIMIT_MS in lib/gifts.ts. */
  retention: (giver: string) => string[];
  /** Consent button: names every use of the photo that needs a yes. */
  agree: (n: number) => string;
  closed: string;
  expired: string;
  kept: string; // under the finished pictures
  /** Delete buttons on the recipient's page: under the results, and when a piece has left the catalogue. */
  eraseResults: string;
  eraseUnavailable: string;
  erasedTitle?: string; // the recipient's page after a delete, if not "Your results were deleted"
  eraseNote?: string; // read before the tap on the second one
  /** The giver's page once the results are gone: deleted by the recipient, or timed out. */
  giverErased: { title: string; text: (name: string) => string };
  giverExpired: string;
  giverKept: string; // under the finished pictures on the giver's page
  waiting: (n: number, who: string) => string;
  /** ready: pieces finished so far. Name only what has really happened; the last one is now. */
  steps: (ready: number, n: number) => string[];
  working: string;
  turn: string; // a piece held back until a start is free (live only)
  /** After this many seconds the wait says more. The newest line that applies is shown. */
  slow: [number, string][];
  speed: string;
  noCredit: string; // after a try-on that did not work
  resultOn: (name: string) => string;
  /** Giver's heading before a pick; done: finished pictures. */
  doneFor: (name: string, done: number) => string;
  /** Recipient's heading when the gift is one piece. */
  doneYou: (garment: string) => string;
  caption: string; // beside the picture; a sample also has it in the picture itself
  file: string; // name of a saved picture; the server adds the ending that fits its type
  alt: (name: string, garment: string) => string;
};

// Live photo lines. Sources, read 2027-01-01: clothsyai.fabricvton.com/tos section 5 "Images kept for
// review" (90 days, quality checks, AI training from 22 December 2026; failed and refused try-ons
// included) and /docs/api/images "Privacy and deletion" ("deleted automatically within 2 days of upload").
// Both pages changed within two weeks: read them again before each release.
const ASK = "To ask for earlier deletion, write to info@thatched.ai."; // the contact in app/layout.tsx

export const COPY: Record<Mode, Copy> = {
  live: {
    site: "Gift clothes they have already tried on. AI try-on by Clothsy AI.",
    headline: ["Gift clothes they have", "already tried on."],
    pitch: "Shortlist up to three pieces and send a link. They tap once, take one selfie on their own phone, see every piece on themselves and pick a favourite. You see the results and their pick before you pay.",
    counter: "They try all of them with one selfie and choose a favourite.",
    perPiece: "Each piece is one try-on.",
    invite: (n, giver) => `See ${n > 1 ? "them" : "it"} on you before ${giver} buys.`,
    choice: (n) => `They choose whether to try ${n > 1 ? "them" : "it"} on; nothing happens without their yes.`,
    retake: "The last photo did not give a try-on, so we asked for a new one.",
    missed: (garment) => `The ${garment} could not be tried on`,
    gone: "tried on or picked",
    busy: "This gift is already being tried on.",
    notReady: "The try-ons are not ready yet.",
    badPick: "Pick one of the finished try-ons.",
    garmentNo: "This garment can't be tried on virtually.",
    noStart: "This try-on could not start.",
    noFinish: "That try-on did not finish. Try another photo.",
    noResult: "Clothsy AI did not finish this try-on.",
    pieceNo: "This piece could not be tried on.",
    footer: "Try-on by Clothsy AI. Every result is AI-generated: fit, colour and drape may differ from the real garment.",
    log: "Every call Giftfit makes to the Clothsy AI API, retries included. Same Idempotency-Key on a retry means one try-on and at most one credit.",
    how: (n) => `You take one selfie; an AI makes a try-on preview${n > 1 ? " of each piece" : ""}.`,
    retention: () => [
      "Your selfie goes only to the try-on service (Clothsy AI). Giftfit does not store it, and the giver never sees it.",
      "Clothsy AI keeps your photo, the product image and the try-on results for 90 days, then deletes them. This also covers a try-on that fails or is refused. In that time it uses them to check quality and to train its AI. Deleting them does not undo that training.",
      "If no try-on starts, Clothsy AI deletes the uploaded photo within 2 days.",
      "Giftfit keeps the results for 24 hours, then deletes them. You can delete Giftfit's copy sooner.",
      "Giftfit itself never uses your photo for training.",
    ],
    agree: (n) => `I am 18 or over, agree to try ${n > 1 ? "them" : "it"} on, and agree that Clothsy AI may train its AI on my photo and results`,
    closed: `Giftfit did not store your photo and has deleted any results it had. Clothsy AI may keep its copies for up to 90 days and use them to train its AI. ${ASK}`,
    expired: `Giftfit has deleted any results it had. If you sent a photo, Giftfit did not store it, but Clothsy AI may keep its copies for up to 90 days and use them to train its AI. ${ASK}`,
    kept: "Giftfit deletes the pictures after 24 hours.",
    eraseResults: "Delete my results from Giftfit now",
    eraseUnavailable: "Delete my results from Giftfit now",
    eraseNote: "Giftfit did not store your photo. Clothsy AI may keep its copies for up to 90 days and use them to train its AI.",
    giverErased: {
      title: "These results were deleted from Giftfit",
      text: (name) => `${name} deleted them, so this link no longer shows them. Clothsy AI may keep its copies for up to 90 days and use them to train its AI.`,
    },
    giverExpired: "Giftfit keeps results for 24 hours and links for 7 days. If a photo was sent, Clothsy AI may keep its copies for up to 90 days and use them to train its AI.",
    giverKept: "Giftfit deletes these results 24 hours after they were made. Clothsy AI may keep its copies for up to 90 days.",
    waiting: (n, who) => `Trying ${n > 1 ? `${n} pieces` : "it"} on ${who}`,
    steps: (ready, n) => ["Photo received", n > 1 ? "Fitting the pieces" : "Fitting the piece", ...(ready > 0 ? [`${ready} of ${n} ready`] : [])],
    working: "fitting...",
    turn: "waiting its turn",
    slow: [
      [30, "This is taking longer than usual."],
      [60, "This is taking longer than usual. The page keeps checking, so you can leave it open: the pictures appear here when they are ready."],
    ],
    // Source: clothsyai.fabricvton.com/docs/api, "Most results are ready in under 30 seconds."
    speed: "Clothsy AI says most results are ready in under 30 seconds.",
    noCredit: " No credit was used.",
    resultOn: (name) => `On ${name}`,
    doneFor: (name, done) => `${name} tried on ${done > 1 ? `${done} pieces` : "your pick"}`,
    doneYou: (garment) => `You in the ${garment}`,
    caption: "AI try-on - fit, colour and drape may differ",
    file: "giftfit-ai-try-on",
    alt: (name, garment) => `AI-generated try-on preview of ${name} wearing the ${garment}. Fit, colour and drape may differ from the real garment.`,
  },
  mock: {
    site: "Gift clothes they have already picked. Sample mode: pictures are made by a stand-in.",
    notice: "Sample mode: the try-on pictures are samples made by our stand-in. They are not real try-ons, and Clothsy AI did not make them.",
    // Nobody is dressed in anything here: say "sample picture", never "tried on" or "on you".
    headline: ["Gift clothes they have", "already picked."],
    pitch: "Shortlist up to three pieces and send a link. They tap once, take one selfie on their own phone, get a sample picture for every piece and pick a favourite. You see the pictures and their pick before you pay.",
    counter: "They get a sample picture for each one from one selfie, and choose a favourite.",
    perPiece: "Each piece gets one sample picture.",
    invite: (n, giver) => `Tell ${giver} ${n > 1 ? "which one you like" : "if you like it"} before ${giver} buys.`,
    choice: () => "They choose whether to take part; nothing happens without their yes.",
    retake: "The last photo did not give a sample picture, so we asked for a new one.",
    missed: (garment) => `There is no sample picture for the ${garment}`,
    gone: "shown or picked",
    busy: "The sample pictures for this gift are already being made.",
    notReady: "The sample pictures are not ready yet.",
    badPick: "Pick one of the finished sample pictures.",
    garmentNo: "No picture can be made from this garment photo.",
    noStart: "The sample picture could not be started.",
    noFinish: "That sample picture did not finish. Try another photo.",
    noResult: "That sample picture did not finish.",
    pieceNo: "There is no sample picture for this piece.",
    footer: "Sample mode: try-on pictures are made by our stand-in, not by Clothsy AI. They show a garment picture on or beside the photo, not how it would fit.",
    log: "Sample mode: these calls go to our stand-in for the Clothsy AI API, not to Clothsy AI, and no real credit is used. Retries are included. Same Idempotency-Key on a retry means one try-on.",
    how: (n) => `This is sample mode: you take one selfie, and we put a picture of ${n > 1 ? "each piece" : "the piece"} on or beside it. It is not a real AI try-on.`,
    retention: (giver) => [
      "Sample mode: your selfie is not sent to Clothsy AI. A stand-in on Giftfit's own server holds it while your pictures are made.",
      "Your selfie is deleted as soon as the pictures are finished or the fitting stops, and always within 10 minutes.",
      `The finished pictures show your photo with a picture of the clothes on or beside it. ${giver} sees those pictures, not the selfie file.`,
      "The finished pictures are kept for 24 hours, then deleted. You can delete them sooner.",
      "Giftfit never uses your photo for training.",
    ],
    agree: (n) => `I am 18 or over and agree that my photo is used to make the sample picture${n > 1 ? "s" : ""}`,
    closed: "The photo you sent has been deleted.",
    expired: "Any photo you sent and any finished pictures have been deleted.",
    kept: "The pictures are deleted after 24 hours.",
    eraseResults: "Delete my results now",
    eraseUnavailable: "Delete my photo and results now",
    giverErased: { title: "These results were deleted", text: (name) => `${name} deleted them. Nobody can open them any more.` },
    giverExpired: "Results are kept for 24 hours, links for 7 days.",
    giverKept: "These results disappear 24 hours after they were made.",
    waiting: (n) => (n > 1 ? `Making ${n} sample pictures` : "Making a sample picture"),
    steps: (ready, n) => ["Photo received", n > 1 ? "Making the pictures" : "Making the picture", ...(ready > 0 ? [`${ready} of ${n} ready`] : [])],
    working: "making...",
    turn: "making...",
    slow: [],
    speed: "The sample pictures appear here when they are ready.",
    noCredit: "",
    resultOn: (name) => `With ${name}'s photo`,
    doneFor: (name, done) => `${name}'s sample ${done > 1 ? "pictures are" : "picture is"} ready`,
    doneYou: () => "Your sample picture is ready",
    caption: "Sample picture, not a real try-on",
    file: "giftfit-sample-picture",
    alt: (name, garment) => `Sample picture: the ${garment} shown with the photo ${name} sent. Not a real try-on.`,
  },
  recorded: {
    site: `Gift clothes they have already tried on. This demo replays real Clothsy AI try-ons recorded on ${RECORDED_ON}.`,
    notice: `This demo replays one gift with real Clothsy AI try-ons, recorded on ${RECORDED_ON}. Nothing is sent to Clothsy AI and no credit is used.`,
    headline: ["Gift clothes they have", "already tried on."],
    pitch: "Maya shortlisted three pieces. Arjun says yes, sends one selfie and picks a favourite. Maya sees the try-ons and the pick before she pays.",
    counter: "Arjun tries all of them with one selfie and chooses a favourite.",
    perPiece: "Each piece is one recorded try-on.",
    invite: (n, giver) => `You are playing Arjun. See ${n > 1 ? "them" : "it"} on him before ${giver} buys.`,
    choice: (n) => `They choose whether to try ${n > 1 ? "them" : "it"} on; nothing happens without their yes.`,
    retake: "The replay stopped. It can be started again.",
    missed: (garment) => `There is no recorded try-on of the ${garment}`,
    gone: "tried on or picked",
    busy: "This gift is already being replayed.",
    notReady: "The recorded try-ons are not ready yet.",
    badPick: "Pick one of the finished try-ons.",
    garmentNo: "There is no recorded try-on of this piece.",
    noStart: "The replay could not start.",
    noFinish: "The replay did not finish.",
    noResult: "The replay did not finish.",
    pieceNo: "There is no recorded try-on of this piece.",
    footer: `Recorded demo: real try-ons made by Clothsy AI on ${RECORDED_ON}, of an AI-generated person. Fit, colour and drape may differ from the real garment.`,
    log: `These rows are a replay, not requests. Each one stands for a real Clothsy AI try-on recorded on ${RECORDED_ON}, with the time it took then. This gift sent nothing to Clothsy AI and used no credit.`,
    how: (n) => `His selfie is already chosen, and Clothsy AI made ${n > 1 ? "these try-ons" : "this try-on"} from it on ${RECORDED_ON}.`,
    retention: (giver) => [
      "Arjun is an AI-generated person. This demo never asks for a photo of you.",
      "Nothing is sent to Clothsy AI. The recorded try-ons are shown again, each after the time it took then.",
      `${giver} sees the try-ons and the pick, not the selfie.`,
      "This demo gift closes after 24 hours, or sooner if you delete it. The recorded pictures are part of the demo and stay in it.",
    ],
    agree: (n) => `Say yes as Arjun (an adult, AI-generated) and try ${n > 1 ? "them" : "it"} on`,
    closed: "This demo gift is gone. The recorded pictures are part of the demo and stay in it.",
    expired: "This demo gift has ended. The recorded pictures are part of the demo and stay in it.",
    kept: "This demo gift closes after 24 hours. The recorded pictures are part of the demo and stay in it.",
    eraseResults: "Delete this demo gift now",
    eraseUnavailable: "Delete this demo gift now",
    erasedTitle: "This demo gift was deleted",
    giverErased: { title: "This demo gift was deleted", text: (name) => `${name} deleted it, so this link no longer shows the try-ons. The recorded pictures are part of the demo and stay in it.` },
    giverExpired: "A demo gift closes 24 hours after its try-ons are shown. The recorded pictures are part of the demo and stay in it.",
    giverKept: "This demo gift closes after 24 hours.",
    waiting: (n) => `Replaying ${n > 1 ? `${n} recorded try-ons` : "one recorded try-on"}`,
    steps: (ready, n) => ["Selfie chosen", "Replaying the wait", ...(ready > 0 ? [`${ready} of ${n} ready`] : [])],
    working: "replaying...",
    turn: "replaying...",
    slow: [],
    speed: `Each piece takes the time it took on ${RECORDED_ON}.`,
    noCredit: "",
    resultOn: (name) => `On ${name}`,
    doneFor: (name, done) => `${name} tried on ${done > 1 ? `${done} pieces` : "your pick"}`,
    doneYou: (garment) => `Arjun in the ${garment}`,
    caption: `Real Clothsy AI try-on, recorded ${RECORDED_ON}. Fit, colour and drape may differ`,
    file: "giftfit-recorded-ai-try-on",
    alt: (name, garment) => `Recorded AI try-on of ${name}, an AI-generated person, wearing the ${garment}. Fit, colour and drape may differ from the real garment.`,
  },
};

/** /demo: the recorded gift, and the way to play it with the visitor's own photo. */
export const DEMO_COPY = {
  homeGarment: "Tan overshirt with chest pockets",
  homeWho: "On Arjun",
  homePick: "Arjun's pick",
  homeCaption: `Real Clothsy AI try-on, recorded ${RECORDED_ON}. Arjun is an AI-generated person. Fit, colour and drape may differ.`,
  homeAlt: "Recorded AI try-on of Arjun, an AI-generated person, wearing the tan overshirt with chest pockets.",
  intro: "You play both people: Maya shortlisted three pieces for Arjun. Say yes as Arjun, send his AI-generated selfie, pick a favourite, and watch the try-ons and the pick land on Maya's screen.",
  selfieTitle: "Arjun's selfie",
  selfieLabel: "AI-generated person",
  selfieNote: "Already chosen for you. No photo of yours is needed.",
  send: "Send this selfie",
  handoff: "Arjun's pick is in. See it on Maya's phone",
  measured: (s: number) => `Recorded on ${RECORDED_ON}: ${s} s`,
  own: "Use my own photo instead",
  /** Beside that choice. live: the site runs in live mode; whether a try-on is free right now is asked after the tap. */
  ownNote: {
    live: "Adults only. Clothsy AI makes new try-ons from your photo while live try-ons are available. Otherwise you get sample pictures, and the page says why.",
    mock: "Adults only. You get sample pictures made by our stand-in: not real try-ons, and not made by Clothsy AI.",
  },
};

/** Why a live site is showing samples. First words of the notice on a gift, the home page and /demo. */
export const OFF_NOTICE = {
  down: "The live try-on service is not available right now, so these are sample pictures.",
  used_up: "Today's live try-ons are used up, so these are sample pictures.",
};

/** The live service failed a gift that had its yes. photoSent: a photo of this gift has gone to Clothsy AI. */
/** Just after a restart the first live start waits up to two minutes (settleMs in live.ts). */
export const HELD = (seconds: number) => `Giftfit has just started up. Your photo waits on this phone and has not gone to Clothsy AI. It is sent by itself in about ${seconds} s, so keep this page open.`;

export const LIVE_FAILED = {
  title: "The live try-on did not work",
  why: {
    down: "The live try-on service is not available right now.",
    used_up: "Today's live try-ons are used up.",
  },
  photo: (photoSent: boolean) => (photoSent ? "You sent a photo to Clothsy AI, and Giftfit did not store it. You would need to take a new one." : "No photo was sent."),
  noCredit: "No credit was used.",
  again: "Try again",
  samples: "See sample pictures instead",
  samplesNote: "Sample pictures are not real try-ons. You read how they are made first, and nothing happens until you agree.",
  giver: (name: string) => `${name} can try again or choose sample pictures instead.`,
};

/** A gift that became a sample gift after its photo had gone to Clothsy AI: that photo is still theirs to delete. */
export const AFTER_LIVE = {
  consent: "The photo you sent earlier went to Clothsy AI for the live try-on. It is not used for the sample pictures.",
  closed: `Giftfit has deleted any sample pictures and any photo its stand-in had. The photo you sent earlier went to Clothsy AI, which may keep it for up to 90 days and use it to train its AI. ${ASK}`,
  giver: "A photo sent earlier went to Clothsy AI, which may keep it for up to 90 days and use it to train its AI.",
};
