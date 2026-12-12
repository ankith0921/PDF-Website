"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import JSZip from "jszip";
import {
  getDocument,
  GlobalWorkerOptions,
  type PDFDocumentProxy,
} from "pdfjs-dist";
import {
  FileImage,
  X,
  ShieldCheck,
  Download,
  Check,
  Loader2,
  Info,
} from "lucide-react";

import SiteHeader from "@/components/site-header";
import FileDropzone from "@/components/upload/file-dropzone";
import ToolWorkspace from "@/components/workspace/tool-workspace";
import AdSlot from "@/components/ads/ad-slot";

GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url
).toString();

/* ------------------------------------------------------------------ */
/* Types and constants                                                 */
/* ------------------------------------------------------------------ */

type ImageQuality = "standard" | "high" | "maximum";
type PageMode = "all" | "selected";

interface PDFFile {
  id: string;
  file: File;
  status: "loading" | "ready" | "error";
  pages: number;
  thumb: string | null;
  message: string;
}

interface ConvertedImage {
  name: string;
  pageNumber: number;
  blob: Blob;
}

interface ConversionResult {
  images: ConvertedImage[];
  urls: string[];
  reduced: number;
  transparent: boolean;
}

const qualityOptions: {
  id: ImageQuality;
  name: string;
  scale: number;
  description: string;
  badge: string;
}[] = [
  {
    id: "standard",
    name: "Standard",
    scale: 1.5,
    description: "Everyday use",
    badge: "Smaller files",
  },
  {
    id: "high",
    name: "High",
    scale: 2,
    description: "Sharper images",
    badge: "Recommended",
  },
  {
    id: "maximum",
    name: "Maximum",
    scale: 3,
    description: "Most detail",
    badge: "Largest files",
  },
];

// Browsers (iPhones especially) refuse canvases above roughly 16 million
// pixels, so very large pages are scaled down to stay under that.
const MAX_PIXELS = 16_000_000;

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
  `${count} ${word}${count === 1 ? "" : "s"}`;

const makeId = () =>
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

const baseName = (file: File) =>
  file.name
    .replace(/\.pdf$/i, "")
    .replace(/[\\/:*?"<>|]+/g, "_")
    .trim() || "document";

const pageFileName = (base: string, pageNumber: number, total: number) =>
  total === 1
    ? `${base}.png`
    : `${base}-page-${String(pageNumber).padStart(
        Math.max(2, String(total).length),
        "0"
      )}.png`;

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

const isAbort = (err: unknown) =>
  err instanceof DOMException && err.name === "AbortError";

const isPasswordError = (err: unknown) =>
  typeof err === "object" &&
  err !== null &&
  (err as { name?: string }).name === "PasswordException";

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Turns "1-3, 5" into [1, 2, 3, 5], or explains what is wrong. */
function parsePages(
  input: string,
  max: number
): { pages: number[]; error: string | null } {
  const text = input
    .replace(/[–—]/g, "-")
    .replace(/;/g, ",")
    .trim();

  if (!text) return { pages: [], error: null };

  const found = new Set<number>();

  for (const rawToken of text.split(",")) {
    const token = rawToken.trim();
    if (!token) continue;

    const match = token.match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if (!match) {
      return {
        pages: [],
        error: `"${token}" isn't a valid page or range. Try something like 1, 3, 5-8.`,
      };
    }

    const start = Number(match[1]);
    const end = match[2] === undefined ? start : Number(match[2]);

    if (start > end) {
      return {
        pages: [],
        error: `The range ${start}-${end} goes backwards. Write it as ${end}-${start}.`,
      };
    }

    for (const n of [start, end]) {
      if (n < 1 || n > max) {
        return {
          pages: [],
          error: `Page ${n} doesn't exist. This PDF has ${plural(max, "page")}.`,
        };
      }
    }

    for (let n = start; n <= end; n++) found.add(n);
  }

  return { pages: Array.from(found).sort((a, b) => a - b), error: null };
}

function formatRanges(pages: number[]): string {
  const parts: string[] = [];
  let i = 0;

  while (i < pages.length) {
    let j = i;
    while (j + 1 < pages.length && pages[j + 1] === pages[j] + 1) j++;
    parts.push(j > i ? `${pages[i]}-${pages[j]}` : `${pages[i]}`);
    i = j + 1;
  }

  return parts.join(", ");
}

/* ------------------------------------------------------------------ */
/* PDF work                                                            */
/* ------------------------------------------------------------------ */

async function readPdfInfo(
  file: File
): Promise<{ pages: number; thumb: string | null }> {
  const data = new Uint8Array(await file.arrayBuffer());
  const task = getDocument({ data });

  try {
    const pdf = await task.promise;
    let thumb: string | null = null;

    try {
      const page = await pdf.getPage(1);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: 120 / base.width });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const context = canvas.getContext("2d");

      if (context) {
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({
          canvas,
          canvasContext: context,
          viewport,
        } as unknown as Parameters<typeof page.render>[0]).promise;
        thumb = canvas.toDataURL("image/jpeg", 0.7);
      }
    } catch {
      // A missing thumbnail is fine; the page count is what matters.
    }

    return { pages: pdf.numPages, thumb };
  } finally {
    await task.destroy();
  }
}

