"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import {
  FileText,
  X,
  ShieldCheck,
  Download,
  Eye,
  LoaderCircle,
  Check,
  Info,
} from "lucide-react";

import SiteHeader from "@/components/site-header";
import FileDropzone from "@/components/upload/file-dropzone";
import ToolWorkspace from "@/components/workspace/tool-workspace";
import AdSlot from "@/components/ads/ad-slot";
import PdfPreview from "@/components/workspace/pdf-preview";
import {
  canUseLocalFonts,
  loadLocalFonts,
  planDocumentFonts,
  type FontPlan,
  type LocalFontResult,
} from "@/lib/fonts/document-fonts";
import {
  analyzeOffice,
  applyOfficeFontAliases,
  findReplacedFonts,
  prepareExcelForPdf,
  readPdfInfo,
  type ExcelPrintOptions,
  type OfficeAnalysis,
  type OfficeKind,
  type PdfjsModule,
} from "@/lib/office-utils";

/* ------------------------------------------------------------------ */
/* What each page passes in                                            */
/* ------------------------------------------------------------------ */

export interface OfficeToPdfToolProps {
  kind: OfficeKind;
  title: string;
  description: string;
  dropTitle: string;
  dropDescription: string;
  buttonLabel: string;
  /** Value for the file picker's accept attribute. */
  accept: string;
  /** Every extension this tool opens, including old formats. */
  extensions: RegExp;
  /** What to say when the wrong kind of file is chosen. */
  wrongFileMessage: string;
  /** Word for the "Convert another ..." link, such as "presentation". */
  noun: string;
}

/* ------------------------------------------------------------------ */
/* Converter and font loading (shared, so they only happen once)       */
/* ------------------------------------------------------------------ */

type ConvertFn = (
  files: { name: string; bytes: ArrayBuffer }[],
  format: string,
  options?: Record<string, unknown>
) => Promise<{ name: string; bytes?: BlobPart }[]>;

let converterPromise: Promise<ConvertFn> | null = null;

/** Loads the LibreOffice converter once and reuses it for every file. */
function loadConverter(): Promise<ConvertFn> {
  if (!converterPromise) {
    const moduleUrl = new URL(
      "/libreoffice/libreoffice.js",
      window.location.origin
    ).href;

    converterPromise = import(/* webpackIgnore: true */ moduleUrl)
      .then((module) => module.convert as ConvertFn)
      .catch((error) => {
        converterPromise = null;
        throw error;
      });
  }

  return converterPromise;
}

async function loadPdfjs(): Promise<PdfjsModule> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    "pdfjs-dist/build/pdf.worker.min.mjs",
    import.meta.url
  ).toString();
  return pdfjs as unknown as PdfjsModule;
}

interface PreparedFonts extends FontPlan {
  /** False when some font files could not be downloaded. */
  ok: boolean;
}

