import JSZip from "jszip";

/* ------------------------------------------------------------------ */
/* What is inside the Word file                                        */
/* ------------------------------------------------------------------ */

export interface DocxFeatures {
  /** WordArt and fancy text effects (gradient, outline, glow, shadow, 3-D, warp). */
  textEffects: boolean;
  smartArt: boolean;
  charts: boolean;
  equations: boolean;
  /** Objects pasted in from other programs, such as an Excel sheet. */
  embeddedObjects: boolean;
}

export interface DocxAnalysis {
  /** Fonts that the document's text actually uses. */
  fonts: string[];
  /** Whether bold or italic text appears, so only those font files are fetched. */
  usesBold: boolean;
  usesItalic: boolean;
  features: DocxFeatures;
}

/** Symbol fonts are mapped by the converter on purpose, so they are never reported. */
const IGNORED_FONTS = /^(symbol|wingdings.*|webdings|cambria math|opensymbol|marlett)$/i;

const decodeXml = (value: string) =>
  value
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

function attr(tag: string, name: string): string {
  const match = new RegExp(`${name}="([^"]*)"`).exec(tag);
  return match ? decodeXml(match[1]) : "";
}

interface ThemeFonts {
  major: string;
  minor: string;
}

function parseTheme(xml: string): ThemeFonts {
  const pick = (block: string) => {
    const section = new RegExp(`<a:${block}>([\\s\\S]*?)</a:${block}>`).exec(xml);
    const latin = section ? /<a:latin\b[^>]*>/.exec(section[1]) : null;
    return latin ? attr(latin[0], "typeface") : "";
  };
  return { major: pick("majorFont"), minor: pick("minorFont") };
}

/** The Latin font named by a <w:rFonts> tag. A theme font wins over a named one. */
function fontOfRFonts(tag: string, theme: ThemeFonts): string {
  const themed = attr(tag, "w:asciiTheme") || attr(tag, "w:hAnsiTheme");
  if (themed) return /^major/i.test(themed) ? theme.major : theme.minor;
  return attr(tag, "w:ascii") || attr(tag, "w:hAnsi");
}

interface StyleInfo {
  basedOn: string;
  font: string;
}

function parseStyles(xml: string, theme: ThemeFonts) {
  const styles = new Map<string, StyleInfo>();
  let defaultParagraph = "";

  const defaults = /<w:docDefaults>([\s\S]*?)<\/w:docDefaults>/.exec(xml);
  const defaultTag = defaults ? /<w:rFonts\b[^>]*>/.exec(defaults[1]) : null;
  const defaultFont = defaultTag
    ? fontOfRFonts(defaultTag[0], theme)
    : theme.minor;

  const pattern = /<w:style\b([^>]*)>([\s\S]*?)<\/w:style>/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(xml))) {
    const head = match[1];
    const body = match[2];
    const id = attr(head, "w:styleId");
    if (!id) continue;

    const fontTag = /<w:rFonts\b[^>]*>/.exec(body);
    const basedOn = /<w:basedOn\s+w:val="([^"]*)"/.exec(body);

    styles.set(id, {
      basedOn: basedOn ? decodeXml(basedOn[1]) : "",
      font: fontTag ? fontOfRFonts(fontTag[0], theme) : "",
    });

    if (
      attr(head, "w:type") === "paragraph" &&
      attr(head, "w:default") === "1"
    ) {
      defaultParagraph = id;
    }
  }

  return { styles, defaultParagraph, defaultFont };
}

function styleFont(
  id: string,
  styles: Map<string, StyleInfo>,
  fallback: string
): string {
  let current = id;
  for (let depth = 0; depth < 12 && current; depth += 1) {
    const style = styles.get(current);
    if (!style) break;
    if (style.font) return style.font;
    current = style.basedOn;
  }
  return fallback;
}

export async function analyzeDocx(file: File): Promise<DocxAnalysis> {
  // Throws when the file is not a zip (a password-protected or damaged file).
  const zip = await JSZip.loadAsync(file);
  const paths = Object.keys(zip.files);

  const read = async (path: string) => {
    const entry = zip.file(path);
    return entry ? entry.async("string") : "";
  };

  const documentXml = await read("word/document.xml");
  if (!documentXml) throw new Error("Not a Word document");

  const extraParts = await Promise.all(
    paths
      .filter((path) => /^word\/(header|footer)\d*\.xml$/.test(path))
      .map(read)
  );
  const parts = [documentXml, ...extraParts];

  const theme = parseTheme(await read("word/theme/theme1.xml"));
  const stylesXml = await read("word/styles.xml");
  const { styles, defaultParagraph, defaultFont } = parseStyles(stylesXml, theme);

  const fonts = new Set<string>();
  const addFont = (name: string) => {
    const clean = name.trim();
    if (clean && !IGNORED_FONTS.test(clean)) fonts.add(clean);
  };

  // Look at one paragraph at a time, and only paragraphs that hold text, so
  // a style that no text actually uses is never reported.
  for (const xml of parts) {
    for (const paragraph of xml.split(/<w:p[ >]/).slice(1)) {
      if (!/<w:t[ >]/.test(paragraph)) continue;

      // Fonts on paragraph marks are not text, so leave them out.
      const text = paragraph.replace(/<w:pPr>[\s\S]*?<\/w:pPr>/g, "");
      const direct = [...text.matchAll(/<w:rFonts\b[^>]*>/g)];

      if (direct.length > 0) {
        for (const match of direct) addFont(fontOfRFonts(match[0], theme));
        continue;
      }

      // No font set on the text itself, so a style decides it.
      const paragraphStyle = /<w:pStyle\s+w:val="([^"]*)"/.exec(paragraph);
      addFont(
        styleFont(
          paragraphStyle ? decodeXml(paragraphStyle[1]) : defaultParagraph,
          styles,
          defaultFont
        )
      );

      for (const match of text.matchAll(/<w:rStyle\s+w:val="([^"]*)"/g)) {
        addFont(styleFont(decodeXml(match[1]), styles, ""));
      }
    }
  }

  const all = parts.join("\n");
  const hasPath = (pattern: RegExp) => paths.some((path) => pattern.test(path));

  const everything = all + stylesXml;

  return {
    fonts: [...fonts].sort((a, b) => a.localeCompare(b)),
    usesBold: /<w:b(?=[\s/>])(?![^>]*w:val="(?:0|false|off)")/.test(everything),
    usesItalic: /<w:i(?=[\s/>])(?![^>]*w:val="(?:0|false|off)")/.test(everything),
    features: {
      textEffects:
        /<w14:(?:textFill|textOutline|glow|shadow|reflection|props3d|scene3d)\b/.test(
          all
        ) || /prstTxWarp/.test(all),
      smartArt: /<dgm:relIds/.test(all) || hasPath(/^word\/diagrams\//),
      charts: /<c:chart\b/.test(all) || hasPath(/^word\/charts\//),
      equations: /<m:oMath\b/.test(all),
      embeddedObjects: hasPath(/^word\/embeddings\//),
    },
  };
}

export const FEATURE_LABELS: Record<keyof DocxFeatures, string> = {
  textEffects: "WordArt / text effects",
  smartArt: "SmartArt",
  charts: "Charts",
  equations: "Equations",
  embeddedObjects: "Embedded objects",
};

export function listFeatures(features: DocxFeatures): string[] {
  return (Object.keys(FEATURE_LABELS) as (keyof DocxFeatures)[])
    .filter((key) => features[key])
    .map((key) => FEATURE_LABELS[key]);
}

/* ------------------------------------------------------------------ */
/* What is inside the finished PDF                                     */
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