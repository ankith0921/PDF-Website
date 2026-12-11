import { getDocument, GlobalWorkerOptions, OPS } from "pdfjs-dist";
import type { PDFDocumentProxy } from "pdfjs-dist";

import {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
  HeightRule,
  ImageRun,
  LevelFormat,
  LineRuleType,
  Packer,
  PageBorderOffsetFrom,
  Paragraph,
  Tab,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
} from "docx";

GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url
).toString();

export interface PdfToWordResult {
  blob: Blob;
  fileName: string;
  pageCount: number;
}

export interface ConvertOptions {
  /** Called after each page, so the page can show progress. */
  onProgress?: (page: number, total: number) => void;
  /** Aborting stops the conversion with an AbortError. */
  signal?: AbortSignal;
}

/** Lets the browser redraw between pages, so the tab never looks frozen. */
const nextTick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

type PdfPage = Awaited<ReturnType<PDFDocumentProxy["getPage"]>>;
type PdfViewport = ReturnType<PdfPage["getViewport"]>;

/** Pixels per PDF point when we render a page to read colours / borders. */
const RENDER_SCALE = 2;

interface FontInfo {
  family: string;
  bold: boolean;
  italic: boolean;
}

interface TextPiece {
  str: string;
  x: number;
  y: number;
  width: number;
  size: number;
  font: FontInfo;
  color: string;
}

interface Run {
  text: string;
  size: number;
  bold: boolean;
  italic: boolean;
  color: string;
  font: string;
}

interface Marker {
  kind: "bullet" | "number";
  text: string; // "1." for numbers
  x: number; // where the marker starts
  textX: number; // where the text after the marker starts
}

interface Line {
  y: number; // baseline (PDF space, origin bottom-left)
  x: number;
  xEnd: number;
  size: number;
  runs: Run[];
  marker: Marker | null;
}

interface ImageEl {
  x: number;
  y: number; // bottom edge
  w: number;
  h: number;
  data: Uint8Array;
}

interface BorderSpec {
  style: (typeof BorderStyle)[keyof typeof BorderStyle];
  size: number; // eighths of a point
  color: string;
  distance: number; // points from the page edge
}

interface Borders {
  top?: BorderSpec;
  bottom?: BorderSpec;
  left?: BorderSpec;
  right?: BorderSpec;
}

interface TableEl {
  xs: number;
  xe: number;
  yTop: number;
  yBottom: number;
  colWidths: number[];
  colPads: number[]; // right padding per column, points
  rows: { height: number; cells: Line[][] }[];
  border: {
    size: number;
    color: string;
    grid: boolean;
    top: boolean;
    bottom: boolean;
  };
}

interface PageData {
  width: number;
  height: number;
  lines: Line[];
  tables: TableEl[];
  images: ImageEl[];
  borders: Borders;
}

interface TextBlock {
  kind: "text";
  lines: Line[];
}
interface ImageBlock {
  kind: "image";
  image: ImageEl;
}
interface TableBlock {
  kind: "table";
  table: TableEl;
}
type Block = TextBlock | ImageBlock | TableBlock;

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

const clamp = (v: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, v));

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

function canvasToPng(canvas: HTMLCanvasElement): Promise<Uint8Array | null> {
  return new Promise((resolve) => {
    canvas.toBlob(async (blob) => {
      if (!blob) return resolve(null);
      resolve(new Uint8Array(await blob.arrayBuffer()));
    }, "image/png");
  });
}

/* ------------------------------------------------------------------ */
/* Fonts                                                               */
/* ------------------------------------------------------------------ */

function genericFamily(cssFamily: string): string {
  const f = cssFamily.toLowerCase();
  if (f.includes("mono") || f.includes("courier")) return "Courier New";
  if (f.includes("sans")) return "Arial";
  if (f.includes("serif")) return "Times New Roman";
  return "Arial";
}

function cleanFamily(raw: string, fallback: string): string {
  if (!raw || /^g_d\d+_f\d+$/.test(raw)) return fallback;

  const base = raw
    .replace(/^[A-Z]{6}\+/, "") // subset prefix, e.g. ABCDEF+
    .split(/[-,]/)[0]
    .replace(/(PSMT|PS|MT)$/, "")
    .replace(/_/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .trim();

  if (!base) return fallback;

  const lower = base.toLowerCase();
  if (lower === "times") return "Times New Roman";
  if (lower === "helvetica") return "Arial";
  if (lower === "courier") return "Courier New";
  // Metric-compatible substitutes that Linux/LibreOffice PDFs embed.
  if (lower === "liberation serif") return "Times New Roman";
  if (lower === "liberation sans") return "Arial";
  if (lower === "liberation mono") return "Courier New";
  if (/^(symbol|zapf|wingdings|webdings)/.test(lower)) return fallback;

  return base;
}

function resolveFont(
  page: PdfPage,
  fontId: string,
  styles: Record<string, { fontFamily?: string }>,
  cache: Map<string, FontInfo>
): FontInfo {
  const cached = cache.get(fontId);
  if (cached) return cached;

  let rawName = "";
  let bold = false;
  let italic = false;

  try {
    const fontObj = page.commonObjs.get(fontId) as
      | { name?: string; bold?: boolean; italic?: boolean }
      | undefined;
    rawName = fontObj?.name ?? "";
    bold = Boolean(fontObj?.bold);
    italic = Boolean(fontObj?.italic);
  } catch {
    // font object not available, fall back to the CSS family below
  }

  const fallback = genericFamily(styles[fontId]?.fontFamily ?? "");
  const lowerName = rawName.toLowerCase();

  const info: FontInfo = {
    family: cleanFamily(rawName, fallback),
    bold: bold || /bold|black|heavy|semibold|demi/.test(lowerName),
    italic: italic || /italic|oblique/.test(lowerName),
  };

  cache.set(fontId, info);
  return info;
}

/* ------------------------------------------------------------------ */
/* Colours (read from a rendering of the page)                         */
/* ------------------------------------------------------------------ */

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

  // Background = most common colour inside the text box.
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

  const hex = toHex(sr / n, sg / n, sb / n);
  // Snap near-black to pure black so body text stays clean.
  return sr / n < 40 && sg / n < 40 && sb / n < 40 ? "000000" : hex;
}

/* ------------------------------------------------------------------ */
/* Page borders (detected from the rendered page)                      */
/* ------------------------------------------------------------------ */

