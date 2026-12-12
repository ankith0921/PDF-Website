import JSZip from "jszip";
import type { PDFPageProxy } from "pdfjs-dist";

import {
  groupIntoLines,
  hasText,
  nextTick,
  openPdf,
  readPageText,
  throwIfAborted,
  type PdfFont,
  type TextItem,
} from "./pdf-text";

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

export interface PdfToPptxOptions {
  /**
   * "editable": each page is a slide with live text boxes over a picture of
   * the page (without the text). "exact": each slide is only a picture.
   */
  mode?: "editable" | "exact";
  /** Called after each page, so the page can show progress. */
  onProgress?: (page: number, total: number) => void;
  /** Aborting stops the conversion with an AbortError. */
  signal?: AbortSignal;
}

export interface PdfToPptxResult {
  blob: Blob;
  slides: number;
  /** Text boxes that can be edited. 0 in "exact" mode. */
  textBoxes: number;
  /** Lines that stayed in the picture because their background is not plain. */
  keptInPicture: number;
  /** Pages with no selectable text (a scan, or only pictures). */
  pagesWithoutText: number;
}

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

const EMU_PER_POINT = 12700;
/** PowerPoint can't open slides larger than 56 inches. */
const MAX_SLIDE_POINTS = 56 * 72;
/**
 * Where the baseline sits below the top of a text box, as a share of the font
 * size. It depends on the font, so common ones are listed. Others use the default.
 */
const ASCENT_BY_FONT: Record<string, number> = {
  calibri: 0.952,
  cambria: 0.95,
  arial: 0.905,
  "times new roman": 0.891,
  "courier new": 0.833,
  verdana: 1.005,
  tahoma: 1.0,
  georgia: 0.917,
  "segoe ui": 1.079,
  "trebuchet ms": 0.939,
  consolas: 0.859,
};
const DEFAULT_ASCENT = 0.93;

const ascentOf = (family: string) =>
  ASCENT_BY_FONT[family.toLowerCase()] ?? DEFAULT_ASCENT;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

const toHex = (r: number, g: number, b: number) =>
  [r, g, b]
    .map((n) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();

function makeCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

function canvasToJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      async (blob) => {
        if (!blob) return reject(new Error("Could not create a page picture."));
        resolve(new Uint8Array(await blob.arrayBuffer()));
      },
      "image/jpeg",
      quality
    );
  });
}

const escapeXml = (value: string) =>
  value
    // Characters XML can't hold.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/** PDF bullets arrive as private-use characters that show as boxes. */
function cleanText(text: string, atLineStart: boolean): string {
  let first = atLineStart;
  return text.replace(/[-]/g, () => {
    const out = first ? "•" : "";
    first = false;
    return out;
  });
}

/* ------------------------------------------------------------------ */
/* Colours (read from a rendering of the page)                         */
/* ------------------------------------------------------------------ */

/** The text colour inside a box: the colour farthest from the background. */
function sampleTextColor(
  img: ImageData,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): string {
  const left = clamp(Math.floor(Math.min(x0, x1)), 0, img.width - 1);
  const right = clamp(Math.ceil(Math.max(x0, x1)), 0, img.width);
  const top = clamp(Math.floor(Math.min(y0, y1)), 0, img.height - 1);
  const bottom = clamp(Math.ceil(Math.max(y0, y1)), 0, img.height);
  if (right <= left || bottom <= top) return "000000";

  const d = img.data;
  const bins = new Map<number, number>();

  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      const i = (y * img.width + x) * 4;
      const key = ((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4);
      bins.set(key, (bins.get(key) ?? 0) + 1);
    }
  }

  let bgKey = 0;
  let bgCount = -1;
  bins.forEach((count, key) => {
    if (count > bgCount) {
      bgCount = count;
      bgKey = key;
    }
  });
  const bgR = ((bgKey >> 8) & 15) * 16 + 8;
  const bgG = ((bgKey >> 4) & 15) * 16 + 8;
  const bgB = (bgKey & 15) * 16 + 8;

  let maxDist = 0;
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      const i = (y * img.width + x) * 4;
      const dist =
        (d[i] - bgR) ** 2 + (d[i + 1] - bgG) ** 2 + (d[i + 2] - bgB) ** 2;
      if (dist > maxDist) maxDist = dist;
    }
  }

  if (maxDist < 40 * 40) return "000000";

  // Average the strongest pixels so anti-aliasing doesn't wash the colour out.
  let sr = 0;
  let sg = 0;
  let sb = 0;
  let n = 0;
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      const i = (y * img.width + x) * 4;
      const dist =
        (d[i] - bgR) ** 2 + (d[i + 1] - bgG) ** 2 + (d[i + 2] - bgB) ** 2;
      if (dist >= maxDist * 0.85) {
        sr += d[i];
        sg += d[i + 1];
        sb += d[i + 2];
        n++;
      }
    }
  }

  // Snap near-black to pure black so body text stays clean.
  return sr / n < 40 && sg / n < 40 && sb / n < 40
    ? "000000"
    : toHex(sr / n, sg / n, sb / n);
}

