import JSZip from "jszip";

/**
 * Helpers for the PowerPoint to PDF and Excel to PDF tools:
 *  - read the fonts and the "complex items" out of a .pptx or .xlsx file
 *  - rename fonts inside a copy of the file, so look-alike fonts get used
 *  - make wide spreadsheets print on pages of the right width
 *  - read the fonts of the finished PDF, to report what was swapped
 *
 * Everything runs in the browser. The file is never uploaded.
 */

export type OfficeKind = "pptx" | "xlsx";

export interface OfficeAnalysis {
  kind: OfficeKind;
  /** True for old formats (.ppt, .xls, .csv, ...) that can't be inspected. */
  legacy: boolean;
  fonts: string[];
  usesBold: boolean;
  usesItalic: boolean;
  /** Things the converter may not draw exactly like the original. */
  features: string[];
  /** Plain facts to show next to the file, such as "12 slides". */
  facts: string[];
  /** Short notes that are good to know, such as "3 hidden slides are skipped". */
  notes: string[];
}

const IGNORED_FONTS =
  /^(symbol|wingdings.*|webdings|cambria math|opensymbol|marlett|segoe ui symbol|segoe ui emoji)$/i;

const decodeXml = (value: string) =>
  value
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

const plural = (count: number, word: string) =>
  `${count} ${count === 1 ? word : `${word}s`}`;

/** Fonts are listed by name, once, ignoring symbol fonts and theme references. */
function addFont(target: Set<string>, raw: string | undefined) {
  if (!raw) return;
  const name = decodeXml(raw).trim();
  if (!name || name.startsWith("+") || name === "." || IGNORED_FONTS.test(name)) {
    return;
  }
  target.add(name);
}

async function readText(zip: JSZip, path: string): Promise<string> {
  const entry = zip.file(path);
  return entry ? entry.async("string") : "";
}

function pathsMatching(zip: JSZip, pattern: RegExp): string[] {
  return Object.keys(zip.files).filter((path) => pattern.test(path));
}

/* ------------------------------------------------------------------ */
/* PowerPoint                                                          */
/* ------------------------------------------------------------------ */

