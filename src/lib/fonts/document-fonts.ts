import JSZip from "jszip";

import fontCatalog from "@/data/google-fonts.json";

/* ------------------------------------------------------------------ */
/* Finding the fonts in a document (original helper, unchanged)        */
/* ------------------------------------------------------------------ */

const FONT_ATTRIBUTES = ["ascii", "hAnsi", "eastAsia", "cs"];

export async function detectDocumentFonts(file: File): Promise<string[]> {
  const zip = await JSZip.loadAsync(file);
  const fontNames = new Set<string>();

  const xmlFiles = Object.keys(zip.files).filter((path) =>
    /^word\/(document|styles|header\d+|footer\d+|footnotes|endnotes)\.xml$/i.test(
      path
    )
  );

  for (const path of xmlFiles) {
    const entry = zip.file(path);
    if (!entry) continue;

    const xml = await entry.async("text");
    const document = new DOMParser().parseFromString(xml, "application/xml");

    if (document.querySelector("parsererror")) continue;

    const fontElements = document.getElementsByTagNameNS("*", "rFonts");

    for (const element of Array.from(fontElements)) {
      for (const attribute of FONT_ATTRIBUTES) {
        const fontName = element.getAttribute(`w:${attribute}`);

        if (fontName && !fontName.startsWith("+")) {
          fontNames.add(fontName.trim());
        }
      }
    }
  }

  return Array.from(fontNames).sort((a, b) => a.localeCompare(b));
}

/* ------------------------------------------------------------------ */
/* Look-alikes for fonts that only exist on Windows or Mac             */
/* ------------------------------------------------------------------ */

/**
 * Word font (lower case) -> free font with the same or a similar look.
 * A look-alike is only used when it is in the font catalog.
 */
/**
 * Free look-alikes for fonts that can't be shipped. A list is tried in order,
 * and the first family that exists in the font catalog is used.
 */
export const FONT_FALLBACKS: Record<string, string | string[]> = {
  // Same letter widths as the Microsoft fonts
  "times new roman": "Tinos",
  arial: "Arimo",
  "arial narrow": ["Arimo", "Roboto Condensed"],
  "courier new": "Cousine",
  calibri: "Carlito",
  "calibri light": "Carlito",
  cambria: "Caladea",
  "cambria math": "Caladea",
  georgia: ["Gelasio", "Tinos"],

  // Serif
  garamond: ["EB Garamond", "Cormorant Garamond", "Tinos"],
  "sabon next lt": ["EB Garamond", "Tinos"],
  sabon: ["EB Garamond", "Tinos"],
  "palatino linotype": ["Libre Baskerville", "Tinos"],
  "book antiqua": ["Libre Baskerville", "Tinos"],
  "bookman old style": ["Libre Baskerville", "Tinos"],
  "century schoolbook": ["Libre Baskerville", "Tinos"],
  "century": ["Libre Baskerville", "Tinos"],
  "baskerville old face": ["Libre Baskerville", "Tinos"],
  "goudy old style": ["EB Garamond", "Tinos"],
  constantia: ["Lora", "Tinos"],
  "perpetua": ["Cormorant Garamond", "Tinos"],
  "bodoni mt": ["Playfair Display", "Tinos"],
  "didot": ["Playfair Display", "Tinos"],
  "rockwell": ["Rokkitt", "Zilla Slab"],
  "sylfaen": ["Lora", "Tinos"],
  "cooper black": ["Chonburi"],

  // Sans-serif
  "segoe ui": ["Open Sans", "Noto Sans"],
  "segoe ui light": ["Open Sans", "Noto Sans"],
  "segoe ui semibold": ["Open Sans", "Noto Sans"],
  tahoma: ["Open Sans", "Noto Sans"],
  verdana: ["Noto Sans", "Open Sans"],
  "trebuchet ms": ["Fira Sans", "Open Sans"],
  corbel: ["Open Sans", "Noto Sans"],
  candara: ["Open Sans", "Noto Sans"],
  "gill sans mt": ["Lato", "Open Sans"],
  "gill sans": ["Lato", "Open Sans"],
  "lucida sans": ["Open Sans", "Noto Sans"],
  "lucida sans unicode": ["Open Sans", "Noto Sans"],
  "lucida grande": ["Open Sans", "Noto Sans"],
  "franklin gothic book": "Libre Franklin",
  "franklin gothic medium": "Libre Franklin",
  "franklin gothic demi": "Libre Franklin",
  "century gothic": ["Questrial", "Poppins"],
  "avenir next lt pro": ["Nunito Sans", "Open Sans"],
  "avenir": ["Nunito Sans", "Open Sans"],
  "helvetica": "Arimo",
  "helvetica neue": "Arimo",
  "myriad pro": ["Source Sans 3", "Open Sans"],
  "bahnschrift": ["Barlow", "Open Sans"],
  aptos: "Inter",
  "aptos display": "Inter",
  "aptos narrow": ["Inter", "Roboto Condensed"],
  "arial black": ["Archivo Black", "Arimo"],
  "arial rounded mt bold": ["Nunito", "Arimo"],
  "tw cen mt": ["Questrial", "Poppins"],
  "trebuchet": ["Fira Sans", "Open Sans"],
  "ebrima": ["Noto Sans", "Open Sans"],
  "nirmala ui": ["Noto Sans", "Open Sans"],

  // Monospace
  consolas: ["Inconsolata", "Cousine"],
  "lucida console": ["Cousine", "Inconsolata"],
  "courier": "Cousine",
  "andale mono": "Cousine",
  "cascadia code": ["Fira Code", "Cousine"],
  "cascadia mono": ["Fira Code", "Cousine"],

  // Display and handwriting
  algerian: ["Rye", "Cinzel Decorative"],
  impact: ["Anton", "Oswald"],
  "haettenschweiler": ["Anton", "Oswald"],
  "comic sans ms": ["Comic Neue", "Patrick Hand"],
  "segoe print": ["Patrick Hand", "Caveat"],
  "segoe script": ["Dancing Script", "Caveat"],
  "brush script mt": ["Dancing Script", "Pacifico"],
  "lucida handwriting": ["Dancing Script", "Caveat"],
  "monotype corsiva": ["Dancing Script", "Great Vibes"],
  "ink free": ["Caveat", "Patrick Hand"],
  "bradley hand itc": ["Caveat", "Patrick Hand"],
  "jokerman": ["Chonburi", "Rye"],
  "papyrus": ["Cinzel", "Rye"],
  "copperplate gothic": ["Cinzel", "Tinos"],
  "castellar": ["Cinzel", "Tinos"],
  "broadway": ["Limelight", "Playfair Display"],
  "stencil": ["Stardos Stencil", "Allerta Stencil"],
};

