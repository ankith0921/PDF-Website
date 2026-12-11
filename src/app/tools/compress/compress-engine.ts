import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef } from "pdf-lib";

export type CompressionLevel = "recommended" | "strong" | "extreme";

/** maxSide / quality drive the image recompression; flatScale / flatQuality the "convert pages to images" mode. */
export const LEVELS: Record<
  CompressionLevel,
  { maxSide: number; quality: number; flatScale: number; flatQuality: number }
> = {
  recommended: { maxSide: 1800, quality: 0.78, flatScale: 1.5, flatQuality: 0.82 },
  strong: { maxSide: 1400, quality: 0.62, flatScale: 1.2, flatQuality: 0.65 },
  extreme: { maxSide: 1000, quality: 0.45, flatScale: 1, flatQuality: 0.45 },
};

export interface CompressOutcome {
  blob: Blob;
  /** How many embedded JPEG images were looked at. */
  imagesFound: number;
  /** How many of them were actually made smaller. */
  imagesShrunk: number;
}

export type Progress = (done: number, total: number) => void;

/* ------------------------------------------------------------------ */
/* Image codec (swappable so the PDF rewriting can be tested in Node)  */
/* ------------------------------------------------------------------ */

export interface Recompressed {
  bytes: Uint8Array;
  width: number;
  height: number;
  /** Size of the decoded source image, used to detect EXIF-rotated files. */
  sourceWidth: number;
  sourceHeight: number;
}

export interface ImageCodec {
  recompress(
    bytes: Uint8Array,
    maxSide: number,
    quality: number
  ): Promise<Recompressed | null>;
}

export const browserCodec: ImageCodec = {
  async recompress(bytes, maxSide, quality) {
    const blob = new Blob([bytes as BlobPart], { type: "image/jpeg" });

    // PDF viewers ignore EXIF rotation, so the browser must too.
    let bitmap: ImageBitmap;
    try {
      bitmap = await createImageBitmap(blob, { imageOrientation: "none" });
    } catch {
      bitmap = await createImageBitmap(blob);
    }

    try {
      const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));

      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;

      const ctx = canvas.getContext("2d");
      if (!ctx) return null;

      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(bitmap, 0, 0, width, height);

      const out = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", quality)
      );
      canvas.width = 0;
      canvas.height = 0;

      if (!out) return null;

      return {
        bytes: new Uint8Array(await out.arrayBuffer()),
        width,
        height,
        sourceWidth: bitmap.width,
        sourceHeight: bitmap.height,
      };
    } finally {
      bitmap.close();
    }
  },
};

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/* ------------------------------------------------------------------ */
/* Smart mode: shrink the embedded photos, keep text and vectors       */
/* ------------------------------------------------------------------ */

const NAME = {
  subtype: PDFName.of("Subtype"),
  image: PDFName.of("Image"),
  filter: PDFName.of("Filter"),
  dct: PDFName.of("DCTDecode"),
  width: PDFName.of("Width"),
  height: PDFName.of("Height"),
  colorSpace: PDFName.of("ColorSpace"),
  rgb: PDFName.of("DeviceRGB"),
  gray: PDFName.of("DeviceGray"),
  icc: PDFName.of("ICCBased"),
  n: PDFName.of("N"),
};

const MIN_IMAGE_BYTES = 15 * 1024; // tiny images are not worth touching

function numberOf(dict: PDFDict, key: PDFName): number {
  const value = dict.lookup(key);
  return value instanceof PDFNumber ? value.asNumber() : 0;
}

/** Only plain JPEG photos in RGB or grey are safe to re-encode. */
function isCandidate(dict: PDFDict): boolean {
  if (dict.get(NAME.subtype) !== NAME.image) return false;
  if (dict.get(NAME.filter) !== NAME.dct) return false;

  for (const key of ["Mask", "SMask", "Decode", "ImageMask", "DecodeParms"]) {
    if (dict.has(PDFName.of(key))) return false;
  }

  const space = dict.lookup(NAME.colorSpace);
  if (space === NAME.rgb || space === NAME.gray) return true;

  if (space instanceof PDFArray && space.get(0) === NAME.icc) {
    const profile = space.lookup(1);
    const components =
      profile instanceof PDFRawStream ? numberOf(profile.dict, NAME.n) : 0;
    return components === 3 || components === 1;
  }

  return false; // CMYK, Indexed, Separation, ...
}

