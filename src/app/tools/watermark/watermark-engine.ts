import {
  PDFDocument,
  rgb,
  degrees,
  StandardFonts,
  type PDFPage,
} from "pdf-lib";

export type WatermarkPosition =
  | "top-left"
  | "top-center"
  | "top-right"
  | "middle-left"
  | "center"
  | "middle-right"
  | "bottom-left"
  | "bottom-center"
  | "bottom-right";

export interface WatermarkImage {
  bytes: Uint8Array;
  kind: "png" | "jpg";
  width: number;
  height: number;
}

export interface WatermarkOptions {
  type: "text" | "image";
  text: string;
  /** Red, green and blue, each from 0 to 1. */
  color: [number, number, number];
  image: WatermarkImage | null;
  opacity: number;
  fontSize: number;
  /** Image width as a percentage of the page. */
  imageSize: number;
  /** Degrees, counter-clockwise. */
  rotation: number;
  position: WatermarkPosition;
  /** Zero-based page numbers, or null for every page. */
  pages: number[] | null;
}

/* ------------------------------------------------------------------ */
/* Placement                                                           */
/* ------------------------------------------------------------------ */

/**
 * Where the centre of a (rotated) watermark goes on the page as displayed,
 * measured from the bottom-left corner. The watermark shrinks if it would
 * not fit. The live preview and the saved file both use this.
 */
export function computePlacement(
  viewWidth: number,
  viewHeight: number,
  box: { width: number; height: number },
  position: WatermarkPosition,
  angle: number
) {
  const margin = 36;
  const t = (angle * Math.PI) / 180;
  const bboxW = Math.abs(box.width * Math.cos(t)) + Math.abs(box.height * Math.sin(t));
  const bboxH = Math.abs(box.width * Math.sin(t)) + Math.abs(box.height * Math.cos(t));

  const fit = Math.min(
    1,
    (viewWidth - 2 * 18) / Math.max(bboxW, 1),
    (viewHeight - 2 * 18) / Math.max(bboxH, 1)
  );

  const w = box.width * fit;
  const h = box.height * fit;
  const hw = (bboxW * fit) / 2;
  const hh = (bboxH * fit) / 2;

  const col = position.endsWith("left") ? 0 : position.endsWith("right") ? 2 : 1;
  const row = position.startsWith("top") ? 0 : position.startsWith("bottom") ? 2 : 1;

  return {
    fit,
    w,
    h,
    vx: col === 0 ? margin + hw : col === 2 ? viewWidth - margin - hw : viewWidth / 2,
    vy: row === 0 ? viewHeight - margin - hh : row === 2 ? margin + hh : viewHeight / 2,
  };
}

/**
 * pdf-lib rotates shapes around their bottom-left corner, ignores a page's own
 * /Rotate setting and works in the page's full area. This turns the position
 * the person chose, on the page as displayed (inside its crop box), into the
 * corner pdf-lib needs.
 */
function placeWatermark(
  page: PDFPage,
  box: { width: number; height: number },
  position: WatermarkPosition,
  angle: number
) {
  const pageRot = (((page.getRotation().angle % 360) + 360) % 360) as 0 | 90 | 180 | 270;
  const visible = page.getCropBox();
  const Wu = visible.width;
  const Hu = visible.height;
  const swap = pageRot === 90 || pageRot === 270;
  const Wv = swap ? Hu : Wu;
  const Hv = swap ? Wu : Hu;

  const { fit, w, h, vx, vy } = computePlacement(Wv, Hv, box, position, angle);

  let ux = vx;
  let uy = vy;
  if (pageRot === 90) [ux, uy] = [Wu - vy, vx];
  if (pageRot === 180) [ux, uy] = [Wu - vx, Hu - vy];
  if (pageRot === 270) [ux, uy] = [vy, Hu - vx];

  const alpha = angle + pageRot;
  const a = (alpha * Math.PI) / 180;

  return {
    fit,
    x: visible.x + ux - ((w / 2) * Math.cos(a) - (h / 2) * Math.sin(a)),
    y: visible.y + uy - ((w / 2) * Math.sin(a) + (h / 2) * Math.cos(a)),
    rotate: degrees(alpha),
    width: w,
    height: h,
  };
}

/* ------------------------------------------------------------------ */
/* Measuring text for the live preview                                 */
/* ------------------------------------------------------------------ */

interface TextMeasurer {
  width(text: string, size: number): number;
  height(size: number): number;
}

let measurerPromise: Promise<TextMeasurer> | null = null;

export function getTextMeasurer(): Promise<TextMeasurer> {
  if (!measurerPromise) {
    measurerPromise = (async () => {
      const doc = await PDFDocument.create();
      const font = await doc.embedFont(StandardFonts.HelveticaBold);
      return {
        width: (text, size) => font.widthOfTextAtSize(text, size),
        height: (size) => font.heightAtSize(size, { descender: false }),
      };
    })();
  }
  return measurerPromise;
}

/* ------------------------------------------------------------------ */
/* Saving                                                              */
/* ------------------------------------------------------------------ */

export async function addWatermark(
  input: ArrayBuffer | Uint8Array,
  options: WatermarkOptions
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.load(input);
  const pages = pdfDoc.getPages();
  const targets = options.pages ?? pages.map((_, index) => index);

  const font =
    options.type === "text"
      ? await pdfDoc.embedFont(StandardFonts.HelveticaBold)
      : null;

  const image =
    options.type === "image" && options.image
      ? options.image.kind === "png"
        ? await pdfDoc.embedPng(options.image.bytes)
        : await pdfDoc.embedJpg(options.image.bytes)
      : null;

  const text = options.text.trim();
  const [red, green, blue] = options.color;

  for (const index of targets) {
    const page = pages[index];
    if (!page) continue;

    if (font) {
      const box = {
        width: font.widthOfTextAtSize(text, options.fontSize),
        height: font.heightAtSize(options.fontSize, { descender: false }),
      };
      const placed = placeWatermark(page, box, options.position, options.rotation);

      page.drawText(text, {
        x: placed.x,
        y: placed.y,
        size: options.fontSize * placed.fit,
        font,
        color: rgb(red, green, blue),
        opacity: options.opacity,
        rotate: placed.rotate,
      });
    }

    if (image) {
      // The size is relative to the page as it is displayed.
      const visible = page.getCropBox();
      const swap = page.getRotation().angle % 180 !== 0;
      const viewW = swap ? visible.height : visible.width;
      const viewH = swap ? visible.width : visible.height;

      const scale = Math.min(
        (viewW * options.imageSize) / 100 / image.width,
        (viewH * options.imageSize) / 100 / image.height
      );
      const box = { width: image.width * scale, height: image.height * scale };
      const placed = placeWatermark(page, box, options.position, options.rotation);

      page.drawImage(image, {
        x: placed.x,
        y: placed.y,
        width: placed.width,
        height: placed.height,
        opacity: options.opacity,
        rotate: placed.rotate,
      });
    }
  }

  return pdfDoc.save();
}