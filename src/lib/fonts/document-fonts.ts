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
export const FONT_FALLBACKS: Record<string, string> = {
  // Same letter widths as the Microsoft fonts
  "times new roman": "Tinos",
  arial: "Arimo",
  "courier new": "Cousine",
  calibri: "Carlito",
  "calibri light": "Carlito",
  cambria: "Caladea",
  georgia: "Gelasio",

  // Similar look
  algerian: "Rye",
  garamond: "EB Garamond",
  "comic sans ms": "Comic Neue",
  impact: "Anton",
  "century gothic": "Questrial",
  "franklin gothic book": "Libre Franklin",
  "franklin gothic medium": "Libre Franklin",
  rockwell: "Rokkitt",
  consolas: "Inconsolata",
  "segoe ui": "Open Sans",
  corbel: "Open Sans",
  candara: "Open Sans",
  aptos: "Inter",
  "aptos display": "Inter",
};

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

    const familyName = FONT_FALLBACKS[lower] ?? detectedName;
    const entry = catalog.find(
      (font) => font.family.toLowerCase() === familyName.toLowerCase()
    );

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