export async function optimizeImages(
  file: File,
  level: CompressionLevel,
  onProgress?: Progress,
  codec: ImageCodec = browserCodec
): Promise<CompressOutcome> {
  const { maxSide, quality } = LEVELS[level];

  const pdf = await PDFDocument.load(await file.arrayBuffer(), {
    updateMetadata: false,
  });
  const context = pdf.context;

  const targets: [PDFRef, PDFRawStream][] = [];
  for (const [ref, object] of context.enumerateIndirectObjects()) {
    if (
      object instanceof PDFRawStream &&
      object.contents.length >= MIN_IMAGE_BYTES &&
      isCandidate(object.dict)
    ) {
      targets.push([ref, object]);
    }
  }

  let shrunk = 0;

  for (let i = 0; i < targets.length; i++) {
    onProgress?.(i, targets.length);
    await tick();

    const [ref, stream] = targets[i];

    try {
      const result = await codec.recompress(stream.contents, maxSide, quality);
      if (!result) continue;

      // Skip files the browser rotated differently from the PDF's own dimensions.
      if (
        result.sourceWidth !== numberOf(stream.dict, NAME.width) ||
        result.sourceHeight !== numberOf(stream.dict, NAME.height)
      ) {
        continue;
      }

      // Keep the result only when it is clearly smaller.
      if (result.bytes.length > stream.contents.length * 0.9) continue;

      const dict = context.obj({
        Type: "XObject",
        Subtype: "Image",
        Width: result.width,
        Height: result.height,
        ColorSpace: "DeviceRGB",
        BitsPerComponent: 8,
        Filter: "DCTDecode",
      });

      context.assign(ref, PDFRawStream.of(dict, result.bytes));
      shrunk++;
    } catch {
      // A single image that can't be decoded must not stop the rest.
    }
  }

  onProgress?.(targets.length, targets.length);

  const bytes = await pdf.save({ useObjectStreams: true });
  return {
    blob: new Blob([bytes as BlobPart], { type: "application/pdf" }),
    imagesFound: targets.length,
    imagesShrunk: shrunk,
  };
}

/* ------------------------------------------------------------------ */
/* Flatten mode: every page becomes one picture (smallest, last resort) */
/* ------------------------------------------------------------------ */

export async function flattenPdf(
  file: File,
  level: CompressionLevel,
  onProgress?: Progress
): Promise<Blob> {
  const { flatScale, flatQuality } = LEVELS[level];

  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    "pdfjs-dist/build/pdf.worker.min.mjs",
    import.meta.url
  ).toString();

  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });

  try {
    const source = await task.promise;
    const output = await PDFDocument.create();

    for (let n = 1; n <= source.numPages; n++) {
      onProgress?.(n - 1, source.numPages);
      await tick();

      const page = await source.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: flatScale });

      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);

      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Could not create a canvas to process this PDF.");

      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      // `canvas` is required by pdfjs 5+, `canvasContext` by older versions.
      await page.render({
        canvas,
        canvasContext: ctx,
        viewport,
      } as unknown as Parameters<typeof page.render>[0]).promise;

      const jpeg = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(
          (blob) => (blob ? resolve(blob) : reject(new Error("Could not compress a page."))),
          "image/jpeg",
          flatQuality
        )
      );

      const image = await output.embedJpg(await jpeg.arrayBuffer());
      const next = output.addPage([base.width, base.height]);
      next.drawImage(image, { x: 0, y: 0, width: base.width, height: base.height });

      canvas.width = 0;
      canvas.height = 0;
      page.cleanup();
    }

    onProgress?.(source.numPages, source.numPages);

    const bytes = await output.save({ useObjectStreams: true });
    return new Blob([bytes as BlobPart], { type: "application/pdf" });
  } finally {
    await task.destroy();
  }
}