function isDarkPixel(d: Uint8ClampedArray, i: number): boolean {
  return (
    d[i + 3] > 128 && (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000 < 150
  );
}

function findClusters(
  profile: number[],
  need: number
): { start: number; end: number }[] {
  const clusters: { start: number; end: number }[] = [];
  let start = -1;
  for (let i = 0; i <= profile.length; i++) {
    const on = i < profile.length && profile[i] >= need;
    if (on && start < 0) start = i;
    if (!on && start >= 0) {
      clusters.push({ start, end: i - 1 });
      start = -1;
    }
  }
  return clusters;
}

function groupClusters(
  clusters: { start: number; end: number }[],
  maxGap: number
): { start: number; end: number }[][] {
  const groups: { start: number; end: number }[][] = [];
  for (const c of clusters) {
    const last = groups[groups.length - 1];
    if (last && c.start - last[last.length - 1].end <= maxGap) last.push(c);
    else groups.push([c]);
  }
  return groups;
}

function detectBorders(img: ImageData): Borders {
  const { width: W, height: H, data: d } = img;

  const spanY0 = Math.floor(H * 0.04);
  const spanY1 = Math.ceil(H * 0.96);
  const spanX0 = Math.floor(W * 0.04);
  const spanX1 = Math.ceil(W * 0.96);

  const colProfile = new Array<number>(W).fill(0);
  const rowProfile = new Array<number>(H).fill(0);

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (!isDarkPixel(d, (y * W + x) * 4)) continue;
      if (y >= spanY0 && y < spanY1) colProfile[x]++;
      if (x >= spanX0 && x < spanX1) rowProfile[y]++;
    }
  }

  const needCol = (spanY1 - spanY0) * 0.6;
  const needRow = (spanX1 - spanX0) * 0.6;
  const gap = 6 * RENDER_SCALE;

  const pixelHex = (x: number, y: number) => {
    const i = (clamp(y, 0, H - 1) * W + clamp(x, 0, W - 1)) * 4;
    return toHex(d[i], d[i + 1], d[i + 2]);
  };

  const makeSpec = (
    group: { start: number; end: number }[],
    total: number,
    fromFarEdge: boolean,
    colorAt: (pos: number) => string
  ): BorderSpec => {
    const thick = group.map((c) => (c.end - c.start + 1) / RENDER_SCALE);
    const maxThick = Math.max(...thick);
    let style: BorderSpec["style"] = BorderStyle.SINGLE;

    if (group.length >= 2) {
      // Order the lines from the page edge inwards.
      const ordered = fromFarEdge ? [...thick].reverse() : thick;
      const ratio = ordered[0] / ordered[ordered.length - 1];
      if (group.length > 2 || (ratio > 0.6 && ratio < 1.67)) {
        style = BorderStyle.DOUBLE;
      } else if (ratio >= 1.67) {
        style = BorderStyle.THICK_THIN_SMALL_GAP;
      } else {
        style = BorderStyle.THIN_THICK_SMALL_GAP;
      }
    }

    const outer = fromFarEdge ? group[group.length - 1] : group[0];
    const distance = fromFarEdge
      ? (total - 1 - outer.end) / RENDER_SCALE
      : outer.start / RENDER_SCALE;

    return {
      style,
      size: clamp(Math.round(maxThick * 8), 2, 96),
      color: colorAt(Math.round((outer.start + outer.end) / 2)),
      distance: Math.max(0, distance),
    };
  };

  const cols = groupClusters(findClusters(colProfile, needCol), gap);
  const rows = groupClusters(findClusters(rowProfile, needRow), gap);

  const leftGroup = cols.find((g) => g[0].start < W * 0.3);
  const rightGroup = [...cols].reverse().find((g) => g[g.length - 1].end > W * 0.7);
  const topGroup = rows.find((g) => g[0].start < H * 0.3);
  const bottomGroup = [...rows].reverse().find((g) => g[g.length - 1].end > H * 0.7);

  const borders: Borders = {};
  if (leftGroup)
    borders.left = makeSpec(leftGroup, W, false, (p) => pixelHex(p, H >> 1));
  if (rightGroup)
    borders.right = makeSpec(rightGroup, W, true, (p) => pixelHex(p, H >> 1));
  if (topGroup)
    borders.top = makeSpec(topGroup, H, false, (p) => pixelHex(W >> 1, p));
  if (bottomGroup)
    borders.bottom = makeSpec(bottomGroup, H, true, (p) => pixelHex(W >> 1, p));

  // A single rule (e.g. a header underline) is not a page border.
  const found = Object.keys(borders).length;
  return found >= 2 ? borders : {};
}

/* ------------------------------------------------------------------ */
/* Images                                                              */
/* ------------------------------------------------------------------ */

async function pixelsToPng(
  pixels: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number
): Promise<Uint8Array | null> {
  if (width <= 0 || height <= 0) return null;
  const rgba = new Uint8ClampedArray(width * height * 4);

  if (pixels.length === width * height * 4) {
    rgba.set(pixels);
  } else if (pixels.length === width * height * 3) {
    for (let i = 0, j = 0; i < pixels.length; i += 3, j += 4) {
      rgba[j] = pixels[i];
      rgba[j + 1] = pixels[i + 1];
      rgba[j + 2] = pixels[i + 2];
      rgba[j + 3] = 255;
    }
  } else if (pixels.length === width * height) {
    for (let i = 0, j = 0; i < pixels.length; i++, j += 4) {
      rgba[j] = rgba[j + 1] = rgba[j + 2] = pixels[i];
      rgba[j + 3] = 255;
    }
  } else {
    return null; // e.g. 1-bit masks: handled by the page-crop fallback
  }

  const canvas = makeCanvas(width, height);
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.putImageData(new ImageData(rgba, width, height), 0, 0);
  return canvasToPng(canvas);
}

async function imageObjectToPng(obj: unknown): Promise<Uint8Array | null> {
  if (!obj || typeof obj !== "object") return null;
  const o = obj as {
    width?: number;
    height?: number;
    data?: Uint8ClampedArray | Uint8Array;
    bitmap?: ImageBitmap;
  };

  try {
    // Newer pdfjs versions decode images into an ImageBitmap.
    if (o.bitmap && o.bitmap.width > 0 && o.bitmap.height > 0) {
      const canvas = makeCanvas(o.bitmap.width, o.bitmap.height);
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.drawImage(o.bitmap, 0, 0);
        return await canvasToPng(canvas);
      }
    }
    if (o.data && o.width && o.height) {
      return await pixelsToPng(o.data, o.width, o.height);
    }
  } catch {
    // fall through to the crop fallback
  }
  return null;
}

type Matrix = [number, number, number, number, number, number];

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

// Applies `inner` first, then `outer` (PDF "cm" semantics).
function concat(outer: Matrix, inner: Matrix): Matrix {
  return [
    outer[0] * inner[0] + outer[2] * inner[1],
    outer[1] * inner[0] + outer[3] * inner[1],
    outer[0] * inner[2] + outer[2] * inner[3],
    outer[1] * inner[2] + outer[3] * inner[3],
    outer[0] * inner[4] + outer[2] * inner[5] + outer[4],
    outer[1] * inner[4] + outer[3] * inner[5] + outer[5],
  ];
}

