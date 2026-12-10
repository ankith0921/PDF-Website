
import JSZip from "jszip";

const FONT_ATTRIBUTES = [
  "ascii",
  "hAnsi",
  "eastAsia",
  "cs",
];

export async function detectDocumentFonts(
  file: File
): Promise<string[]> {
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
    const document = new DOMParser().parseFromString(
      xml,
      "application/xml"
    );

    if (document.querySelector("parsererror")) {
      continue;
    }

    const fontElements = document.getElementsByTagNameNS(
      "*",
      "rFonts"
    );

    for (const element of Array.from(fontElements)) {
      for (const attribute of FONT_ATTRIBUTES) {
        const fontName = element.getAttribute(
          `w:${attribute}`
        );

        if (fontName && !fontName.startsWith("+")) {
          fontNames.add(fontName.trim());
        }
      }
    }
  }

  return Array.from(fontNames).sort((a, b) =>
    a.localeCompare(b)
  );
}


export const FONT_FALLBACKS: Record<string, string> = {
  "times new roman": "Tinos",
  algerian: "Rye",
};


import fontCatalog from "@/data/google-fonts.json";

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

interface LibreOfficeFont {
  name: string;
  bytes: ArrayBuffer;
}

export async function loadDocumentFonts(
  detectedFonts: string[]
): Promise<LibreOfficeFont[]> {
  const catalog = fontCatalog as FontCatalogEntry[];

  const loadedFonts: LibreOfficeFont[] = [];
  const loadedFiles = new Set<string>();

  for (const detectedName of detectedFonts) {
    const familyName =
      FONT_FALLBACKS[detectedName.toLowerCase()] ?? detectedName;

    const entry = catalog.find(
      (font) => font.family.toLowerCase() === familyName.toLowerCase()
    );

    if (!entry || entry.license !== "OFL") continue;

    for (const font of entry.fonts) {
      const key = `${entry.folder}/${font.filename}`;

      if (loadedFiles.has(key)) continue;

      const response = await fetch(
        `/libreoffice/fonts/google/${entry.folder}/${font.filename}`
      );

      if (!response.ok) {
        throw new Error(`Unable to load font: ${font.filename}`);
      }

      loadedFonts.push({
        name: font.filename,
        bytes: await response.arrayBuffer(),
      });

      loadedFiles.add(key);
    }
  }

  return loadedFonts;
}

