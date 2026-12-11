"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { PDFDocument } from "pdf-lib";
import {
  Check,
  Download,
  Eye,
  Info,
  LoaderCircle,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import type { PDFDocumentProxy } from "pdfjs-dist";

import SiteHeader from "@/components/site-header";
import FileDropzone from "@/components/upload/file-dropzone";
import ToolWorkspace from "@/components/workspace/tool-workspace";
import PdfPreview from "@/components/workspace/pdf-preview";
import AdSlot from "@/components/ads/ad-slot";


/* ------------------------------------------------------------------ */
/* Changing the PDF                                                     */
/* ------------------------------------------------------------------ */

/**
 * Removes pages from a PDF. `pagesToDelete` holds 1-based page numbers.
 * The pages are removed inside the original document, so the title, author and
 * other document details are kept.
 */
export async function deletePdfPages(
  input: ArrayBuffer | Uint8Array,
  pagesToDelete: number[]
): Promise<Uint8Array> {
  const pdf = await PDFDocument.load(input, { updateMetadata: false });
  const count = pdf.getPageCount();
  const unique = Array.from(new Set(pagesToDelete));

  if (
    unique.length === 0 ||
    unique.length >= count ||
    unique.some((n) => !Number.isInteger(n) || n < 1 || n > count)
  ) {
    throw new Error("Invalid page selection");
  }

  // Remove from the end so earlier page numbers stay valid.
  for (const number of unique.sort((a, b) => b - a)) {
    pdf.removePage(number - 1);
  }

  return pdf.save();
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const isPdf = (file: File) =>
  file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");

const formatSize = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${(bytes / 1024).toFixed(1)} KB`
    : `${(bytes / (1024 * 1024)).toFixed(2)} MB`;

const plural = (count: number, word: string) =>
  `${count} ${count === 1 ? word : `${word}s`}`;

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

interface ParsedPages {
  pages: number[]; // zero-based, sorted
  error: string | null;
  empty: boolean;
}

function parsePages(text: string, pageCount: number): ParsedPages {
  const cleaned = text
    .replace(/[–—]/g, "-")
    .replace(/\s*-\s*/g, "-")
    .trim();

  if (!cleaned) return { pages: [], error: null, empty: true };

  const pages = new Set<number>();
  let error: string | null = null;
  const noun = pageCount === 1 ? "page" : "pages";

  for (const token of cleaned.split(/[,;\s]+/).filter(Boolean)) {
    const range = token.match(/^(\d+)-(\d+)$/);
    const single = token.match(/^\d+$/);

    if (range) {
      const start = Number(range[1]);
      const end = Number(range[2]);

      if (start > end) {
        error ??= `"${token}" is backwards. Write it as ${end}-${start}.`;
        continue;
      }
      if (start < 1 || end > pageCount) {
        const bad = start < 1 ? start : end;
        error ??= `Page ${bad} doesn't exist. This PDF has ${pageCount} ${noun}.`;
        continue;
      }
      for (let p = start; p <= end; p++) pages.add(p - 1);
    } else if (single) {
      const page = Number(token);
      if (page < 1 || page > pageCount) {
        error ??= `Page ${page} doesn't exist. This PDF has ${pageCount} ${noun}.`;
        continue;
      }
      pages.add(page - 1);
    } else {
      error ??= `"${token}" isn't a page number or range.`;
    }
  }

  return {
    pages: Array.from(pages).sort((a, b) => a - b),
    error,
    empty: false,
  };
}

/** [0,1,2,4,6,7] -> "1-3, 5, 7-8" */
function formatPages(pages: number[]): string {
  const sorted = [...new Set(pages)].sort((a, b) => a - b);
  const parts: string[] = [];

  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++;
    parts.push(j > i ? `${sorted[i] + 1}-${sorted[j] + 1}` : `${sorted[i] + 1}`);
    i = j + 1;
  }

  return parts.join(", ");
}