/** Used for serif fonts that have no look-alike of their own. */
const SERIF_FALLBACK = "Tinos";

const SERIF_NAME =
  /serif|roman|garamond|sabon|palatino|bookman|baskerville|caslon|didot|bodoni|minion|georgia|constantia|perpetua|plantagenet|antiqua|cambria|century schoolbook|charter|goudy|utopia|cochin|hoefler|rockwell|sylfaen/i;

/** True when the name suggests a fixed-width font. */
export function looksMono(name: string): boolean {
  return /\bmono|courier|consolas|console|typewriter|code\b/i.test(name);
}

/** True when the name suggests a serif font (so a sans-serif swap would look wrong). */
export function looksSerif(name: string): boolean {
  return SERIF_NAME.test(name) && !/sans/i.test(name);
}

/* ------------------------------------------------------------------ */
/* Loading font files                                                  */
/* ------------------------------------------------------------------ */

interface FontCatalogEntry {
  family: string;
  folder: string;
  license: string;
  fonts: {
    filename: string;
    style: string;
    weight: number;
  }[];
}

export interface LibreOfficeFont {
  name: string;
  bytes: ArrayBuffer;
}

export interface FontPlan {
  fonts: LibreOfficeFont[];
  /** Word font name -> font that was loaded in its place. */
  aliases: Record<string, string>;
  /** How many font files could not be downloaded. */
  failed: number;
}

export interface FontNeeds {
  bold: boolean;
  italic: boolean;
}

const CACHE_NAME = "freepdf-fonts-v1";

/** Reads a font from the browser's cache, or downloads and stores it. */
async function fetchFontBytes(url: string): Promise<ArrayBuffer> {
  let cache: Cache | null = null;

  try {
    if (typeof caches !== "undefined") {
      cache = await caches.open(CACHE_NAME);
      const hit = await cache.match(url);
      if (hit) return await hit.arrayBuffer();
    }
  } catch {
    cache = null; // storage blocked, so download every time
  }

  const response = await fetch(url);
  if (!response.ok) throw new Error(`Unable to load font: ${url}`);

  if (cache) {
    try {
      await cache.put(url, response.clone());
    } catch {
      /* a full or blocked cache is fine */
    }
  }

  return response.arrayBuffer();
}

