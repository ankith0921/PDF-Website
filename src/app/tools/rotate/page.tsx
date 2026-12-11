"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { PDFDocument, degrees } from "pdf-lib";
import {
  getDocument,
  GlobalWorkerOptions,
  type PDFDocumentProxy,
} from "pdfjs-dist";
import {
  X,
  ShieldCheck,
  Download,
  Loader2,
  Info,
  Eye,
  RotateCw,
  RotateCcw,
  FileText,
} from "lucide-react";

import SiteHeader from "@/components/site-header";
import FileDropzone from "@/components/upload/file-dropzone";
import ToolWorkspace from "@/components/workspace/tool-workspace";
import AdSlot from "@/components/ads/ad-slot";
import PdfPreview from "@/components/workspace/pdf-preview";

GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url
).toString();

/* ------------------------------------------------------------------ */
/* Types and helpers                                                   */
/* ------------------------------------------------------------------ */

interface PDFFile {
  id: string;
  file: File;
  status: "loading" | "ready" | "error";
  message: string;
}

type Thumb = { url: string; aspect: number };
type GetThumb = (pageNumber: number) => Promise<Thumb>;

const isPdf = (file: File) =>
  file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");

const formatSize = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${(bytes / 1024).toFixed(1)} KB`
    : `${(bytes / (1024 * 1024)).toFixed(2)} MB`;

const plural = (count: number, word: string) =>
  `${count} ${word}${count === 1 ? "" : "s"}`;

const makeId = () =>
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

const baseName = (file: File) =>
  file.name
    .replace(/\.pdf$/i, "")
    .replace(/[\\/:*?"<>|]+/g, "_")
    .trim() || "document";

const isPasswordError = (err: unknown) =>
  typeof err === "object" &&
  err !== null &&
  (err as { name?: string }).name === "PasswordException";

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

function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Size of the picture (as % of its 3:4 frame) so that it fits the frame once
 * it has been turned. The picture is laid out unturned, then rotated by CSS,
 * so for a quarter turn its width and height swap roles.
 */
function fitInFrame(aspect: number, quarterTurn: boolean) {
  const shown = quarterTurn ? 1 / aspect : aspect; // width / height as seen
  const frame = 0.75; // frame width / height
  const tall = 4 / 3; // frame height when its width is 1

  let shownW: number;
  let shownH: number;
  if (shown >= frame) {
    shownW = 1;
    shownH = 1 / shown;
  } else {
    shownH = tall;
    shownW = tall * shown;
  }

  const w = quarterTurn ? shownH : shownW;
  const h = quarterTurn ? shownW : shownH;
  return { width: w * 100, height: (h / tall) * 100 };
}

/* ------------------------------------------------------------------ */
/* Page card                                                           */
/* ------------------------------------------------------------------ */

function PageCard({
  pageNumber,
  rotation,
  onRotate,
  getThumb,
  disabled,
}: {
  pageNumber: number;
  rotation: number;
  onRotate: (pageNumber: number, direction: 1 | -1) => void;
  getThumb: GetThumb;
  disabled: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [thumb, setThumb] = useState<Thumb | null>(null);

  // Only draw the thumbnail once it scrolls into view.
  useEffect(() => {
    const el = ref.current;
    if (!el || thumb) return;

    let cancelled = false;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries[0]?.isIntersecting) return;
        observer.disconnect();
        getThumb(pageNumber)
          .then((result) => {
            if (!cancelled) setThumb(result);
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
  }, [getThumb, pageNumber, thumb]);

  const quarter = rotation === 90 || rotation === 270;
  const fit = thumb ? fitInFrame(thumb.aspect, quarter) : null;

  return (
    <div
      className={`overflow-hidden rounded-xl border bg-background transition-colors ${
        rotation ? "border-primary" : "border-border"
      }`}
    >
      <div
        ref={ref}
        className="relative aspect-[3/4] overflow-hidden bg-surface-secondary"
      >
        {thumb && fit ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={thumb.url}
            alt={`Page ${pageNumber}${rotation ? `, rotated ${rotation} degrees` : ""}`}
            draggable={false}
            className="absolute left-1/2 top-1/2 max-w-none bg-white shadow-sm"
            style={{
              width: `${fit.width}%`,
              height: `${fit.height}%`,
              transform: `translate(-50%, -50%) rotate(${rotation}deg)`,
            }}
          />
        ) : (
          <div className="h-full w-full animate-pulse bg-border/40" />
        )}

        <span className="absolute bottom-1.5 left-1.5 rounded-full bg-black/65 px-2 py-0.5 text-[11px] font-semibold text-white">
          {pageNumber}
        </span>

        {rotation > 0 && (
          <span className="absolute right-1.5 top-1.5 rounded-full bg-primary px-2 py-0.5 text-[11px] font-bold text-primary-foreground shadow-sm">
            {rotation}°
          </span>
        )}
      </div>

      <div className="grid grid-cols-2 border-t border-border">
        <button
          type="button"
          disabled={disabled}
          onClick={() => onRotate(pageNumber, -1)}
          aria-label={`Rotate page ${pageNumber} left`}
          className="flex h-11 touch-manipulation items-center justify-center text-muted transition-colors hover:bg-surface-secondary hover:text-foreground active:bg-surface-secondary"
        >
          <RotateCcw size={18} />
        </button>

        <button
          type="button"
          disabled={disabled}
          onClick={() => onRotate(pageNumber, 1)}
          aria-label={`Rotate page ${pageNumber} right`}
          className="flex h-11 touch-manipulation items-center justify-center border-l border-border text-muted transition-colors hover:bg-surface-secondary hover:text-foreground active:bg-surface-secondary"
        >
          <RotateCw size={18} />
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* PDF work                                                            */
/* ------------------------------------------------------------------ */

async function rotatePdf(file: File, rotations: number[]): Promise<Blob> {
  const bytes = await file.arrayBuffer();
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
  const pages = pdf.getPages();

  rotations.forEach((turn, index) => {
    const page = pages[index];
    if (!page || turn === 0) return;
    const current = page.getRotation().angle;
    page.setRotation(degrees((((current + turn) % 360) + 360) % 360));
  });

  const pdfBytes = await pdf.save();
  const arrayBuffer = new ArrayBuffer(pdfBytes.byteLength);
  new Uint8Array(arrayBuffer).set(pdfBytes);

  return new Blob([arrayBuffer], { type: "application/pdf" });
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export default function RotatePdfPage() {
  const [pdfFile, setPdfFile] = useState<PDFFile | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [rotations, setRotations] = useState<number[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [resultBlob, setResultBlob] = useState<Blob | null>(null);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);

  const docRef = useRef<{ id: string; promise: Promise<PDFDocumentProxy> } | null>(
    null
  );
  const thumbCache = useRef(new Map<number, Thumb>());
  const loadRef = useRef("");
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isPhone = useMediaQuery("(max-width: 639px)");

  const ready = pdfFile?.status === "ready";
  const rotatedCount = rotations.filter((turn) => turn !== 0).length;

  const showNotice = (message: string) => {
    setNotice(message);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(""), 5000);
  };

  // Any rotation change makes an earlier result out of date.
  useEffect(() => {
    setResultBlob(null);
    setIsPreviewOpen(false);
    setError("");
  }, [rotations, pdfFile?.id]);

  // Release the PDF used for thumbnails when the file changes or page closes.
  const releaseDoc = useCallback(() => {
    const entry = docRef.current;
    docRef.current = null;
    thumbCache.current.clear();
    entry?.promise.then((doc) => doc.loadingTask.destroy()).catch(() => {});
  }, []);

  useEffect(() => {
    return () => {
      releaseDoc();
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
    };
  }, [releaseDoc]);

  // Keep the end of the page clear of the fixed action bar on phones.
  useEffect(() => {
    if (!isPhone || !pdfFile) return;

    const previous = document.body.style.paddingBottom;
    document.body.style.paddingBottom = "190px";
    return () => {
      document.body.style.paddingBottom = previous;
    };
  }, [isPhone, pdfFile]);

  const getThumb = useCallback<GetThumb>(async (pageNumber) => {
    const cached = thumbCache.current.get(pageNumber);
    if (cached) return cached;
    if (!docRef.current) throw new Error("No file");

    const doc = await docRef.current.promise;
    const page = await doc.getPage(pageNumber);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: 220 / base.width });

    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("No canvas");

    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({
      canvas,
      canvasContext: context,
      viewport,
    } as unknown as Parameters<typeof page.render>[0]).promise;
    page.cleanup();

    const thumb = {
      url: canvas.toDataURL("image/jpeg", 0.75),
      aspect: base.width / base.height,
    };
    thumbCache.current.set(pageNumber, thumb);
    return thumb;
  }, []);

  /* ---------- actions ---------- */

  const removeFile = () => {
    loadRef.current = "";
    releaseDoc();
    setPdfFile(null);
    setPageCount(0);
    setRotations([]);
    setIsProcessing(false);
  };

  const addFile = (selectedFiles: FileList) => {
    const files = Array.from(selectedFiles);
    const file = files.find(isPdf);

    if (!file) {
      showNotice("That file isn't a PDF. Please choose a PDF document.");
      return;
    }

    releaseDoc();

    const id = makeId();
    loadRef.current = id;
    setPageCount(0);
    setRotations([]);
    setPdfFile({ id, file, status: "loading", message: "" });

    const promise = (async () => {
      const data = new Uint8Array(await file.arrayBuffer());
      return getDocument({ data }).promise;
    })();
    docRef.current = { id, promise };

    promise
      .then((doc) => {
        if (loadRef.current !== id) return;
        setPageCount(doc.numPages);
        setRotations(new Array(doc.numPages).fill(0));
        setPdfFile((current) =>
          current && current.id === id ? { ...current, status: "ready" } : current
        );
      })
      .catch((err) => {
        if (loadRef.current !== id) return;
        console.error("Could not read PDF:", err);
        setPdfFile((current) =>
          current && current.id === id
            ? {
                ...current,
                status: "error",
                message: isPasswordError(err)
                  ? "This PDF is password protected. Remove the password first, then try again."
                  : "This PDF couldn't be read. It may be damaged.",
              }
            : current
        );
      });
  };

  const rotatePage = useCallback((pageNumber: number, direction: 1 | -1) => {
    setRotations((previous) => {
      const next = [...previous];
      const index = pageNumber - 1;
      next[index] = (((next[index] + direction * 90) % 360) + 360) % 360;
      return next;
    });
  }, []);

  const rotateAll = (direction: 1 | -1) => {
    setRotations((previous) =>
      previous.map((turn) => (((turn + direction * 90) % 360) + 360) % 360)
    );
  };

  const resetAll = () => setRotations((previous) => previous.map(() => 0));

  const handleCreate = async () => {
    if (!pdfFile || !ready || rotatedCount === 0 || isProcessing) return;

    setIsProcessing(true);
    setError("");
    setResultBlob(null);

    try {
      setResultBlob(await rotatePdf(pdfFile.file, rotations));
    } catch (err) {
      console.error("Rotate failed:", err);
      setError(
        "Couldn't rotate this PDF. It may be damaged or use an unsupported feature."
      );
    } finally {
      setIsProcessing(false);
    }
  };

  const handleDownload = () => {
    if (!resultBlob || !pdfFile) return;
    saveBlob(resultBlob, `${baseName(pdfFile.file)}-rotated.pdf`);
  };

  /* ---------- action area (sticky on desktop, fixed bar on phones) ---------- */

  const actions = (
    <div className="space-y-2">
      {error && (
        <p
          role="alert"
          className="rounded-xl border border-red-500/20 bg-red-500/5 p-3 text-sm text-red-600"
        >
          {error}
        </p>
      )}

      {resultBlob ? (
        <>
          <p className="text-center text-xs text-muted">
            {plural(rotatedCount, "page")} rotated · {formatSize(resultBlob.size)}
          </p>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setIsPreviewOpen(true)}
              className="flex min-h-12 flex-1 items-center justify-center gap-2 rounded-full border border-border bg-surface px-4 text-sm font-semibold transition-colors hover:bg-surface-secondary"
            >
              <Eye size={16} />
              Preview PDF
            </button>

            <button
              type="button"
              onClick={handleDownload}
              className="flex min-h-12 flex-1 items-center justify-center gap-2 rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover"
            >
              <Download size={16} />
              Download PDF
            </button>
          </div>

          <button
            type="button"
            onClick={removeFile}
            className="min-h-10 w-full text-sm font-medium text-muted transition-colors hover:text-red-500"
          >
            Rotate another PDF
          </button>
        </>
      ) : (
        <>
          <button
            type="button"
            onClick={handleCreate}
            disabled={!ready || rotatedCount === 0 || isProcessing}
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isProcessing ? (
              <>
                <Loader2 size={16} className="animate-spin" />
                Rotating PDF...
              </>
            ) : rotatedCount > 0 ? (
              `Create PDF with ${plural(rotatedCount, "rotated page")}`
            ) : (
              "Rotate PDF"
            )}
          </button>

          {rotatedCount === 0 && ready && !isProcessing && (
            <p className="text-center text-xs text-muted">
              Rotate at least one page to continue.
            </p>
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
        category="Organize PDF"
        title="Rotate PDF"
        description="Rotate PDF pages to the correct orientation."
        hasFiles={Boolean(pdfFile)}
        uploadPanel={
          <FileDropzone
            accept=".pdf,application/pdf"
            multiple={false}
            title="Drop your PDF here"
            description="Select a PDF file to rotate its pages."
            buttonLabel="Choose PDF"
            helperText="PDF files only"
            onFilesSelected={addFile}
          />
        }
        filesPanel={
          pdfFile && (
            <section className="flex h-full min-h-0 flex-1 flex-col overflow-y-auto rounded-3xl border border-border bg-surface p-4 pb-0 sm:p-6 sm:pb-0">
              {/* File header */}
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <FileText size={21} />
                </div>

                <div className="min-w-0 flex-1">
                  <h2 className="line-clamp-2 break-all text-sm font-semibold">
                    {pdfFile.file.name}
                  </h2>
                  <p
                    className={`text-xs ${
                      pdfFile.status === "error" ? "text-red-600" : "text-muted"
                    }`}
                    role={pdfFile.status === "error" ? "alert" : undefined}
                  >
                    {pdfFile.status === "ready"
                      ? `${plural(pageCount, "page")} · ${formatSize(pdfFile.file.size)}`
                      : pdfFile.status === "loading"
                        ? "Reading your PDF..."
                        : pdfFile.message}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={removeFile}
                  aria-label="Remove PDF"
                  className="-m-1 shrink-0 rounded-lg p-3 text-muted transition-colors hover:bg-surface-secondary hover:text-red-500 sm:m-0 sm:p-2"
                >
                  <X size={18} />
                </button>
              </div>

              {pdfFile.status === "loading" && (
                <div className="mt-8 flex items-center justify-center gap-2 text-sm text-muted">
                  <Loader2 size={16} className="animate-spin" />
                  Loading pages...
                </div>
              )}

              {ready && (
                <>
                  {/* Rotate all */}
                  <div className="mt-5 rounded-2xl border border-border bg-background p-3 sm:p-4">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-2">
                      <div className="min-w-0 sm:mr-auto">
                        <h3 className="text-sm font-semibold">Rotate all pages</h3>
                        <p className="text-xs text-muted" aria-live="polite">
                          {rotatedCount === 0
                            ? "Or rotate single pages below."
                            : `${rotatedCount} of ${pageCount} pages rotated`}
                        </p>
                      </div>

                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => rotateAll(-1)}
                          disabled={isProcessing}
                          className="flex min-h-11 flex-1 touch-manipulation items-center justify-center gap-2 rounded-full border border-border bg-surface px-4 text-sm font-medium transition-colors hover:bg-surface-secondary sm:flex-none"
                        >
                          <RotateCcw size={16} />
                          Left
                        </button>

                        <button
                          type="button"
                          onClick={() => rotateAll(1)}
                          disabled={isProcessing}
                          className="flex min-h-11 flex-1 touch-manipulation items-center justify-center gap-2 rounded-full border border-border bg-surface px-4 text-sm font-medium transition-colors hover:bg-surface-secondary sm:flex-none"
                        >
                          <RotateCw size={16} />
                          Right
                        </button>
                      </div>
                    </div>

                    {rotatedCount > 0 && (
                      <button
                        type="button"
                        onClick={resetAll}
                        disabled={isProcessing}
                        className="mt-2 text-xs font-medium text-muted underline-offset-2 hover:text-red-500 hover:underline"
                      >
                        Reset all rotations
                      </button>
                    )}
                  </div>

                  {/* Pages */}
                  <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                    {rotations.map((turn, index) => (
                      <PageCard
                        key={index}
                        pageNumber={index + 1}
                        rotation={turn}
                        onRotate={rotatePage}
                        getThumb={getThumb}
                        disabled={isProcessing}
                      />
                    ))}
                  </div>
                </>
              )}

              {/* Desktop action area stays in view while scrolling the pages */}
              {!isPhone && ready && (
                <div className="sticky bottom-0 -mx-6 mt-5 border-t border-border bg-surface px-6 py-4">
                  {actions}
                </div>
              )}

              {/* Spacer so the last row is not hidden on phones */}
              {isPhone && <div className="pb-4" />}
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
        ready &&
        isPhone &&
        createPortal(
          <div className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 shadow-[0_-8px_24px_rgba(0,0,0,0.08)] backdrop-blur">
            {actions}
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