async function extractImages(
  page: PdfPage,
  viewport: PdfViewport,
  pageImage: ImageData,
  renderViewport: PdfViewport
): Promise<ImageEl[]> {
  const opList = await page.getOperatorList();
  const images: ImageEl[] = [];

  let ctm: Matrix = IDENTITY;
  const stack: Matrix[] = [];

  for (let i = 0; i < opList.fnArray.length; i++) {
    const fn = opList.fnArray[i];
    const args = opList.argsArray[i] as unknown[] | null;

    if (fn === OPS.save) {
      stack.push(ctm);
    } else if (fn === OPS.restore) {
      ctm = stack.pop() ?? IDENTITY;
    } else if (fn === OPS.transform && args && args.length >= 6) {
      ctm = concat(ctm, args.slice(0, 6).map(Number) as Matrix);
    } else if (fn === OPS.paintFormXObjectBegin) {
      stack.push(ctm);
      const m = args?.[0];
      if (Array.isArray(m) && m.length >= 6) {
        ctm = concat(ctm, m.slice(0, 6).map(Number) as Matrix);
      }
    } else if (fn === OPS.paintFormXObjectEnd) {
      ctm = stack.pop() ?? IDENTITY;
    } else if (
      (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject) &&
      args &&
      args.length >= 1
    ) {
      // Where the image lands on the page (unit square through the CTM).
      const xs: number[] = [];
      const ys: number[] = [];
      for (const [u, v] of [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
      ]) {
        xs.push(ctm[0] * u + ctm[2] * v + ctm[4]);
        ys.push(ctm[1] * u + ctm[3] * v + ctm[5]);
      }
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      const minY = Math.min(...ys);
      const maxY = Math.max(...ys);
      const w = maxX - minX;
      const h = maxY - minY;

      if (w < 4 || h < 4) continue;
      // Skip full-page backgrounds / scans.
      if (w > viewport.width * 0.95 && h > viewport.height * 0.95) continue;

      const key = args[0];
      let raw: unknown = null;
      if (typeof key === "string") {
        try {
          raw = page.objs.get(key);
        } catch {
          try {
            raw = page.commonObjs.get(key);
          } catch {
            raw = null;
          }
        }
      } else if (key && typeof key === "object") {
        raw = key;
      }

      let data = await imageObjectToPng(raw);

      // Fallback: crop the picture out of the rendered page.
      if (!data) {
        const [cx0, cy0] = renderViewport.convertToViewportPoint(minX, minY);
        const [cx1, cy1] = renderViewport.convertToViewportPoint(maxX, maxY);
        const left = clamp(Math.floor(Math.min(cx0, cx1)), 0, pageImage.width - 1);
        const top = clamp(Math.floor(Math.min(cy0, cy1)), 0, pageImage.height - 1);
        const cw = clamp(Math.ceil(Math.abs(cx1 - cx0)), 1, pageImage.width - left);
        const ch = clamp(Math.ceil(Math.abs(cy1 - cy0)), 1, pageImage.height - top);

        const crop = makeCanvas(cw, ch);
        const cctx = crop.getContext("2d");
        if (cctx) {
          const piece = new ImageData(cw, ch);
          for (let y = 0; y < ch; y++) {
            const src = ((top + y) * pageImage.width + left) * 4;
            piece.data.set(pageImage.data.subarray(src, src + cw * 4), y * cw * 4);
          }
          cctx.putImageData(piece, 0, 0);
          data = await canvasToPng(crop);
        }
      }

      if (data) images.push({ x: minX, y: minY, w, h, data });
    }
  }

  return images;
}

/* ------------------------------------------------------------------ */
/* Text -> lines                                                       */
/* ------------------------------------------------------------------ */

const BULLET_CHARS =
  "\\u2022\\u2023\\u25E6\\u25AA\\u25AB\\u25CF\\u25A0\\u25A1\\u25C6\\u25C7\\u2219\\u00B7\\u2981\\uFFFD\\uE000-\\uF8FF";
const BULLET_ONLY = new RegExp(`^\\s*[${BULLET_CHARS}]\\s*$`);
const BULLET_PREFIX = new RegExp(`^\\s*[${BULLET_CHARS}]\\s+(\\S[\\s\\S]*)$`);
const NUMBER_ONLY = /^\s*(\d{1,3}[.)]|[a-zA-Z][.)])\s*$/;
const NUMBER_PREFIX = /^\s*(\d{1,3}[.)]|[a-zA-Z][.)])\s+(\S[\s\S]*)$/;

function buildLines(pieces: TextPiece[], detectMarkers = true): Line[] {
  const sorted = [...pieces].sort((a, b) => b.y - a.y || a.x - b.x);

  const groups: TextPiece[][] = [];
  for (const piece of sorted) {
    const group = groups[groups.length - 1];
    const tolerance = Math.max(2, piece.size * 0.3);
    if (group && Math.abs(group[0].y - piece.y) <= tolerance) group.push(piece);
    else groups.push([piece]);
  }

  const lines: Line[] = [];

  for (const group of groups) {
    group.sort((a, b) => a.x - b.x);

    let items = group.map((p) => ({ ...p }));
    let marker: Marker | null = null;

    const first = items[0];
    const second = items[1];

    if (!detectMarkers) {
      // table cells: keep the text exactly as it is
    } else if (BULLET_ONLY.test(first.str) && second) {
      marker = { kind: "bullet", text: "•", x: first.x, textX: second.x };
      items = items.slice(1);
    } else if (BULLET_PREFIX.test(first.str)) {
      const rest = first.str.match(BULLET_PREFIX)![1];
      const consumed = first.str.length - rest.length;
      const textX =
        first.x + first.width * (consumed / Math.max(1, first.str.length));
      marker = { kind: "bullet", text: "•", x: first.x, textX };
      first.str = rest;
      first.x = textX;
    } else if (NUMBER_ONLY.test(first.str) && second) {
      marker = {
        kind: "number",
        text: first.str.trim(),
        x: first.x,
        textX: second.x,
      };
      items = items.slice(1);
    } else if (NUMBER_PREFIX.test(first.str)) {
      const m = first.str.match(NUMBER_PREFIX)!;
      const rest = m[2];
      const consumed = first.str.length - rest.length;
      const textX =
        first.x + first.width * (consumed / Math.max(1, first.str.length));
      marker = { kind: "number", text: m[1], x: first.x, textX };
      first.str = rest;
      first.x = textX;
    }

    const runs: Run[] = [];
    let prevEnd = -Infinity;
    let plain = "";
    let xEnd = 0;
    let size = 0;

    for (const item of items) {
      if (!item.str) continue;

      const gap = item.x - prevEnd;
      const needsSpace =
        plain.length > 0 &&
        gap > item.size * 0.2 &&
        !plain.endsWith(" ") &&
        !item.str.startsWith(" ");

      const text = (needsSpace ? " " : "") + item.str;
      plain += text;

      const run: Run = {
        text,
        size: item.size,
        bold: item.font.bold,
        italic: item.font.italic,
        color: item.color,
        font: item.font.family,
      };

      // Merge neighbours that share the same formatting.
      const last = runs[runs.length - 1];
      if (
        last &&
        last.size === run.size &&
        last.bold === run.bold &&
        last.italic === run.italic &&
        last.color === run.color &&
        last.font === run.font
      ) {
        last.text += run.text;
      } else {
        runs.push(run);
      }

      prevEnd = Math.max(prevEnd, item.x + item.width);
      xEnd = Math.max(xEnd, item.x + item.width);
      size = Math.max(size, item.size);
    }

    if (!plain.trim()) continue;

    lines.push({
      y: group[0].y,
      x: items[0]?.x ?? first.x,
      xEnd,
      size,
      runs,
      marker,
    });
  }

  return lines;
}