/** The font files a document needs: regular, plus bold and italic if it uses them. */
function pickFiles(entry: FontCatalogEntry, needs: FontNeeds) {
  const targets = [{ weight: 400, italic: false }];
  if (needs.bold) targets.push({ weight: 700, italic: false });
  if (needs.italic) targets.push({ weight: 400, italic: true });
  if (needs.bold && needs.italic) targets.push({ weight: 700, italic: true });

  const picked = new Map<string, FontCatalogEntry["fonts"][number]>();

  for (const target of targets) {
    const sameStyle = entry.fonts.filter(
      (font) => /italic|oblique/i.test(font.style) === target.italic
    );
    const pool = sameStyle.length > 0 ? sameStyle : entry.fonts;

    const best = pool.reduce<FontCatalogEntry["fonts"][number] | null>(
      (closest, font) =>
        !closest ||
        Math.abs(font.weight - target.weight) <
          Math.abs(closest.weight - target.weight)
          ? font
          : closest,
      null
    );

    if (best) picked.set(best.filename, best);
  }

  return [...picked.values()];
}

/**
 * Works out which free fonts to use for a document and downloads them all at
 * once. One missing file no longer stops the others.
 */
export async function planDocumentFonts(
  detectedFonts: string[],
  needs: FontNeeds = { bold: true, italic: true }
): Promise<FontPlan> {
  const catalog = fontCatalog as FontCatalogEntry[];

  const wanted: {
    name: string;
    entry: FontCatalogEntry;
    files: FontCatalogEntry["fonts"];
  }[] = [];
  const seenNames = new Set<string>();

  for (const detectedName of detectedFonts) {
    const lower = detectedName.toLowerCase();
    if (seenNames.has(lower)) continue;
    seenNames.add(lower);

    const mapped = FONT_FALLBACKS[lower];
    const candidates = [...(Array.isArray(mapped) ? mapped : mapped ? [mapped] : []), detectedName];
    const findFamily = (family: string) =>
      catalog.find((font) => font.family.toLowerCase() === family.toLowerCase());

    // A font we know nothing about falls back to a serif look-alike when its
    // name says it is a serif font, so text doesn't silently turn sans-serif.
    let entry: FontCatalogEntry | undefined;
    for (const candidate of candidates) {
      entry = findFamily(candidate);
      if (entry) break;
    }
    if (!entry && looksSerif(detectedName)) entry = findFamily(SERIF_FALLBACK);
    if (!entry && looksMono(detectedName)) entry = findFamily("Cousine");

    if (!entry || entry.license !== "OFL") continue;
    wanted.push({ name: detectedName, entry, files: pickFiles(entry, needs) });
  }

  // Download every distinct file in parallel.
  const downloads = new Map<string, Promise<ArrayBuffer>>();
  for (const { entry, files } of wanted) {
    for (const file of files) {
      const key = `${entry.folder}/${file.filename}`;
      if (!downloads.has(key)) {
        downloads.set(
          key,
          fetchFontBytes(`/libreoffice/fonts/google/${key}`)
        );
      }
    }
  }

  const keys = [...downloads.keys()];
  const settled = await Promise.allSettled(keys.map((key) => downloads.get(key)!));

  const loaded = new Map<string, ArrayBuffer>();
  let failed = 0;
  settled.forEach((outcome, index) => {
    if (outcome.status === "fulfilled") {
      loaded.set(keys[index], outcome.value);
    } else {
      failed += 1;
      console.warn("Font could not be loaded:", keys[index], outcome.reason);
    }
  });

  const fonts: LibreOfficeFont[] = keys
    .filter((key) => loaded.has(key))
    .map((key) => ({ name: key.split("/").pop() ?? key, bytes: loaded.get(key)! }));

  // A font loaded under another name has to be asked for by that name.
  const aliases: Record<string, string> = {};
  for (const { name, entry, files } of wanted) {
    const gotOne = files.some((file) =>
      loaded.has(`${entry.folder}/${file.filename}`)
    );
    if (gotOne && entry.family.toLowerCase() !== name.toLowerCase()) {
      aliases[name] = entry.family;
    }
  }

  return { fonts, aliases, failed };
}

/** Same result as before, for any code that still calls the old function. */
export async function loadDocumentFonts(
  detectedFonts: string[]
): Promise<LibreOfficeFont[]> {
  return (await planDocumentFonts(detectedFonts)).fonts;
}

/* ------------------------------------------------------------------ */
/* Asking for the loaded font by its real name                         */
/* ------------------------------------------------------------------ */

const escapeRegExp = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const escapeXml = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/**
 * LibreOffice only uses a font when the document asks for it by name. If
 * "Algerian" is shown with "Rye", the document must say "Rye". This rewrites
 * the font names inside a copy of the document and leaves the original alone.
 */
