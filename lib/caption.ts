import "server-only";
import sharp from "sharp";

import { COPY, type Mode } from "./mode-copy";

// Clothsy writes an XMP AI label into every result, but any re-encode (ours
// included) drops it. So we burn a visible caption into the pixels and write our
// own XMP with the IPTC digital source type before storing the image.
// The mock is no AI output: it is two pictures put together, so it gets its own label.
// band: caption height as a share of the picture width. The sample caption is larger, because
// it is the only mark on the picture that says it is no real try-on.
const LABEL: Record<Mode, { source: string; tool: string; credit: string; text: string; band: number }> = {
  live: {
    source: "compositeWithTrainedAlgorithmicMedia",
    tool: "Giftfit with Clothsy AI",
    credit: "Clothsy AI",
    text: "AI-generated virtual try-on preview made with Clothsy AI. Fit, colour and drape may differ from the real garment.",
    band: 0.075,
  },
  mock: {
    source: "compositeCapture",
    tool: "Giftfit sample mode",
    credit: "Giftfit",
    text: "Sample picture: a garment photo placed on or beside a person's photo. Not a real try-on, not made by Clothsy AI.",
    band: 0.11,
  },
};
const xmp = (m: Mode) => `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
    xmlns:dc="http://purl.org/dc/elements/1.1/"
    xmlns:xmp="http://ns.adobe.com/xap/1.0/"
    xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/"
    xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/"
    Iptc4xmpExt:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/${LABEL[m].source}"
    xmp:CreatorTool="${LABEL[m].tool}"
    photoshop:Credit="${LABEL[m].credit}">
   <dc:description><rdf:Alt><rdf:li xml:lang="x-default">${LABEL[m].text}</rdf:li></rdf:Alt></dc:description>
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;

/** Which mode made this finished picture: read from its own label, so it stays right if the server's mode changes later. */
export const pictureMode = (jpeg: Buffer): Mode => (jpeg.includes(`digitalsourcetype/${LABEL.live.source}`) ? "live" : "mock");

export async function burnCaption(input: Buffer, m: Mode): Promise<Buffer> {
  const base = sharp(input).rotate().resize({ width: 768, withoutEnlargement: false });
  const meta = await base.clone().toBuffer({ resolveWithObject: true });
  const w = meta.info.width;
  const h = meta.info.height;
  const band = Math.round(w * LABEL[m].band);
  const fs = Math.round(band * 0.42);
  // Colours: BRAND.lock light.ink band, light.surface text.
  const svg = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${band}">
      <rect width="${w}" height="${band}" fill="#16120F" fill-opacity="0.82"/>
      <text x="${w / 2}" y="${band / 2 + fs * 0.35}" font-family="Geist, Helvetica, Arial, sans-serif" font-size="${fs}" fill="#FFFFFF" text-anchor="middle">${COPY[m].caption}</text>
    </svg>`,
  );
  return sharp(meta.data)
    .composite([{ input: svg, left: 0, top: h - band }])
    .jpeg({ quality: 88, mozjpeg: true })
    .withXmp(xmp(m))
    .toBuffer();
}
