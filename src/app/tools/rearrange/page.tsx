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
  DndContext,
  closestCenter,
  MouseSensor,
  TouchSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import type { DragEndEvent } from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  rectSortingStrategy,
  arrayMove,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Download,
  Eye,
  GripVertical,
  Info,
  LoaderCircle,
  Rows3,
  RotateCcw,
  ShieldCheck,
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
 * Builds a copy of the PDF with its pages in a new order.
 * `order` lists the original page numbers (1-based) in the order they should appear.
 *
 * The pages are moved inside the same document instead of being copied into a
 * new one, so the title, author and other document details are kept.
 */
async function reorderPdf(
  input: ArrayBuffer | Uint8Array,
  order: number[]
): Promise<Uint8Array> {
  const pdf = await PDFDocument.load(input, { updateMetadata: false });
  const count = pdf.getPageCount();

  if (
    order.length !== count ||
    new Set(order).size !== count ||
    order.some((n) => !Number.isInteger(n) || n < 1 || n > count)
  ) {
    throw new Error("Invalid page order");
  }

  const pages = pdf.getPages();

  for (let i = count - 1; i >= 0; i--) pdf.removePage(i);
  for (const number of order) pdf.addPage(pages[number - 1]);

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

/* ------------------------------------------------------------------ */
/* One page card                                                       */
/* ------------------------------------------------------------------ */

function PageCard({
  pageNumber,
  position,
  total,
  getThumb,
  onMove,
  disabled,
}: {
  pageNumber: number; // the page's number in the original PDF
  position: number; // where it sits now (1-based)
  total: number;
  getThumb: (pageNumber: number) => Promise<string>;
  onMove: (from: number, to: number) => void;
  disabled: boolean;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: pageNumber, disabled });

  const thumbRef = useRef<HTMLDivElement | null>(null);
  const [src, setSrc] = useState<string | null>(null);

  // Only draw the thumbnail once its card scrolls into view.
  useEffect(() => {
    const el = thumbRef.current;
    if (!el || src) return;

    let cancelled = false;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries[0]?.isIntersecting) return;
        observer.disconnect();
        getThumb(pageNumber)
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
  }, [getThumb, pageNumber, src]);

  const moved = position !== pageNumber;

  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        zIndex: isDragging ? 20 : undefined,
      }}
      className={`relative flex flex-col gap-2 rounded-2xl border bg-surface p-2.5 sm:p-3 ${
        isDragging
          ? "border-primary opacity-80 shadow-xl"
          : moved
          ? "border-primary/60"
          : "border-border"
      }`}
    >
      <div className="flex items-center justify-between gap-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            className={`flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-xs font-semibold tabular-nums ${
              moved
                ? "bg-primary text-primary-foreground"
                : "bg-surface-secondary text-foreground"
            }`}
            aria-label={`Now page ${position}`}
          >
            {position}
          </span>
          {moved && (
            <span className="truncate text-[11px] text-muted">
              was {pageNumber}
            </span>
          )}
        </div>

        <button
          type="button"
          {...attributes}
          {...listeners}
          aria-label={`Drag page ${pageNumber}. Currently position ${position}`}
          className="flex h-9 w-9 shrink-0 cursor-grab touch-none items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-secondary hover:text-foreground active:cursor-grabbing"
        >
          <GripVertical size={18} />
        </button>
      </div>

      {/* The picture can be dragged too, so a whole card works as a handle. */}
      <div
        ref={thumbRef}
        {...listeners}
        className="relative aspect-[3/4] w-full cursor-grab overflow-hidden rounded-lg border border-border bg-white active:cursor-grabbing"
      >
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={src}
            alt={`Page ${pageNumber}`}
            draggable={false}
            className="h-full w-full select-none object-contain"
          />
        ) : (
          <div className="h-full w-full animate-pulse bg-border/40" />
        )}
      </div>

      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          onClick={() => onMove(position - 1, position - 2)}
          disabled={position === 1 || disabled}
          aria-label={`Move page ${pageNumber} earlier`}
          className="flex min-h-10 touch-manipulation items-center justify-center rounded-lg border border-border text-muted transition-colors hover:bg-surface-secondary hover:text-foreground disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent"
        >
          <ArrowLeft size={16} />
        </button>
        <button
          type="button"
          onClick={() => onMove(position - 1, position)}
          disabled={position === total || disabled}
          aria-label={`Move page ${pageNumber} later`}
          className="flex min-h-10 touch-manipulation items-center justify-center rounded-lg border border-border text-muted transition-colors hover:bg-surface-secondary hover:text-foreground disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent"
        >
          <ArrowRight size={16} />
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export default function RearrangePDFPage() {
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [pageCount, setPageCount] = useState(0);
  // The original page numbers, in their current order.
  const [order, setOrder] = useState<number[]>([]);

  const [isLoading, setIsLoading] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [resultBlob, setResultBlob] = useState<Blob | null>(null);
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
    document.body.style.paddingBottom = "150px";
    return () => {
      document.body.style.paddingBottom = previous;
    };
  }, [isPhone, pdfFile]);

  /* ---------- drag, touch and keyboard ---------- */

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // A short press starts a drag on touch screens, so scrolling still works.
    useSensor(TouchSensor, {
      activationConstraint: { delay: 220, tolerance: 8 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  const changeOrder = useCallback((next: number[]) => {
    setOrder(next);
    setResultBlob(null);
    setIsPreviewOpen(false);
    setError("");
  }, []);

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const from = order.indexOf(Number(active.id));
    const to = order.indexOf(Number(over.id));
    if (from < 0 || to < 0) return;

    changeOrder(arrayMove(order, from, to));
  };

  const movePage = useCallback(
    (from: number, to: number) => {
      if (to < 0 || to >= order.length || from === to) return;
      changeOrder(arrayMove(order, from, to));
    },
    [order, changeOrder]
  );

  const originalOrder = useMemo(
    () => Array.from({ length: pageCount }, (_, i) => i + 1),
    [pageCount]
  );
  const movedCount = order.filter((n, i) => n !== i + 1).length;
  const isChanged = movedCount > 0;

  /* ---------- thumbnails ---------- */

  const getThumb = useCallback(async (pageNumber: number) => {
    const cached = thumbCache.current.get(pageNumber);
    if (cached) return cached;

    const doc = pdfDoc.current;
    if (!doc) throw new Error("No document");

    const page = await doc.getPage(pageNumber);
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
    thumbCache.current.set(pageNumber, url);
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
    setOrder([]);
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
      setOrder(Array.from({ length: doc.numPages }, (_, i) => i + 1));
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

  const handleRearrange = async () => {
    if (!pdfFile || !isChanged || isProcessing) return;

    setIsProcessing(true);
    setError("");
    setResultBlob(null);

    try {
      const bytes = await reorderPdf(await pdfFile.arrayBuffer(), order);

      const buffer = new ArrayBuffer(bytes.byteLength);
      new Uint8Array(buffer).set(bytes);

      setResultBlob(new Blob([buffer], { type: "application/pdf" }));
    } catch (err) {
      console.error("Rearrange failed:", err);
      setError("Couldn't save the new page order. Please try another file.");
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
    link.download = `${baseName}-rearranged.pdf`;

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
            {plural(pageCount, "page")} in the new order ·{" "}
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
            Rearrange another PDF
          </button>
        </>
      ) : (
        <>
          {pageCount === 1 ? (
            <p role="status" className="text-center text-sm text-muted">
              This PDF has only one page, so there is nothing to rearrange.
              Choose a PDF with two or more pages.
            </p>
          ) : (
            !isChanged &&
            !isProcessing && (
              <p className="text-center text-xs text-muted">
                Drag pages, or use the arrows, to change their order.
              </p>
            )
          )}

          <button
            type="button"
            onClick={handleRearrange}
            disabled={!isChanged || isProcessing}
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-primary px-6 py-3.5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-40"
          >
            {isProcessing && <LoaderCircle size={18} className="animate-spin" />}
            {isProcessing ? "Saving PDF..." : "Save new page order"}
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
        title="Rearrange PDF pages"
        description="Reorder your PDF pages easily. Drag and drop pages into your preferred order, then download the updated document."
        hasFiles={Boolean(pdfFile)}
        uploadPanel={
          <FileDropzone
            accept=".pdf,application/pdf"
            multiple={false}
            title="Drop your PDF here"
            description={
              isLoading
                ? "Reading your PDF..."
                : "Select a PDF to view and rearrange its pages."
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
                  <h2 className="font-semibold">Rearrange pages</h2>
                  <p className="mt-1 line-clamp-2 break-all text-xs text-muted">
                    {pdfFile.name}
                  </p>
                  <p className="mt-0.5 text-xs text-muted" aria-live="polite">
                    {plural(pageCount, "page")} · {formatSize(pdfFile.size)} ·{" "}
                    {isChanged
                      ? `${plural(movedCount, "page")} moved`
                      : "Drag to reorder"}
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

              {/* Quick tools */}
              {pageCount > 1 && (
                <div className="mb-4 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => changeOrder([...order].reverse())}
                    disabled={isProcessing}
                    className="inline-flex min-h-10 touch-manipulation items-center gap-1.5 rounded-full border border-border bg-surface px-3.5 py-2 text-xs font-medium transition hover:border-primary hover:bg-primary/10 disabled:opacity-50"
                  >
                    <Rows3 size={14} />
                    Reverse order
                  </button>

                  <button
                    type="button"
                    onClick={() => changeOrder(originalOrder)}
                    disabled={!isChanged || isProcessing}
                    className="inline-flex min-h-10 touch-manipulation items-center gap-1.5 rounded-full border border-border bg-surface px-3.5 py-2 text-xs font-medium transition hover:border-primary hover:bg-primary/10 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-border disabled:hover:bg-surface"
                  >
                    <RotateCcw size={14} />
                    Reset order
                  </button>
                </div>
              )}

              {/* Pages */}
              <div className="grid min-h-0 flex-1 grid-cols-2 content-start gap-3 overflow-y-auto overscroll-contain pr-1 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
                <DndContext
                  sensors={sensors}
                  collisionDetection={closestCenter}
                  onDragEnd={handleDragEnd}
                >
                  <SortableContext items={order} strategy={rectSortingStrategy}>
                    {order.map((pageNumber, index) => (
                      <PageCard
                        key={pageNumber}
                        pageNumber={pageNumber}
                        position={index + 1}
                        total={order.length}
                        getThumb={getThumb}
                        onMove={movePage}
                        disabled={isProcessing}
                      />
                    ))}
                  </SortableContext>
                </DndContext>
              </div>

              {/* Desktop actions */}
              {!isPhone && <div className="mt-5 shrink-0">{actions}</div>}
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