async function renderPages(
  file: File,
  pages: number[],
  baseScale: number,
  transparent: boolean,
  onProgress: (done: number, total: number) => void,
  signal: AbortSignal
): Promise<{ images: ConvertedImage[]; reduced: number }> {
  const data = new Uint8Array(await file.arrayBuffer());
  const task = getDocument({ data });

  try {
    const pdf = await task.promise;
    const total = pdf.numPages;
    const base = baseName(file);
    const images: ConvertedImage[] = [];
    let reduced = 0;

    for (let i = 0; i < pages.length; i++) {
      if (signal.aborted) throw new DOMException("Cancelled", "AbortError");

      const pageNumber = pages[i];
      const page = await pdf.getPage(pageNumber);
      const unit = page.getViewport({ scale: 1 });
      const fitScale = Math.sqrt(MAX_PIXELS / (unit.width * unit.height));
      const scale = Math.min(baseScale, fitScale);
      if (scale < baseScale) reduced++;

      const viewport = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));

      const context = canvas.getContext("2d");
      if (!context) throw new Error("Could not create an image canvas.");

      // PNG can be see-through. Unless that is asked for, start from white
      // paper, so pages look the way they do in a PDF viewer.
      if (!transparent) {
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, canvas.width, canvas.height);
      }

      await page.render({
        canvas,
        canvasContext: context,
        viewport,
        // pdfjs paints white paper first unless told not to.
        ...(transparent ? { background: "rgba(0, 0, 0, 0)" } : {}),
      } as unknown as Parameters<typeof page.render>[0]).promise;

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/png")
      );

      canvas.width = 0;
      canvas.height = 0;
      page.cleanup();

      if (!blob) {
        throw new Error(
          `Page ${pageNumber} is too large to convert on this device. Try the Standard quality.`
        );
      }

      images.push({
        name: pageFileName(base, pageNumber, total),
        pageNumber,
        blob,
      });

      onProgress(i + 1, pages.length);
      await tick(); // let the browser repaint the progress bar
    }

    return { images, reduced };
  } finally {
    await task.destroy();
  }
}

/* ------------------------------------------------------------------ */
/* Page thumbnail and full-screen picker                               */
/* ------------------------------------------------------------------ */

type GetThumb = (pageNumber: number) => Promise<string>;