/**
 * The colour just outside a box, when it is one plain colour. A box on a photo,
 * a gradient or a table line is not plain, and gives null.
 */
function plainBackground(
  img: ImageData,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): { r: number; g: number; b: number } | null {
  const d = img.data;
  const samples: number[] = [];

  const take = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= img.width || y >= img.height) return;
    const i = (y * img.width + x) * 4;
    samples.push(d[i], d[i + 1], d[i + 2]);
  };

  const left = Math.floor(x0) - 2;
  const right = Math.ceil(x1) + 1;
  const top = Math.floor(y0) - 2;
  const bottom = Math.ceil(y1) + 1;
  const stepX = Math.max(1, Math.round((right - left) / 80));
  const stepY = Math.max(1, Math.round((bottom - top) / 40));

  for (let y = top; y <= bottom; y += stepY) {
    take(left, y);
    take(right, y);
  }
  for (let x = left; x <= right; x += stepX) {
    take(x, top);
    take(x, bottom);
  }

  const count = samples.length / 3;
  if (count < 4) return null;

  let r = 0;
  let g = 0;
  let b = 0;
  for (let i = 0; i < samples.length; i += 3) {
    r += samples[i];
    g += samples[i + 1];
    b += samples[i + 2];
  }
  r /= count;
  g /= count;
  b /= count;

  let off = 0;
  for (let i = 0; i < samples.length; i += 3) {
    if (
      Math.abs(samples[i] - r) > 22 ||
      Math.abs(samples[i + 1] - g) > 22 ||
      Math.abs(samples[i + 2] - b) > 22
    ) {
      off++;
    }
  }

  return off / count > 0.06 ? null : { r, g, b };
}

/* ------------------------------------------------------------------ */
/* Lines of text                                                       */
/* ------------------------------------------------------------------ */

interface Run {
  text: string;
  font: PdfFont;
  size: number;
  color: string;
  /** Extent along the line, in points. */
  x0: number;
  x1: number;
}

interface Segment {
  runs: Run[];
  /** Left edge, baseline and width, in points from the top-left. */
  x: number;
  baseline: number;
  width: number;
  size: number;
}

const sameStyle = (a: Run, b: Run) =>
  a.font.family === b.font.family &&
  a.font.bold === b.font.bold &&
  a.font.italic === b.font.italic &&
  a.color === b.color &&
  Math.abs(a.size - b.size) < 0.4;

/**
 * Groups upright text into lines, and splits a line wherever there is a wide
 * gap, such as between table columns, so each part gets its own box.
 */
function buildSegments(
  items: TextItem[],
  colorOf: (item: TextItem) => string
): Segment[] {
  const lines = groupIntoLines(items);

  const segments: Segment[] = [];

  for (const line of lines) {

    let runs: Run[] = [];
    let prevEnd = 0;
    let prevSize = 0;

    const flush = () => {
      // Drop spaces at both ends of the box.
      while (runs.length && !runs[0].text.trim()) runs.shift();
      while (runs.length && !runs[runs.length - 1].text.trim()) runs.pop();
      if (runs.length) {
        runs[0].text = runs[0].text.replace(/^\s+/, "");
        runs[runs.length - 1].text = runs[runs.length - 1].text.replace(/\s+$/, "");
        const x = runs[0].x0;
        const width = runs[runs.length - 1].x1 - x;
        const size = Math.max(...runs.map((run) => run.size));
        const baseline =
          line.reduce((sum, item) => sum + item.y, 0) / line.length;
        segments.push({ runs, x, baseline, width, size });
      }
      runs = [];
    };

    for (const item of line) {
      const gap = item.x - prevEnd;
      const size = Math.max(item.size, prevSize);

      if (runs.length && gap >= 0.9 * size && item.text.trim()) flush();

      let text = item.text;
      if (runs.length && gap >= 0.12 * size) {
        const lastRun = runs[runs.length - 1];
        if (!/\s$/.test(lastRun.text) && !/^\s/.test(text)) {
          lastRun.text += " ";
        }
      }

      const run: Run = {
        text,
        font: item.font,
        size: item.size,
        color: item.text.trim() ? colorOf(item) : "000000",
        x0: item.x,
        x1: item.x + item.width,
      };

      const previous = runs[runs.length - 1];
      if (previous && (sameStyle(previous, run) || !run.text.trim())) {
        previous.text += run.text;
        previous.x1 = Math.max(previous.x1, run.x1);
      } else if (previous && !previous.text.trim()) {
        // A run of only spaces takes on the style of the text after it.
        runs[runs.length - 1] = { ...run, text: previous.text + run.text, x0: previous.x0 };
      } else {
        runs.push(run);
      }

      prevEnd = item.x + item.width;
      prevSize = item.size;
    }
    flush();
  }

  return segments;
}