async function prepareFonts(analysis: OfficeAnalysis): Promise<PreparedFonts> {
  if (analysis.fonts.length === 0) {
    return { ok: true, fonts: [], aliases: {}, failed: 0 };
  }
  try {
    const plan = await planDocumentFonts(analysis.fonts, {
      bold: analysis.usesBold,
      italic: analysis.usesItalic,
    });
    return { ...plan, ok: plan.failed === 0 };
  } catch (error) {
    console.warn("Office to PDF: fonts could not be prepared.", error);
    return { ok: false, fonts: [], aliases: {}, failed: 0 };
  }
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const makeId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

const formatSize = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${(bytes / 1024).toFixed(1)} KB`
    : `${(bytes / (1024 * 1024)).toFixed(2)} MB`;

const pdfNameOf = (file: File) =>
  (file.name.replace(/\.[^.]+$/, "") || "converted") + ".pdf";

function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Revoking straight away can cancel the download in some browsers.
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const media = window.matchMedia(query);
      media.addEventListener("change", onChange);
      return () => media.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
    () => false
  );
}

function conversionErrorMessage(err: unknown): string {
  const message = err instanceof Error ? err.message : "";
  if (/fetch|network|chunk|failed to load|import/i.test(message)) {
    return "Couldn't load the converter. Check your connection and try again.";
  }
  return "Unable to convert this file. Please try again.";
}

interface ConversionResult {
  blob: Blob;
  pages: number | null;
  seconds: number;
  /** Fonts the file asked for that the PDF doesn't contain. */
  replacedFonts: { name: string; usedInstead?: string }[];
  /** False when the PDF's fonts could not be read, so nothing can be claimed. */
  fontsChecked: boolean;
  /** Fonts that came from this computer, so they match the original exactly. */
  localFonts: string[];
}

type FontsState = "loading" | "ready" | "failed";

const ORIENTATIONS: { value: ExcelPrintOptions["orientation"]; label: string }[] = [
  { value: "auto", label: "Auto" },
  { value: "portrait", label: "Portrait" },
  { value: "landscape", label: "Landscape" },
];

/* ------------------------------------------------------------------ */
/* Tool                                                                */
/* ------------------------------------------------------------------ */

export default function OfficeToPdfTool({
  kind,
  title,
  description,
  dropTitle,
  dropDescription,
  buttonLabel,
  accept,
  extensions,
  wrongFileMessage,
  noun,
}: OfficeToPdfToolProps) {
  const [officeFile, setOfficeFile] = useState<File | null>(null);
  const [analysis, setAnalysis] = useState<OfficeAnalysis | null>(null);
  const [fontsState, setFontsState] = useState<FontsState>("loading");

  const [isConverting, setIsConverting] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [result, setResult] = useState<ConversionResult | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showPreview, setShowPreview] = useState(false);
  const [localFontsAvailable, setLocalFontsAvailable] = useState(false);
  const [useLocalFonts, setUseLocalFonts] = useState(true);

  // Excel only
  const [fitWidth, setFitWidth] = useState(true);
  const [orientation, setOrientation] =
    useState<ExcelPrintOptions["orientation"]>("auto");

  const currentId = useRef<string | null>(null);
  const prepareRef = useRef<{ id: string; promise: Promise<PreparedFonts> } | null>(
    null
  );
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isPhone = useMediaQuery("(max-width: 639px)");

  const showNotice = (message: string) => {
    setNotice(message);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(""), 5000);
  };

  useEffect(() => {
    return () => {
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
    };
  }, []);

  // Only desktop Chrome and Edge can read installed fonts.
  useEffect(() => {
    setLocalFontsAvailable(canUseLocalFonts());
  }, []);

  // Seconds counter while converting.
  useEffect(() => {
    if (!isConverting) return;

    setElapsed(0);
    const started = Date.now();
    const timer = setInterval(
      () => setElapsed(Math.floor((Date.now() - started) / 1000)),
      1000
    );
    return () => clearInterval(timer);
  }, [isConverting]);

  // Keep the end of the page clear of the fixed action bar on phones.
  useEffect(() => {
    if (!isPhone || !officeFile) return;

    const previous = document.body.style.paddingBottom;
    document.body.style.paddingBottom = "150px";
    return () => {
      document.body.style.paddingBottom = previous;
    };
  }, [isPhone, officeFile]);

  /* ---------- actions ---------- */

  const resetFile = () => {
    currentId.current = null;
    prepareRef.current = null;
    setOfficeFile(null);
    setAnalysis(null);
    setResult(null);
    setError("");
    setShowPreview(false);
    setIsConverting(false);
  };

  // Changing a print setting makes an earlier result out of date.
  const clearResult = () => {
    setResult(null);
    setShowPreview(false);
  };

  const handleFileSelected = async (selected: FileList) => {
    const files = Array.from(selected);
    const file = files.find((item) => extensions.test(item.name));

    if (!file) {
      showNotice(wrongFileMessage);
      return;
    }

    if (file.name.startsWith("~$")) {
      showNotice("That is a temporary Office file. Choose the real file.");
      return;
    }

    const id = makeId();
    currentId.current = id;

    let found: OfficeAnalysis;
    try {
      found = await analyzeOffice(file, kind);
    } catch {
      if (currentId.current === id) currentId.current = null;
      showNotice(
        "This file can't be read. It may be password-protected or damaged."
      );
      return;
    }
    if (currentId.current !== id) return;

    setOfficeFile(file);
    setAnalysis(found);
    setResult(null);
    setError("");
    setShowPreview(false);

    // Start the slow parts now, so Convert has less left to do.
    setFontsState("loading");
    const promise = prepareFonts(found);
    prepareRef.current = { id, promise };
    void promise.then((prepared) => {
      if (prepareRef.current?.id === id) {
        setFontsState(prepared.ok ? "ready" : "failed");
      }
    });
    loadConverter().catch(() => {
      /* the error is shown when the person clicks Convert */
    });
  };

  const handleConvert = async () => {
    if (!officeFile || !analysis || isConverting) return;

    const file = officeFile;
    const fontList = analysis;
    const id = currentId.current;

    setIsConverting(true);
    setError("");
    setResult(null);
    setShowPreview(false);

    const started = performance.now();

    try {
      // This has to come first: the browser only asks for font permission
      // while the click that started the conversion is still fresh.
      let local: LocalFontResult = { fonts: [], found: [], denied: false };
      if (useLocalFonts && localFontsAvailable && fontList.fonts.length > 0) {
        local = await loadLocalFonts(fontList.fonts, {
          bold: fontList.usesBold,
          italic: fontList.usesItalic,
        });
        if (local.denied) {
          showNotice(
            "Couldn't read the fonts on this computer, so look-alike fonts were used."
          );
        }
      }

      let prepared =
        prepareRef.current?.id === id
          ? await prepareRef.current.promise
          : await prepareFonts(fontList);
      if (!prepared.ok) prepared = await prepareFonts(fontList); // one retry
      const fontsDone = performance.now();

      const convert = await loadConverter();
      const engineDone = performance.now();

      // A font found on this computer is used as it is, with no look-alike.
      const foundHere = new Set(local.found.map((name) => name.toLowerCase()));
      const aliases = Object.fromEntries(
        Object.entries(prepared.aliases).filter(
          ([name]) => !foundHere.has(name.toLowerCase())
        )
      );

      // 1. Spreadsheets: make wide sheets print one page wide.
      let working: File = file;
      if (kind === "xlsx") {
        try {
          const patched = await prepareExcelForPdf(file, { fitWidth, orientation });
          working = new File([patched], file.name);
        } catch (printError) {
          console.warn("Office to PDF: page setup was not changed.", printError);
        }
      }

      // 2. Ask for look-alike fonts by the name they were loaded under.
      let bytes: ArrayBuffer;
      try {
        bytes = await applyOfficeFontAliases(working, kind, aliases);
      } catch (aliasError) {
        console.warn("Office to PDF: font names were not changed.", aliasError);
        bytes = await working.arrayBuffer();
      }

      const outputs = await convert([{ name: file.name, bytes }], "pdf", {
        fonts: [...local.fonts, ...prepared.fonts],
      });

      const pdfFile = outputs.find((output) =>
        output.name.toLowerCase().endsWith(".pdf")
      );
      if (!pdfFile?.bytes) {
        throw new Error("LibreOffice did not return a PDF file.");
      }

      const blob = new Blob([pdfFile.bytes], { type: "application/pdf" });
      const convertDone = performance.now();

      // Compare the file's fonts with the fonts in the finished PDF.
      let pages: number | null = null;
      let replacedFonts: ConversionResult["replacedFonts"] = [];
      let fontsChecked = false;
      try {
        const info = await readPdfInfo(blob, loadPdfjs);
        pages = info.pages;
        if (info.complete && info.fonts.length > 0 && fontList.fonts.length > 0) {
          replacedFonts = findReplacedFonts(fontList.fonts, info.fonts).map(
            (name) => ({ name, usedInstead: aliases[name] })
          );
          fontsChecked = true;
        }
      } catch (checkError) {
        console.warn("Office to PDF: could not read the PDF's fonts.", checkError);
      }

      console.info(
        `[${title}] fonts ${Math.round(fontsDone - started)} ms · converter ${Math.round(
          engineDone - fontsDone
        )} ms · conversion ${Math.round(convertDone - engineDone)} ms`
      );

      if (currentId.current !== id) return; // another file was chosen meanwhile

      setResult({
        blob,
        pages,
        seconds: Math.round(((convertDone - started) / 1000) * 10) / 10,
        replacedFonts,
        fontsChecked,
        localFonts: local.found,
      });
    } catch (err) {
      console.error(`${title} failed:`, err);
      if (currentId.current === id) setError(conversionErrorMessage(err));
    } finally {
      setIsConverting(false);
    }
  };

  /* ---------- shared UI ---------- */

  const featureList = analysis?.features ?? [];
  const noteList = analysis?.notes ?? [];

  const actions = (
    <div className="space-y-2">
      {result ? (
        <>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setShowPreview(true)}
              className="flex min-h-12 items-center justify-center gap-2 whitespace-nowrap rounded-full border border-border bg-surface px-4 py-3 text-sm font-semibold transition-colors hover:bg-surface-secondary"
            >
              <Eye size={17} className="shrink-0" />
              Preview PDF
            </button>

            <button
              type="button"
              onClick={() =>
                officeFile && downloadBlob(result.blob, pdfNameOf(officeFile))
              }
              className="flex min-h-12 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover"
            >
              <Download size={17} className="shrink-0" />
              Download PDF
            </button>
          </div>

          <button
            type="button"
            onClick={resetFile}
            className="min-h-10 w-full text-sm font-medium text-muted transition-colors hover:text-foreground"
          >
            Convert another {noun}
          </button>
        </>
      ) : (
        <button
          type="button"
          onClick={handleConvert}
          disabled={isConverting}
          className="flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isConverting ? (
            <LoaderCircle size={18} className="animate-spin" />
          ) : (
            <FileText size={17} />
          )}
          {isConverting ? "Converting..." : "Convert to PDF"}
        </button>
      )}
    </div>
  );

  /* ---------- render ---------- */

  return (
    <>
      <SiteHeader />

      <ToolWorkspace
        category="Convert"
        title={title}
        description={description}
        hasFiles={Boolean(officeFile)}
        uploadPanel={
          <FileDropzone
            accept={accept}
            multiple={false}
            title={dropTitle}
            description={dropDescription}
            buttonLabel={buttonLabel}
            helperText="Your file stays on your device."
            onFilesSelected={handleFileSelected}
          />
        }
        filesPanel={
          officeFile && (
            <section className="flex h-full min-h-0 flex-1 flex-col overflow-y-auto rounded-3xl border border-border bg-surface p-4 sm:p-6">
              {/* File information */}
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <FileText size={21} />
                </div>

                <div className="min-w-0 flex-1">
                  <h2 className="line-clamp-2 break-all text-sm font-semibold">
                    {officeFile.name}
                  </h2>
                  <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted">
                    {formatSize(officeFile.size)}
                    {analysis?.facts.map((fact) => (
                      <span key={fact} className="inline-flex items-center gap-1.5">
                        <span aria-hidden="true">·</span>
                        {fact}
                      </span>
                    ))}
                    {analysis && analysis.fonts.length > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        {fontsState === "loading" && (
                          <span className="inline-flex items-center gap-1">
                            <LoaderCircle size={12} className="animate-spin" />
                            Preparing fonts
                          </span>
                        )}
                        {fontsState === "ready" && (
                          <span className="inline-flex items-center gap-1 text-primary">
                            <Check size={12} />
                            Fonts ready
                          </span>
                        )}
                      </>
                    )}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={resetFile}
                  aria-label="Remove file"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-secondary hover:text-red-500"
                >
                  <X size={18} />
                </button>
              </div>

              {/* Spreadsheet print settings */}
              {kind === "xlsx" && !isConverting && (
                <div className="mt-5 space-y-4 rounded-xl border border-border bg-background p-4">
                  <label className="flex cursor-pointer items-start gap-3">
                    <input
                      type="checkbox"
                      checked={fitWidth}
                      onChange={(event) => {
                        setFitWidth(event.target.checked);
                        clearResult();
                      }}
                      className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
                    />
                    <span className="min-w-0 text-xs leading-relaxed text-muted">
                      <span className="block text-sm font-medium text-foreground">
                        Fit all columns to one page width
                      </span>
                      Wide sheets are shrunk so no columns are cut off onto
                      extra pages.
                    </span>
                  </label>

                  <div>
                    <h3 className="text-sm font-semibold">Page orientation</h3>
                    <div
                      role="radiogroup"
                      aria-label="Page orientation"
                      className="mt-2 grid grid-cols-3 gap-2"
                    >
                      {ORIENTATIONS.map((option) => (
                        <button
                          key={option.value}
                          type="button"
                          role="radio"
                          aria-checked={orientation === option.value}
                          onClick={() => {
                            setOrientation(option.value);
                            clearResult();
                          }}
                          className={`min-h-11 rounded-lg border px-2 text-sm font-medium transition-colors ${
                            orientation === option.value
                              ? "border-primary bg-primary/10 text-primary"
                              : "border-border bg-surface hover:bg-surface-secondary"
                          }`}
                        >
                          {option.label}
                        </button>
                      ))}
                    </div>
                    <p className="mt-2 text-xs text-muted">
                      Auto keeps the orientation saved in the workbook.
                    </p>
                  </div>
                </div>
              )}

              {/* What is in the file (before converting) */}
              {!result && analysis && (
                <div className="mt-5 space-y-4 rounded-xl border border-border bg-background p-4">
                  {analysis.legacy ? (
                    <p className="text-xs leading-relaxed text-muted">
                      This is an older file type, so fonts and complex items
                      can't be listed ahead of time. It will still be
                      converted.
                    </p>
                  ) : (
                    <div>
                      <h3 className="text-sm font-semibold">Fonts in this file</h3>
                      {analysis.fonts.length > 0 ? (
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {analysis.fonts.map((font) => (
                            <span
                              key={font}
                              className="rounded-full border border-border bg-surface px-2.5 py-1 text-xs"
                            >
                              {font}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <p className="mt-1 text-xs text-muted">
                          No special fonts found.
                        </p>
                      )}
                    </div>
                  )}

                  {localFontsAvailable && analysis.fonts.length > 0 && (
                    <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border bg-surface p-3">
                      <input
                        type="checkbox"
                        checked={useLocalFonts}
                        onChange={(event) => setUseLocalFonts(event.target.checked)}
                        className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
                      />
                      <span className="min-w-0 text-xs leading-relaxed text-muted">
                        <span className="block text-sm font-medium text-foreground">
                          Use fonts installed on this computer
                        </span>
                        Most accurate. Your browser asks permission once. The
                        fonts stay on your device.
                      </span>
                    </label>
                  )}

                  {featureList.length > 0 && (
                    <div>
                      <h3 className="text-sm font-semibold">Complex items found</h3>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {featureList.map((label) => (
                          <span
                            key={label}
                            className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-xs text-amber-700 dark:text-amber-400"
                          >
                            {label}
                          </span>
                        ))}
                      </div>
                      <p className="mt-2 text-xs leading-relaxed text-muted">
                        These can look different in the PDF. We tell you what
                        changed once it's done.
                      </p>
                    </div>
                  )}

                  {noteList.length > 0 && (
                    <ul className="space-y-1.5 text-xs leading-relaxed text-muted">
                      {noteList.map((note) => (
                        <li key={note} className="flex items-start gap-2">
                          <Info size={14} className="mt-0.5 shrink-0" />
                          <span>{note}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {/* Progress */}
              {isConverting && (
                <div
                  className="mt-5 rounded-xl border border-border bg-background p-4"
                  role="status"
                >
                  <div className="h-1.5 overflow-hidden rounded-full bg-surface-secondary">
                    <div className="h-full w-full animate-pulse rounded-full bg-primary/70" />
                  </div>
                  <p className="mt-3 text-xs text-muted">
                    {fontsState === "loading" && (analysis?.fonts.length ?? 0) > 0
                      ? "Preparing fonts"
                      : "Converting your file"}
                    {elapsed > 0 ? ` · ${elapsed}s` : ""}. Please keep this tab
                    open.
                  </p>
                </div>
              )}

              {error && (
                <p role="alert" className="mt-4 text-sm text-red-500">
                  {error}
                </p>
              )}

              {/* Result */}
              {result && (
                <div className="mt-5 space-y-3">
                  <div className="rounded-2xl border border-primary/30 bg-primary/5 p-4">
                    <div className="flex items-center gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                        <Check size={20} />
                      </div>

                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold">PDF ready!</h3>
                        <p className="text-xs text-muted">
                          {result.pages
                            ? `${result.pages} ${result.pages === 1 ? "page" : "pages"} · `
                            : ""}
                          {formatSize(result.blob.size)} · {result.seconds}s
                        </p>
                      </div>
                    </div>
                  </div>

                  {(result.replacedFonts.length > 0 || featureList.length > 0) && (
                    <div className="flex items-start gap-2.5 rounded-xl border border-border bg-background px-3.5 py-3 sm:px-4">
                      <Info size={16} className="mt-0.5 shrink-0 text-muted" />
                      <p className="min-w-0 text-xs leading-relaxed text-muted sm:text-sm">
                        There may be small differences from the original, such
                        as slight changes in fonts or spacing.
                        {featureList.length > 0 && (
                          <>
                            {" "}
                            Take a quick look at the {featureList.join(", ").toLowerCase()}{" "}
                            before you use the PDF.
                          </>
                        )}
                      </p>
                    </div>
                  )}

                  {noteList.length > 0 && (
                    <ul className="space-y-1.5 text-xs leading-relaxed text-muted">
                      {noteList.map((note) => (
                        <li key={note} className="flex items-start gap-2">
                          <Info size={14} className="mt-0.5 shrink-0" />
                          <span>{note}</span>
                        </li>
                      ))}
                    </ul>
                  )}

                  {showPreview && (
                    <PdfPreview
                      pdfBlob={result.blob}
                      onClose={() => setShowPreview(false)}
                      onDownload={() =>
                        downloadBlob(result.blob, pdfNameOf(officeFile))
                      }
                    />
                  )}
                </div>
              )}

              {/* Desktop action area */}
              {!isPhone && <div className="mt-6">{actions}</div>}
            </section>
          )
        }
        bottomAd={<AdSlot placement="tool" />}
        footer={
          <>
            <ShieldCheck size={15} />
            Files are processed locally in your browser.
          </>
        }
      />

      {officeFile &&
        isPhone &&
        createPortal(
          <div className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 shadow-[0_-8px_24px_rgba(0,0,0,0.08)] backdrop-blur">
            {actions}
          </div>,
          document.body
        )}

      {notice &&
        createPortal(
          <div
            role="alert"
            className="fixed inset-x-4 top-4 z-50 mx-auto flex max-w-sm items-start gap-2 rounded-xl border border-border bg-surface p-3 text-sm shadow-lg"
          >
            <Info size={16} className="mt-0.5 shrink-0" />
            <span className="flex-1">{notice}</span>
            <button
              type="button"
              onClick={() => setNotice("")}
              aria-label="Dismiss"
              className="-m-1 shrink-0 rounded p-1 text-muted"
            >
              <X size={14} />
            </button>
          </div>,
          document.body
        )}
    </>
  );
}