async function analyzePptx(zip: JSZip): Promise<OfficeAnalysis> {
  const fonts = new Set<string>();
  let usesBold = false;
  let usesItalic = false;

  const slidePaths = pathsMatching(zip, /^ppt\/slides\/slide\d+\.xml$/i);
  const designPaths = pathsMatching(
    zip,
    /^ppt\/(slideLayouts|slideMasters)\/[^/]+\.xml$/i
  );

  let slidesHaveText = false;
  let hidden = 0;
  let textEffects = false;
  let animations = false;
  let embeddedObjects = false;

  for (const path of slidePaths) {
    const xml = await readText(zip, path);

    if (/<p:sld\b[^>]*\sshow="(0|false)"/i.test(xml)) hidden += 1;
    if (/<a:t[ >]/.test(xml)) slidesHaveText = true;
    if (/<p:timing\b|<p:transition\b/.test(xml)) animations = true;
    if (/<p:oleObj\b/.test(xml)) embeddedObjects = true;
    if (/<a:prstTxWarp\b[^>]*prst="(?!textNoShape)|<a:rPr\b[^>]*>(?:(?!<\/a:rPr>)[\s\S])*<a:(glow|reflection|softEdge)\b/.test(xml)) {
      textEffects = true;
    }

    for (const match of xml.matchAll(/<a:(?:latin|ea|cs)\s[^>]*typeface="([^"]*)"/g)) {
      addFont(fonts, match[1]);
    }
    if (/<a:rPr\b[^>]*\sb="1"/.test(xml) || /<a:defRPr\b[^>]*\sb="1"/.test(xml)) usesBold = true;
    if (/<a:rPr\b[^>]*\si="1"/.test(xml) || /<a:defRPr\b[^>]*\si="1"/.test(xml)) usesItalic = true;
  }

  // Layouts and masters set the fonts of titles and body text.
  for (const path of designPaths) {
    const xml = await readText(zip, path);
    for (const match of xml.matchAll(/<a:(?:latin|ea|cs)\s[^>]*typeface="([^"]*)"/g)) {
      addFont(fonts, match[1]);
    }
    if (/\sb="1"/.test(xml)) usesBold = true;
    if (/\si="1"/.test(xml)) usesItalic = true;
  }

  // Theme fonts are used by every piece of text that has no font of its own.
  if (slidesHaveText) {
    for (const path of pathsMatching(zip, /^ppt\/theme\/theme\d+\.xml$/i)) {
      const xml = await readText(zip, path);
      const major = xml.match(/<a:majorFont>\s*<a:latin\s[^>]*typeface="([^"]*)"/);
      const minor = xml.match(/<a:minorFont>\s*<a:latin\s[^>]*typeface="([^"]*)"/);
      addFont(fonts, major?.[1]);
      addFont(fonts, minor?.[1]);
    }
  }

  const names = Object.keys(zip.files);
  const features: string[] = [];
  if (names.some((n) => /^ppt\/diagrams\//i.test(n))) features.push("SmartArt graphics");
  if (names.some((n) => /^ppt\/charts\/chart/i.test(n))) features.push("Charts");
  if (names.some((n) => /^ppt\/media\/.*\.(mp4|mov|avi|wmv|m4v|mpg|mpeg)$/i.test(n))) {
    features.push("Video");
  }
  if (names.some((n) => /^ppt\/media\/.*\.(glb|gltf)$/i.test(n))) features.push("3D models");
  if (embeddedObjects) features.push("Embedded objects");
  if (textEffects) features.push("WordArt / text effects");

  const notes: string[] = [];
  if (hidden > 0) {
    notes.push(
      `${plural(hidden, "hidden slide")} ${hidden === 1 ? "isn't" : "aren't"} included in the PDF.`
    );
  }
  if (animations) {
    notes.push("Animations and transitions don't exist in a PDF, so they are dropped.");
  }

  return {
    kind: "pptx",
    legacy: false,
    fonts: [...fonts].sort((a, b) => a.localeCompare(b)),
    usesBold,
    usesItalic,
    features,
    facts: [plural(slidePaths.length, "slide")],
    notes,
  };
}

/* ------------------------------------------------------------------ */
/* Excel                                                               */
/* ------------------------------------------------------------------ */

async function analyzeXlsx(zip: JSZip): Promise<OfficeAnalysis> {
  const fonts = new Set<string>();
  let usesBold = false;
  let usesItalic = false;

  // Fonts of the cell styles.
  const styles = await readText(zip, "xl/styles.xml");
  const fontsBlock = styles.match(/<fonts\b[^>]*>([\s\S]*?)<\/fonts>/)?.[1] ?? "";
  for (const font of fontsBlock.match(/<font\b[\s\S]*?<\/font>|<font\s*\/>/g) ?? []) {
    addFont(fonts, font.match(/<name\s+val="([^"]*)"/)?.[1]);
    if (/<b\s*\/>|<b\s+val="(1|true)"/.test(font)) usesBold = true;
    if (/<i\s*\/>|<i\s+val="(1|true)"/.test(font)) usesItalic = true;
  }

  // Fonts of text formatted inside a cell.
  const shared = await readText(zip, "xl/sharedStrings.xml");
  for (const match of shared.matchAll(/<rFont\s+val="([^"]*)"/g)) addFont(fonts, match[1]);

  // Sheets
  const workbook = await readText(zip, "xl/workbook.xml");
  const sheets = [...workbook.matchAll(/<sheet\b([^>]*)\/?>/g)].map((m) => ({
    name: decodeXml(m[1].match(/\bname="([^"]*)"/)?.[1] ?? ""),
    hidden: /\bstate="(hidden|veryHidden)"/.test(m[1]),
  }));
  const hiddenSheets = sheets.filter((sheet) => sheet.hidden).length;

  const names = Object.keys(zip.files);
  const features: string[] = [];
  if (names.some((n) => /^xl\/charts\/chart/i.test(n))) features.push("Charts");
  if (names.some((n) => /^xl\/pivotTables\//i.test(n))) features.push("Pivot tables");
  if (names.some((n) => /^xl\/slicers\//i.test(n))) features.push("Slicers");
  if (names.some((n) => /^xl\/vbaProject\.bin$/i.test(n))) features.push("Macros (not run)");

  const notes: string[] = [];
  if (hiddenSheets > 0) {
    notes.push(
      `${plural(hiddenSheets, "hidden sheet")} ${hiddenSheets === 1 ? "isn't" : "aren't"} included in the PDF.`
    );
  }

  return {
    kind: "xlsx",
    legacy: false,
    fonts: [...fonts].sort((a, b) => a.localeCompare(b)),
    usesBold,
    usesItalic,
    features,
    facts: sheets.length > 0 ? [plural(sheets.length, "sheet")] : [],
    notes,
  };
}

const MODERN_EXTENSION = /\.(pptx|pptm|ppsx|xlsx|xlsm)$/i;

/**
 * Reads the fonts and complex items of a presentation or workbook.
 * Throws when a modern file can't be opened, for example when it has a password.
 * Old formats (.ppt, .xls, .csv, ...) can't be inspected and give an empty result.
 */
export async function analyzeOffice(
  file: File,
  kind: OfficeKind
): Promise<OfficeAnalysis> {
  const empty: OfficeAnalysis = {
    kind,
    legacy: true,
    fonts: [],
    usesBold: false,
    usesItalic: false,
    features: [],
    facts: [],
    notes: [],
  };

  if (!MODERN_EXTENSION.test(file.name)) return empty;

  const zip = await JSZip.loadAsync(file);

  const hasMain =
    kind === "pptx"
      ? zip.file("ppt/presentation.xml")
      : zip.file("xl/workbook.xml");
  if (!hasMain) throw new Error("Not a valid Office file");

  return kind === "pptx" ? analyzePptx(zip) : analyzeXlsx(zip);
}

/* ------------------------------------------------------------------ */
/* Renaming fonts inside a copy of the file                            */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* PowerPoint ink                                                      */
/* ------------------------------------------------------------------ */

/**
 * Reads the points of one ink trace. The trace text is InkML's compact form:
 * a value is either absolute (!), a difference from the last one (') or a
 * second difference (\"), and the mode stays in force for that channel until
 * a new prefix is given.
 */
function decodeInkTrace(text: string): [number, number][] {
  const mode = ["!", "!", "!"];
  const last = [0, 0, 0];
  const velocity = [0, 0, 0];
  const points: [number, number][] = [];

  for (const piece of text.split(",")) {
    const values = [...piece.matchAll(/(['"!]?)\s*(-?\d*\.?\d+)/g)];
    if (values.length < 2) continue;

    for (let channel = 0; channel < Math.min(values.length, 3); channel++) {
      const [, prefix, raw] = values[channel];
      const value = Number(raw);
      if (prefix) mode[channel] = prefix;

      if (mode[channel] === "!") {
        last[channel] = value;
        velocity[channel] = 0;
      } else if (mode[channel] === "'") {
        velocity[channel] = value;
        last[channel] += value;
      } else {
        velocity[channel] += value;
        last[channel] += velocity[channel];
      }
    }
    points.push([last[0], last[1]]);
  }
  return points;
}

interface InkStroke {
  points: [number, number][];
  color: string;
  width: number; // EMU
  highlighter: boolean;
}

/** Grey, black and white highlighters only darken what is under them. */
function neutralLevel(color: string): number | null {
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(color.slice(i, i + 2), 16));
  return Math.max(r, g, b) - Math.min(r, g, b) <= 8 ? Math.round((r + g + b) / 3) : null;
}

function readInkStrokes(inkXml: string): InkStroke[] {
  const brushes = new Map<string, Record<string, string>>();
  for (const match of inkXml.matchAll(/<inkml:brush\b[^>]*xml:id="([^"]+)"[^>]*>([\s\S]*?)<\/inkml:brush>/g)) {
    const props: Record<string, string> = {};
    for (const p of match[2].matchAll(/name="(\w+)"\s+value="([^"]*)"/g)) props[p[1]] = p[2];
    brushes.set(match[1], props);
  }

  const strokes: InkStroke[] = [];
  for (const match of inkXml.matchAll(/<inkml:trace\b([^>]*)>([\s\S]*?)<\/inkml:trace>/g)) {
    const ref = match[1].match(/brushRef="#([^"]+)"/)?.[1];
    const brush = (ref && brushes.get(ref)) || {};
    const points = decodeInkTrace(match[2]);
    if (points.length === 0) continue;

    const color = /^#[0-9a-f]{6}$/i.test(brush.color ?? "") ? brush.color.slice(1) : "000000";
    const widthCm = Number(brush.width);
    strokes.push({
      points,
      color,
      width: Math.round((Number.isFinite(widthCm) && widthCm > 0 ? widthCm : 0.035) * 360000),
      highlighter: brush.rasterOp === "maskPen",
    });
  }
  return strokes;
}

const INK_EMU_PER_UNIT = 360; // ink points are in 1/1000 cm

function inkShapes(strokes: InkStroke[], box: { x: number; y: number }, firstId: number) {
  // Position the ink so its outer edge lands on the position PowerPoint stored.
  let minX = Infinity;
  let minY = Infinity;
  for (const stroke of strokes) {
    for (const [x, y] of stroke.points) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
    }
  }

  const highlighters: string[] = [];
  const shadows: string[] = [];
  const pens: string[] = [];

  strokes.forEach((stroke, index) => {
    // A grey highlighter multiplies the colours under it. Black with a little
    // opacity darkens them by the same amount, and shows no colour of its own.
    const level = stroke.highlighter ? neutralLevel(stroke.color) : null;
    if (level !== null && level >= 250) return;
    const colorXml =
      level !== null
        ? `<a:srgbClr val="000000"><a:alpha val="${Math.round((1 - level / 255) * 100000)}"/></a:srgbClr>`
        : `<a:srgbClr val="${stroke.color}"/>`;

    const xs = stroke.points.map((p) => (p[0] - minX) * INK_EMU_PER_UNIT);
    const ys = stroke.points.map((p) => (p[1] - minY) * INK_EMU_PER_UNIT);
    const left = Math.min(...xs);
    const top = Math.min(...ys);
    const width = Math.max(1, Math.round(Math.max(...xs) - left));
    const height = Math.max(1, Math.round(Math.max(...ys) - top));

    const at = (i: number) =>
      `<a:pt x="${Math.round(xs[i] - left)}" y="${Math.round(ys[i] - top)}"/>`;
    let path = `<a:moveTo>${at(0)}</a:moveTo>`;
    if (stroke.points.length === 1) {
      path += `<a:lnTo><a:pt x="${Math.min(width, 1)}" y="${Math.min(height, 1)}"/></a:lnTo>`;
    }
    for (let i = 1; i < stroke.points.length; i++) path += `<a:lnTo>${at(i)}</a:lnTo>`;

    const id = firstId + index;
    const shape =
      `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Ink ${id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>` +
      `<p:spPr><a:xfrm><a:off x="${Math.round(box.x + left)}" y="${Math.round(box.y + top)}"/>` +
      `<a:ext cx="${width}" cy="${height}"/></a:xfrm>` +
      `<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="0" t="0" r="r" b="b"/>` +
      `<a:pathLst><a:path w="${width}" h="${height}" fill="none">${path}</a:path></a:pathLst></a:custGeom>` +
      `<a:noFill/><a:ln w="${stroke.width}" cap="rnd"><a:solidFill>${colorXml}</a:solidFill><a:round/></a:ln></p:spPr></p:sp>`;

    (level !== null ? shadows : stroke.highlighter ? highlighters : pens).push(shape);
  });

  return { highlighters, shadows, pens };
}

/**
 * Redraws PowerPoint ink as ordinary line shapes, with the real colours and
 * pen widths. LibreOffice can't draw ink, and the picture copy that PowerPoint
 * stores can be an old version of it. Highlighters go underneath the pens, and grey ones darken what is under them,
 * which is how they look in PowerPoint. A block that can't be read is replaced
 * by its picture copy instead.
 */
async function redrawInk(zip: JSZip, slidePath: string, xml: string): Promise<string> {
  const relsPath = slidePath.replace(/slides\/(slide\d+\.xml)$/, "slides/_rels/$1.rels");
  const rels = await readText(zip, relsPath);
  const targets = new Map<string, string>();
  for (const rel of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = rel[0].match(/\bId="([^"]+)"/)?.[1];
    const target = rel[0].match(/\bTarget="([^"]+)"/)?.[1];
    if (id && target) targets.set(id, target);
  }

  const blockPattern =
    /<mc:AlternateContent\b[^>]*>(?:(?!<\/mc:AlternateContent>)[\s\S])*?<mc:Choice\b[^>]*>(?:(?!<\/mc:Choice>)[\s\S])*?<p:contentPart\b[^>]*?r:id="([^"]+)"[\s\S]*?<\/mc:Choice>\s*<mc:Fallback\b[^>]*>([\s\S]*?)<\/mc:Fallback>\s*<\/mc:AlternateContent>/g;

  const blocks: { whole: string; id: string; fallback: string; index: number }[] = [];
  for (const m of xml.matchAll(blockPattern)) {
    blocks.push({ whole: m[0], id: m[1], fallback: m[2], index: m.index ?? 0 });
  }
  if (blocks.length === 0) return xml;

  const highlighters: string[] = [];
  const shadows: string[] = [];
  const pens: string[] = [];
  const replacements = new Map<string, string>();
  let nextId = 9000;

  for (const block of blocks) {
    const fallback = /<p:pic\b/.test(block.fallback) ? block.fallback : block.whole;
    let drawn = false;

    try {
      const target = targets.get(block.id);
      const position = block.whole.match(
        /<p14:xfrm>\s*<a:off\s+x="(-?\d+)"\s+y="(-?\d+)"/
      );
      if (target && position) {
        const inkPath = "ppt/" + target.replace(/^(\.\.\/)+/, "");
        const inkXml = await readText(zip, inkPath);
        const strokes = inkXml ? readInkStrokes(inkXml) : [];
        if (strokes.length > 0) {
          const out = inkShapes(
            strokes,
            { x: Number(position[1]), y: Number(position[2]) },
            nextId
          );
          nextId += strokes.length;
          highlighters.push(...out.highlighters);
          shadows.push(...out.shadows);
          pens.push(...out.pens);
          drawn = true;
        }
      }
    } catch (error) {
      console.warn("Office to PDF: an ink drawing could not be read.", error);
    }

    replacements.set(block.whole, drawn ? "" : fallback);
  }

  // The drawn ink goes where the first drawing was.
  const drawnShapes = highlighters.join("") + shadows.join("") + pens.join("");
  let placed = false;
  return xml.replace(blockPattern, (whole) => {
    const replacement = replacements.get(whole) ?? "";
    if (!placed && replacement === "" && drawnShapes) {
      placed = true;
      return drawnShapes;
    }
    return replacement;
  });
}

/**
 * Returns a copy of the file where each font in `aliases` is renamed to the
 * look-alike that was loaded. LibreOffice only uses a font when the document
 * asks for it by name, so loading a look-alike is not enough on its own.
 */
export async function applyOfficeFontAliases(
  file: File,
  kind: OfficeKind,
  aliases: Record<string, string>
): Promise<ArrayBuffer> {
  const entries = Object.entries(aliases);
  if (!MODERN_EXTENSION.test(file.name)) return file.arrayBuffer();
  if (entries.length === 0 && kind !== "pptx") return file.arrayBuffer();

  const map = new Map(entries.map(([from, to]) => [from.toLowerCase(), to]));
  const escape = (value: string) =>
    value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  const swap = (value: string) => {
    const to = map.get(decodeXml(value).trim().toLowerCase());
    return to ? escape(to) : value;
  };

  const zip = await JSZip.loadAsync(file);

  let changed = false;

  // LibreOffice can't draw PowerPoint ink, so it is redrawn as line shapes.
  if (kind === "pptx") {
    for (const path of pathsMatching(zip, /^ppt\/slides\/slide\d+\.xml$/i)) {
      const xml = await readText(zip, path);
      if (!xml.includes("<p:contentPart")) continue;
      const next = await redrawInk(zip, path, xml);
      if (next !== xml) {
        zip.file(path, next);
        changed = true;
      }
    }
  }

  if (entries.length === 0) {
    if (!changed) return file.arrayBuffer();
    return zip.generateAsync({ type: "arraybuffer", compression: "STORE" });
  }

  const targets =
    kind === "pptx"
      ? pathsMatching(zip, /^ppt\/.*\.xml$/i)
      : pathsMatching(zip, /^xl\/(styles|sharedStrings)\.xml$|^xl\/theme\/.*\.xml$/i);

  for (const path of targets) {
    const xml = await readText(zip, path);
    const next = xml
      .replace(/(typeface=")([^"]*)(")/g, (_m, a, name, c) => a + swap(name) + c)
      .replace(/(<name\s+val=")([^"]*)(")/g, (_m, a, name, c) => a + swap(name) + c)
      .replace(/(<rFont\s+val=")([^"]*)(")/g, (_m, a, name, c) => a + swap(name) + c);

    if (next !== xml) {
      zip.file(path, next);
      changed = true;
    }
  }

  if (!changed) return file.arrayBuffer();
  return zip.generateAsync({ type: "arraybuffer", compression: "STORE" });
}

/* ------------------------------------------------------------------ */
/* Excel: print wide sheets on pages of the right width                */
/* ------------------------------------------------------------------ */

export interface ExcelPrintOptions {
  /** Shrink each sheet so all its columns fit across one page. */
  fitWidth: boolean;
  orientation: "auto" | "portrait" | "landscape";
}

function setAttribute(tag: string, name: string, value: string): string {
  const existing = new RegExp(`\\s${name}="[^"]*"`);
  if (existing.test(tag)) return tag.replace(existing, ` ${name}="${value}"`);
  return tag.replace(/\s*\/?>$/, (end) => ` ${name}="${value}"${end.trim()}`);
}

/** Elements that come after <pageSetup> in a worksheet, in the order Excel writes them. */
const AFTER_PAGE_SETUP =
  /<(headerFooter|rowBreaks|colBreaks|customProperties|cellWatches|ignoredErrors|smartTags|drawing|legacyDrawing|legacyDrawingHF|drawingHF|picture|oleObjects|controls|webPublishItems|tableParts|extLst)\b/;

function patchWorksheet(xml: string, options: ExcelPrintOptions): string {
  if (!/<worksheet\b/.test(xml)) return xml;

  let out = xml;

  if (options.fitWidth) {
    // 1. <sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
    const sheetPr = out.match(/<sheetPr\b[^>]*?(\/>|>[\s\S]*?<\/sheetPr>)/);
    if (!sheetPr) {
      out = out.replace(
        /(<worksheet\b[^>]*>)/,
        '$1<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>'
      );
    } else if (sheetPr[1] === "/>") {
      const open = sheetPr[0].slice(0, -2);
      out = out.replace(
        sheetPr[0],
        `${open}><pageSetUpPr fitToPage="1"/></sheetPr>`
      );
    } else if (/<pageSetUpPr\b/.test(sheetPr[0])) {
      const patched = sheetPr[0].replace(/<pageSetUpPr\b[^>]*\/>/, (tag) =>
        setAttribute(tag, "fitToPage", "1")
      );
      out = out.replace(sheetPr[0], patched);
    } else {
      out = out.replace(
        sheetPr[0],
        sheetPr[0].replace(/<\/sheetPr>$/, '<pageSetUpPr fitToPage="1"/></sheetPr>')
      );
    }
  }

  // 2. <pageSetup fitToWidth="1" fitToHeight="0" orientation="..."/>
  const wantsSetup = options.fitWidth || options.orientation !== "auto";
  if (!wantsSetup) return out;

  const apply = (tag: string) => {
    let next = tag;
    if (options.fitWidth) {
      next = setAttribute(next, "fitToWidth", "1");
      next = setAttribute(next, "fitToHeight", "0");
    }
    if (options.orientation !== "auto") {
      next = setAttribute(next, "orientation", options.orientation);
    }
    return next;
  };

  const existing = out.match(/<pageSetup\b[^>]*\/>/);
  if (existing) {
    return out.replace(existing[0], apply(existing[0]));
  }

  const setup = apply("<pageSetup/>");
  const hasMargins = /<pageMargins\b[^>]*\/>/.test(out);
  const insertion = (hasMargins ? "" : '<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>') + setup;

  if (hasMargins) {
    return out.replace(/(<pageMargins\b[^>]*\/>)/, `$1${insertion}`);
  }

  const next = out.match(AFTER_PAGE_SETUP);
  if (next && next.index !== undefined) {
    return out.slice(0, next.index) + insertion + out.slice(next.index);
  }
  return out.replace(/<\/worksheet>\s*$/, `${insertion}</worksheet>`);
}

/**
 * Returns a copy of the workbook whose sheets are set to print one page wide
 * (and as many pages tall as needed), and optionally in a fixed orientation.
 */
export async function prepareExcelForPdf(
  file: File,
  options: ExcelPrintOptions
): Promise<ArrayBuffer> {
  if (
    !/\.(xlsx|xlsm)$/i.test(file.name) ||
    (!options.fitWidth && options.orientation === "auto")
  ) {
    return file.arrayBuffer();
  }

  const zip = await JSZip.loadAsync(file);
  let changed = false;

  for (const path of pathsMatching(zip, /^xl\/worksheets\/[^/]+\.xml$/i)) {
    const xml = await readText(zip, path);
    const next = patchWorksheet(xml, options);
    if (next !== xml) {
      zip.file(path, next);
      changed = true;
    }
  }

  if (!changed) return file.arrayBuffer();
  return zip.generateAsync({ type: "arraybuffer", compression: "STORE" });
}

/* ------------------------------------------------------------------ */
/* Reading the finished PDF                                            */
/* ------------------------------------------------------------------ */

interface PdfjsPage {
  getOperatorList(): Promise<unknown>;
  getTextContent(): Promise<{ items: { fontName?: string }[] }>;
  commonObjs: { has(id: string): boolean; get(id: string): { name?: string } };
}

interface PdfjsDocument {
  numPages: number;
  getPage(n: number): Promise<PdfjsPage>;
}

export interface PdfjsModule {
  getDocument(source: unknown): {
    promise: Promise<unknown>;
    destroy(): Promise<void>;
  };
}

export interface PdfInfo {
  pages: number;
  fonts: string[];
  /** False when the PDF was too long to read every page. */
  complete: boolean;
}

const MAX_SCAN_PAGES = 120;

export async function readPdfInfo(
  blob: Blob,
  loadPdfjs: () => Promise<PdfjsModule>
): Promise<PdfInfo> {
  const pdfjs = await loadPdfjs();
  const data = new Uint8Array(await blob.arrayBuffer());
  const task = pdfjs.getDocument({ data, fontExtraProperties: true });
  const doc = (await task.promise) as PdfjsDocument;

  try {
    const fonts = new Set<string>();
    const scan = Math.min(doc.numPages, MAX_SCAN_PAGES);

    for (let number = 1; number <= scan; number += 1) {
      const page = await doc.getPage(number);
      await page.getOperatorList(); // makes pdf.js load the page's fonts
      const content = await page.getTextContent();

      for (const item of content.items) {
        const id = item.fontName;
        if (id && page.commonObjs.has(id)) {
          const name = page.commonObjs.get(id).name;
          if (name) fonts.add(name);
        }
      }
    }

    return {
      pages: doc.numPages,
      fonts: [...fonts],
      complete: doc.numPages <= MAX_SCAN_PAGES,
    };
  } finally {
    void task.destroy();
  }
}

/* ------------------------------------------------------------------ */
/* Which fonts were swapped for something else                         */
/* ------------------------------------------------------------------ */

const normalize = (name: string) =>
  name
    .replace(/^[A-Z]{6}\+/, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .replace(/(bolditalic|boldoblique|bold|italic|oblique|regular)+$/, "")
    .replace(/(ps)?mt$/, "");

/** Free fonts with the same letter widths, which count as a faithful match. */
const EQUIVALENTS: Record<string, string[]> = {
  timesnewroman: ["liberationserif", "tinos"],
  times: ["liberationserif", "tinos"],
  arial: ["liberationsans", "arimo"],
  helvetica: ["liberationsans", "arimo"],
  arialnarrow: ["liberationsansnarrow"],
  couriernew: ["liberationmono", "cousine"],
  courier: ["liberationmono", "cousine"],
  calibri: ["carlito"],
  calibrilight: ["carlito"],
  cambria: ["caladea"],
  georgia: ["gelasio"],
};

export function findReplacedFonts(requested: string[], inPdf: string[]): string[] {
  const available = inPdf.map(normalize).filter(Boolean);

  return requested.filter((font) => {
    const wanted = normalize(font);
    if (wanted.length < 3) return false;

    const accepted = [wanted, ...(EQUIVALENTS[wanted] ?? [])];
    const found = available.some((have) =>
      accepted.some(
        (name) =>
          have === name ||
          (name.length >= 5 && (have.includes(name) || name.includes(have)))
      )
    );
    return !found;
  });
}