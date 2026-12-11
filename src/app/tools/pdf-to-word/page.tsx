"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import {
  FileText,
  X,
  ShieldCheck,
  Download,
  LoaderCircle,
  Check,
  Info,
} from "lucide-react";

import SiteHeader from "@/components/site-header";
import FileDropzone from "@/components/upload/file-dropzone";
import ToolWorkspace from "@/components/workspace/tool-workspace";
import AdSlot from "@/components/ads/ad-slot";

import type { PdfToWordResult } from "@/lib/pdf-to-word";

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

interface PdfFile {
  id: string;
  file: File;
  pages: number;
  thumbnail: string | null;
}

interface Progress {
  page: number;
  total: number;
}

const LONG_DOCUMENT_PAGES = 40;

const makeId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

const isPdf = (file: File) =>
  file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");

const formatSize = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${(bytes / 1024).toFixed(1)} KB`
    : `${(bytes / (1024 * 1024)).toFixed(2)} MB`;

const pageLabel = (count: number) => `${count} ${count === 1 ? "page" : "pages"}`;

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

async function loadPdfjs() {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    "pdfjs-dist/build/pdf.worker.min.mjs",
    import.meta.url
  ).toString();
  return pdfjs;
}

/** Reads the page count and a first-page picture. Throws for locked or damaged files. */
async function inspectPdf(file: File) {
  const pdfjs = await loadPdfjs();
  const data = new Uint8Array(await file.arrayBuffer());
  const task = pdfjs.getDocument({ data });

  try {
    const pdf = await task.promise;
    let thumbnail: string | null = null;

    try {
      const page = await pdf.getPage(1);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: 160 / base.width });

      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const context = canvas.getContext("2d");

      if (context) {
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        // `canvas` is required by pdfjs 5+, `canvasContext` by older versions.
        await page.render({
          canvas,
          canvasContext: context,
          viewport,
        } as unknown as Parameters<typeof page.render>[0]).promise;
        thumbnail = canvas.toDataURL("image/jpeg", 0.8);
      }
    } catch {
      thumbnail = null; // the picture is only decoration
    }

    return { pages: pdf.numPages, thumbnail };
  } finally {
    void task.destroy();
  }
}

function isPasswordError(err: unknown): boolean {
  const name = err instanceof Error ? err.name : "";
  const message = err instanceof Error ? err.message : "";
  return /PasswordException/i.test(name) || /password/i.test(message);
}

function isCancelled(err: unknown): boolean {
  return err instanceof Error && err.name === "AbortError";
}

function conversionErrorMessage(err: unknown): string {
  if (err instanceof Error && err.name === "NoTextError") return err.message;
  if (isPasswordError(err)) {
    return "This PDF is password-protected. Remove the password first, then try again.";
  }
  if (err instanceof Error && /InvalidPDF|Missing PDF|Invalid/i.test(err.name + err.message)) {
    return "This file can't be read. It may be damaged.";
  }
  return "Something went wrong while converting your PDF. Please try again.";
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export default function PdfToWordPage() {
  const [pdfFile, setPdfFile] = useState<PdfFile | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [result, setResult] = useState<PdfToWordResult | null>(null);

  const currentId = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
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
      abortRef.current?.abort();
    };
  }, []);

  // Keep the end of the page clear of the fixed action bar on phones.
  useEffect(() => {
    if (!isPhone || !pdfFile) return;

    const previous = document.body.style.paddingBottom;
    document.body.style.paddingBottom = "170px";
    return () => {
      document.body.style.paddingBottom = previous;
    };
  }, [isPhone, pdfFile]);

  /* ---------- actions ---------- */

  const addFile = async (selectedFiles: FileList) => {
    const files = Array.from(selectedFiles);
    const file = files.find(isPdf);

    if (!file) {
      showNotice("Please select a PDF file.");
      return;
    }

    const id = makeId();
    currentId.current = id;

    try {
      const info = await inspectPdf(file);
      if (currentId.current !== id) return;

      setPdfFile({ id, file, ...info });
      setResult(null);
      setError("");

      // Start loading the converter now, so Convert has less left to do.
      void import("@/lib/pdf-to-word");
    } catch (err) {
      if (currentId.current === id) currentId.current = null;
      showNotice(
        isPasswordError(err)
          ? "This PDF is password-protected. Remove the password first, then try again."
          : "This file can't be read. It may be damaged."
      );
    }
  };

  const removeFile = () => {
    abortRef.current?.abort();
    currentId.current = null;
    setPdfFile(null);
    setResult(null);
    setError("");
    setProgress(null);
    setIsProcessing(false);
  };

  const handleConvert = async () => {
    if (!pdfFile || isProcessing) return;

    const id = pdfFile.id;
    const controller = new AbortController();
    abortRef.current = controller;

    setIsProcessing(true);
    setError("");
    setResult(null);
    setProgress({ page: 0, total: pdfFile.pages });

    try {
      const { convertPdfToWord } = await import("@/lib/pdf-to-word");
      const converted = await convertPdfToWord(pdfFile.file, {
        signal: controller.signal,
        onProgress: (page, total) => {
          if (!controller.signal.aborted) setProgress({ page, total });
        },
      });

      if (currentId.current === id && !controller.signal.aborted) {
        setResult(converted);
      }
    } catch (err) {
      if (!isCancelled(err)) {
        console.error("PDF to Word conversion failed:", err);
        if (currentId.current === id) setError(conversionErrorMessage(err));
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setIsProcessing(false);
      setProgress(null);
    }
  };

  const handleDownload = () => {
    if (!result) return;

    const url = URL.createObjectURL(result.blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = result.fileName;

    document.body.appendChild(link);
    link.click();
    link.remove();

    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  /* ---------- shared UI ---------- */

  const percent =
    progress && progress.total > 0
      ? Math.round((progress.page / progress.total) * 100)
      : 0;

  const actions = (
    <div className="space-y-2">
      {result ? (
        <>
          <button
            type="button"
            onClick={handleDownload}
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover"
          >
            <Download size={17} />
            Download Word file
          </button>

          <button
            type="button"
            onClick={removeFile}
            className="min-h-10 w-full text-sm font-medium text-muted transition-colors hover:text-foreground"
          >
            Convert another PDF
          </button>
        </>
      ) : (
        <>
          <button
            type="button"
            onClick={handleConvert}
            disabled={isProcessing}
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isProcessing ? (
              <LoaderCircle size={18} className="animate-spin" />
            ) : (
              <FileText size={17} />
            )}
            {isProcessing ? "Converting PDF..." : "Convert to Word"}
          </button>

          {isProcessing && (
            <button
              type="button"
              onClick={() => abortRef.current?.abort()}
              className="min-h-10 w-full text-sm font-medium text-muted transition-colors hover:text-red-500"
            >
              Cancel
            </button>
          )}
        </>
      )}
    </div>
  );

  /* ---------- render ---------- */

  return (
    <>
      <SiteHeader />

      <ToolWorkspace
        category="Convert PDF"
        title="PDF to Word"
        description="Convert PDF documents into editable Word files. Everything happens in your browser."
        hasFiles={Boolean(pdfFile)}
        uploadPanel={
          <FileDropzone
            accept=".pdf,application/pdf"
            multiple={false}
            title="Drop your PDF file here"
            description="Select one PDF document to convert into an editable Word file."
            buttonLabel="Choose PDF file"
            helperText="Your file stays on your device."
            onFilesSelected={addFile}
          />
        }
        filesPanel={
          pdfFile && (
            <section className="flex h-full min-h-0 flex-1 flex-col overflow-y-auto rounded-3xl border border-border bg-surface p-4 sm:p-6">
              {/* File information */}
              <div className="flex items-center gap-3">
                <div className="flex h-[72px] w-14 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-background">
                  {pdfFile.thumbnail ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={pdfFile.thumbnail}
                      alt=""
                      className="h-full w-full object-cover object-top"
                    />
                  ) : (
                    <FileText size={20} className="text-muted" />
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <h2 className="line-clamp-2 break-all text-sm font-semibold">
                    {pdfFile.file.name}
                  </h2>
                  <p className="mt-1 text-xs text-muted">
                    {pageLabel(pdfFile.pages)} · {formatSize(pdfFile.file.size)}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={removeFile}
                  aria-label="Remove PDF"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-secondary hover:text-red-500"
                >
                  <X size={18} />
                </button>
              </div>

              {/* Progress */}
              {isProcessing && progress && (
                <div className="mt-5 rounded-xl border border-border bg-background p-4" role="status">
                  <div
                    className="h-1.5 overflow-hidden rounded-full bg-surface-secondary"
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={percent}
                  >
                    <div
                      className="h-full rounded-full bg-primary transition-[width] duration-300"
                      style={{ width: `${Math.max(percent, 4)}%` }}
                    />
                  </div>
                  <p className="mt-3 text-xs text-muted">
                    {progress.page === 0
                      ? "Starting"
                      : `Page ${progress.page} of ${progress.total}`}
                    . Please keep this tab open.
                  </p>
                </div>
              )}

              {/* Hints before converting */}
              {!isProcessing && !result && (
                <div className="mt-5 space-y-3">
                  {pdfFile.pages > LONG_DOCUMENT_PAGES && (
                    <p className="flex items-start gap-2 text-xs leading-relaxed text-muted">
                      <Info size={14} className="mt-0.5 shrink-0" />
                      This is a long document, so converting may take a minute.
                    </p>
                  )}

                  <div className="rounded-xl border border-border bg-surface-secondary p-4">
                    <div className="flex items-center gap-2">
                      <ShieldCheck size={17} className="text-primary" />
                      <h3 className="text-sm font-semibold">
                        Your document stays private
                      </h3>
                    </div>
                    <p className="mt-2 text-xs leading-relaxed text-muted">
                      The conversion runs in your browser. Nothing is uploaded.
                      It works best on PDFs with real text. Scanned pages can't
                      be converted yet.
                    </p>
                  </div>
                </div>
              )}

              {error && (
                <p
                  role="alert"
                  className="mt-4 rounded-xl border border-red-500/20 bg-red-500/5 p-3 text-sm text-red-600"
                >
                  {error}
                </p>
              )}

              {/* Result */}
              {result && (
                <div className="mt-5 rounded-2xl border border-primary/30 bg-primary/5 p-4">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                      <Check size={20} />
                    </div>

                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold">Word file ready!</h3>
                      <p className="text-xs text-muted">
                        {pageLabel(result.pageCount)} · {formatSize(result.blob.size)}
                      </p>
                    </div>
                  </div>

                  <p className="mt-3 line-clamp-2 break-all rounded-lg border border-border bg-background px-3 py-2 text-xs">
                    {result.fileName}
                  </p>

                  <p className="mt-3 text-xs leading-relaxed text-muted">
                    Open it in Word and check the layout, especially tables and
                    columns, before you share it.
                  </p>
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

      {pdfFile &&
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