/* ------------------------------------------------------------------ */
/* Writing the PowerPoint file                                         */
/* ------------------------------------------------------------------ */

const NS_A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const NS_R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NS_P = "http://schemas.openxmlformats.org/presentationml/2006/main";
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

const emu = (points: number) => Math.round(points * EMU_PER_POINT);

const THEME_XML = `${XML_HEAD}<a:theme xmlns:a="${NS_A}" name="Office Theme"><a:themeElements><a:clrScheme name="Office"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="44546A"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2><a:accent1><a:srgbClr val="4472C4"/></a:accent1><a:accent2><a:srgbClr val="ED7D31"/></a:accent2><a:accent3><a:srgbClr val="A5A5A5"/></a:accent3><a:accent4><a:srgbClr val="FFC000"/></a:accent4><a:accent5><a:srgbClr val="5B9BD5"/></a:accent5><a:accent6><a:srgbClr val="70AD47"/></a:accent6><a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme><a:fontScheme name="Office"><a:majorFont><a:latin typeface="Calibri Light"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="Office"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;

const EMPTY_GROUP =
  '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';

const MASTER_XML = `${XML_HEAD}<p:sldMaster xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}"><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${EMPTY_GROUP}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles></p:sldMaster>`;

const LAYOUT_XML = `${XML_HEAD}<p:sldLayout xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}" type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>${EMPTY_GROUP}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;

const rels = (items: { id: string; type: string; target: string }[]) =>
  `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items
    .map(
      (item) =>
        `<Relationship Id="${item.id}" Type="${REL}/${item.type}" Target="${item.target}"/>`
    )
    .join("")}</Relationships>`;

/** Where one slide's content goes: the page is scaled to fit and centred. */
interface Placement {
  scale: number;
  offsetX: number;
  offsetY: number;
}

function runXml(run: Run, scale: number): string {
  const size = clamp(Math.round(run.size * scale * 100), 100, 400000);
  const family = escapeXml(run.font.family);
  return (
    `<a:r><a:rPr lang="en-US" sz="${size}"${run.font.bold ? ' b="1"' : ""}${
      run.font.italic ? ' i="1"' : ""
    } dirty="0"><a:solidFill><a:srgbClr val="${run.color}"/></a:solidFill>` +
    `<a:latin typeface="${family}"/><a:ea typeface="${family}"/><a:cs typeface="${family}"/></a:rPr>` +
    `<a:t>${escapeXml(run.text)}</a:t></a:r>`
  );
}

function textBoxXml(id: number, segment: Segment, place: Placement): string {
  const { scale, offsetX, offsetY } = place;
  const x = offsetX + segment.x * scale;
  // The biggest text on the line decides where the baseline falls.
  const biggest = segment.runs.reduce((a, b) => (b.size > a.size ? b : a));
  const y = offsetY + (segment.baseline - ascentOf(biggest.font.family) * segment.size) * scale;
  const width = segment.width * scale * 1.04 + 2;
  const height = segment.size * scale * 1.25;

  return (
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Text ${id - 2}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>` +
    `<p:spPr><a:xfrm><a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${emu(width)}" cy="${emu(height)}"/></a:xfrm>` +
    `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>` +
    `<p:txBody><a:bodyPr wrap="none" lIns="0" tIns="0" rIns="0" bIns="0" rtlCol="0" anchor="t"><a:noAutofit/></a:bodyPr><a:lstStyle/>` +
    `<a:p>${segment.runs.map((run) => runXml(run, scale)).join("")}</a:p></p:txBody></p:sp>`
  );
}

