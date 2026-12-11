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
  Stamp,
  X,
  ShieldCheck,
  Download,
  Eye,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Check,
  Info,
  ImagePlus,
  LoaderCircle,
  Images,
} from "lucide-react";

import SiteHeader from "@/components/site-header";
import FileDropzone from "@/components/upload/file-dropzone";
import ToolWorkspace from "@/components/workspace/tool-workspace";
import PdfPreview from "@/components/workspace/pdf-preview";
import AdSlot from "@/components/ads/ad-slot";
import type { PDFDocumentProxy } from "pdfjs-dist";

import {
  addWatermark,
  computePlacement,
  getTextMeasurer,
  type WatermarkImage,
  type WatermarkPosition,
} from "./watermark-engine";

/* ------------------------------------------------------------------ */
/* Constants                                                           */
/* ------------------------------------------------------------------ */

type WatermarkType = "text" | "image";

const POSITION_GRID: { id: WatermarkPosition; label: string }[] = [
  { id: "top-left", label: "Top left" },
  { id: "top-center", label: "Top center" },
  { id: "top-right", label: "Top right" },
  { id: "middle-left", label: "Middle left" },
  { id: "center", label: "Center" },
  { id: "middle-right", label: "Middle right" },
  { id: "bottom-left", label: "Bottom left" },
  { id: "bottom-center", label: "Bottom center" },
  { id: "bottom-right", label: "Bottom right" },
];

const COLORS: {
  id: string;
  label: string;
  rgb: [number, number, number];
  hex: string;
}[] = [
  { id: "gray", label: "Gray", rgb: [0.45, 0.45, 0.45], hex: "#737373" },
  { id: "black", label: "Black", rgb: [0, 0, 0], hex: "#000000" },
  { id: "red", label: "Red", rgb: [0.8, 0.1, 0.1], hex: "#cc1a1a" },
  { id: "blue", label: "Blue", rgb: [0.1, 0.3, 0.8], hex: "#1a4dcc" },
];

/** What the watermark font (Helvetica) can draw: Latin letters and common symbols. */
const UNSUPPORTED_CHARS =
  /[^ -~ -ÿŒœŠšŸŽžƒˆ˜–—‘-„†-•…‰‹›€™]/g;

const PREVIEW_FONT =
  'Helvetica, Arial, "Liberation Sans", "Helvetica Neue", sans-serif';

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

interface PreparedImage extends WatermarkImage {
  previewUrl: string;
  name: string;
  size: number;
}

/** Reads any picture, fixes camera rotation and keeps it to a sensible size. */
async function prepareImage(file: File): Promise<PreparedImage> {
  const bitmap = await createImageBitmap(file, {
    imageOrientation: "from-image",
  });

  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("No canvas");
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  // A JPEG has no see-through areas, so it stays a JPEG. Everything else keeps them.
  const isJpeg = /jpe?g/i.test(file.type) || /\.jpe?g$/i.test(file.name);
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, isJpeg ? "image/jpeg" : "image/png", 0.92)
  );
  if (!blob) throw new Error("Could not read the image");

  return {
    bytes: new Uint8Array(await blob.arrayBuffer()),
    kind: isJpeg ? "jpg" : "png",
    width,
    height,
    previewUrl: URL.createObjectURL(blob),
    name: file.name,
    size: file.size,
  };
}

/* ------------------------------------------------------------------ */
/* Small controls                                                      */
/* ------------------------------------------------------------------ */

