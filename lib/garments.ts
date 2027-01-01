// Seeded demo catalogue. Images are real photos under the Pexels licence
// (credits in ASSETS.md and the page footer). Everything here is adult daywear.

export type Garment = {
  id: string;
  title: string; // sent to Clothsy as `title` (<=120 chars) to guide placement
  price: string;
  fabric: string;
  fit: string;
  care: string;
  sizes: string;
  image: string; // public path
  /** false: not offered for live try-ons, sample mode only. Take the two fields off the piece to offer it again. */
  live?: false;
  liveWhy?: string;
};

export const GARMENTS: Garment[] = [
  { id: "printed-tunic", title: "Pale blue printed kurti tunic with paisley and fern border", price: "₹2,190", fabric: "Soft printed crepe, V-neck", fit: "Straight, knee length, three-quarter sleeve", care: "Hand wash cold", sizes: "XS-XL", image: "/garments/printed-tunic.jpg" },
  { id: "white-mandarin-shirt", title: "White linen kurta shirt with band collar, long sleeve", price: "₹2,490", fabric: "100% linen, garment-washed", fit: "Relaxed, band collar, open placket", care: "Cold wash, line dry", sizes: "S-XXL", image: "/garments/white-mandarin-shirt.jpg" },
  { id: "grey-linen-henley", title: "Grey slub linen short-sleeve notch-neck tunic top", price: "₹1,890", fabric: "Slub linen, side slits", fit: "Regular, short sleeve, notch neck", care: "Cold wash, dry in shade", sizes: "S-XXL", image: "/garments/grey-linen-henley.jpg" },
  { id: "tan-overshirt", title: "Tan overshirt with chest pockets", price: "₹3,490", fabric: "Diagonal weave, dark buttons", fit: "Button front, two chest pockets, sleeves shown rolled up", care: "Follow the care label", sizes: "S-XXL", image: "/garments/tan-overshirt.jpg" },
  { id: "leather-jacket", title: "Black leather zip-front moto jacket", price: "₹8,990", fabric: "Soft lambskin leather", fit: "Fitted, hip length, zip front", care: "Leather specialist clean", sizes: "XS-XL", image: "/garments/leather-jacket.jpg" },
  { id: "burgundy-wrap-top", title: "Burgundy short-sleeve draped wrap-front dress", price: "₹2,990", fabric: "Viscose crepe, draped front", fit: "Relaxed, wrap front, short sleeve", care: "Hand wash cold", sizes: "XS-XL", image: "/garments/burgundy-wrap-top.jpg", live: false, liveWhy: "The real result of 1 January 2027 lost the wrap and looked like a plain V-neck." },
];

export function garmentById(id: string): Garment | undefined {
  return GARMENTS.find((g) => g.id === id);
}

/** What a giver can pick from in this mode. */
export const offered = (mode: "mock" | "live"): Garment[] => GARMENTS.filter((g) => mode === "mock" || g.live !== false);