function slideXml(
  pageNumber: number,
  place: Placement,
  pageWidth: number,
  pageHeight: number,
  segments: Segment[]
): string {
  const { scale, offsetX, offsetY } = place;
  const picture =
    `<p:pic><p:nvPicPr><p:cNvPr id="2" name="Page ${pageNumber}" descr="Page ${pageNumber} of the PDF"/>` +
    `<p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>` +
    `<p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>` +
    `<p:spPr><a:xfrm><a:off x="${emu(offsetX)}" y="${emu(offsetY)}"/><a:ext cx="${emu(pageWidth * scale)}" cy="${emu(pageHeight * scale)}"/></a:xfrm>` +
    `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;

  const boxes = segments.map((segment, index) => textBoxXml(index + 3, segment, place)).join("");

  return `${XML_HEAD}<p:sld xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}"><p:cSld><p:spTree>${EMPTY_GROUP}${picture}${boxes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
}

/* ------------------------------------------------------------------ */
/* Conversion                                                          */
/* ------------------------------------------------------------------ */

async function drawPage(
  page: PDFPageProxy,
  pxPerPoint: number
): Promise<{ canvas: HTMLCanvasElement; context: CanvasRenderingContext2D }> {
  const viewport = page.getViewport({ scale: pxPerPoint });
  const canvas = makeCanvas(viewport.width, viewport.height);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Could not create a drawing surface.");

  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);

  // `canvas` is required by pdfjs 5+, `canvasContext` by older versions.
  const params = {
    canvas,
    canvasContext: context,
    viewport,
  } as unknown as Parameters<PDFPageProxy["render"]>[0];
  await page.render(params).promise;

  return { canvas, context };
}