export async function applyFontAliases(
  file: File,
  aliases: Record<string, string>
): Promise<ArrayBuffer> {
  const entries = Object.entries(aliases);
  if (entries.length === 0) return file.arrayBuffer();

  const zip = await JSZip.loadAsync(file);

  const targets = Object.keys(zip.files).filter((path) =>
    /^word\/(document|styles|numbering|footnotes|endnotes|header\d*|footer\d*|theme\/theme\d+)\.xml$/i.test(
      path
    )
  );

  for (const path of targets) {
    const entry = zip.file(path);
    if (!entry) continue;

    let xml = await entry.async("string");
    const original = xml;
    const isTheme = path.toLowerCase().includes("theme");

    for (const [from, to] of entries) {
      const pattern = escapeRegExp(escapeXml(from));
      const replacement = escapeXml(to);

      if (isTheme) {
        xml = xml.replace(
          new RegExp(`(<a:latin\\b[^>]*typeface=")${pattern}(")`, "gi"),
          `$1${replacement}$2`
        );
      } else {
        xml = xml.replace(
          new RegExp(`(w:(?:ascii|hAnsi|eastAsia|cs)=")${pattern}(")`, "gi"),
          `$1${replacement}$2`
        );
      }
    }

    if (xml !== original) zip.file(path, xml);
  }

  // Images are already compressed, so storing is much faster than deflating.
  return zip.generateAsync({ type: "arraybuffer", compression: "STORE" });
}

/* ------------------------------------------------------------------ */
/* Fonts installed on the person's own computer (Chrome and Edge)      */
/* ------------------------------------------------------------------ */

interface LocalFace {
  family: string;
  style: string;
  postscriptName: string;
  blob(): Promise<Blob>;
}

type LocalFontQuery = () => Promise<LocalFace[]>;

/** True in browsers that can read installed fonts (desktop Chrome and Edge). */
export function canUseLocalFonts(): boolean {
  return typeof window !== "undefined" && "queryLocalFonts" in window;
}

const defaultQuery: LocalFontQuery = () =>
  (
    window as unknown as { queryLocalFonts: LocalFontQuery }
  ).queryLocalFonts();

const isItalicStyle = (style: string) => /italic|oblique/i.test(style);
const isBoldStyle = (style: string) =>
  /\bbold\b/i.test(style) && !/semi|demi/i.test(style);

function pickLocalFaces(faces: LocalFace[], needs: FontNeeds): LocalFace[] {
  const wants = [{ bold: false, italic: false }];
  if (needs.bold) wants.push({ bold: true, italic: false });
  if (needs.italic) wants.push({ bold: false, italic: true });
  if (needs.bold && needs.italic) wants.push({ bold: true, italic: true });

  const picked = new Map<string, LocalFace>();

  for (const want of wants) {
    const matches = faces.filter(
      (face) =>
        isBoldStyle(face.style) === want.bold &&
        isItalicStyle(face.style) === want.italic
    );
    const best =
      matches.find((face) => /^(regular|normal|book|roman)$/i.test(face.style)) ??
      matches[0];

    if (best) picked.set(best.postscriptName, best);
  }

  return [...picked.values()];
}

function fontExtension(bytes: ArrayBuffer): string {
  const tag = String.fromCharCode(...new Uint8Array(bytes, 0, 4));
  if (tag === "OTTO") return "otf";
  if (tag === "ttcf") return "ttc";
  return "ttf";
}

const MAX_LOCAL_FONT_BYTES = 30 * 1024 * 1024;

export interface LocalFontResult {
  fonts: LibreOfficeFont[];
  /** Document fonts that were found on this computer. */
  found: string[];
  /** True when the person refused, or the browser blocked, font access. */
  denied: boolean;
}

/**
 * Reads the document's fonts from the person's computer. Must be called from
 * a click, because the browser asks for permission the first time. The fonts
 * never leave the browser.
 */
export async function loadLocalFonts(
  names: string[],
  needs: FontNeeds = { bold: true, italic: true },
  query: LocalFontQuery = defaultQuery
): Promise<LocalFontResult> {
  let installed: LocalFace[];
  try {
    installed = await query();
  } catch {
    return { fonts: [], found: [], denied: true };
  }

  const fonts: LibreOfficeFont[] = [];
  const found: string[] = [];

  for (const name of names) {
    const family = installed.filter(
      (face) => face.family.toLowerCase() === name.toLowerCase()
    );

    let gotOne = false;
    for (const face of pickLocalFaces(family, needs)) {
      try {
        const blob = await face.blob();
        if (blob.size > MAX_LOCAL_FONT_BYTES) continue;

        const bytes = await blob.arrayBuffer();
        fonts.push({
          name: `${face.postscriptName}.${fontExtension(bytes)}`,
          bytes,
        });
        gotOne = true;
      } catch {
        /* skip a font that cannot be read */
      }
    }

    if (gotOne) found.push(name);
  }

  return { fonts, found, denied: false };
}