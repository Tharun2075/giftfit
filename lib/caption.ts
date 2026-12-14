import "server-only";
import sharp from "sharp";

export const CAPTION = "AI try-on - fit, colour and drape may differ";

// Clothsy writes an XMP AI label into every result, but any re-encode (ours
// included) drops it. So we burn a visible caption into the pixels and write our
// own XMP with the IPTC digital source type before storing the image.
const XMP = `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
    xmlns:dc="http://purl.org/dc/elements/1.1/"
    xmlns:xmp="http://ns.adobe.com/xap/1.0/"
    xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/"
    xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/"
    Iptc4xmpExt:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/compositeWithTrainedAlgorithmicMedia"
    xmp:CreatorTool="Giftfit with Clothsy AI"
    photoshop:Credit="Clothsy AI">
   <dc:description><rdf:Alt><rdf:li xml:lang="x-default">AI-generated virtual try-on preview made with Clothsy AI. Fit, colour and drape may differ from the real garment.</rdf:li></rdf:Alt></dc:description>
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;

export async function burnCaption(input: Buffer): Promise<Buffer> {
  const base = sharp(input).rotate().resize({ width: 768, withoutEnlargement: false });
  const meta = await base.clone().toBuffer({ resolveWithObject: true });
  const w = meta.info.width;
  const h = meta.info.height;
  const band = Math.round(w * 0.075);
  const fs = Math.round(band * 0.42);
  // Colours: BRAND.lock light.ink band, light.surface text.
  const svg = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${band}">
      <rect width="${w}" height="${band}" fill="#16120F" fill-opacity="0.82"/>
      <text x="${w / 2}" y="${band / 2 + fs * 0.35}" font-family="Geist, Helvetica, Arial, sans-serif" font-size="${fs}" fill="#FFFFFF" text-anchor="middle">${CAPTION}</text>
    </svg>`,
  );
  return sharp(meta.data)
    .composite([{ input: svg, left: 0, top: h - band }])
    .jpeg({ quality: 88, mozjpeg: true })
    .withXmp(XMP)
    .toBuffer();
}