function PageThumb({
  pageNumber,
  selected,
  onToggle,
  getThumb,
  disabled,
}: {
  pageNumber: number;
  selected: boolean;
  onToggle: (pageNumber: number) => void;
  getThumb: GetThumb;
  disabled?: boolean;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const [src, setSrc] = useState<string | null>(null);

  // Only draw the thumbnail once it scrolls into view.
  useEffect(() => {
    const el = ref.current;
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
      { rootMargin: "150px" }
    );

    observer.observe(el);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [getThumb, pageNumber, src]);

  return (
    <button
      ref={ref}
      type="button"
      aria-pressed={selected}
      aria-label={`Page ${pageNumber}`}
      disabled={disabled}
      onClick={() => onToggle(pageNumber)}
      className={`relative aspect-[3/4] touch-manipulation overflow-hidden rounded-lg border bg-surface transition ${
        selected
          ? "border-primary ring-2 ring-primary/40"
          : "border-border opacity-60 hover:border-primary/60 hover:opacity-100"
      }`}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt=""
          draggable={false}
          className="h-full w-full bg-white object-contain"
        />
      ) : (
        <div className="h-full w-full animate-pulse bg-border/40" />
      )}

      {selected && (
        <span className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-sm">
          <Check size={12} strokeWidth={3} />
        </span>
      )}

      <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/50 to-transparent pb-1 pt-4 text-center text-[11px] font-semibold text-white">
        {pageNumber}
      </span>
    </button>
  );
}