function Slider({
  id,
  label,
  value,
  min,
  max,
  step,
  display,
  onChange,
}: {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  onChange: (value: number) => void;
}) {
  const filled = ((value - min) / (max - min)) * 100;

  return (
    <div className="space-y-2.5">
      <div className="flex items-baseline justify-between">
        <label htmlFor={id} className="text-sm font-medium text-foreground">
          {label}
        </label>
        <span className="text-sm tabular-nums text-muted">{display}</span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        style={{
          background: `linear-gradient(to right, var(--color-primary, #2563eb) ${filled}%, var(--color-border, #e5e7eb) 0)`,
        }}
        className="h-1.5 w-full cursor-pointer touch-manipulation appearance-none rounded-full [&::-moz-range-thumb]:h-5 [&::-moz-range-thumb]:w-5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-white [&::-moz-range-thumb]:bg-primary [&::-webkit-slider-thumb]:h-5 [&::-webkit-slider-thumb]:w-5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-white [&::-webkit-slider-thumb]:bg-primary [&::-webkit-slider-thumb]:shadow"
      />
    </div>
  );
}

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T | null;
  options: { id: T; label: string }[];
  onChange: (id: T) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="grid gap-2"
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          role="radio"
          aria-checked={value === option.id}
          onClick={() => onChange(option.id)}
          className={`min-h-11 touch-manipulation rounded-xl border px-3 py-2.5 text-sm font-medium transition ${
            value === option.id
              ? "border-primary bg-primary/10 text-foreground"
              : "border-border bg-surface text-muted hover:border-primary/60"
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <h3 className="text-sm font-semibold text-foreground">{children}</h3>;
}

/* ------------------------------------------------------------------ */
/* Page thumbnails                                                     */
/* ------------------------------------------------------------------ */

function PageThumb({
  index,
  selected,
  onToggle,
  getThumb,
}: {
  index: number;
  selected: boolean;
  onToggle: (index: number) => void;
  getThumb: (index: number) => Promise<string>;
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
        getThumb(index)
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
  }, [getThumb, index, src]);

  return (
    <button
      ref={ref}
      type="button"
      aria-pressed={selected}
      aria-label={`Page ${index + 1}`}
      onClick={() => onToggle(index)}
      className={`group relative aspect-[3/4] touch-manipulation overflow-hidden rounded-lg border bg-surface transition ${
        selected
          ? "border-primary ring-2 ring-primary/40"
          : "border-border hover:border-primary/60"
      }`}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt=""
          draggable={false}
          className="h-full w-full object-contain"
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
        {index + 1}
      </span>
    </button>
  );
}

/** Full-screen page picker for phones. */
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
  onToggle: (index: number) => void;
  onClose: () => void;
  getThumb: (index: number) => Promise<string>;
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
            index={i}
            selected={selected.has(i)}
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

interface PreviewPage {
  url: string;
  width: number; // page size in points, as displayed
  height: number;
}

export default function WatermarkPDFPage() {
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [pageCount, setPageCount] = useState(0);

  const [watermarkType, setWatermarkType] = useState<WatermarkType>("text");
  const [watermarkText, setWatermarkText] = useState("CONFIDENTIAL");
  const [colorId, setColorId] = useState("gray");
  const [watermarkImage, setWatermarkImage] = useState<PreparedImage | null>(null);
  const [imageLoading, setImageLoading] = useState(false);

  const [opacity, setOpacity] = useState(0.25);
  const [fontSize, setFontSize] = useState(48);
  const [imageSize, setImageSize] = useState(35); // % of the page
  const [rotation, setRotation] = useState(-45);
  const [position, setPosition] = useState<WatermarkPosition>("center");

  const [applyTo, setApplyTo] = useState<"all" | "selected">("all");
  const [selectedPages, setSelectedPages] = useState("");
  const [sheetOpen, setSheetOpen] = useState(false);

  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [resultBlob, setResultBlob] = useState<Blob | null>(null);
  const [resultPages, setResultPages] = useState(0);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);

  const [previewIndex, setPreviewIndex] = useState(0);
  const [previewPage, setPreviewPage] = useState<PreviewPage | null>(null);
  const [textBox, setTextBox] = useState<{ width: number; height: number } | null>(
    null
  );

  const isPhone = useMediaQuery("(max-width: 639px)");
  const isDesktop = useMediaQuery("(min-width: 1024px)");

  const loadCounter = useRef(0);
  const imageInput = useRef<HTMLInputElement>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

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

  // Keep the end of the page clear of the fixed action bar on phones.
  useEffect(() => {
    if (!isPhone || !pdfFile) return;

    const previous = document.body.style.paddingBottom;
    document.body.style.paddingBottom = "170px";
    return () => {
      document.body.style.paddingBottom = previous;
    };
  }, [isPhone, pdfFile]);

  // Free the picture's preview address when it is replaced or the page closes.
  useEffect(() => {
    const url = watermarkImage?.previewUrl;
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [watermarkImage]);

  /* ---------- "Scroll for more" hint (desktop only) ---------- */

  const scrollRef = useRef<HTMLElement | null>(null);
  const [canScrollDown, setCanScrollDown] = useState(false);

  const updateScrollHint = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setCanScrollDown(el.scrollHeight - el.scrollTop - el.clientHeight > 12);
  }, []);

  const scrollDown = () => {
    scrollRef.current?.scrollBy({
      top: (scrollRef.current?.clientHeight ?? 0) * 0.7,
      behavior: "smooth",
    });
  };

  useEffect(() => {
    const frame = requestAnimationFrame(updateScrollHint);
    window.addEventListener("resize", updateScrollHint);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", updateScrollHint);
    };
  }, [
    updateScrollHint,
    pdfFile,
    watermarkType,
    watermarkImage,
    applyTo,
    error,
    resultBlob,
    previewPage,
  ]);

  /* ---------- page selection ---------- */

  const parsedPages = useMemo(
    () => parsePages(selectedPages, pageCount),
    [selectedPages, pageCount]
  );
  const selectedSet = useMemo(
    () => new Set(parsedPages.pages),
    [parsedPages.pages]
  );

  const setPageSelection = (pages: number[]) => setSelectedPages(formatPages(pages));

  const togglePage = (index: number) => {
    const current = new Set(parsedPages.pages);
    if (current.has(index)) current.delete(index);
    else current.add(index);
    setPageSelection(Array.from(current));
  };

  const allPages = useMemo(
    () => Array.from({ length: pageCount }, (_, i) => i),
    [pageCount]
  );
  const sheetChips = [
    { label: "All", pages: allPages },
    { label: "Odd pages", pages: allPages.filter((i) => i % 2 === 0) },
    { label: "Even pages", pages: allPages.filter((i) => i % 2 === 1) },
    { label: "First page", pages: allPages.slice(0, 1) },
    { label: "Last page", pages: allPages.slice(-1) },
    { label: "All except first", pages: allPages.slice(1) },
    { label: "Clear", pages: [] as number[] },
  ];
  const quickSelects = sheetChips.filter((chip) => chip.label !== "All");

  /* ---------- page pictures (thumbnails and the live preview) ---------- */

  const thumbDoc = useRef<{ file: File; promise: Promise<PDFDocumentProxy> } | null>(
    null
  );
  const thumbCache = useRef(new Map<number, string>());
  const previewCache = useRef(new Map<number, PreviewPage>());

  const getThumbDoc = useCallback(() => {
    if (!pdfFile) return Promise.reject(new Error("No file"));
    if (thumbDoc.current?.file === pdfFile) return thumbDoc.current.promise;

    const promise = (async () => {
      const pdfjs = await import("pdfjs-dist");
      pdfjs.GlobalWorkerOptions.workerSrc = new URL(
        "pdfjs-dist/build/pdf.worker.min.mjs",
        import.meta.url
      ).toString();
      const data = new Uint8Array(await pdfFile.arrayBuffer());
      return pdfjs.getDocument({ data }).promise;
    })();

    thumbDoc.current = { file: pdfFile, promise };
    return promise;
  }, [pdfFile]);

  const renderPage = useCallback(
    async (index: number, cssWidth: number, quality: number) => {
      const doc = await getThumbDoc();
      const page = await doc.getPage(index + 1);

      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: cssWidth / base.width });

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

      return {
        url: canvas.toDataURL("image/jpeg", quality),
        width: base.width,
        height: base.height,
      };
    },
    [getThumbDoc]
  );

  const getThumb = useCallback(
    async (index: number) => {
      const cached = thumbCache.current.get(index);
      if (cached) return cached;
      const { url } = await renderPage(index, 180, 0.72);
      thumbCache.current.set(index, url);
      return url;
    },
    [renderPage]
  );

  const getPreview = useCallback(
    async (index: number) => {
      const cached = previewCache.current.get(index);
      if (cached) return cached;
      const rendered = await renderPage(index, 560, 0.85);
      previewCache.current.set(index, rendered);
      return rendered;
    },
    [renderPage]
  );

  // Free the page pictures when the file changes or the page closes.
  useEffect(() => {
    const thumbs = thumbCache.current;
    const previews = previewCache.current;
    return () => {
      thumbs.clear();
      previews.clear();
      const entry = thumbDoc.current;
      thumbDoc.current = null;
      entry?.promise.then((doc) => doc.loadingTask.destroy()).catch(() => {});
    };
  }, [pdfFile]);

  // Draw the page being previewed.
  useEffect(() => {
    if (!pdfFile) return;

    let live = true;
    getPreview(previewIndex)
      .then((page) => {
        if (live) setPreviewPage(page);
      })
      .catch(() => {});

    return () => {
      live = false;
    };
  }, [pdfFile, previewIndex, getPreview]);

  /* ---------- text checks and measuring ---------- */

  const text = watermarkText.trim();
  const badChars = useMemo(
    () => Array.from(new Set(watermarkText.match(UNSUPPORTED_CHARS) ?? [])),
    [watermarkText]
  );
  const color = COLORS.find((item) => item.id === colorId) ?? COLORS[0];

  useEffect(() => {
    if (!text || badChars.length > 0) {
      setTextBox(null);
      return;
    }

    let live = true;
    getTextMeasurer()
      .then((measurer) => {
        if (live) {
          setTextBox({
            width: measurer.width(text, fontSize),
            height: measurer.height(fontSize),
          });
        }
      })
      .catch(() => {
        if (live) setTextBox(null);
      });

    return () => {
      live = false;
    };
  }, [text, badChars.length, fontSize]);

  // Any change to the settings makes the previous result out of date.
  useEffect(() => {
    setResultBlob(null);
    setIsPreviewOpen(false);
  }, [
    watermarkType,
    watermarkText,
    colorId,
    watermarkImage,
    opacity,
    fontSize,
    imageSize,
    rotation,
    position,
    applyTo,
    selectedPages,
  ]);

  /* ---------- live preview overlay ---------- */

  const previewIsTarget = applyTo === "all" || selectedSet.has(previewIndex);

  const overlay = useMemo(() => {
    if (!previewPage) return null;
    const { width: Wv, height: Hv } = previewPage;

    let box: { width: number; height: number } | null = null;
    if (watermarkType === "text") {
      box = textBox;
    } else if (watermarkImage) {
      const scale = Math.min(
        (Wv * imageSize) / 100 / watermarkImage.width,
        (Hv * imageSize) / 100 / watermarkImage.height
      );
      box = {
        width: watermarkImage.width * scale,
        height: watermarkImage.height * scale,
      };
    }
    if (!box) return null;

    const placed = computePlacement(Wv, Hv, box, position, rotation);
    return {
      left: (placed.vx / Wv) * 100,
      top: ((Hv - placed.vy) / Hv) * 100,
      fit: placed.fit,
      widthPct: (placed.w / Wv) * 100,
      fontPct: ((fontSize * placed.fit) / Wv) * 100,
    };
  }, [
    previewPage,
    watermarkType,
    textBox,
    watermarkImage,
    imageSize,
    position,
    rotation,
    fontSize,
  ]);

  /* ---------- actions ---------- */

  const addPdf = async (files: FileList) => {
    const file = Array.from(files).find(isPdf);

    if (!file) {
      showNotice("Please select a PDF file.");
      return;
    }

    const id = ++loadCounter.current;

    try {
      const pdf = await PDFDocument.load(await file.arrayBuffer());
      if (loadCounter.current !== id) return;

      setPdfFile(file);
      setPageCount(pdf.getPageCount());
      setSelectedPages("");
      setApplyTo("all");
      setPreviewIndex(0);
      setPreviewPage(null);
      setResultBlob(null);
      setError("");
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      showNotice(
        /encrypt/i.test(message)
          ? "This PDF is password-protected. Remove the password first."
          : "This file can't be read. It may be damaged."
      );
    }
  };

  const removeFile = () => {
    loadCounter.current += 1;
    setPdfFile(null);
    setPageCount(0);
    setSelectedPages("");
    setPreviewPage(null);
    setResultBlob(null);
    setError("");
  };

  const chooseImage = async (file: File | undefined) => {
    if (!file) return;

    setImageLoading(true);
    try {
      setWatermarkImage(await prepareImage(file));
    } catch {
      showNotice("Couldn't read that picture. Try a PNG or JPG.");
    } finally {
      setImageLoading(false);
      if (imageInput.current) imageInput.current.value = "";
    }
  };

  const textMissing = watermarkType === "text" && (!text || badChars.length > 0);
  const imageMissing = watermarkType === "image" && !watermarkImage;
  const pagesInvalid =
    applyTo === "selected" && (parsedPages.empty || Boolean(parsedPages.error));

  const blocker = isProcessing
    ? ""
    : textMissing
    ? badChars.length > 0
      ? "Change the text first. It has characters that can't be drawn."
      : "Enter the watermark text."
    : imageMissing
    ? "Choose a watermark picture."
    : pagesInvalid
    ? "Choose which pages to watermark."
    : "";

  const handleGenerate = async () => {
    if (!pdfFile || blocker || isProcessing) return;

    setIsProcessing(true);
    setError("");
    setResultBlob(null);

    try {
      const targets = applyTo === "selected" ? parsedPages.pages : null;

      const bytes = await addWatermark(await pdfFile.arrayBuffer(), {
        type: watermarkType,
        text,
        color: color.rgb,
        image: watermarkImage,
        opacity,
        fontSize,
        imageSize,
        rotation,
        position,
        pages: targets,
      });

      const buffer = new ArrayBuffer(bytes.byteLength);
      new Uint8Array(buffer).set(bytes);

      setResultPages(targets ? targets.length : pageCount);
      setResultBlob(new Blob([buffer], { type: "application/pdf" }));
    } catch (err) {
      console.error("Watermark failed:", err);
      const message = err instanceof Error ? err.message : "";
      setError(
        /cannot encode|WinAnsi/i.test(message)
          ? "This text has characters the watermark font can't draw. Use letters, numbers and common symbols, or a picture watermark."
          : "Couldn't watermark this PDF. Please try another file."
      );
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
    link.download = `${baseName}-watermarked.pdf`;

    document.body.appendChild(link);
    link.click();
    link.remove();

    setTimeout(() => URL.revokeObjectURL(downloadUrl), 1500);
  };

  /* ---------- shared UI ---------- */

  const actions = (
    <div className="space-y-2">
      {resultBlob ? (
        <>
          <p className="flex items-center justify-center gap-1.5 text-center text-xs text-muted">
            <Check size={13} className="shrink-0 text-primary" />
            Added to {plural(resultPages, "page")} · {formatSize(resultBlob.size)}
          </p>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setIsPreviewOpen(true)}
              className="flex min-h-12 items-center justify-center gap-2 whitespace-nowrap rounded-full border border-border bg-surface px-3 py-3 text-sm font-semibold transition-colors hover:bg-surface-secondary"
            >
              <Eye size={17} className="shrink-0" />
              Preview<span className="hidden sm:inline lg:hidden"> PDF</span>
              <span className="sm:hidden"> PDF</span>
            </button>

            <button
              type="button"
              onClick={handleDownload}
              className="flex min-h-12 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-primary px-3 py-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover"
            >
              <Download size={17} className="shrink-0" />
              Download<span className="hidden sm:inline lg:hidden"> PDF</span>
              <span className="sm:hidden"> PDF</span>
            </button>
          </div>

          <button
            type="button"
            onClick={removeFile}
            className="min-h-10 w-full text-sm font-medium text-muted transition-colors hover:text-foreground"
          >
            Watermark another PDF
          </button>
        </>
      ) : (
        <>
          {blocker && (
            <p className="text-center text-xs text-muted" aria-live="polite">
              {blocker}
            </p>
          )}

          <button
            type="button"
            onClick={handleGenerate}
            disabled={isProcessing || Boolean(blocker) || imageLoading}
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isProcessing ? (
              <LoaderCircle size={18} className="animate-spin" />
            ) : (
              <Stamp size={17} />
            )}
            {isProcessing ? "Applying watermark..." : "Add Watermark"}
          </button>
        </>
      )}
    </div>
  );

  /* ---------- render ---------- */

  const pagesWord = pageCount === 1 ? "page" : "pages";

  return (
    <>
      <SiteHeader />

      <div className="[&>main>div>div>header]:mb-6">
        <ToolWorkspace
          category="Edit PDF"
          title="Watermark PDF"
          description="Add text or image watermarks to your PDF documents."
          hasFiles={Boolean(pdfFile)}
          uploadPanel={
            <FileDropzone
              accept=".pdf,application/pdf"
              multiple={false}
              title="Drop your PDF file here"
              description="Select one PDF document to watermark."
              buttonLabel="Choose PDF file"
              helperText="Your file stays on your device."
              onFilesSelected={addPdf}
            />
          }
          filesPanel={
            pdfFile && (
              <div className="relative flex h-full min-h-0 flex-1 flex-col">
                <section
                  ref={scrollRef}
                  onScroll={updateScrollHint}
                  className="flex h-full min-h-0 flex-1 flex-col gap-5 overflow-y-auto rounded-3xl border border-border bg-surface p-4 sm:p-6"
                >
                  {/* Selected PDF */}
                  <div className="flex items-center gap-3 rounded-2xl border border-border bg-surface-secondary p-3 sm:p-4">
                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-2 break-all text-sm font-medium text-foreground">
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
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-muted transition hover:bg-surface-hover hover:text-foreground disabled:opacity-50"
                      aria-label="Remove PDF"
                    >
                      <X size={18} />
                    </button>
                  </div>

                  <div className="flex flex-col gap-5 lg:grid lg:grid-cols-[minmax(0,1fr)_300px] lg:items-start lg:gap-6">
                    {/* Preview and actions */}
                    <div className="order-1 space-y-4 lg:order-2 lg:sticky lg:top-0">
                      <div className="rounded-2xl border border-border bg-surface-secondary p-3">
                        <div className="mb-2 flex items-center justify-between gap-2">
                          <SectionTitle>Preview</SectionTitle>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setPreviewIndex((i) => Math.max(0, i - 1))}
                              disabled={previewIndex === 0}
                              aria-label="Previous page"
                              className="flex h-9 w-9 touch-manipulation items-center justify-center rounded-lg text-muted transition hover:bg-surface hover:text-foreground disabled:opacity-40"
                            >
                              <ChevronLeft size={18} />
                            </button>
                            <span className="min-w-[4.5rem] text-center text-xs tabular-nums text-muted">
                              Page {previewIndex + 1} of {pageCount}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setPreviewIndex((i) => Math.min(pageCount - 1, i + 1))
                              }
                              disabled={previewIndex >= pageCount - 1}
                              aria-label="Next page"
                              className="flex h-9 w-9 touch-manipulation items-center justify-center rounded-lg text-muted transition hover:bg-surface hover:text-foreground disabled:opacity-40"
                            >
                              <ChevronRight size={18} />
                            </button>
                          </div>
                        </div>

                        <div className="flex justify-center">
                          {previewPage ? (
                            <div
                              data-testid="preview-page"
                              className="relative w-full max-w-[19rem] overflow-hidden rounded-md border border-border bg-white shadow-sm sm:max-w-[22rem] lg:max-w-none"
                              style={{
                                containerType: "inline-size",
                                aspectRatio: `${previewPage.width} / ${previewPage.height}`,
                              }}
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={previewPage.url}
                                alt={`Page ${previewIndex + 1}`}
                                draggable={false}
                                className="absolute inset-0 h-full w-full select-none"
                              />

                              {overlay && previewIsTarget && (
                                watermarkType === "text" ? (
                                  <span
                                    data-testid="preview-watermark"
                                    className="pointer-events-none absolute select-none whitespace-nowrap font-bold leading-none"
                                    style={{
                                      left: `${overlay.left}%`,
                                      top: `${overlay.top}%`,
                                      transform: `translate(-50%, -50%) rotate(${-rotation}deg)`,
                                      fontSize: `${overlay.fontPct}cqw`,
                                      fontFamily: PREVIEW_FONT,
                                      color: color.hex,
                                      opacity,
                                    }}
                                  >
                                    {text}
                                  </span>
                                ) : (
                                  watermarkImage && (
                                    // eslint-disable-next-line @next/next/no-img-element
                                    <img
                                      data-testid="preview-watermark"
                                      src={watermarkImage.previewUrl}
                                      alt=""
                                      draggable={false}
                                      className="pointer-events-none absolute select-none"
                                      style={{
                                        left: `${overlay.left}%`,
                                        top: `${overlay.top}%`,
                                        width: `${overlay.widthPct}%`,
                                        transform: `translate(-50%, -50%) rotate(${-rotation}deg)`,
                                        opacity,
                                      }}
                                    />
                                  )
                                )
                              )}
                            </div>
                          ) : (
                            <div className="flex aspect-[3/4] w-full max-w-[19rem] items-center justify-center rounded-md border border-border bg-surface">
                              <LoaderCircle size={20} className="animate-spin text-muted" />
                            </div>
                          )}
                        </div>

                        <p className="mt-2 min-h-4 text-center text-xs text-muted">
                          {!previewIsTarget
                            ? "This page won't be watermarked."
                            : "Shows how the watermark will look."}
                        </p>
                      </div>

                      {error && (
                        <p
                          role="alert"
                          className="rounded-xl border border-red-500/20 bg-red-500/5 p-3 text-sm text-red-600"
                        >
                          {error}
                        </p>
                      )}

                      {!isPhone && actions}
                    </div>

                    {/* Settings */}
                    <div className="order-2 space-y-6 lg:order-1">
                      {/* Type */}
                      <div className="space-y-3">
                        <SectionTitle>Watermark type</SectionTitle>
                        <Segmented
                          label="Watermark type"
                          value={watermarkType}
                          onChange={setWatermarkType}
                          options={[
                            { id: "text", label: "Text watermark" },
                            { id: "image", label: "Image watermark" },
                          ]}
                        />
                      </div>

                      {/* Text or picture */}
                      {watermarkType === "text" ? (
                        <div key="text-watermark" className="space-y-4">
                          <div className="space-y-2">
                            <label
                              htmlFor="wm-text"
                              className="text-sm font-medium text-foreground"
                            >
                              Watermark text
                            </label>
                            <input
                              id="wm-text"
                              type="text"
                              value={watermarkText}
                              onChange={(event) => setWatermarkText(event.target.value)}
                              placeholder="Enter watermark text"
                              maxLength={80}
                              autoCapitalize="characters"
                              autoCorrect="off"
                              className={`w-full rounded-xl border bg-surface px-4 py-3 text-base text-foreground outline-none transition sm:text-sm ${
                                badChars.length > 0
                                  ? "border-red-500/60 focus:border-red-500"
                                  : "border-border focus:border-primary"
                              }`}
                            />
                            {badChars.length > 0 && (
                              <p role="alert" className="text-xs text-red-600">
                                This font can't draw {badChars.slice(0, 5).join(" ")}
                                {badChars.length > 5 ? " and others" : ""}. Use letters,
                                numbers and common symbols, or a picture watermark.
                              </p>
                            )}
                          </div>

                          <div
                            role="radiogroup"
                            aria-label="Text colour"
                            className="flex items-center gap-3"
                          >
                            <span className="text-sm font-medium text-foreground">
                              Colour
                            </span>
                            <div className="flex gap-2.5">
                              {COLORS.map((item) => (
                                <button
                                  key={item.id}
                                  type="button"
                                  role="radio"
                                  aria-checked={colorId === item.id}
                                  aria-label={item.label}
                                  title={item.label}
                                  onClick={() => setColorId(item.id)}
                                  className={`flex h-9 w-9 touch-manipulation items-center justify-center rounded-full border-2 transition ${
                                    colorId === item.id
                                      ? "border-primary"
                                      : "border-transparent hover:border-border"
                                  }`}
                                >
                                  <span
                                    className="block h-6 w-6 rounded-full border border-black/10"
                                    style={{ backgroundColor: item.hex }}
                                  />
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div key="image-watermark" className="space-y-2">
                          <span className="text-sm font-medium text-foreground">
                            Watermark picture
                          </span>

                          <input
                            ref={imageInput}
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            onChange={(event) => chooseImage(event.target.files?.[0])}
                            className="sr-only"
                            tabIndex={-1}
                            aria-hidden="true"
                          />

                          {watermarkImage ? (
                            <div className="flex items-center gap-3 rounded-xl border border-border bg-surface p-3">
                              <div
                                className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border"
                                style={{
                                  backgroundColor: "#ffffff",
                                  backgroundImage:
                                    "linear-gradient(45deg,#e5e7eb 25%,transparent 25%,transparent 75%,#e5e7eb 75%),linear-gradient(45deg,#e5e7eb 25%,transparent 25%,transparent 75%,#e5e7eb 75%)",
                                  backgroundSize: "10px 10px",
                                  backgroundPosition: "0 0, 5px 5px",
                                }}
                              >
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={watermarkImage.previewUrl}
                                  alt=""
                                  className="max-h-full max-w-full object-contain"
                                />
                              </div>

                              <div className="min-w-0 flex-1">
                                <p className="line-clamp-1 break-all text-sm font-medium">
                                  {watermarkImage.name}
                                </p>
                                <p className="text-xs text-muted">
                                  {watermarkImage.width} × {watermarkImage.height} px
                                </p>
                              </div>

                              <div className="flex shrink-0 gap-1">
                                <button
                                  type="button"
                                  onClick={() => imageInput.current?.click()}
                                  className="min-h-10 touch-manipulation rounded-lg px-3 text-xs font-medium text-muted transition hover:bg-surface-secondary hover:text-foreground"
                                >
                                  Change
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setWatermarkImage(null)}
                                  aria-label="Remove picture"
                                  className="flex h-10 w-10 touch-manipulation items-center justify-center rounded-lg text-muted transition hover:bg-surface-secondary hover:text-red-500"
                                >
                                  <X size={16} />
                                </button>
                              </div>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => imageInput.current?.click()}
                              disabled={imageLoading}
                              className="flex min-h-24 w-full touch-manipulation flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-border bg-surface px-4 py-5 text-sm text-muted transition hover:border-primary hover:text-foreground disabled:opacity-60"
                            >
                              {imageLoading ? (
                                <LoaderCircle size={20} className="animate-spin" />
                              ) : (
                                <ImagePlus size={20} />
                              )}
                              <span className="font-medium">
                                {imageLoading ? "Reading picture..." : "Choose a picture"}
                              </span>
                              <span className="text-xs">
                                PNG, JPG or WebP. A PNG with a see-through background works best.
                              </span>
                            </button>
                          )}
                        </div>
                      )}

                      {/* Look */}
                      <div className="space-y-5">
                        <Slider
                          id="wm-opacity"
                          label="Opacity"
                          value={opacity}
                          min={0.05}
                          max={1}
                          step={0.05}
                          display={`${Math.round(opacity * 100)}%`}
                          onChange={setOpacity}
                        />

                        {watermarkType === "text" ? (
                          <Slider
                            key="font-size"
                            id="wm-size"
                            label="Font size"
                            value={fontSize}
                            min={12}
                            max={100}
                            step={2}
                            display={`${fontSize}`}
                            onChange={setFontSize}
                          />
                        ) : (
                          <Slider
                            key="image-size"
                            id="wm-size"
                            label="Picture size"
                            value={imageSize}
                            min={10}
                            max={90}
                            step={5}
                            display={`${imageSize}%`}
                            onChange={setImageSize}
                          />
                        )}
                      </div>

                      {/* Layout and angle */}
                      <div className="space-y-4">
                        <div className="space-y-3">
                          <SectionTitle>Layout</SectionTitle>
                          <Segmented
                            label="Layout"
                            value={
                              rotation === -45
                                ? "diagonal"
                                : rotation === 0
                                ? "horizontal"
                                : null
                            }
                            onChange={(id) => setRotation(id === "diagonal" ? -45 : 0)}
                            options={[
                              { id: "diagonal", label: "Diagonal" },
                              { id: "horizontal", label: "Horizontal" },
                            ]}
                          />
                        </div>

                        <Slider
                          id="wm-angle"
                          label="Custom angle"
                          value={rotation}
                          min={-90}
                          max={90}
                          step={5}
                          display={`${rotation}°`}
                          onChange={setRotation}
                        />
                      </div>

                      {/* Position */}
                      <div className="space-y-3">
                        <div className="flex items-baseline justify-between">
                          <SectionTitle>Position</SectionTitle>
                          <span className="text-sm text-muted">
                            {POSITION_GRID.find((p) => p.id === position)?.label}
                          </span>
                        </div>

                        <div className="flex items-center gap-5 rounded-2xl border border-border bg-surface-secondary p-4">
                          <div
                            role="radiogroup"
                            aria-label="Watermark position"
                            className="grid aspect-[3/4] w-28 shrink-0 grid-cols-3 grid-rows-3 gap-1.5 rounded-lg border border-border bg-surface p-2 shadow-sm"
                          >
                            {POSITION_GRID.map((option) => {
                              const selected = position === option.id;

                              return (
                                <button
                                  key={option.id}
                                  type="button"
                                  role="radio"
                                  aria-checked={selected}
                                  aria-label={option.label}
                                  title={option.label}
                                  onClick={() => setPosition(option.id)}
                                  className={`flex touch-manipulation items-center justify-center rounded-md transition ${
                                    selected
                                      ? "bg-primary"
                                      : "bg-border/60 hover:bg-primary/40"
                                  }`}
                                >
                                  {selected && (
                                    <span
                                      className="block h-1 w-5 rounded-full bg-primary-foreground"
                                      style={{ transform: `rotate(${-rotation}deg)` }}
                                    />
                                  )}
                                </button>
                              );
                            })}
                          </div>

                          <p className="text-xs leading-relaxed text-muted">
                            Click a square to choose where the watermark goes on the
                            page. The small bar shows the current angle.
                          </p>
                        </div>
                      </div>

                      {/* Pages */}
                      <div className="space-y-3">
                        <SectionTitle>Apply watermark to</SectionTitle>
                        <Segmented
                          label="Pages to watermark"
                          value={applyTo}
                          onChange={setApplyTo}
                          options={[
                            { id: "all", label: "All pages" },
                            { id: "selected", label: "Selected pages" },
                          ]}
                        />

                        {applyTo === "selected" && (
                          <div className="space-y-3">
                            <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0">
                              {quickSelects.map((item) => (
                                <button
                                  key={item.label}
                                  type="button"
                                  onClick={() => setPageSelection(item.pages)}
                                  className="min-h-10 shrink-0 touch-manipulation whitespace-nowrap rounded-full border border-border bg-surface px-3.5 py-2 text-xs font-medium text-foreground transition hover:border-primary hover:bg-primary/10 sm:min-h-0 sm:py-1.5"
                                >
                                  {item.label}
                                </button>
                              ))}
                            </div>

                            <input
                              type="text"
                              inputMode="text"
                              aria-label="Pages to watermark"
                              value={selectedPages}
                              onChange={(event) => setSelectedPages(event.target.value)}
                              placeholder={`Example: 1, 3, 5-8 (this PDF has ${pageCount} ${pagesWord})`}
                              className={`w-full rounded-xl border bg-surface px-4 py-3 text-base text-foreground outline-none sm:text-sm ${
                                parsedPages.error
                                  ? "border-red-500/60 focus:border-red-500"
                                  : "border-border focus:border-primary"
                              }`}
                            />

                            <p
                              className={`text-xs ${
                                parsedPages.error ? "text-red-600" : "text-muted"
                              }`}
                              aria-live="polite"
                            >
                              {parsedPages.error
                                ? parsedPages.error
                                : parsedPages.empty
                                ? "Type page numbers or ranges, or pick pages below."
                                : `${parsedPages.pages.length} of ${plural(
                                    pageCount,
                                    "page"
                                  )} selected`}
                            </p>

                            {isPhone ? (
                              <button
                                type="button"
                                onClick={() => setSheetOpen(true)}
                                className="flex min-h-12 w-full touch-manipulation items-center justify-between gap-3 rounded-xl border border-border bg-surface px-4 py-3 text-left"
                              >
                                <span className="flex items-center gap-3">
                                  <Images size={18} className="text-muted" />
                                  <span className="text-sm font-medium">
                                    Choose pages visually
                                  </span>
                                </span>
                                <ChevronRight size={18} className="text-muted" />
                              </button>
                            ) : (
                              <div
                                key={pdfFile.name + pageCount}
                                className="grid max-h-72 grid-cols-3 gap-3 overflow-y-auto rounded-2xl border border-border bg-surface-secondary p-3 sm:grid-cols-4"
                              >
                                {allPages.map((index) => (
                                  <PageThumb
                                    key={index}
                                    index={index}
                                    selected={selectedSet.has(index)}
                                    onToggle={togglePage}
                                    getThumb={getThumb}
                                  />
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </section>

                {isDesktop && canScrollDown && (
                  <div
                    className="pointer-events-none absolute inset-x-px bottom-px flex justify-center rounded-b-3xl px-6 pb-3 pt-12"
                    style={{
                      background:
                        "linear-gradient(to top, var(--color-surface, #fff) 35%, transparent)",
                    }}
                  >
                    <button
                      type="button"
                      onClick={scrollDown}
                      className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-3.5 py-1.5 text-xs font-medium text-muted shadow-sm transition-colors hover:text-foreground"
                    >
                      Scroll for more options
                      <ChevronDown size={14} className="animate-bounce" />
                    </button>
                  </div>
                )}
              </div>
            )
          }
          bottomAd={<AdSlot placement="tool" />}
          footer={
            <>
              <ShieldCheck size={15} />
              Files are processed securely in your browser.
            </>
          }
        />
      </div>

      {pdfFile &&
        isPhone &&
        createPortal(
          <div className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 shadow-[0_-8px_24px_rgba(0,0,0,0.08)] backdrop-blur">
            {actions}
          </div>,
          document.body
        )}

      {sheetOpen && isPhone && (
        <PageSheet
          pageCount={pageCount}
          selected={selectedSet}
          chips={sheetChips}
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