/* ------------------------------------------------------------------ */
/* Lines -> paragraphs                                                 */
/* ------------------------------------------------------------------ */

const lineText = (l: Line) => l.runs.map((r) => r.text).join("");
const lineAllBold = (l: Line) => l.runs.every((r) => r.bold || !r.text.trim());

interface DocContext {
  bodySize: number;
  pageWidth: number;
  marginLeft: number;
  marginRight: number;
}

function isHeadingish(line: Line, bodySize: number): boolean {
  return (
    !line.marker &&
    (line.size >= bodySize * 1.2 ||
      (lineAllBold(line) && lineText(line).trim().length < 100))
  );
}

function groupIntoBlocks(
  page: PageData,
  ctx: DocContext
): Block[] {
  const lines = [...page.lines].sort((a, b) => b.y - a.y);

  const bodyRight = Math.max(
    0,
    ...lines.filter((l) => l.size <= ctx.bodySize * 1.1).map((l) => l.xEnd)
  );

  const blocks: Block[] = [];
  let current: TextBlock | null = null;

  for (const line of lines) {
    const prev: Line | null = current
      ? current.lines[current.lines.length - 1]
      : null;

    let merge = false;
    if (current && prev) {
      const dy = prev.y - line.y;
      const contLeft = current.lines[0].marker
        ? current.lines[0].marker.textX
        : current.lines[0].x;
      const pitch =
        current.lines.length > 1
          ? current.lines[0].y - current.lines[1].y
          : dy;

      merge =
        !line.marker &&
        !isHeadingish(prev, ctx.bodySize) &&
        !isHeadingish(line, ctx.bodySize) &&
        Math.abs(line.x - contLeft) <= 3 &&
        Math.abs(line.size - prev.size) <= 1 &&
        dy >= prev.size * 0.8 &&
        dy <= prev.size * 1.9 &&
        Math.abs(dy - pitch) <= pitch * 0.25 &&
        // previous line must run (nearly) to the right edge, otherwise it
        // was an intentional line break
        prev.xEnd >= bodyRight - prev.size * 6;
    }

    if (merge && current) {
      current.lines.push(line);
    } else {
      current = { kind: "text", lines: [line] };
      blocks.push(current);
    }
  }

  for (const image of page.images) blocks.push({ kind: "image", image });
  for (const table of page.tables) blocks.push({ kind: "table", table });

  const top = (b: Block) =>
    b.kind === "text"
      ? b.lines[0].y + b.lines[0].size * 0.9
      : b.kind === "table"
      ? b.table.yTop
      : b.image.y + b.image.h;

  return blocks.sort((a, b) => top(b) - top(a));
}

function blockPitch(block: TextBlock): number {
  const l = block.lines;
  return l.length > 1
    ? (l[0].y - l[l.length - 1].y) / (l.length - 1)
    : l[0].size * 1.2;
}

const twips = (pt: number) => Math.round(pt * 20);

function alignmentFor(
  lines: { x: number; xEnd: number }[],
  ctx: DocContext
): (typeof AlignmentType)[keyof typeof AlignmentType] | null {
  const pageCenter = ctx.pageWidth / 2;
  const rightEdge = ctx.pageWidth - ctx.marginRight;

  const centered = lines.every(
    (l) =>
      Math.abs((l.x + l.xEnd) / 2 - pageCenter) <= 4 &&
      l.x - ctx.marginLeft > 12
  );
  if (centered) return AlignmentType.CENTER;

  const right = lines.every(
    (l) => Math.abs(l.xEnd - rightEdge) <= 3 && l.x - ctx.marginLeft > 30
  );
  if (right) return AlignmentType.RIGHT;

  return null;
}

function toTextRun(run: Run, text: string, bold = run.bold): TextRun {
  return new TextRun({
    text,
    font: run.font,
    size: Math.max(2, Math.round(run.size * 2)),
    bold,
    italics: run.italic,
    color: run.color,
  });
}

function buildTextParagraph(
  block: TextBlock,
  ctx: DocContext,
  before: number,
  pageBreakBefore: boolean
): Paragraph {
  const lines = block.lines;
  const first = lines[0];
  const marker = first.marker;
  const single = lines.length === 1;

  const children: TextRun[] = [];

  if (marker && marker.kind === "number") {
    const ref = first.runs[0];
    children.push(toTextRun(ref, marker.text));
    children.push(
      new TextRun({ children: [new Tab()], font: ref.font, size: Math.round(ref.size * 2) })
    );
  }

  lines.forEach((line, lineIndex) => {
    line.runs.forEach((run, runIndex) => {
      let text = run.text;
      if (lineIndex > 0 && runIndex === 0) {
        const prevText = lineText(lines[lineIndex - 1]);
        if (!prevText.endsWith("-") && !prevText.endsWith(" ")) {
          text = " " + text.trimStart();
        }
      }
      if (lineIndex === 0 && runIndex === 0) text = text.trimStart();
      if (text) children.push(toTextRun(run, text));
    });
  });

  const text = lines.map(lineText).join(" ").trim();
  const bold = lines.every(lineAllBold);

  // Heading level (so the Word navigation pane works); formatting itself is
  // always set explicitly on the runs so the look matches the PDF.
  let heading: (typeof HeadingLevel)[keyof typeof HeadingLevel] | undefined;
  if (!marker || marker.kind === "number") {
    if (single && first.size >= ctx.bodySize * 1.65 && text.length < 100) {
      heading = HeadingLevel.TITLE;
    } else if (single && first.size >= ctx.bodySize * 1.4 && text.length < 120) {
      heading = HeadingLevel.HEADING_1;
    } else if (single && first.size >= ctx.bodySize * 1.2 && text.length < 120) {
      heading = HeadingLevel.HEADING_2;
    } else if (single && bold && text.length < 100 && !/[.:;,]$/.test(text)) {
      heading = HeadingLevel.HEADING_3;
    }
  }

  const align = marker ? null : alignmentFor(lines, ctx);

  const indentFrom = marker ? marker.textX : first.x;
  const left = Math.max(0, indentFrom - ctx.marginLeft);
  const indent = align
    ? undefined
    : marker
    ? { left: twips(left), hanging: twips(Math.max(0, marker.textX - marker.x)) }
    : left > 2
    ? { left: twips(left) }
    : undefined;

  const spacing = {
    before: twips(before),
    after: 0,
    ...(single
      ? {}
      : {
          line: twips(blockPitch(block)),
          lineRule: LineRuleType.EXACT,
        }),
  };

  return new Paragraph({
    children,
    heading,
    alignment: align ?? undefined,
    indent,
    spacing,
    pageBreakBefore,
    ...(marker && marker.kind === "bullet"
      ? { numbering: { reference: "pdf-bullets", level: 0 } }
      : {}),
  });
}