/* ------------------------------------------------------------------ */
/* One page card                                                       */
/* ------------------------------------------------------------------ */

function PageCard({
  index,
  marked,
  onToggle,
  getThumb,
  disabled,
}: {
  index: number; // zero-based
  marked: boolean;
  onToggle: (index: number) => void;
  getThumb: (index: number) => Promise<string>;
  disabled: boolean;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const [src, setSrc] = useState<string | null>(null);

  // Only draw the thumbnail once its card scrolls into view.
  useEffect(() => {
    const el = ref.current;
    if (!el || src) return;

    let cancelled = false;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries[0]?.isIntersecting) return;
        observer.disconnect();
        getThumb(index)
          .then((url) => {
            if (!cancelled) setSrc(url);
          })
          .catch(() => {});
      },
      { rootMargin: "200px" }
    );

    observer.observe(el);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [getThumb, index, src]);

  return (
    <button
      ref={ref}
      type="button"
      disabled={disabled}
      onClick={() => onToggle(index)}
      aria-pressed={marked}
      aria-label={`${marked ? "Keep" : "Delete"} page ${index + 1}`}
      className={`group relative flex w-full touch-manipulation flex-col gap-2 rounded-2xl border p-2.5 text-left transition sm:p-3 ${
        marked
          ? "border-red-500 bg-red-500/5 ring-2 ring-red-500/20"
          : "border-border bg-surface hover:border-primary"
      } disabled:cursor-not-allowed`}
    >
      <div className="flex items-center justify-between">
        <span
          className={`text-xs font-semibold ${
            marked ? "text-red-600" : "text-muted"
          }`}
        >
          Page {index + 1}
        </span>

        <span
          className={`flex h-5 w-5 items-center justify-center rounded-full border ${
            marked
              ? "border-red-500 bg-red-500 text-white"
              : "border-border bg-background text-transparent"
          }`}
        >
          {marked && <Check size={13} strokeWidth={3} />}
        </span>
      </div>

      <div
        className={`relative aspect-[3/4] w-full overflow-hidden rounded-lg border bg-white ${
          marked ? "border-red-300" : "border-border"
        }`}
      >
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={src}
            alt={`Page ${index + 1}`}
            draggable={false}
            className={`h-full w-full select-none object-contain transition ${
              marked ? "opacity-40 grayscale" : ""
            }`}
          />
        ) : (
          <div className="h-full w-full animate-pulse bg-border/40" />
        )}

        {marked && (
          <span className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-red-500/10 text-red-600">
            <Trash2 size={26} />
            <span className="text-xs font-semibold">Will be deleted</span>
          </span>
        )}
      </div>
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export default function DeletePDFPagesPage() {
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [selectedText, setSelectedText] = useState("");

  const [isLoading, setIsLoading] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [resultBlob, setResultBlob] = useState<Blob | null>(null);
  const [resultRemoved, setResultRemoved] = useState(0);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);

  const isPhone = useMediaQuery("(max-width: 639px)");

  const loadCounter = useRef(0);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pdfDoc = useRef<PDFDocumentProxy | null>(null);
  const thumbCache = useRef(new Map<number, string>());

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

  // Free the PDF held for thumbnails when the page closes.
  useEffect(() => {
    return () => {
      const doc = pdfDoc.current;
      pdfDoc.current = null;
      doc?.loadingTask.destroy();
    };
  }, []);

  // Keep the end of the page clear of the fixed action bar on phones.
  useEffect(() => {
    if (!isPhone || !pdfFile) return;

    const previous = document.body.style.paddingBottom;
    document.body.style.paddingBottom = "160px";
    return () => {
      document.body.style.paddingBottom = previous;
    };
  }, [isPhone, pdfFile]);

  /* ---------- selection ---------- */

  const parsed = useMemo(
    () => parsePages(selectedText, pageCount),
    [selectedText, pageCount]
  );
  const markedSet = useMemo(() => new Set(parsed.pages), [parsed.pages]);

  const markedCount = parsed.pages.length;
  const remaining = pageCount - markedCount;
  const deletesAll = pageCount > 0 && markedCount >= pageCount;

  const allPages = useMemo(
    () => Array.from({ length: pageCount }, (_, i) => i),
    [pageCount]
  );

  const changeSelection = useCallback((text: string) => {
    setSelectedText(text);
    setResultBlob(null);
    setIsPreviewOpen(false);
    setError("");
  }, []);

  const setSelection = (pages: number[]) => changeSelection(formatPages(pages));

  const togglePage = (index: number) => {
    const current = new Set(parsed.pages);
    if (current.has(index)) current.delete(index);
    else current.add(index);
    setSelection(Array.from(current));
  };

  const chips = [
    { label: "Odd pages", pages: allPages.filter((i) => i % 2 === 0) },
    { label: "Even pages", pages: allPages.filter((i) => i % 2 === 1) },
    { label: "First page", pages: allPages.slice(0, 1) },
    { label: "Last page", pages: allPages.slice(-1) },
    {
      label: "Invert",
      pages: allPages.filter((i) => !markedSet.has(i)),
    },
    { label: "Clear", pages: [] as number[] },
  ];

  /* ---------- thumbnails ---------- */

  const getThumb = useCallback(async (index: number) => {
    const cached = thumbCache.current.get(index);
    if (cached) return cached;

    const doc = pdfDoc.current;
    if (!doc) throw new Error("No document");

    const page = await doc.getPage(index + 1);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: 260 / base.width });

    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("No canvas");

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // `canvas` is required by pdfjs 5+, `canvasContext` by older versions.
    const params = {
      canvas,
      canvasContext: ctx,
      viewport,
    } as unknown as Parameters<typeof page.render>[0];
    await page.render(params).promise;
    page.cleanup();

    const url = canvas.toDataURL("image/jpeg", 0.75);
    thumbCache.current.set(index, url);
    return url;
  }, []);

  /* ---------- actions ---------- */

  const resetFile = () => {
    loadCounter.current += 1;
    const doc = pdfDoc.current;
    pdfDoc.current = null;
    doc?.loadingTask.destroy();
    thumbCache.current.clear();

    setPdfFile(null);
    setPageCount(0);
    setSelectedText("");
    setResultBlob(null);
    setIsPreviewOpen(false);
    setError("");
  };

  const handleFileSelected = async (files: FileList) => {
    const file = Array.from(files).find(isPdf);

    if (!file) {
      showNotice("Please select a PDF file.");
      return;
    }

    const id = ++loadCounter.current;
    setIsLoading(true);
    setError("");

    try {
      const pdfjs = await import("pdfjs-dist");
      pdfjs.GlobalWorkerOptions.workerSrc = new URL(
        "pdfjs-dist/build/pdf.worker.min.mjs",
        import.meta.url
      ).toString();

      const data = new Uint8Array(await file.arrayBuffer());
      const task = pdfjs.getDocument({ data });

      let doc: PDFDocumentProxy;
      try {
        doc = await task.promise;
      } catch (err) {
        task.destroy();
        throw err;
      }

      if (loadCounter.current !== id) {
        task.destroy();
        return;
      }

      const previous = pdfDoc.current;
      pdfDoc.current = doc;
      previous?.loadingTask.destroy();
      thumbCache.current.clear();

      setPdfFile(file);
      setPageCount(doc.numPages);
      setSelectedText("");
      setResultBlob(null);
      setIsPreviewOpen(false);
    } catch (err) {
      if (loadCounter.current !== id) return;
      const name = err instanceof Error ? err.name : "";
      showNotice(
        name === "PasswordException"
          ? "This PDF is password-protected. Remove the password first."
          : "This file can't be read. It may be damaged."
      );
    } finally {
      if (loadCounter.current === id) setIsLoading(false);
    }
  };

  const blocker = isProcessing
    ? ""
    : pageCount === 1
    ? "This PDF has only one page, so there is nothing to delete."
    : parsed.error
    ? ""
    : markedCount === 0
    ? "Select the pages you want to delete."
    : deletesAll
    ? "Keep at least one page. Deselect a page to continue."
    : "";

  const canDelete =
    Boolean(pdfFile) &&
    !isProcessing &&
    !parsed.error &&
    markedCount > 0 &&
    !deletesAll;

  const handleDeletePages = async () => {
    if (!pdfFile || !canDelete) return;

    setIsProcessing(true);
    setError("");
    setResultBlob(null);

    try {
      const bytes = await deletePdfPages(
        await pdfFile.arrayBuffer(),
        parsed.pages.map((i) => i + 1)
      );

      const buffer = new ArrayBuffer(bytes.byteLength);
      new Uint8Array(buffer).set(bytes);

      setResultRemoved(markedCount);
      setResultBlob(new Blob([buffer], { type: "application/pdf" }));
    } catch (err) {
      console.error("Delete pages failed:", err);
      setError("Couldn't delete the pages. Please try another file.");
    } finally {
      setIsProcessing(false);
    }
  };

  const handleDownload = () => {
    if (!resultBlob) return;

    const baseName = pdfFile?.name.replace(/\.pdf$/i, "") || "document";

    const downloadUrl = URL.createObjectURL(resultBlob);
    const link = document.createElement("a");

    link.href = downloadUrl;
    link.download = `${baseName}-edited.pdf`;

    document.body.appendChild(link);
    link.click();
    link.remove();

    setTimeout(() => URL.revokeObjectURL(downloadUrl), 1500);
  };

  /* ---------- shared UI ---------- */

  const actions = (
    <div className="space-y-2">
      {error && (
        <p role="alert" className="text-center text-sm text-red-500">
          {error}
        </p>
      )}

      {resultBlob ? (
        <>
          <p className="flex items-center justify-center gap-1.5 text-center text-xs text-muted">
            <Check size={13} className="shrink-0 text-primary" />
            Deleted {plural(resultRemoved, "page")} ·{" "}
            {plural(pageCount - resultRemoved, "page")} left ·{" "}
            {formatSize(resultBlob.size)}
          </p>

          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setIsPreviewOpen(true)}
              className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full border border-border bg-surface px-4 py-3 text-sm font-semibold transition-colors hover:bg-surface-secondary"
            >
              <Eye size={17} />
              Preview PDF
            </button>

            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover"
            >
              <Download size={17} />
              Download PDF
            </button>
          </div>

          <button
            type="button"
            onClick={resetFile}
            className="min-h-10 w-full text-sm font-medium text-muted transition-colors hover:text-foreground"
          >
            Delete pages from another PDF
          </button>
        </>
      ) : (
        <>
          {markedCount > 0 && !deletesAll && !parsed.error && !isProcessing && (
            <p className="text-center text-xs text-muted" aria-live="polite">
              {plural(markedCount, "page")} will be deleted ·{" "}
              {plural(remaining, "page")} will remain
            </p>
          )}

          {blocker && (
            <p className="text-center text-xs text-muted" aria-live="polite">
              {blocker}
            </p>
          )}

          <button
            type="button"
            onClick={handleDeletePages}
            disabled={!canDelete}
            className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-primary px-6 py-3.5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-40"
          >
            {isProcessing ? (
              <LoaderCircle size={18} className="animate-spin" />
            ) : (
              <Trash2 size={18} />
            )}
            {isProcessing
              ? "Deleting pages..."
              : markedCount > 0 && !parsed.error
              ? `Delete ${plural(markedCount, "page")}`
              : "Delete pages"}
          </button>
        </>
      )}
    </div>
  );

  /* ---------- render ---------- */

  return (
    <>
      <SiteHeader />

      <ToolWorkspace
        category="Organize PDF"
        title="Delete PDF pages"
        description="Select the pages you don't need and remove them from your PDF. Preview and download your updated document."
        hasFiles={Boolean(pdfFile)}
        uploadPanel={
          <FileDropzone
            accept=".pdf,application/pdf"
            multiple={false}
            title="Drop your PDF here"
            description={
              isLoading
                ? "Reading your PDF..."
                : "Select a PDF to view and delete unwanted pages."
            }
            buttonLabel="Choose PDF file"
            helperText="Your file stays on your device."
            onFilesSelected={handleFileSelected}
          />
        }
        filesPanel={
          pdfFile && (
            <section className="flex h-full min-h-0 flex-1 flex-col overflow-hidden rounded-3xl border border-border bg-surface p-4 sm:p-6">
              {/* Header */}
              <div className="mb-4 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="font-semibold">Select pages to delete</h2>
                  <p className="mt-1 line-clamp-2 break-all text-xs text-muted">
                    {pdfFile.name}
                  </p>
                  <p className="mt-0.5 text-xs text-muted" aria-live="polite">
                    {plural(pageCount, "page")} · {formatSize(pdfFile.size)} ·{" "}
                    {markedCount} selected
                  </p>
                </div>

                <button
                  type="button"
                  onClick={resetFile}
                  disabled={isProcessing}
                  className="inline-flex min-h-10 shrink-0 items-center gap-1 rounded-lg px-2 text-xs font-medium text-muted transition-colors hover:text-foreground disabled:opacity-50"
                >
                  <X size={15} />
                  Clear
                </button>
              </div>

              {/* Quick select and range box */}
              {pageCount > 1 && (
                <div className="mb-4 space-y-2.5">
                  <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0">
                    {chips.map((chip) => (
                      <button
                        key={chip.label}
                        type="button"
                        onClick={() => setSelection(chip.pages)}
                        disabled={isProcessing}
                        className="min-h-10 shrink-0 touch-manipulation whitespace-nowrap rounded-full border border-border bg-surface px-3.5 py-2 text-xs font-medium transition hover:border-primary hover:bg-primary/10 disabled:opacity-50 sm:min-h-0 sm:py-1.5"
                      >
                        {chip.label}
                      </button>
                    ))}
                  </div>

                  <input
                    type="text"
                    aria-label="Pages to delete"
                    value={selectedText}
                    onChange={(event) => changeSelection(event.target.value)}
                    disabled={isProcessing}
                    placeholder={`Or type pages, e.g. 1, 3, 5-8 (this PDF has ${pageCount})`}
                    className={`w-full rounded-xl border bg-surface px-4 py-3 text-base text-foreground outline-none transition sm:py-2.5 sm:text-sm ${
                      parsed.error
                        ? "border-red-500/60 focus:border-red-500"
                        : "border-border focus:border-primary"
                    }`}
                  />

                  {parsed.error && (
                    <p role="alert" className="text-xs text-red-600">
                      {parsed.error}
                    </p>
                  )}
                </div>
              )}

              {/* Pages */}
              <div className="grid min-h-0 flex-1 grid-cols-2 content-start gap-3 overflow-y-auto overscroll-contain pb-2 pr-1 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
                {allPages.map((index) => (
                  <PageCard
                    key={index}
                    index={index}
                    marked={markedSet.has(index)}
                    onToggle={togglePage}
                    getThumb={getThumb}
                    disabled={isProcessing}
                  />
                ))}
              </div>

              {/* Desktop actions */}
              {!isPhone && <div className="mt-4 shrink-0">{actions}</div>}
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

      {isPreviewOpen && resultBlob && (
        <PdfPreview
          pdfBlob={resultBlob}
          onClose={() => setIsPreviewOpen(false)}
          onDownload={handleDownload}
        />
      )}
    </>
  );
}