export async function convertPdfToPptx(
  file: File,
  options: PdfToPptxOptions = {}
): Promise<PdfToPptxResult> {
  const mode = options.mode ?? "editable";
  const opened = await openPdf(file);

  try {
    const { pdf } = opened;
    const total = pdf.numPages;

    // The slide size comes from the first page. Pages of other sizes are
    // scaled to fit and centred.
    const first = await pdf.getPage(1);
    const firstView = first.getViewport({ scale: 1 });
    first.cleanup();
    const fit = Math.min(1, MAX_SLIDE_POINTS / Math.max(firstView.width, firstView.height));
    const slideWidth = firstView.width * fit;
    const slideHeight = firstView.height * fit;

    // Long documents get smaller pictures, so the file and memory stay in check.
    const longSide =
      mode === "exact"
        ? total > 60
          ? 1800
          : 2400
        : total > 60
          ? 1600
          : 2000;
    const quality = mode === "exact" ? 0.9 : 0.85;

    const zip = new JSZip();
    const slideCount = total;
    let textBoxes = 0;
    let keptInPicture = 0;
    let pagesWithoutText = 0;

    for (let pageNumber = 1; pageNumber <= total; pageNumber++) {
      throwIfAborted(options.signal);

      const page = await pdf.getPage(pageNumber);
      const view = page.getViewport({ scale: 1 });
      const pxPerPoint = Math.min(3, longSide / Math.max(view.width, view.height));

      const { canvas, context } = await drawPage(page, pxPerPoint);

      const scale = Math.min(slideWidth / view.width, slideHeight / view.height);
      const place: Placement = {
        scale,
        offsetX: (slideWidth - view.width * scale) / 2,
        offsetY: (slideHeight - view.height * scale) / 2,
      };

      let segments: Segment[] = [];

      // Rendering already loaded the fonts, so reading the text is quick now.
      const text = await readPageText(page, { fontsLoaded: true });
      if (!hasText(text)) pagesWithoutText++;

      if (mode === "editable" && hasText(text)) {
        const image = context.getImageData(0, 0, canvas.width, canvas.height);

        const colorOf = (item: TextItem) =>
          sampleTextColor(
            image,
            item.x * pxPerPoint,
            (item.y - item.size * 0.95) * pxPerPoint,
            (item.x + item.width) * pxPerPoint,
            (item.y + item.size * 0.25) * pxPerPoint
          );

        const found = buildSegments(text.items, colorOf);
        const erase: { x: number; y: number; w: number; h: number; fill: string }[] = [];

        for (const segment of found) {
          // Bullets and similar marks are cleaned before measuring.
          segment.runs.forEach((run, index) => {
            run.text = cleanText(run.text, index === 0);
          });
          if (!segment.runs.some((run) => run.text.trim())) continue;

          const x0 = segment.x * pxPerPoint - 1;
          const x1 = (segment.x + segment.width) * pxPerPoint + 1;
          const y0 = (segment.baseline - segment.size * 0.95) * pxPerPoint;
          const y1 = (segment.baseline + segment.size * 0.27) * pxPerPoint;

          const background = plainBackground(image, x0, y0, x1, y1);
          if (!background) {
            keptInPicture++; // text on a photo or gradient stays in the picture
            continue;
          }

          erase.push({
            x: x0,
            y: y0,
            w: x1 - x0,
            h: y1 - y0,
            fill: `rgb(${Math.round(background.r)},${Math.round(background.g)},${Math.round(background.b)})`,
          });
          segments.push(segment);
        }

        for (const box of erase) {
          context.fillStyle = box.fill;
          context.fillRect(box.x, box.y, box.w, box.h);
        }
      }

      textBoxes += segments.length;

      const jpeg = await canvasToJpeg(canvas, quality);
      zip.file(`ppt/media/image${pageNumber}.jpeg`, jpeg, { compression: "STORE" });
      zip.file(
        `ppt/slides/slide${pageNumber}.xml`,
        slideXml(pageNumber, place, view.width, view.height, segments)
      );
      zip.file(
        `ppt/slides/_rels/slide${pageNumber}.xml.rels`,
        rels([
          { id: "rId1", type: "slideLayout", target: "../slideLayouts/slideLayout1.xml" },
          { id: "rId2", type: "image", target: `../media/image${pageNumber}.jpeg` },
        ])
      );

      canvas.width = 0;
      canvas.height = 0;
      page.cleanup();

      options.onProgress?.(pageNumber, total);
      await nextTick();
    }

    /* ---------- the parts every presentation needs ---------- */

    const slideIds = Array.from(
      { length: slideCount },
      (_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 2}"/>`
    ).join("");

    zip.file(
      "[Content_Types].xml",
      `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpeg" ContentType="image/jpeg"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>${Array.from(
        { length: slideCount },
        (_, i) =>
          `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`
      ).join("")}</Types>`
    );

    zip.file(
      "_rels/.rels",
      rels([{ id: "rId1", type: "officeDocument", target: "ppt/presentation.xml" }])
    );

    zip.file(
      "ppt/presentation.xml",
      `${XML_HEAD}<p:presentation xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}" saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${slideIds}</p:sldIdLst><p:sldSz cx="${emu(slideWidth)}" cy="${emu(slideHeight)}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`
    );

    zip.file(
      "ppt/_rels/presentation.xml.rels",
      rels([
        { id: "rId1", type: "slideMaster", target: "slideMasters/slideMaster1.xml" },
        ...Array.from({ length: slideCount }, (_, i) => ({
          id: `rId${i + 2}`,
          type: "slide",
          target: `slides/slide${i + 1}.xml`,
        })),
        { id: `rId${slideCount + 2}`, type: "theme", target: "theme/theme1.xml" },
      ])
    );

    zip.file("ppt/slideMasters/slideMaster1.xml", MASTER_XML);
    zip.file(
      "ppt/slideMasters/_rels/slideMaster1.xml.rels",
      rels([
        { id: "rId1", type: "slideLayout", target: "../slideLayouts/slideLayout1.xml" },
        { id: "rId2", type: "theme", target: "../theme/theme1.xml" },
      ])
    );
    zip.file("ppt/slideLayouts/slideLayout1.xml", LAYOUT_XML);
    zip.file(
      "ppt/slideLayouts/_rels/slideLayout1.xml.rels",
      rels([{ id: "rId1", type: "slideMaster", target: "../slideMasters/slideMaster1.xml" }])
    );
    zip.file("ppt/theme/theme1.xml", THEME_XML);

    const blob = await zip.generateAsync({
      type: "blob",
      mimeType:
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      compression: "DEFLATE",
    });

    return { blob, slides: slideCount, textBoxes, keptInPicture, pagesWithoutText };
  } finally {
    opened.destroy();
  }
}