function buildImageParagraph(
  image: ImageEl,
  ctx: DocContext,
  before: number,
  pageBreakBefore: boolean
): Paragraph {
  const align = alignmentFor([{ x: image.x, xEnd: image.x + image.w }], ctx);
  const left = Math.max(0, image.x - ctx.marginLeft);

  return new Paragraph({
    children: [
      new ImageRun({
        type: "png",
        data: image.data,
        // docx expects pixels (96 dpi), PDF units are points (72 dpi)
        transformation: {
          width: Math.round((image.w * 96) / 72),
          height: Math.round((image.h * 96) / 72),
        },
      }),
    ],
    alignment: align ?? undefined,
    indent: !align && left > 5 ? { left: twips(left) } : undefined,
    spacing: { before: twips(before), after: 0 },
    pageBreakBefore,
  });
}

/* ------------------------------------------------------------------ */
/* Tables                                                              */
/* ------------------------------------------------------------------ */

interface Rule {
  y: number; // PDF space
  xs: number;
  xe: number;
  thick: number;
  color: string;
}

function isInkPixel(d: Uint8ClampedArray, i: number): boolean {
  return (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000 < 225;
}

function detectRules(
  img: ImageData,
  borders: Borders,
  pageW: number,
  pageH: number
): Rule[] {
  const { width: W, height: H, data: d } = img;
  const minRun = W * 0.35;
  const rows: { y: number; xs: number; xe: number }[] = [];

  for (let y = 0; y < H; y++) {
    let best = 0;
    let bestStart = 0;
    let run = 0;
    let runStart = 0;
    for (let x = 0; x <= W; x++) {
      const ink = x < W && isInkPixel(d, (y * W + x) * 4);
      if (ink) {
        if (run === 0) runStart = x;
        run++;
      } else {
        if (run > best) {
          best = run;
          bestStart = runStart;
        }
        run = 0;
      }
    }
    if (best >= minRun) rows.push({ y, xs: bestStart, xe: bestStart + best - 1 });
  }

  const rules: Rule[] = [];
  let i = 0;
  while (i < rows.length) {
    let j = i;
    while (j + 1 < rows.length && rows[j + 1].y - rows[j].y <= 1) j++;
    const seg = rows.slice(i, j + 1);
    i = j + 1;

    const thick = seg.length / RENDER_SCALE;
    if (thick > 3) continue; // shaded band, not a line

    const mid = seg[seg.length >> 1];
    const yPdf = pageH - (mid.y + 0.5) / RENDER_SCALE;
    const xs = mid.xs / RENDER_SCALE;
    const xe = mid.xe / RENDER_SCALE;

    // Skip the page border itself.
    if (xs < pageW * 0.045 || xe > pageW * 0.955) continue;
    const fromTop = pageH - yPdf;
    const nearBorder = (b?: BorderSpec) =>
      b && (Math.abs(fromTop - b.distance) <= 4 || Math.abs(yPdf - b.distance) <= 4);
    if (nearBorder(borders.top) || nearBorder(borders.bottom)) continue;

    const ci = (mid.y * W + ((mid.xs + mid.xe) >> 1)) * 4;
    rules.push({
      y: yPdf,
      xs,
      xe,
      thick,
      color: toHex(d[ci], d[ci + 1], d[ci + 2]),
    });
  }

  return rules.sort((a, b) => b.y - a.y);
}

function groupByY(pieces: TextPiece[]): TextPiece[][] {
  const sorted = [...pieces].sort((a, b) => b.y - a.y || a.x - b.x);
  const groups: TextPiece[][] = [];
  for (const piece of sorted) {
    const g = groups[groups.length - 1];
    if (g && Math.abs(g[0].y - piece.y) <= Math.max(2, piece.size * 0.3)) g.push(piece);
    else groups.push([piece]);
  }
  groups.forEach((g) => g.sort((a, b) => a.x - b.x));
  return groups;
}

function hasVerticalLines(
  img: ImageData,
  xs: number,
  xe: number,
  yTop: number,
  yBottom: number,
  pageH: number
): boolean {
  const { width: W, data: d } = img;
  const y0 = Math.round((pageH - yTop) * RENDER_SCALE);
  const y1 = Math.round((pageH - yBottom) * RENDER_SCALE);
  const x0 = Math.max(0, Math.round((xs - 3) * RENDER_SCALE));
  const x1 = Math.min(W - 1, Math.round((xe + 3) * RENDER_SCALE));
  const need = (y1 - y0) * 0.8;
  const hits: number[] = [];

  for (let x = x0; x <= x1; x++) {
    let count = 0;
    for (let y = y0; y < y1; y++) if (isInkPixel(d, (y * W + x) * 4)) count++;
    if (count >= need) hits.push(x);
  }

  // distinct vertical lines (consecutive pixels are one line)
  let lines = 0;
  hits.forEach((x, idx) => {
    if (idx === 0 || x - hits[idx - 1] > 1) lines++;
  });
  return lines >= 2;
}

function clusterStarts(pieces: TextPiece[], minCount: number): number[] {
  const candidates: number[] = [];
  for (const line of groupByY(pieces.filter((p) => p.str.trim()))) {
    let prevEnd = -Infinity;
    for (const p of line) {
      if (prevEnd === -Infinity || p.x - prevEnd >= p.size * 0.6) {
        candidates.push(p.x);
      }
      prevEnd = Math.max(prevEnd, p.x + p.width);
    }
  }

  candidates.sort((a, b) => a - b);
  const clusters: { sum: number; n: number }[] = [];
  let lastX = -Infinity;
  for (const x of candidates) {
    if (clusters.length && x - lastX <= 3) {
      const c = clusters[clusters.length - 1];
      c.sum += x;
      c.n++;
    } else {
      clusters.push({ sum: x, n: 1 });
    }
    lastX = x;
  }
  return clusters.filter((c) => c.n >= minCount).map((c) => c.sum / c.n);
}

/**
 * Collects the text of a row that sits just outside the first/last rule
 * (a header with no rule above it, or a last row with no rule below it).
 * `lines` must be ordered nearest-to-the-rule first.
 */
function gatherBand(
  lines: TextPiece[][],
  gapToRule: (firstLine: TextPiece[], size: number) => number
): TextPiece[] {
  if (!lines.length) return [];
  const size = Math.max(...lines[0].map((p) => p.size));
  if (gapToRule(lines[0], size) > size * 1.6) return [];

  const band: TextPiece[] = [...lines[0]];
  let prevY = lines[0][0].y;
  for (const line of lines.slice(1)) {
    if (Math.abs(prevY - line[0].y) > size * 1.7) break;
    band.push(...line);
    prevY = line[0].y;
  }
  return band;
}

function bandFitsColumns(band: TextPiece[], starts: number[]): boolean {
  const real = band.filter((p) => p.str.trim());
  if (!real.length) return false;

  const colOfX = (x: number) => {
    let idx = 0;
    starts.forEach((s, i) => {
      if (s <= x + 3) idx = i;
    });
    return idx;
  };

  // no text may spill into the next column (that would be a prose line)
  for (const p of real) {
    const col = colOfX(p.x);
    if (col < starts.length - 1 && p.x + p.width > starts[col + 1] + 3) return false;
  }

  const matched = new Set(
    real
      .map((p) => starts.findIndex((s) => Math.abs(s - p.x) <= 3))
      .filter((i) => i >= 0)
  );
  return matched.size >= 2;
}

function tryBuildTable(
  group: Rule[],
  available: TextPiece[],
  img: ImageData,
  pageH: number
): { table: TableEl; used: TextPiece[] } | null {
  const xs = group[0].xs;
  const xe = group[0].xe;
  const inRegion = (p: TextPiece) => p.x >= xs - 3 && p.x <= xe + 3;
  const pool = available.filter(inRegion);
  const firstRule = group[0];
  const lastRule = group[group.length - 1];

  const rowPieces: TextPiece[][] = [];
  for (let i = 0; i < group.length - 1; i++) {
    rowPieces.push(pool.filter((p) => p.y < group[i].y && p.y > group[i + 1].y));
  }

  const belowLines = groupByY(pool.filter((p) => p.y < lastRule.y && p.str.trim()));
  const aboveLines = groupByY(
    pool.filter((p) => p.y > firstRule.y && p.str.trim())
  ).reverse();

  const gapBelow = (line: TextPiece[], size: number) =>
    lastRule.y - (line[0].y + size * 0.9);
  const gapAbove = (line: TextPiece[]) =>
    Math.min(...line.map((p) => p.y)) - firstRule.y;

  let belowBand = gatherBand(belowLines, gapBelow);
  let aboveBand = gatherBand(aboveLines, (l) => gapAbove(l));

  // Column starts = left edges that repeat across rows.
  const minCount = rowPieces.length <= 2 ? 1 : 2;
  let starts = clusterStarts(rowPieces.flat(), minCount);

  if (starts.length < 2) {
    // Rows between the rules are empty; learn the columns from a band.
    starts = [];
    for (const band of [belowBand, aboveBand]) {
      const s = clusterStarts(band, 1);
      if (s.length >= 3) {
        starts = s;
        break;
      }
    }
    if (starts.length < 3) return null;
  }

  if (!bandFitsColumns(belowBand, starts)) belowBand = [];
  if (!bandFitsColumns(aboveBand, starts)) aboveBand = [];

  const hasContent =
    rowPieces.some((r) => r.some((p) => p.str.trim())) ||
    belowBand.length > 0 ||
    aboveBand.length > 0;
  if (!hasContent) return null;

  const colOf = (x: number) => {
    let idx = 0;
    starts.forEach((s, i) => {
      if (s <= x + 3) idx = i;
    });
    return idx;
  };

  const bounds = [xs, ...starts.slice(1), xe];
  const colWidths = starts.map((_, i) => bounds[i + 1] - bounds[i]);
  const colMaxEnd = starts.map(() => 0);

  const makeRow = (ps: TextPiece[], height: number) => {
    const perCol: TextPiece[][] = starts.map(() => []);
    ps.forEach((p) => {
      const c = colOf(p.x);
      perCol[c].push(p);
      if (p.str.trim()) colMaxEnd[c] = Math.max(colMaxEnd[c], p.x + p.width);
    });
    return { height, cells: perCol.map((cell) => buildLines(cell, false)) };
  };

  const rows: TableEl["rows"] = [];
  let yTop = firstRule.y;
  let yBottom = lastRule.y;

  if (aboveBand.length) {
    const lowest = Math.min(...aboveBand.map((p) => p.y - p.size * 0.3));
    const highest = Math.max(...aboveBand.map((p) => p.y + p.size * 0.9));
    const pad = lowest - firstRule.y;
    const height = highest - firstRule.y + Math.max(0, pad);
    rows.push(makeRow(aboveBand, height));
    yTop = firstRule.y + height;
  }

  rowPieces.forEach((ps, i) => rows.push(makeRow(ps, group[i].y - group[i + 1].y)));

  if (belowBand.length) {
    const lowest = Math.min(...belowBand.map((p) => p.y - p.size * 0.3));
    const height = lastRule.y - lowest;
    rows.push(makeRow(belowBand, height));
    yBottom = lastRule.y - height;
  }

  const colPads = colWidths.map((w, i) => {
    const slack = bounds[i + 1] - colMaxEnd[i];
    return colMaxEnd[i] > 0 ? clamp(slack - 0.5, 0, 6) : 3;
  });

  const table: TableEl = {
    xs,
    xe,
    yTop,
    yBottom,
    colWidths,
    colPads,
    rows,
    border: {
      size: clamp(Math.round(firstRule.thick * 8), 2, 24),
      color: firstRule.color,
      grid: hasVerticalLines(img, xs, xe, yTop, yBottom, pageH),
      top: aboveBand.length === 0,
      bottom: belowBand.length === 0,
    },
  };

  return {
    table,
    used: [...rowPieces.flat(), ...belowBand, ...aboveBand],
  };
}

function detectTables(
  img: ImageData,
  pieces: TextPiece[],
  borders: Borders,
  pageW: number,
  pageH: number
): { tables: TableEl[]; remaining: TextPiece[] } {
  const rules = detectRules(img, borders, pageW, pageH);

  const groups: Rule[][] = [];
  for (const r of rules) {
    const g = groups[groups.length - 1];
    const prev = g?.[g.length - 1];
    if (
      g &&
      prev &&
      Math.abs(prev.xs - r.xs) <= 4 &&
      Math.abs(prev.xe - r.xe) <= 4 &&
      prev.y - r.y <= 250
    ) {
      g.push(r);
    } else {
      groups.push([r]);
    }
  }

  const tables: TableEl[] = [];
  let available = pieces;

  for (const group of groups) {
    if (group.length < 2) continue;
    const built = tryBuildTable(group, available, img, pageH);
    if (!built) continue;
    tables.push(built.table);
    const usedSet = new Set(built.used);
    available = available.filter((p) => !usedSet.has(p));
  }

  return { tables, remaining: available };
}

function buildCellParagraph(lines: Line[]): Paragraph {
  if (!lines.length) {
    return new Paragraph({ spacing: { before: 0, after: 0 } });
  }

  const children: TextRun[] = [];
  lines.forEach((line, li) => {
    line.runs.forEach((run, ri) => {
      let text = run.text;
      if (li > 0 && ri === 0) {
        const prev = lineText(lines[li - 1]);
        if (!prev.endsWith("-") && !prev.endsWith(" ")) {
          text = " " + text.trimStart();
        }
      }
      if (li === 0 && ri === 0) text = text.trimStart();
      if (text) children.push(toTextRun(run, text));
    });
  });

  const pitch =
    lines.length > 1
      ? (lines[0].y - lines[lines.length - 1].y) / (lines.length - 1)
      : 0;

  return new Paragraph({
    children,
    spacing: {
      before: 0,
      after: 0,
      ...(pitch > 0 ? { line: twips(pitch), lineRule: LineRuleType.EXACT } : {}),
    },
  });
}

function buildWordTable(t: TableEl, ctx: DocContext): Table {
  const cols = t.colWidths.map(twips);
  const total = cols.reduce((a, b) => a + b, 0);
  const line = {
    style: BorderStyle.SINGLE,
    size: t.border.size,
    color: t.border.color,
  };
  const none = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };

  return new Table({
    width: { size: total, type: WidthType.DXA },
    columnWidths: cols,
    layout: TableLayoutType.FIXED,
    indent: { size: twips(Math.max(0, t.xs - ctx.marginLeft)), type: WidthType.DXA },
    margins: { top: 0, bottom: 0, left: 0, right: 120 },
    borders: {
      top: t.border.top ? line : none,
      bottom: t.border.bottom ? line : none,
      left: t.border.grid ? line : none,
      right: t.border.grid ? line : none,
      insideHorizontal: line,
      insideVertical: t.border.grid ? line : none,
    },
    rows: t.rows.map(
      (row) =>
        new TableRow({
          cantSplit: true,
          height: { value: twips(row.height), rule: HeightRule.ATLEAST },
          children: row.cells.map(
            (cellLines, ci) =>
              new TableCell({
                width: { size: cols[ci], type: WidthType.DXA },
                verticalAlign: VerticalAlign.CENTER,
                margins: {
                  marginUnitType: WidthType.DXA,
                  top: 0,
                  bottom: 0,
                  left: 0,
                  right: twips(t.colPads[ci] ?? 3),
                },
                children: [buildCellParagraph(cellLines)],
              })
          ),
        })
    ),
  });
}