function PageSheet({
  pageCount,
  selected,
  chips,
  onChip,
  onToggle,
  onClose,
  getThumb,
}: {
  pageCount: number;
  selected: Set<number>;
  chips: { label: string; pages: number[] }[];
  onChip: (pages: number[]) => void;
  onToggle: (pageNumber: number) => void;
  onClose: () => void;
  getThumb: GetThumb;
}) {
  // Lock the page behind the sheet and let Escape close it.
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);

    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Select pages"
      className="fixed inset-0 z-50 flex flex-col bg-background"
    >
      <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold">Select pages</h2>
          <p className="text-xs text-muted" aria-live="polite">
            {selected.size} of {plural(pageCount, "page")} selected
          </p>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="shrink-0 touch-manipulation rounded-full bg-primary px-6 py-2.5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover"
        >
          Done
        </button>
      </div>

      <div className="flex gap-2 overflow-x-auto border-b border-border px-4 py-2.5 [scrollbar-width:none]">
        {chips.map((chip) => (
          <button
            key={chip.label}
            type="button"
            onClick={() => onChip(chip.pages)}
            className="shrink-0 touch-manipulation whitespace-nowrap rounded-full border border-border bg-surface px-3.5 py-2 text-xs font-medium"
          >
            {chip.label}
          </button>
        ))}
      </div>

      <div className="grid flex-1 grid-cols-3 content-start gap-3 overflow-y-auto overscroll-contain p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {Array.from({ length: pageCount }, (_, i) => (
          <PageThumb
            key={i}
            pageNumber={i + 1}
            selected={selected.has(i + 1)}
            onToggle={onToggle}
            getThumb={getThumb}
          />
        ))}
      </div>
    </div>,
    document.body
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export default function PdfToPngPage() {
  const [pdfFile, setPdfFile] = useState<PDFFile | null>(null);
  const [imageQuality, setImageQuality] = useState<ImageQuality>("high");
  const [transparent, setTransparent] = useState(false);
  const [pageMode, setPageMode] = useState<PageMode>("all");
  const [rangeText, setRangeText] = useState("");
  const [isProcessing, setIsProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [isZipping, setIsZipping] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [result, setResult] = useState<ConversionResult | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);

  const thumbDoc = useRef<{
    file: File;
    promise: Promise<PDFDocumentProxy>;
  } | null>(null);
  const thumbCache = useRef(new Map<number, string>());

  const loadRef = useRef("");
  const abortRef = useRef<AbortController | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isPhone = useMediaQuery("(max-width: 639px)");

  const ready = pdfFile?.status === "ready";
  const totalPages = pdfFile?.pages ?? 0;
  const quality =
    qualityOptions.find((option) => option.id === imageQuality) ??
    qualityOptions[1];

  const parsed =
    pageMode === "selected"
      ? parsePages(rangeText, totalPages)
      : { pages: [], error: null };
  const selectedPages =
    pageMode === "all"
      ? Array.from({ length: totalPages }, (_, i) => i + 1)
      : parsed.pages;
  const canConvert = ready && selectedPages.length > 0 && !parsed.error;

  const thumbFile = pdfFile?.file ?? null;

  const getThumb = useCallback(
    async (pageNumber: number) => {
      const cached = thumbCache.current.get(pageNumber);
      if (cached) return cached;
      if (!thumbFile) throw new Error("No file");

      if (thumbDoc.current?.file !== thumbFile) {
        const promise = (async () =>
          getDocument({ data: new Uint8Array(await thumbFile.arrayBuffer()) })
            .promise)();
        thumbDoc.current = { file: thumbFile, promise };
      }

      const doc = await thumbDoc.current.promise;
      const page = await doc.getPage(pageNumber);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: 180 / base.width });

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

      const url = canvas.toDataURL("image/jpeg", 0.72);
      thumbCache.current.set(pageNumber, url);
      return url;
    },
    [thumbFile]
  );

  // Free the thumbnail document when the file changes or the page closes.
  useEffect(() => {
    const cache = thumbCache.current;
    return () => {
      cache.clear();
      const entry = thumbDoc.current;
      thumbDoc.current = null;
      entry?.promise.then((doc) => doc.loadingTask.destroy()).catch(() => {});
    };
  }, [thumbFile]);

  const showNotice = (message: string) => {
    setNotice(message);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(""), 5000);
  };

  // Changing any setting makes an earlier result out of date.
  useEffect(() => {
    setResult(null);
    setError("");
  }, [imageQuality, transparent, pageMode, rangeText, pdfFile?.id]);

  // Free the preview pictures when a result is replaced or the page closes.
  useEffect(() => {
    return () => {
      result?.urls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [result]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
    };
  }, []);

  // Keep the end of the page clear of the fixed action bar on phones.
  useEffect(() => {
    if (!isPhone || !pdfFile) return;

    const previous = document.body.style.paddingBottom;
    document.body.style.paddingBottom = "200px";
    return () => {
      document.body.style.paddingBottom = previous;
    };
  }, [isPhone, pdfFile]);

  /* ---------- actions ---------- */

  const removeFile = () => {
    abortRef.current?.abort();
    loadRef.current = "";
    setPdfFile(null);
    setPageMode("all");
    setRangeText("");
    setSheetOpen(false);
    setIsProcessing(false);
    setProgress(0);
  };

  const addFile = (selectedFiles: FileList) => {
    const files = Array.from(selectedFiles);
    const file = files.find(isPdf);

    if (!file) {
      showNotice("That file isn't a PDF. Please choose a PDF document.");
      return;
    }

    abortRef.current?.abort();

    const id = makeId();
    loadRef.current = id;

    setPageMode("all");
    setRangeText("");
    setIsProcessing(false);
    setPdfFile({
      id,
      file,
      status: "loading",
      pages: 0,
      thumb: null,
      message: "",
    });

    if (files.length > 1) {
      showNotice("Only one PDF can be converted at a time. Using the first.");
    }

    readPdfInfo(file)
      .then((info) => {
        if (loadRef.current !== id) return;
        setPdfFile((current) =>
          current && current.id === id
            ? { ...current, status: "ready", pages: info.pages, thumb: info.thumb }
            : current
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

  const handleConvert = async () => {
    if (!pdfFile || !canConvert || isProcessing) return;

    const controller = new AbortController();
    abortRef.current = controller;

    setIsProcessing(true);
    setError("");
    setResult(null);
    setProgress(0);

    try {
      const { images, reduced } = await renderPages(
        pdfFile.file,
        selectedPages,
        quality.scale,
        transparent,
        (done, total) => setProgress(done / total),
        controller.signal
      );

      if (controller.signal.aborted) return;

      setResult({
        images,
        urls: images.map((image) => URL.createObjectURL(image.blob)),
        reduced,
        transparent,
      });
    } catch (err) {
      if (isAbort(err)) return;
      console.error("PDF to PNG conversion failed:", err);
      setError(
        err instanceof Error && err.message
          ? err.message
          : "Something went wrong while converting your PDF."
      );
    } finally {
      if (abortRef.current === controller) {
        setIsProcessing(false);
        setProgress(0);
      }
    }
  };

  const handleCancel = () => {
    abortRef.current?.abort();
    setIsProcessing(false);
    setProgress(0);
  };

  const handleDownloadAll = async () => {
    if (!result?.images.length || !pdfFile || isZipping) return;

    if (result.images.length === 1) {
      saveBlob(result.images[0].blob, result.images[0].name);
      return;
    }

    setIsZipping(true);
    try {
      const zip = new JSZip();
      result.images.forEach((image) => zip.file(image.name, image.blob));
      // PNG is already compressed, so storing is much faster than deflating.
      const zipBlob = await zip.generateAsync({
        type: "blob",
        compression: "STORE",
      });
      saveBlob(zipBlob, `${baseName(pdfFile.file)}-images.zip`);
    } catch (err) {
      console.error("ZIP creation failed:", err);
      setError("Could not create the ZIP file. Please try again.");
    } finally {
      setIsZipping(false);
    }
  };

  const allPages = Array.from({ length: totalPages }, (_, i) => i + 1);
  const selectedSet = new Set(selectedPages);

  const setPageSelection = (pages: number[]) => {
    setPageMode("selected");
    setRangeText(formatRanges([...pages].sort((x, y) => x - y)));
  };

  // Tapping a thumbnail switches to "Specific pages" and flips that page.
  const togglePage = (pageNumber: number) => {
    const next = new Set(selectedSet);
    if (next.has(pageNumber)) next.delete(pageNumber);
    else next.add(pageNumber);
    setPageSelection(Array.from(next));
  };

  const quickSelects: { label: string; pages: number[] }[] = [
    { label: "Odd pages", pages: allPages.filter((n) => n % 2 === 1) },
    { label: "Even pages", pages: allPages.filter((n) => n % 2 === 0) },
    { label: "First page", pages: [1] },
    { label: "Last page", pages: [totalPages] },
    { label: "Clear", pages: [] },
  ];

  const totalSize = result
    ? result.images.reduce((sum, image) => sum + image.blob.size, 0)
    : 0;

  /* ---------- action area (inline on desktop, fixed bar on phones) ---------- */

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

      {result ? (
        <>
          <button
            type="button"
            onClick={handleDownloadAll}
            disabled={isZipping}
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isZipping ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <Download size={16} />
            )}
            {isZipping
              ? "Creating ZIP..."
              : result.images.length > 1
                ? `Download all ${result.images.length} images (ZIP)`
                : "Download PNG"}
          </button>

          <button
            type="button"
            onClick={removeFile}
            className="min-h-11 w-full rounded-full border border-border px-6 py-2.5 text-sm font-semibold transition-colors hover:bg-surface-secondary"
          >
            Convert another file
          </button>
        </>
      ) : isProcessing ? (
        <>
          <div
            className="h-2 overflow-hidden rounded-full bg-surface-secondary"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progress * 100)}
          >
            <div
              className="h-full rounded-full bg-primary transition-[width] duration-200"
              style={{ width: `${Math.max(4, progress * 100)}%` }}
            />
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              disabled
              className="flex min-h-12 flex-1 items-center justify-center gap-2 rounded-full bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground opacity-60"
            >
              <Loader2 size={16} className="animate-spin" />
              Converting PDF...
            </button>

            <button
              type="button"
              onClick={handleCancel}
              className="min-h-12 rounded-full border border-border px-5 text-sm font-semibold transition-colors hover:bg-surface-secondary"
            >
              Cancel
            </button>
          </div>

          <p className="text-center text-xs text-muted" aria-live="polite">
            Converting locally. Please keep this tab open.
          </p>
        </>
      ) : (
        <button
          type="button"
          onClick={handleConvert}
          disabled={!canConvert}
          className="flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-60"
        >
          {canConvert
            ? `Convert ${plural(selectedPages.length, "page")} to PNG`
            : "Convert to PNG"}
        </button>
      )}
    </div>
  );

  /* ---------- render ---------- */

  return (
    <>
      <SiteHeader />

      <ToolWorkspace
        category="Convert PDF"
        title="PDF to PNG"
        description="Convert PDF pages into sharp PNG images, with an optional transparent background. Everything happens in your browser."
        hasFiles={Boolean(pdfFile)}
        uploadPanel={
          <FileDropzone
            accept=".pdf,application/pdf"
            multiple={false}
            title="Drop your PDF file here"
            description="Select one PDF document to convert into images."
            buttonLabel="Choose PDF file"
            helperText="Your file stays on your device."
            onFilesSelected={addFile}
          />
        }
        filesPanel={
          pdfFile && (
            <section className="flex h-full min-h-0 flex-1 flex-col overflow-y-auto rounded-3xl border border-border bg-surface p-4 sm:p-6">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="font-semibold">Your PDF</h2>
                  <p className="mt-1 text-xs text-muted">
                    {ready
                      ? `${plural(totalPages, "page")} · ${formatSize(pdfFile.file.size)}`
                      : pdfFile.status === "loading"
                        ? "Reading your PDF..."
                        : "Can't be converted"}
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

              {/* File card */}
              <div
                className={`mt-4 flex items-center gap-3 rounded-xl border p-3 ${
                  pdfFile.status === "error"
                    ? "border-red-500/30 bg-red-500/5"
                    : "border-border bg-background"
                }`}
              >
                <div className="flex h-14 w-11 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-white">
                  {pdfFile.thumb ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={pdfFile.thumb}
                      alt="First page"
                      className="h-full w-full object-cover"
                    />
                  ) : pdfFile.status === "loading" ? (
                    <Loader2 size={16} className="animate-spin text-muted" />
                  ) : (
                    <FileImage size={18} className="text-muted" />
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <p className="line-clamp-2 break-all text-sm font-medium">
                    {pdfFile.file.name}
                  </p>
                  <p
                    className={`mt-1 text-xs ${
                      pdfFile.status === "error" ? "text-red-600" : "text-muted"
                    }`}
                    role={pdfFile.status === "error" ? "alert" : undefined}
                  >
                    {pdfFile.status === "error"
                      ? pdfFile.message
                      : formatSize(pdfFile.file.size)}
                  </p>
                </div>
              </div>

              {ready && (
                <>
                  {/* Which pages */}
                  {totalPages > 1 && (
                    <div className="mt-6">
                      <div className="flex items-baseline justify-between gap-3">
                        <h3 className="text-sm font-semibold">Pages to convert</h3>
                        <p
                          className="text-xs text-muted"
                          aria-live="polite"
                        >
                          {selectedPages.length} of {totalPages} selected
                        </p>
                      </div>

                      <div
                        role="radiogroup"
                        aria-label="Pages to convert"
                        className="mt-3 grid grid-cols-2 gap-1 rounded-xl border border-border bg-background p-1"
                      >
                        {(
                          [
                            { id: "all", label: `All pages (${totalPages})` },
                            { id: "selected", label: "Specific pages" },
                          ] as const
                        ).map((option) => (
                          <button
                            key={option.id}
                            type="button"
                            role="radio"
                            aria-checked={pageMode === option.id}
                            disabled={isProcessing}
                            onClick={() => {
                              setPageMode(option.id);
                              if (option.id === "selected" && !rangeText) {
                                setRangeText(formatRanges(allPages));
                              }
                            }}
                            className={`min-h-11 rounded-lg px-3 text-sm font-medium transition-colors ${
                              pageMode === option.id
                                ? "bg-primary text-primary-foreground"
                                : "text-muted hover:bg-surface-secondary"
                            }`}
                          >
                            {option.label}
                          </button>
                        ))}
                      </div>

                      {pageMode === "selected" && (
                        <div className="mt-3">
                          <label
                            htmlFor="page-range"
                            className="text-xs font-medium text-muted"
                          >
                            Page numbers
                          </label>
                          <input
                            id="page-range"
                            type="text"
                            inputMode="text"
                            autoComplete="off"
                            value={rangeText}
                            disabled={isProcessing}
                            onChange={(event) => setRangeText(event.target.value)}
                            placeholder={`Example: 1, 3, 5-8 (this PDF has ${plural(totalPages, "page")})`}
                            aria-invalid={Boolean(parsed.error)}
                            className={`mt-1.5 w-full rounded-xl border bg-background px-3.5 py-3 text-base outline-none transition-colors placeholder:text-muted/70 focus:border-primary sm:text-sm ${
                              parsed.error ? "border-red-500" : "border-border"
                            }`}
                          />

                          {parsed.error && (
                            <p role="alert" className="mt-2 text-xs text-red-600">
                              {parsed.error}
                            </p>
                          )}
                        </div>
                      )}

                      {pageMode === "selected" && (
                        <div className="-mx-1 mt-3 flex gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none] sm:flex-wrap">
                          {quickSelects.map((chip) => (
                            <button
                              key={chip.label}
                              type="button"
                              disabled={isProcessing}
                              onClick={() => setPageSelection(chip.pages)}
                              className="min-h-9 shrink-0 touch-manipulation whitespace-nowrap rounded-full border border-border bg-background px-3.5 text-xs font-medium transition-colors hover:bg-surface-secondary"
                            >
                              {chip.label}
                            </button>
                          ))}
                        </div>
                      )}

                      {isPhone ? (
                        <button
                          type="button"
                          onClick={() => setSheetOpen(true)}
                          disabled={isProcessing}
                          className="mt-3 flex min-h-12 w-full touch-manipulation items-center justify-between gap-3 rounded-xl border border-border bg-background px-4 text-left transition-colors hover:bg-surface-secondary"
                        >
                          <span className="flex items-center gap-2.5 text-sm font-medium">
                            <FileImage size={17} />
                            Choose pages visually
                          </span>
                          <span className="text-xs text-muted">
                            {selectedPages.length} of {totalPages} ›
                          </span>
                        </button>
                      ) : (
                        <div className="mt-3 grid max-h-80 grid-cols-4 content-start gap-3 overflow-y-auto rounded-xl border border-border bg-background p-3 lg:grid-cols-5">
                          {allPages.map((n) => (
                            <PageThumb
                              key={n}
                              pageNumber={n}
                              selected={selectedSet.has(n)}
                              onToggle={togglePage}
                              getThumb={getThumb}
                              disabled={isProcessing}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Quality */}
                  <div className="mt-6">
                    <h3 className="text-sm font-semibold">Image quality</h3>
                    <p className="mt-1 text-xs text-muted">
                      Choose the resolution for your converted PNG images. PNG keeps every detail, so the files are larger than JPG.
                    </p>

                    <div
                      role="radiogroup"
                      aria-label="Image quality"
                      className="mt-3 grid grid-cols-3 gap-2 sm:gap-3"
                    >
                      {qualityOptions.map((option) => {
                        const active = imageQuality === option.id;

                        return (
                          <button
                            key={option.id}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            disabled={isProcessing}
                            onClick={() => setImageQuality(option.id)}
                            className={`relative min-w-0 rounded-xl border p-3 text-left transition-colors sm:p-4 ${
                              active
                                ? "border-primary bg-primary/10"
                                : "border-border bg-background hover:bg-surface-secondary"
                            }`}
                          >
                            {active && (
                              <Check
                                size={14}
                                className="absolute right-2 top-2"
                              />
                            )}
                            <span className="block truncate text-sm font-semibold">
                              {option.name}
                            </span>
                            <span className="mt-1 block text-xs text-muted">
                              {option.description}
                            </span>
                            <span className="mt-2 block text-[11px] font-medium text-muted">
                              {Math.round(option.scale * 72)} DPI
                            </span>
                            <span className="mt-1 block truncate text-[10px] text-muted">
                              {option.badge}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Background */}
                  <label className="mt-6 flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-background p-3 sm:p-4">
                    <input
                      type="checkbox"
                      checked={transparent}
                      disabled={isProcessing}
                      onChange={(event) => setTransparent(event.target.checked)}
                      className="mt-0.5 h-5 w-5 shrink-0 accent-primary"
                    />
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold">Transparent background</span>
                      <span className="mt-0.5 block text-xs text-muted">
                        Leaves out the white paper, so the page can sit on any colour. Pages that
                        have their own background colour keep it.
                      </span>
                    </span>
                  </label>
                </>
              )}

              {/* Results */}
              {result && (
                <div className="mt-6 rounded-2xl border border-border bg-surface-secondary p-3 sm:p-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold">Conversion complete</h3>
                      <p className="mt-1 text-xs text-muted">
                        {plural(result.images.length, "PNG image")} ·{" "}
                        {formatSize(totalSize)}
                      </p>
                    </div>
                    <ShieldCheck size={19} className="shrink-0 text-primary" />
                  </div>

                  {result.reduced > 0 && (
                    <p className="mt-3 flex items-start gap-2 text-xs text-muted">
                      <Info size={14} className="mt-0.5 shrink-0" />
                      {plural(result.reduced, "very large page")} saved at a
                      slightly lower resolution so your device could handle it.
                    </p>
                  )}

                  <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3">
                    {result.images.map((image, index) => (
                      <div
                        key={image.name}
                        className="overflow-hidden rounded-xl border border-border bg-background"
                      >
                        <div
                          className="flex aspect-[3/4] items-center justify-center bg-white"
                          style={
                            result.transparent
                              ? {
                                  backgroundImage:
                                    "conic-gradient(#e5e7eb 25%, transparent 0 50%, #e5e7eb 0 75%, transparent 0)",
                                  backgroundSize: "16px 16px",
                                }
                              : undefined
                          }
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={result.urls[index]}
                            alt={`Page ${image.pageNumber}`}
                            loading="lazy"
                            decoding="async"
                            className="h-full w-full object-contain"
                          />
                        </div>

                        <div className="flex items-center justify-between gap-1 p-2">
                          <div className="min-w-0">
                            <p className="truncate text-xs font-semibold">
                              Page {image.pageNumber}
                            </p>
                            <p className="text-[11px] text-muted">
                              {formatSize(image.blob.size)}
                            </p>
                          </div>

                          <button
                            type="button"
                            onClick={() => saveBlob(image.blob, image.name)}
                            aria-label={`Download page ${image.pageNumber}`}
                            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground transition-colors hover:bg-primary-hover"
                          >
                            <Download size={15} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Desktop action area */}
              {!isPhone && ready && <div className="mt-6">{actions}</div>}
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

      {isPhone && sheetOpen && ready && totalPages > 1 && (
        <PageSheet
          pageCount={totalPages}
          selected={selectedSet}
          chips={[{ label: "All", pages: allPages }, ...quickSelects]}
          onChip={setPageSelection}
          onToggle={togglePage}
          onClose={() => setSheetOpen(false)}
          getThumb={getThumb}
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