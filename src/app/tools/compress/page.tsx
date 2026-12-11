"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { PDFDocument } from "pdf-lib";
import {
  FileText,
  X,
  ShieldCheck,
  Eye,
  Download,
  Check,
  Loader2,
  Info,
} from "lucide-react";

import SiteHeader from "@/components/site-header";
import FileDropzone from "@/components/upload/file-dropzone";
import ToolWorkspace from "@/components/workspace/tool-workspace";
import PdfPreview from "@/components/workspace/pdf-preview";
import AdSlot from "@/components/ads/ad-slot";

import {
  LEVELS,
  flattenPdf,
  optimizeImages,
  type CompressionLevel,
} from "./compress-engine";

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

const isPdf = (file: File) =>
  file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");

const formatSize = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${(bytes / 1024).toFixed(1)} KB`
    : `${(bytes / (1024 * 1024)).toFixed(2)} MB`;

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

interface LevelInfo {
  id: CompressionLevel;
  name: string;
  badge: string;
  description: string;
}

const levelOptions: LevelInfo[] = [
  {
    id: "recommended",
    name: "Recommended",
    badge: "Best balance",
    description: "Good quality, noticeably smaller pictures.",
  },
  {
    id: "strong",
    name: "Strong",
    badge: "Smaller file",
    description: "Smaller files, pictures may look slightly softer.",
  },
  {
    id: "extreme",
    name: "Extreme",
    badge: "Smallest file",
    description: "Maximum reduction, pictures look noticeably softer.",
  },
];

/** A saving below this is treated as "nothing worth downloading". */
const MIN_SAVING = 0.02;

interface Result {
  blob: Blob;
  originalSize: number;
  imagesFound: number;
  imagesShrunk: number;
  flattened: boolean;
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export default function CompressPDFPage() {
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [pageCount, setPageCount] = useState(0);

  const [level, setLevel] = useState<CompressionLevel>("recommended");
  const [flatten, setFlatten] = useState(false);

  const [isProcessing, setIsProcessing] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);

  const isPhone = useMediaQuery("(max-width: 639px)");

  // Changing a setting makes an earlier result out of date.
  useEffect(() => {
    setResult(null);
    setIsPreviewOpen(false);
  }, [level, flatten]);

  const saving = result ? 1 - result.blob.size / result.originalSize : 0;
  const hasSaving = saving >= MIN_SAVING;

  // Keep the end of the page clear of the fixed action bar on phones.
  useEffect(() => {
    if (!isPhone || !pdfFile) return;

    const previous = document.body.style.paddingBottom;
    document.body.style.paddingBottom = result ? "190px" : "104px";
    return () => {
      document.body.style.paddingBottom = previous;
    };
  }, [isPhone, pdfFile, result]);

  /* ---------- actions ---------- */

  const addFile = useCallback(async (selectedFiles: FileList) => {
    const file = Array.from(selectedFiles).find(isPdf);

    if (!file) {
      setError("Please select a valid PDF file.");
      return;
    }

    try {
      const pdf = await PDFDocument.load(await file.arrayBuffer(), {
        updateMetadata: false,
      });

      setPdfFile(file);
      setPageCount(pdf.getPageCount());
      setResult(null);
      setError("");
    } catch {
      setError("Unable to read this PDF. It may be password-protected or damaged.");
    }
  }, []);

  const removeFile = () => {
    setPdfFile(null);
    setPageCount(0);
    setResult(null);
    setIsPreviewOpen(false);
    setError("");
  };

  const handleCompress = async () => {
    if (!pdfFile || isProcessing) return;

    setIsProcessing(true);
    setError("");
    setResult(null);
    setProgress({ done: 0, total: 0 });

    const onProgress = (done: number, total: number) => setProgress({ done, total });

    try {
      const outcome = flatten
        ? {
            blob: await flattenPdf(pdfFile, level, onProgress),
            imagesFound: 0,
            imagesShrunk: 0,
          }
        : await optimizeImages(pdfFile, level, onProgress);

      setResult({
        ...outcome,
        originalSize: pdfFile.size,
        flattened: flatten,
      });
    } catch (err) {
      console.error("PDF compression failed:", err);
      setError(
        err instanceof Error
          ? err.message
          : "Something went wrong while compressing your PDF."
      );
    } finally {
      setIsProcessing(false);
      setProgress(null);
    }
  };

  const handleDownload = () => {
    if (!result || !pdfFile) return;

    const url = URL.createObjectURL(result.blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = `${pdfFile.name.replace(/\.pdf$/i, "")}-compressed.pdf`;

    document.body.appendChild(link);
    link.click();
    link.remove();

    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  /* ---------- text ---------- */

  const progressPercent =
    progress && progress.total > 0
      ? Math.round((progress.done / progress.total) * 100)
      : 0;

  const noGainMessage = result
    ? result.flattened
      ? "Converting the pages to images did not make this file smaller. It is already well optimised."
      : result.imagesFound === 0
      ? "This PDF has no large pictures to shrink. It is mostly text and vector graphics, which are already compact."
      : "This PDF is already well optimised, so there was little to gain."
    : "";

  /* ---------- action area (button or result buttons) ---------- */

  const actions =
    result && hasSaving ? (
      <div className="space-y-3">
        <div className="flex gap-3">
          <button
            type="button"
            onClick={() => setIsPreviewOpen(true)}
            className="flex flex-1 touch-manipulation items-center justify-center gap-2 rounded-full border border-border bg-surface px-4 py-3.5 text-sm font-semibold transition-colors hover:bg-surface-secondary"
          >
            <Eye size={17} />
            Preview
          </button>

          <button
            type="button"
            onClick={handleDownload}
            className="flex flex-[1.4] touch-manipulation items-center justify-center gap-2 rounded-full bg-primary px-4 py-3.5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover"
          >
            <Download size={17} />
            Download PDF
          </button>
        </div>

        <button
          type="button"
          onClick={removeFile}
          className="mx-auto block py-1 text-xs font-medium text-muted transition-colors hover:text-foreground"
        >
          Compress another file
        </button>
      </div>
    ) : (
      <button
        type="button"
        onClick={handleCompress}
        disabled={isProcessing}
        aria-busy={isProcessing}
        className="flex w-full touch-manipulation items-center justify-center gap-2 rounded-full bg-primary px-6 py-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-60"
      >
        {isProcessing && <Loader2 size={16} className="animate-spin" />}
        {isProcessing ? "Compressing PDF..." : "Compress PDF"}
      </button>
    );

  return (
    <>
      <SiteHeader />

      <ToolWorkspace
        category="Optimize PDF"
        title="Compress PDF files"
        description="Make your PDF smaller while keeping text sharp. Everything happens in your browser."
        hasFiles={Boolean(pdfFile)}
        uploadPanel={
          <FileDropzone
            accept=".pdf,application/pdf"
            multiple={false}
            title="Drop your PDF file here"
            description="Select one PDF document to compress."
            buttonLabel="Choose PDF file"
            helperText="Your file stays on your device."
            onFilesSelected={addFile}
          />
        }
        filesPanel={
          pdfFile && (
            <section className="flex h-full min-h-0 flex-1 flex-col gap-5 overflow-y-auto rounded-3xl border border-border bg-surface p-4 sm:gap-6 sm:p-6">
              {/* file card */}
              <div className="flex items-center gap-3 rounded-2xl border border-border bg-surface-secondary p-3">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-surface">
                  <FileText size={22} />
                </div>

                <div className="min-w-0 flex-1">
                  <p className="line-clamp-2 break-words text-sm font-medium sm:truncate sm:line-clamp-none">
                    {pdfFile.name}
                  </p>
                  <p className="mt-1 text-xs text-muted">
                    {plural(pageCount, "page")} · {formatSize(pdfFile.size)}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={removeFile}
                  disabled={isProcessing}
                  aria-label="Remove PDF"
                  className="touch-manipulation rounded-lg p-2.5 text-muted transition-colors hover:bg-surface-hover hover:text-red-500 disabled:opacity-50 sm:p-2"
                >
                  <X size={17} />
                </button>
              </div>

              {/* level */}
              <div>
                <h3 className="text-sm font-semibold">Choose compression level</h3>
                <p className="mt-1 text-xs text-muted">
                  Your text stays sharp. The level controls how much the pictures are reduced.
                </p>

                <div
                  role="radiogroup"
                  aria-label="Compression level"
                  className="mt-3 space-y-2.5 sm:mt-4 sm:space-y-3"
                >
                  {levelOptions.map((option) => {
                    const active = level === option.id;
                    const settings = LEVELS[option.id];

                    return (
                      <button
                        key={option.id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => setLevel(option.id)}
                        className={`flex w-full touch-manipulation items-start gap-3 rounded-xl border p-3.5 text-left transition-colors sm:p-4 ${
                          active
                            ? "border-primary bg-primary/10"
                            : "border-border bg-background hover:bg-surface-secondary"
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                            active
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-border"
                          }`}
                        >
                          {active && <Check size={12} strokeWidth={3} />}
                        </span>

                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center justify-between gap-x-2">
                            <span className="text-sm font-semibold">{option.name}</span>
                            <span className="text-[10px] font-medium text-muted">
                              {option.badge}
                            </span>
                          </span>

                          <span className="mt-1 block text-xs text-muted">
                            {option.description}
                          </span>
                          <span className="mt-1 block text-[11px] text-muted/80">
                            Pictures up to {settings.maxSide}px · {Math.round(settings.quality * 100)}% quality
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* flatten option */}
              <label
                className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 transition-colors sm:p-4 ${
                  flatten
                    ? "border-amber-500/40 bg-amber-500/5"
                    : "border-border bg-background hover:bg-surface-secondary"
                }`}
              >
                <input
                  type="checkbox"
                  checked={flatten}
                  onChange={(event) => setFlatten(event.target.checked)}
                  className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--color-primary,#2563eb)]"
                />
                <span className="min-w-0">
                  <span className="block text-sm font-semibold">Convert pages to images</span>
                  <span className="mt-1 block text-xs text-muted">
                    For scanned documents or when normal compression saves little. The file
                    gets much smaller, but text can no longer be selected, searched or copied.
                  </span>
                </span>
              </label>

              {/* progress */}
              {isProcessing && (
                <div aria-live="polite" className="space-y-2">
                  <div className="h-1.5 overflow-hidden rounded-full bg-border">
                    <div
                      className="h-full rounded-full bg-primary transition-all duration-300"
                      style={{ width: `${Math.max(progressPercent, 4)}%` }}
                    />
                  </div>
                  <p className="text-center text-xs text-muted">
                    Processing locally. Please keep this tab open.
                  </p>
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-500/20 bg-red-500/5 p-3 text-sm text-red-600"
                >
                  {error}
                </div>
              )}

              {/* result */}
              {result && (
                <div className="rounded-2xl border border-border bg-surface-secondary p-4">
                  {hasSaving ? (
                    <>
                      <p className="flex items-center gap-2 text-sm font-semibold">
                        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary text-primary-foreground">
                          <Check size={12} strokeWidth={3} />
                        </span>
                        {Math.round(saving * 100)}% smaller
                      </p>

                      <div className="mt-4 space-y-3 text-xs">
                        <div>
                          <div className="mb-1 flex justify-between text-muted">
                            <span>Original</span>
                            <span className="font-medium text-foreground">
                              {formatSize(result.originalSize)}
                            </span>
                          </div>
                          <div className="h-2.5 rounded-full bg-border" />
                        </div>

                        <div>
                          <div className="mb-1 flex justify-between text-muted">
                            <span>Compressed</span>
                            <span className="font-medium text-foreground">
                              {formatSize(result.blob.size)}
                            </span>
                          </div>
                          <div className="h-2.5 rounded-full bg-border">
                            <div
                              className="h-full rounded-full bg-primary"
                              style={{
                                width: `${Math.max(
                                  2,
                                  (result.blob.size / result.originalSize) * 100
                                )}%`,
                              }}
                            />
                          </div>
                        </div>
                      </div>

                      <p className="mt-3 text-xs text-muted">
                        {result.flattened
                          ? "Pages were converted to images, so the text is no longer selectable."
                          : `Text kept as it was. ${plural(result.imagesShrunk, "picture")} made smaller.`}
                      </p>
                    </>
                  ) : (
                    <div className="space-y-3">
                      <p className="flex items-start gap-2 text-sm">
                        <Info size={17} className="mt-0.5 shrink-0 text-primary" />
                        <span>
                          <span className="font-semibold">Nothing more to squeeze out. </span>
                          <span className="text-muted">{noGainMessage}</span>
                        </span>
                      </p>

                      {!result.flattened && (
                        <div className="flex flex-col gap-2 sm:flex-row">
                          {level !== "extreme" && (
                            <button
                              type="button"
                              onClick={() => setLevel(level === "recommended" ? "strong" : "extreme")}
                              className="rounded-full border border-border bg-surface px-4 py-2.5 text-xs font-semibold transition-colors hover:bg-surface-hover"
                            >
                              Try a stronger level
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setFlatten(true)}
                            className="rounded-full border border-border bg-surface px-4 py-2.5 text-xs font-semibold transition-colors hover:bg-surface-hover"
                          >
                            Convert pages to images
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {!isPhone && <div>{actions}</div>}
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

      {pdfFile &&
        isPhone &&
        createPortal(
          <div className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 shadow-[0_-8px_24px_rgba(0,0,0,0.08)] backdrop-blur">
            {actions}
          </div>,
          document.body
        )}

      {isPreviewOpen && result && hasSaving && (
        <PdfPreview
          pdfBlob={result.blob}
          onClose={() => setIsPreviewOpen(false)}
          onDownload={handleDownload}
        />
      )}
    </>
  );
}