function spacerParagraph(gap: number, pageBreakBefore: boolean): Paragraph {
  return new Paragraph({
    children: [new TextRun({ text: "", size: 2 })],
    pageBreakBefore,
    spacing: {
      before: 0,
      after: 0,
      line: Math.max(20, twips(gap)),
      lineRule: LineRuleType.EXACT,
    },
  });
}

/* ------------------------------------------------------------------ */
/* Main entry                                                          */
/* ------------------------------------------------------------------ */

export async function convertPdfToWord(
  file: File,
  options: ConvertOptions = {}
): Promise<PdfToWordResult> {
  const fileData = new Uint8Array(await file.arrayBuffer());
  // fontExtraProperties exposes the real font names (needed for bold/italic).
  const loadingTask = getDocument({ data: fileData, fontExtraProperties: true });

  try {
    const pdf = await loadingTask.promise;
    const pages: PageData[] = [];

    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      if (options.signal?.aborted) {
        throw new DOMException("Conversion cancelled", "AbortError");
      }

      const page = await pdf.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1 });
      const renderViewport = page.getViewport({ scale: RENDER_SCALE });

      const textContent = await page.getTextContent();

      // Rendering also loads every font and image so we can look them up.
      const canvas = makeCanvas(renderViewport.width, renderViewport.height);
      const ctx2d = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx2d) throw new Error("Could not create a drawing surface.");
      ctx2d.fillStyle = "#ffffff";
      ctx2d.fillRect(0, 0, canvas.width, canvas.height);
      // `canvas` is required by pdfjs 5+, `canvasContext` by older versions.
      const renderParams = {
        canvas,
        canvasContext: ctx2d,
        viewport: renderViewport,
      } as unknown as Parameters<PdfPage["render"]>[0];
      await page.render(renderParams).promise;
      const pageImage = ctx2d.getImageData(0, 0, canvas.width, canvas.height);

      const styles = textContent.styles as Record<string, { fontFamily?: string }>;
      const fontCache = new Map<string, FontInfo>();
      const pieces: TextPiece[] = [];

      for (const item of textContent.items) {
        if (!("str" in item) || !item.str) continue;

        const size = Math.hypot(item.transform[0] ?? 0, item.transform[1] ?? 0);
        if (!Number.isFinite(size) || size <= 0) continue;

        const x = item.transform[4] ?? 0;
        const y = item.transform[5] ?? 0;

        const [px0, py0] = renderViewport.convertToViewportPoint(x, y - size * 0.2);
        const [px1, py1] = renderViewport.convertToViewportPoint(
          x + item.width,
          y + size * 0.8
        );

        pieces.push({
          str: item.str,
          x,
          y,
          width: item.width,
          size,
          font: resolveFont(page, item.fontName, styles, fontCache),
          color: item.str.trim()
            ? sampleTextColor(pageImage, px0, py0, px1, py1)
            : "000000",
        });
      }

      const images = await extractImages(page, viewport, pageImage, renderViewport);
      const borders = detectBorders(pageImage);

      const { tables, remaining } = detectTables(
        pageImage,
        pieces,
        borders,
        viewport.width,
        viewport.height
      );

      pages.push({
        width: viewport.width,
        height: viewport.height,
        lines: buildLines(remaining),
        tables,
        images,
        borders,
      });

      canvas.width = 0;
      canvas.height = 0;
      page.cleanup();

      options.onProgress?.(pageNumber, pdf.numPages);
      await nextTick();
    }

    // A scan is only a picture, so there is no text to turn into Word text.
    if (!pages.some((page) => page.lines.length > 0 || page.tables.length > 0)) {
      const error = new Error(
        "No selectable text was found. This PDF may be a scan or a picture of a document."
      );
      error.name = "NoTextError";
      throw error;
    }

    /* ---------- document-wide measurements ---------- */

    const sizeWeight = new Map<number, number>();
    const fontWeight = new Map<string, number>();
    const leftCount = new Map<number, number>();
    let maxXEnd = 0;

    for (const page of pages) {
      for (const line of page.lines) {
        const chars = lineText(line).length;
        const key = Math.round(line.size * 2) / 2;
        sizeWeight.set(key, (sizeWeight.get(key) ?? 0) + chars);
        for (const run of line.runs) {
          fontWeight.set(run.font, (fontWeight.get(run.font) ?? 0) + run.text.length);
        }
        const lx = Math.round(line.marker ? line.marker.x : line.x);
        if (!line.marker) leftCount.set(lx, (leftCount.get(lx) ?? 0) + 1);
      }
    }

    const top = <K,>(m: Map<K, number>, fallback: K): K => {
      let best = fallback;
      let bestCount = -1;
      m.forEach((count, key) => {
        if (count > bestCount) {
          best = key;
          bestCount = count;
        }
      });
      return best;
    };

    const bodySize = top(sizeWeight, 11);
    const bodyFont = top(fontWeight, "Arial");

    for (const page of pages) {
      for (const line of page.lines) {
        if (line.size <= bodySize * 1.1) maxXEnd = Math.max(maxXEnd, line.xEnd);
      }
    }

    const pageWidth = pages[0]?.width ?? 612;
    const pageHeight = pages[0]?.height ?? 792;

    // Margins: left = most common line start, right/top/bottom = text extents.
    const marginLeft = clamp(top(leftCount, 72), 18, pageWidth / 3);
    const marginRight = clamp(pageWidth - (maxXEnd || pageWidth - 72), 18, pageWidth / 3);

    let topMost = 0;
    let bottomMost = pageHeight;
    for (const page of pages) {
      const ys = page.lines.map((l) => l.y + l.size * 0.9);
      const ysBottom = page.lines.map((l) => l.y - l.size * 0.3);
      for (const img of page.images) {
        ys.push(img.y + img.h);
        ysBottom.push(img.y);
      }
      for (const t of page.tables) {
        ys.push(t.yTop);
        ysBottom.push(t.yBottom);
      }
      if (ys.length) topMost = Math.max(topMost, ...ys);
      if (ysBottom.length) bottomMost = Math.min(bottomMost, ...ysBottom);
    }

    const marginTop = clamp(pageHeight - topMost, 18, 216);
    const marginBottom = clamp(bottomMost - 4, 18, 216);

    const ctx: DocContext = { bodySize, pageWidth, marginLeft, marginRight };

    /* ---------- build paragraphs ---------- */

    const children: (Paragraph | Table)[] = [];

    pages.forEach((page, pageIndex) => {
      const blocks = groupIntoBlocks(page, ctx);

      let prevBottom: number | null = null; // PDF y of the previous box bottom
      blocks.forEach((block, blockIndex) => {
        const isFirst = blockIndex === 0;
        const pageBreak = isFirst && pageIndex > 0;

        let before = 0;
        if (block.kind === "text") {
          const firstLine = block.lines[0];
          if (!isFirst && prevBottom !== null) {
            // Gap between where the previous box ended and this line's top.
            before = prevBottom - (firstLine.y + firstLine.size * 0.9);
            if (blocks[blockIndex - 1]?.kind === "text") {
              before += firstLine.size * 0.3 + firstLine.size * 0.9 - blockPitch(block);
            }
          }
          children.push(buildTextParagraph(block, ctx, clamp(before, 0, 500), pageBreak));

          const lastLine = block.lines[block.lines.length - 1];
          prevBottom = lastLine.y - lastLine.size * 0.3;
        } else if (block.kind === "table") {
          const gap =
            !isFirst && prevBottom !== null ? prevBottom - block.table.yTop : 0;
          if (pageBreak || gap > 1) {
            children.push(spacerParagraph(clamp(gap, 0, 500), pageBreak));
          }
          children.push(buildWordTable(block.table, ctx));
          prevBottom = block.table.yBottom;

          const next = blocks[blockIndex + 1];
          const lastOfDoc =
            pageIndex === pages.length - 1 && blockIndex === blocks.length - 1;
          if (lastOfDoc || next?.kind === "table") {
            children.push(spacerParagraph(0, false));
          }
        } else {
          const img = block.image;
          if (!isFirst && prevBottom !== null) {
            before = prevBottom - (img.y + img.h);
          }
          children.push(buildImageParagraph(img, ctx, clamp(before, 0, 500), pageBreak));
          prevBottom = img.y;
        }
      });
    });

    /* ---------- page borders ---------- */

    const bordered = pages.find((p) => Object.keys(p.borders).length > 0);
    let borderOptions:
      | {
          pageBorders: {
            display: "allPages";
            offsetFrom: (typeof PageBorderOffsetFrom)[keyof typeof PageBorderOffsetFrom];
          };
          pageBorderTop?: unknown;
          pageBorderBottom?: unknown;
          pageBorderLeft?: unknown;
          pageBorderRight?: unknown;
        }
      | undefined;

    if (bordered) {
      const b = bordered.borders;
      const useText = Object.values(b).some((s) => s && s.distance > 31);
      const textEdge = {
        left: marginLeft,
        right: marginRight,
        top: marginTop,
        bottom: marginBottom,
      };

      const side = (key: keyof Borders) => {
        const s = b[key];
        if (!s) return undefined;
        const space = useText
          ? clamp(Math.round(textEdge[key] - s.distance), 0, 31)
          : clamp(Math.round(s.distance), 0, 31);
        return { style: s.style, size: s.size, color: s.color, space };
      };

      borderOptions = {
        pageBorders: {
          display: "allPages",
          offsetFrom: useText
            ? PageBorderOffsetFrom.TEXT
            : PageBorderOffsetFrom.PAGE,
        },
        pageBorderTop: side("top"),
        pageBorderBottom: side("bottom"),
        pageBorderLeft: side("left"),
        pageBorderRight: side("right"),
      };
    }

    const document = new Document({
      styles: {
        default: {
          document: {
            run: { font: bodyFont, size: Math.round(bodySize * 2) },
          },
        },
      },
      numbering: {
        config: [
          {
            reference: "pdf-bullets",
            levels: [
              {
                level: 0,
                format: LevelFormat.BULLET,
                text: "•",
                alignment: AlignmentType.LEFT,
                style: { paragraph: { indent: { left: 720, hanging: 360 } } },
              },
            ],
          },
        ],
      },
      sections: [
        {
          properties: {
            page: {
              size: { width: twips(pageWidth), height: twips(pageHeight) },
              margin: {
                top: twips(marginTop),
                bottom: twips(marginBottom),
                left: twips(marginLeft),
                right: twips(marginRight),
                header: 0,
                footer: 0,
              },
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              ...(borderOptions ? { borders: borderOptions as any } : {}),
            },
          },
          children,
        },
      ],
    });

    const blob = await Packer.toBlob(document);
    const baseName = file.name.replace(/\.pdf$/i, "");

    return {
      blob,
      fileName: `${baseName || "converted-document"}.docx`,
      pageCount: pdf.numPages,
    };
  } finally {
    await loadingTask.destroy();
  }
}