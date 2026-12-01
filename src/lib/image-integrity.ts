import sharp from "sharp";

export const MAX_GENERATED_IMAGE_BYTES = 20 * 1024 * 1024;
export class InvalidGeneratedImageError extends Error {
  constructor(public readonly reason: string) {
    super(`The image provider returned an unusable image (${reason}). No image was delivered.`);
    this.name = "InvalidGeneratedImageError";
  }
}

// Catch a black-on-paper quote even if a vision reviewer reads the answer
// and mistakes it for a picture. Restrict this to rows of small glyphs on
// a nearly white neutral page so ordinary monochrome drawings still pass.
async function looksLikeCaptionPage(bytes: Buffer): Promise<boolean> {
  const size = 256;
  const pixels = size * size;
  const rgb = await sharp(bytes).resize(size, size, { fit: "fill" })
    .flatten({ background: "white" }).toColourspace("srgb").raw().toBuffer();
  let paper = 0, coloured = 0;
  for (let i = 0; i < rgb.length; i += 3) {
    const low = Math.min(rgb[i], rgb[i + 1], rgb[i + 2]);
    const high = Math.max(rgb[i], rgb[i + 1], rgb[i + 2]);
    if (low > 215) paper++;
    if (high - low > 25) coloured++;
  }
  if (paper < pixels * 0.90 || coloured > pixels * 0.002) return false;

  let columns = new Set<number>();
  let height = 0, totalHeight = 0, glyphs = 0;
  for (let y = 0; y <= size; y++) {
    let rowHasInk = false;
    for (let x = 0; y < size && x < size; x++) {
      const i = 3 * (y * size + x);
      if (Math.max(rgb[i], rgb[i + 1], rgb[i + 2]) < 110) {
        rowHasInk = true;
        columns.add(x);
      }
    }
    if (rowHasInk) {
      height++;
    } else if (height) {
      const groups = [...columns].filter(x => !columns.has(x - 1)).length;
      const width = Math.max(...columns) - Math.min(...columns) + 1;
      if (height < 4 || height > 30 || width < height * 4 || groups < 4) return false;
      glyphs += groups;
      totalHeight += height;
      height = 0;
      columns = new Set<number>();
    }
  }
  return glyphs >= 9 && totalHeight <= size / 3;
}

/** Decode actual pixels, not just an HTTP status or file extension. No AI calls. */
export async function checkedGeneratedImage(bytes: Buffer): Promise<{bytes: Buffer; ext: "png"}> {
  try {
    if (!bytes.length || bytes.length > MAX_GENERATED_IMAGE_BYTES) throw new InvalidGeneratedImageError("invalid file size");
    const input = sharp(bytes, { failOn: "warning", limitInputPixels: 16_777_216 });
    const meta = await input.metadata();
    if (!meta.width || !meta.height || meta.width < 128 || meta.height < 128 || (meta.pages ?? 1) !== 1) {
      throw new InvalidGeneratedImageError("invalid image dimensions");
    }
    // Full decode catches truncated files. Normalise the file to the PNG MIME
    // type used by storage, including providers that actually return JPEG.
    const decoded = await input.rotate().png().toBuffer();
    const {data,info} = await sharp(decoded).resize(64,64,{fit:"fill"}).ensureAlpha().raw().toBuffer({resolveWithObject:true});
    const min = [255,255,255], max = [0,0,0];
    let alpha = 0, dark = 0;
    const pixels = info.width * info.height;
    for (let p=0;p<data.length;p+=4) {
      const a=data[p+3]/255; alpha+=a;
      const rgb=[0,1,2].map(c=>Math.round(data[p+c]*a+255*(1-a)));
      for(let c=0;c<3;c++){min[c]=Math.min(min[c],rgb[c]);max[c]=Math.max(max[c],rgb[c]);}
      if(rgb.every(v=>v<=12))dark++;
    }
    if(alpha/pixels<0.01)throw new InvalidGeneratedImageError("transparent output");
    if(dark/pixels>=0.995)throw new InvalidGeneratedImageError("black output");
    if(max.every((v,c)=>v-min[c]<=2))throw new InvalidGeneratedImageError("blank solid-colour output");
    if (await looksLikeCaptionPage(decoded)) throw new InvalidGeneratedImageError("text-only output");
    return {bytes:decoded,ext:"png"};
  } catch(error) {
    if(error instanceof InvalidGeneratedImageError)throw error;
    throw new InvalidGeneratedImageError("corrupt or unsupported file");
  }
}
