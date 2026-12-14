// Seeded demo catalogue. Images are placeholder flat-lay renders made by
// scripts/make-garments.mjs (own work, see ASSETS.md); a later pass swaps in
// licensed product photos. Everything here is adult daywear.

export type Garment = {
  id: string;
  title: string; // sent to Clothsy as `title` (<=120 chars) to guide placement
  price: string;
  fabric: string;
  fit: string;
  care: string;
  sizes: string;
  image: string; // public path
};

export const GARMENTS: Garment[] = [
  { id: "linen-shirt", title: "Sage linen camp-collar shirt", price: "₹2,490", fabric: "100% linen, 160 gsm, garment-washed", fit: "Relaxed through the body, short sleeve", care: "Cold wash, line dry", sizes: "XS-XXL", image: "/garments/linen-shirt.png" },
  { id: "kurta", title: "Bordeaux cotton straight kurta", price: "₹1,890", fabric: "Cotton cambric, side slits", fit: "Straight, knee length, mandarin collar", care: "Hand wash, dry in shade", sizes: "S-XXL", image: "/garments/kurta.png" },
  { id: "chore-jacket", title: "Slate cotton chore jacket", price: "₹3,990", fabric: "Cotton twill, 300 gsm", fit: "Boxy, hip length, three patch pockets", care: "Machine wash 30°C", sizes: "S-XL", image: "/garments/chore-jacket.png" },
  { id: "crew-sweater", title: "Ochre merino crew-neck sweater", price: "₹3,290", fabric: "Extra-fine merino, 12 gauge", fit: "Regular, ribbed cuffs and hem", care: "Wool cycle, dry flat", sizes: "XS-XL", image: "/garments/crew-sweater.png" },
  { id: "trench", title: "Blush relaxed trench coat", price: "₹5,490", fabric: "Cotton gabardine, water-repellent", fit: "Relaxed, below the knee, belted", care: "Dry clean", sizes: "XS-L", image: "/garments/trench.png" },
  { id: "white-tee", title: "Heavyweight white cotton T-shirt", price: "₹990", fabric: "Organic cotton jersey, 220 gsm", fit: "Regular, crew neck", care: "Machine wash 40°C", sizes: "XS-XXL", image: "/garments/white-tee.png" },
  { id: "wrap-dress", title: "Blush wrap midi dress", price: "₹2,990", fabric: "Viscose crepe, lined bodice", fit: "Wrap front, midi length, elbow sleeve", care: "Hand wash cold", sizes: "XS-XL", image: "/garments/wrap-dress.png" },
  { id: "overshirt", title: "Charcoal wool-blend overshirt", price: "₹3,490", fabric: "Wool-blend flannel", fit: "Relaxed, two chest pockets", care: "Dry clean or wool cycle", sizes: "S-XXL", image: "/garments/overshirt.png" },
];

export function garmentById(id: string): Garment | undefined {
  return GARMENTS.find((g) => g.id === id);
}
