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
  TriangleAlert,
} from "lucide-react";

import SiteHeader from "@/components/site-header";
import FileDropzone from "@/components/upload/file-dropzone";
import ToolWorkspace from "@/components/workspace/tool-workspace";
import AdSlot from "@/components/ads/ad-slot";
import PdfPreview from "@/components/workspace/pdf-preview";
import {
  applyFontAliases,
  canUseLocalFonts,
  loadLocalFonts,
  planDocumentFonts,
  type FontPlan,
  type LocalFontResult,
} from "@/lib/fonts/document-fonts";
import {
  analyzeDocx,
  findReplacedFonts,
  listFeatures,
  readPdfInfo,
  type DocxAnalysis,
  type PdfjsModule,
} from "./word-to-pdf-utils";

/* ------------------------------------------------------------------ */
/* Converter and font loading (shared, so they only happen once)       */
/* ------------------------------------------------------------------ */

type ConvertFn = (
  files: { name: string; bytes: ArrayBuffer }[],
  format: string,
  options?: Record<string, unknown>
) => Promise<{ name: string; bytes?: BlobPart }[]>;

let converterPromise: Promise<ConvertFn> | null = null;

/** Loads the LibreOffice converter once and reuses it for every document. */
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

async function prepareFonts(analysis: DocxAnalysis): Promise<PreparedFonts> {
  try {
    const plan = await planDocumentFonts(analysis.fonts, {
      bold: analysis.usesBold,
      italic: analysis.usesItalic,
    });
    return { ...plan, ok: plan.failed === 0 };
  } catch (error) {
    console.warn("Word to PDF: fonts could not be prepared.", error);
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

const isDocx = (file: File) => file.name.toLowerCase().endsWith(".docx");

const formatSize = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${(bytes / 1024).toFixed(1)} KB`
    : `${(bytes / (1024 * 1024)).toFixed(2)} MB`;

const pdfName = (file: File) =>
  file.name.replace(/\.docx$/i, "") + ".pdf" || "converted.pdf";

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
  return "Unable to convert this document. Please try again.";
}

interface ConversionResult {
  blob: Blob;
  pages: number | null;
  seconds: number;
  /** Fonts the document asked for that the PDF doesn't contain. */
  replacedFonts: { name: string; usedInstead?: string }[];
  /** False when the PDF's fonts could not be read, so nothing can be claimed. */
  fontsChecked: boolean;
  /** Fonts that came from this computer, so they match the original exactly. */
  localFonts: string[];
}

type FontsState = "loading" | "ready" | "failed";

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export default function WordToPdfPage() {
  const [wordFile, setWordFile] = useState<File | null>(null);
  const [analysis, setAnalysis] = useState<DocxAnalysis | null>(null);
  const [fontsState, setFontsState] = useState<FontsState>("loading");

  const [isConverting, setIsConverting] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [result, setResult] = useState<ConversionResult | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showPreview, setShowPreview] = useState(false);
  const [localFontsAvailable, setLocalFontsAvailable] = useState(false);
  const [useLocalFonts, setUseLocalFonts] = useState(true);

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
    if (!isPhone || !wordFile) return;

    const previous = document.body.style.paddingBottom;
    document.body.style.paddingBottom = "150px";
    return () => {
      document.body.style.paddingBottom = previous;
    };
  }, [isPhone, wordFile]);

  /* ---------- actions ---------- */

  const resetFile = () => {
    currentId.current = null;
    prepareRef.current = null;
    setWordFile(null);
    setAnalysis(null);
    setResult(null);
    setError("");
    setShowPreview(false);
    setIsConverting(false);
  };

  const handleFileSelected = async (selected: FileList) => {
    const files = Array.from(selected);
    const file = files.find(isDocx);

    if (!file) {
      showNotice(
        files.some((item) => /\.doc$/i.test(item.name))
          ? "Old .doc files aren't supported. Open it in Word, save it as .docx and try again."
          : "Please select a Word document (.docx)."
      );
      return;
    }

    if (file.name.startsWith("~$")) {
      showNotice("That is a temporary Word file. Choose the real document.");
      return;
    }

    const id = makeId();
    currentId.current = id;

    let found: DocxAnalysis;
    try {
      found = await analyzeDocx(file);
    } catch {
      if (currentId.current === id) currentId.current = null;
      showNotice(
        "This Word file can't be read. It may be password-protected or damaged."
      );
      return;
    }
    if (currentId.current !== id) return;

    setWordFile(file);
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
    if (!wordFile || isConverting) return;

    const file = wordFile;
    const fontList = analysis;
    const id = currentId.current;

    setIsConverting(true);
    setError("");
    setResult(null);
    setShowPreview(false);

    const started = performance.now();

    try {
      if (!fontList) return;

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

      // Ask for look-alike fonts by the name they were loaded under.
      let bytes: ArrayBuffer;
      try {
        bytes = await applyFontAliases(file, aliases);
      } catch (aliasError) {
        console.warn("Word to PDF: font names were not changed.", aliasError);
        bytes = await file.arrayBuffer();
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

      // Compare the document's fonts with the fonts in the finished PDF.
      let pages: number | null = null;
      let replacedFonts: ConversionResult["replacedFonts"] = [];
      let fontsChecked = false;
      try {
        const info = await readPdfInfo(blob, loadPdfjs);
        pages = info.pages;
        if (info.complete && info.fonts.length > 0) {
          replacedFonts = findReplacedFonts(fontList.fonts, info.fonts).map(
            (name) => ({ name, usedInstead: aliases[name] })
          );
          fontsChecked = true;
        }
      } catch (checkError) {
        console.warn("Word to PDF: could not read the PDF's fonts.", checkError);
      }

      console.info(
        `[Word to PDF] fonts ${Math.round(fontsDone - started)} ms · converter ${Math.round(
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
      console.error("Word to PDF conversion failed:", err);
      if (currentId.current === id) setError(conversionErrorMessage(err));
    } finally {
      setIsConverting(false);
    }
  };

  /* ---------- shared UI ---------- */

  const featureList = analysis ? listFeatures(analysis.features) : [];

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
              onClick={() => wordFile && downloadBlob(result.blob, pdfName(wordFile))}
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
            Convert another document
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
          {isConverting ? "Converting document..." : "Convert to PDF"}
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
        title="Word to PDF"
        description="Convert Word documents into PDF files in seconds."
        hasFiles={Boolean(wordFile)}
        uploadPanel={
          <FileDropzone
            accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            multiple={false}
            title="Drop your Word document here"
            description="Select a DOCX document to convert into PDF."
            buttonLabel="Choose Word document"
            helperText="Your document stays on your device."
            onFilesSelected={handleFileSelected}
          />
        }
        filesPanel={
          wordFile && (
            <section className="flex h-full min-h-0 flex-1 flex-col overflow-y-auto rounded-3xl border border-border bg-surface p-4 sm:p-6">
              {/* File information */}
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <FileText size={21} />
                </div>

                <div className="min-w-0 flex-1">
                  <h2 className="line-clamp-2 break-all text-sm font-semibold">
                    {wordFile.name}
                  </h2>
                  <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted">
                    {formatSize(wordFile.size)}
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
                    {fontsState === "failed" && (
                      <span className="inline-flex items-center gap-1 text-amber-600">
                        <TriangleAlert size={12} />
                        Fonts not loaded
                      </span>
                    )}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={resetFile}
                  aria-label="Remove document"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-secondary hover:text-red-500"
                >
                  <X size={18} />
                </button>
              </div>

              {/* What is in the document (before converting) */}
              {!result && analysis && (
                <div className="mt-5 space-y-4 rounded-xl border border-border bg-background p-4">
                  <div>
                    <h3 className="text-sm font-semibold">Fonts in this document</h3>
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
                      <h3 className="text-sm font-semibold">
                        Complex items found
                      </h3>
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
                </div>
              )}

              {/* Progress */}
              {isConverting && (
                <div className="mt-5 rounded-xl border border-border bg-background p-4" role="status">
                  <div className="h-1.5 overflow-hidden rounded-full bg-surface-secondary">
                    <div className="h-full w-full animate-pulse rounded-full bg-primary/70" />
                  </div>
                  <p className="mt-3 text-xs text-muted">
                    {fontsState === "loading"
                      ? "Preparing fonts"
                      : "Converting your document"}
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

                  {(result.replacedFonts.length > 0 || featureList.length > 0) ? (
                    <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-4">
                      <div className="flex items-start gap-3">
                        <TriangleAlert
                          size={18}
                          className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400"
                        />
                        <div className="min-w-0 space-y-2 text-xs leading-relaxed text-muted">
                          <p className="text-sm font-semibold text-foreground">
                            Check these before downloading
                          </p>

                          {result.replacedFonts.length > 0 && (
                            <p>
                              <span className="font-medium text-foreground">
                                Fonts replaced:{" "}
                                {result.replacedFonts
                                  .map((font) =>
                                    font.usedInstead
                                      ? `${font.name} (now ${font.usedInstead})`
                                      : font.name
                                  )
                                  .join(", ")}
                                .
                              </span>{" "}
                              {result.replacedFonts.length === 1
                                ? "This font isn't"
                                : "These fonts aren't"}{" "}
                              available in the browser, so a similar font was
                              used.
                            </p>
                          )}

                          {featureList.length > 0 && (
                            <p>
                              <span className="font-medium text-foreground">
                                May look different: {featureList.join(", ")}.
                              </span>{" "}
                              The converter doesn't fully support these.
                            </p>
                          )}
                        </div>
                      </div>
                    </div>
                  ) : (
                    result.fontsChecked && (
                      <p className="flex items-center gap-1.5 text-xs text-muted">
                        <Check size={13} className="text-primary" />
                        All fonts were kept.
                      </p>
                    )
                  )}

                  {result.localFonts.length > 0 && (
                    <p className="text-xs text-muted">
                      Used from this computer: {result.localFonts.join(", ")}.
                    </p>
                  )}

                  {showPreview && (
                    <PdfPreview
                      pdfBlob={result.blob}
                      onClose={() => setShowPreview(false)}
                      onDownload={() =>
                        downloadBlob(result.blob, pdfName(wordFile))
                      }
                    />
                  )}
                </div>
              )}

              {/* Development note */}
              <div className="mt-5 rounded-xl border border-amber-500/20 bg-amber-500/5 p-4">
                <div className="flex items-start gap-3">
                  <Info
                    size={17}
                    className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400"
                  />
                  <p className="text-xs leading-relaxed text-muted">
                    <span className="font-semibold text-foreground">
                      This tool is under development.
                    </span>{" "}
                    Formatting, fonts, page breaks and decorative elements may
                    not perfectly match the original. Please review your PDF
                    before using it.
                  </p>
                </div>
              </div>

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

      {wordFile &&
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