import { getDocument, GlobalWorkerOptions, Util } from "pdfjs-dist";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";

/**
 * Shared PDF text reading for the PDF to PowerPoint and PDF to Excel tools.
 * Everything runs in the browser. The file is never uploaded.
 */

GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url
).toString();

export interface PdfFont {
  family: string;
  bold: boolean;
  italic: boolean;
}

/** One piece of text, in points, measured from the top-left of the page as shown. */
export interface TextItem {
  text: string;
  /** Left edge. */
  x: number;
  /** Baseline, measured down from the top of the page. */
  y: number;
  /** Width along the text direction. */
  width: number;
  /** Font size. */
  size: number;
  /** Rotation in radians. 0 is normal, upright text. */
  angle: number;
  font: PdfFont;
}

export interface PageText {
  /** Page size in points, as shown (rotation already applied). */
  width: number;
  height: number;
  items: TextItem[];
}

/** Lets the browser redraw between pages, so the tab never looks frozen. */
export const nextTick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    throw new DOMException("Conversion cancelled", "AbortError");
  }
}

export interface OpenPdf {
  pdf: PDFDocumentProxy;
  destroy: () => void;
}

/** Opens a PDF so real font names (needed for bold and italic) can be read. */
export async function openPdf(file: File): Promise<OpenPdf> {
  const data = new Uint8Array(await file.arrayBuffer());
  const task = getDocument({ data, fontExtraProperties: true });
  const pdf = await task.promise;
  return {
    pdf,
    destroy: () => {
      void task.destroy();
    },
  };
}

/** The text is not selectable when a page is only a picture. */
export const hasText = (page: PageText) =>
  page.items.some((item) => item.text.trim().length > 0);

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
  // Metric-compatible substitutes that Linux and LibreOffice PDFs embed.
  if (lower === "liberation serif") return "Times New Roman";
  if (lower === "liberation sans") return "Arial";
  if (lower === "liberation mono") return "Courier New";
  // Look-alikes that LibreOffice and Google Docs embed for Microsoft fonts.
  if (lower === "carlito") return "Calibri";
  if (lower === "caladea") return "Cambria";
  if (/^(symbol|zapf|wingdings|webdings)/.test(lower)) return fallback;

  return base;
}

function resolveFont(
  page: PDFPageProxy,
  fontId: string,
  styles: Record<string, { fontFamily?: string }>,
  cache: Map<string, PdfFont>
): PdfFont {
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
    // The font object isn't available, so the CSS family below is used.
  }

  const fallback = genericFamily(styles[fontId]?.fontFamily ?? "");
  const lowerName = rawName.toLowerCase();

  const font: PdfFont = {
    family: cleanFamily(rawName, fallback),
    bold: bold || /bold|black|heavy|semibold|demi/.test(lowerName),
    italic: italic || /italic|oblique/.test(lowerName),
  };

  cache.set(fontId, font);
  return font;
}

/**
 * Reads the text of a page with its position, size and font.
 *
 * Fonts are only known once the page has been drawn or its operators read, so
 * pass `fontsLoaded: true` after rendering, or leave it out to have them loaded.
 */
export async function readPageText(
  page: PDFPageProxy,
  options: { fontsLoaded?: boolean } = {}
): Promise<PageText> {
  if (!options.fontsLoaded) {
    try {
      await page.getOperatorList();
    } catch {
      // Without it fonts fall back to their CSS family. Text is still read.
    }
  }

  const viewport = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();
  const styles = content.styles as Record<string, { fontFamily?: string }>;
  const cache = new Map<string, PdfFont>();
  const items: TextItem[] = [];

  for (const item of content.items) {
    if (!("str" in item) || !item.str) continue;

    // Position and direction as the page is shown, so rotated pages work too.
    const m = Util.transform(viewport.transform, item.transform) as number[];
    const size = Math.hypot(m[0], m[1]);
    if (!Number.isFinite(size) || size <= 0) continue;

    items.push({
      text: item.str,
      x: m[4],
      y: m[5],
      width: Math.abs(item.width) || 0,
      size,
      angle: Math.atan2(m[1], m[0]),
      font: resolveFont(page, item.fontName, styles, cache),
    });
  }

  return { width: viewport.width, height: viewport.height, items };
}

/* ------------------------------------------------------------------ */
/* Lines                                                               */
/* ------------------------------------------------------------------ */

/**
 * Groups upright text into lines, top to bottom, and each line left to right.
 *
 * Blank pieces are dropped: some PDFs add invisible ones that stretch across
 * the gap to the next column, which would hide where a column starts. Spaces
 * between words are put back from the gaps by the caller. Text drawn twice at
 * the same place (a trick for faking bold) is kept once. Rotated text is left out.
 */
export function groupIntoLines(items: TextItem[]): TextItem[][] {
  const upright = items.filter(
    (item) => Math.abs(item.angle) < 0.035 && item.text.trim().length > 0
  );

  const seen = new Set<string>();
  const unique = upright.filter((item) => {
    const key = `${item.text}|${Math.round(item.x * 2)}|${Math.round(item.y * 2)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  const sorted = [...unique].sort((a, b) => a.y - b.y || a.x - b.x);

  const lines: TextItem[][] = [];
  for (const item of sorted) {
    const last = lines[lines.length - 1];
    const lineY = last ? last.reduce((sum, i) => sum + i.y, 0) / last.length : 0;
    const lineSize = last ? Math.max(...last.map((i) => i.size)) : 0;
    if (last && Math.abs(item.y - lineY) <= 0.35 * Math.min(lineSize, item.size) + 0.5) {
      last.push(item);
    } else {
      lines.push([item]);
    }
  }

  for (const line of lines) line.sort((a, b) => a.x - b.x);
  return lines;
}
