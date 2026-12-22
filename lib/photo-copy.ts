// Every on-screen promise about the recipient's photo, per mode. The server sends the mode.
// live: the photo goes to Clothsy AI, Giftfit only passes it through.
// mock: Clothsy AI is never called; our stand-in holds the photo (mock_uploads in lib/db.ts).
// Keep the 10 minutes in step with PHOTO_LIMIT_MS in lib/gifts.ts.
export type Mode = "mock" | "live";

export const PHOTO_COPY: Record<
  Mode,
  { how: (n: number) => string; retention: (giver: string) => string[]; closed: string; expired: string }
> = {
  live: {
    how: (n) => `You take one selfie; an AI makes a try-on preview${n > 1 ? " of each piece" : ""}.`,
    retention: () => [
      "Your selfie goes only to the try-on service (Clothsy AI). Giftfit does not store it, and the giver never sees it.",
      "The try-on service deletes uploaded photos automatically within 35 days.",
      "The result is kept for 24 hours, then deleted. You can delete it sooner.",
      "Giftfit never uses your photo for training.",
    ],
    closed: "Giftfit kept no copy of the photo you sent. The try-on service deletes it within 35 days.",
    expired: "Any results were deleted. Giftfit keeps no copy of your photo; the try-on service deletes uploads within 35 days.",
  },
  mock: {
    how: (n) => `This is a demo: you take one selfie, and we lay a picture of ${n > 1 ? "each piece" : "the piece"} over it. It is not a real AI try-on.`,
    retention: (giver) => [
      "Demo mode: your selfie is not sent to Clothsy AI. A stand-in on Giftfit's own server holds it while your pictures are made.",
      "Your selfie is deleted as soon as the pictures are finished or the fitting stops, and always within 10 minutes.",
      `The finished pictures show your photo with the clothes laid over it. ${giver} sees those pictures, not the selfie file.`,
      "The finished pictures are kept for 24 hours, then deleted. You can delete them sooner.",
      "Giftfit never uses your photo for training.",
    ],
    closed: "The photo you sent has been deleted.",
    expired: "Any photo you sent and any finished pictures have been deleted.",
  },
};
