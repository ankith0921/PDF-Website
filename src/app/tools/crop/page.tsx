"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";
import { PDFDocument, PDFName } from "pdf-lib";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Crop,
  Download,
  Eye,
  Info,
  LayoutGrid,
  LoaderCircle,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";

import SiteHeader from "@/components/site-header";
import FileDropzone from "@/components/upload/file-dropzone";
import ToolWorkspace from "@/components/workspace/tool-workspace";
import PdfPreview from "@/components/workspace/pdf-preview";
import AdSlot from "@/components/ads/ad-slot";

/* ------------------------------------------------------------------ */
/* Changing the PDF                                                     */
/* ------------------------------------------------------------------ */

/**
 * The part of a page to keep, as fractions (0 to 1) of the page as it is shown,
 * measured from the top left. It is the same on pages of any size.
 */
interface CropBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Turns a box on the page as shown into a rectangle in the page's own coordinates. */
function toPageRect(box: CropBox, view: Rect, rotation: number): Rect {
  const width = view.x1 - view.x0;
  const height = view.y1 - view.y0;

  // Where a point (fx, fy) of the shown page sits in the page's own coordinates.
  const point = (fx: number, fy: number): [number, number] => {
    switch (rotation) {
      case 90:
        return [view.x0 + fy * width, view.y0 + fx * height];
      case 180:
        return [view.x1 - fx * width, view.y0 + fy * height];
      case 270:
        return [view.x1 - fy * width, view.y1 - fx * height];
      default:
        return [view.x0 + fx * width, view.y1 - fy * height];
    }
  };

  const [ax, ay] = point(box.left, box.top);
  const [bx, by] = point(box.right, box.bottom);

  return {
    x0: Math.min(ax, bx),
    y0: Math.min(ay, by),
    x1: Math.max(ax, bx),
    y1: Math.max(ay, by),
  };
}

const round = (n: number) => Math.round(n * 100) / 100;

const isValidBox = (box: CropBox | undefined): box is CropBox =>
  Boolean(box) &&
  box!.right - box!.left > 0.001 &&
  box!.bottom - box!.top > 0.001 &&
  box!.left >= -0.0001 &&
  box!.top >= -0.0001 &&
  box!.right <= 1.0001 &&
  box!.bottom <= 1.0001;

/**
 * Crops pages of a PDF. `boxes[i]` is the area to keep on page i, and `pages`
 * holds the zero-based numbers of the pages to crop. Pages that are not listed
 * are left as they are, and the document's title, author and other details are
 * kept. The area outside the box is hidden by the page boundaries, not erased
 * from the file.
 */
async function cropPdfPages(
  input: ArrayBuffer | Uint8Array,
  boxes: CropBox[],
  pages: number[]
): Promise<Uint8Array> {
  const pdf = await PDFDocument.load(input, { updateMetadata: false });
  const all = pdf.getPages();

  if (pages.length === 0 || pages.some((p) => !Number.isInteger(p) || p < 0 || p >= all.length)) {
    throw new Error("Invalid page selection");
  }
  if (pages.some((p) => !isValidBox(boxes[p]))) {
    throw new Error("Invalid crop area");
  }

  for (const index of new Set(pages)) {
    const page = all[index];
    const box = boxes[index];

    // The part of the page that is shown now.
    const media = page.getMediaBox();
    const crop = page.getCropBox();
    const view: Rect = {
      x0: Math.max(media.x, crop.x),
      y0: Math.max(media.y, crop.y),
      x1: Math.min(media.x + media.width, crop.x + crop.width),
      y1: Math.min(media.y + media.height, crop.y + crop.height),
    };

    const rotation = ((page.getRotation().angle % 360) + 360) % 360;
    const rect = toPageRect(box, view, rotation);

    const x = round(rect.x0);
    const y = round(rect.y0);
    const width = Math.max(1, round(rect.x1 - rect.x0));
    const height = Math.max(1, round(rect.y1 - rect.y0));

    page.setMediaBox(x, y, width, height);
    page.setCropBox(x, y, width, height);

    // These would otherwise reach outside the new page.
    for (const key of ["TrimBox", "BleedBox", "ArtBox"]) page.node.delete(PDFName.of(key));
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

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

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

/** The area kept when a file is first opened. */
const START_BOX: CropBox = { left: 0.06, top: 0.06, right: 0.94, bottom: 0.94 };

/** Smallest area that can be kept, as a share of the page. */
const MIN_SHARE = 0.04;

interface PageSize {
  /** In points, as the page is shown. */
  width: number;
  height: number;
}

type Unit = "mm" | "in";

const formatLength = (points: number, unit: Unit) =>
  (unit === "mm" ? (points * 25.4) / 72 : points / 72).toFixed(unit === "mm" ? 1 : 2);

/** US paper sizes are shown in inches, everything else in millimetres. */
function looksImperial(size: PageSize): boolean {
  const near = (a: number, b: number) => Math.abs(a - b) < 2;
  return [
    [612, 792],
    [612, 1008],
    [792, 1224],
    [522, 756],
  ].some(
    ([w, h]) =>
      (near(size.width, w) && near(size.height, h)) ||
      (near(size.width, h) && near(size.height, w))
  );
}

const sameBox = (a: CropBox, b: CropBox) =>
  Math.abs(a.left - b.left) < 0.0005 &&
  Math.abs(a.top - b.top) < 0.0005 &&
  Math.abs(a.right - b.right) < 0.0005 &&
  Math.abs(a.bottom - b.bottom) < 0.0005;

const keepsWholePage = (box: CropBox) =>
  box.left < 0.002 && box.top < 0.002 && box.right > 0.998 && box.bottom > 0.998;

const chipClass = (active: boolean) =>
  `min-h-10 shrink-0 touch-manipulation whitespace-nowrap rounded-full border px-3.5 text-xs font-medium transition disabled:opacity-50 sm:min-h-9 ${
    active
      ? "border-primary bg-primary text-primary-foreground"
      : "border-border bg-surface hover:border-primary hover:bg-primary/10"
  }`;

/**
 * Finds where the content of the given pages is, by looking for anything that
 * isn't white. Returns the area that holds all of it, with a little room around.
 */
async function findContent(
  doc: PDFDocumentProxy,
  pages: number[],
  isCancelled: () => boolean,
  onProgress: (done: number, total: number) => void
): Promise<CropBox | null> {
  // Up to 60 pages, spread evenly, so a long PDF doesn't take too long.
  const picked =
    pages.length <= 60
      ? pages
      : Array.from({ length: 60 }, (_, i) => pages[Math.floor((i * pages.length) / 60)]);

  let left = 1;
  let top = 1;
  let right = 0;
  let bottom = 0;
  let found = false;

  for (let i = 0; i < picked.length; i++) {
    if (isCancelled()) return null;
    onProgress(i + 1, picked.length);

    const page = await doc.getPage(picked[i] + 1);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: 480 / base.width });

    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.ceil(viewport.width));
    canvas.height = Math.max(1, Math.ceil(viewport.height));
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) continue;

    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas, canvasContext: context, viewport } as never).promise;
    page.cleanup();

    const { data, width, height } = context.getImageData(0, 0, canvas.width, canvas.height);
    canvas.width = canvas.height = 0;

    // Count what isn't white in every row and column, and ignore single specks.
    const rows = new Uint16Array(height);
    const columns = new Uint16Array(width);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const at = (y * width + x) * 4;
        if (data[at] < 238 || data[at + 1] < 238 || data[at + 2] < 238) {
          rows[y]++;
          columns[x]++;
        }
      }
    }

    const first = (counts: Uint16Array) => counts.findIndex((n) => n >= 2);
    const last = (counts: Uint16Array) => {
      for (let k = counts.length - 1; k >= 0; k--) if (counts[k] >= 2) return k;
      return -1;
    };

    const x0 = first(columns);
    const x1 = last(columns);
    const y0 = first(rows);
    const y1 = last(rows);
    if (x0 < 0 || y0 < 0 || x1 < x0 || y1 < y0) continue;

    found = true;
    left = Math.min(left, x0 / width);
    right = Math.max(right, (x1 + 1) / width);
    top = Math.min(top, y0 / height);
    bottom = Math.max(bottom, (y1 + 1) / height);
  }

  if (!found) return null;

  const room = 0.012;
  return {
    left: clamp(left - room, 0, 1),
    top: clamp(top - room, 0, 1),
    right: clamp(right + room, 0, 1),
    bottom: clamp(bottom + room, 0, 1),
  };
}

/* ------------------------------------------------------------------ */
/* The page with the crop area                                         */
/* ------------------------------------------------------------------ */

type Handle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

interface Drag {
  mode: "move" | "new" | Handle;
  pointerId: number;
  startX: number;
  startY: number;
  startBox: CropBox;
}

const HANDLES: { id: Handle; left: string; top: string; cursor: string }[] = [
  { id: "nw", left: "0%", top: "0%", cursor: "nwse-resize" },
  { id: "n", left: "50%", top: "0%", cursor: "ns-resize" },
  { id: "ne", left: "100%", top: "0%", cursor: "nesw-resize" },
  { id: "e", left: "100%", top: "50%", cursor: "ew-resize" },
  { id: "se", left: "100%", top: "100%", cursor: "nwse-resize" },
  { id: "s", left: "50%", top: "100%", cursor: "ns-resize" },
  { id: "sw", left: "0%", top: "100%", cursor: "nesw-resize" },
  { id: "w", left: "0%", top: "50%", cursor: "ew-resize" },
];

function CropViewer({
  doc,
  pageIndex,
  box,
  ratio,
  onBox,
  onPageSize,
  disabled,
}: {
  doc: PDFDocumentProxy | null;
  pageIndex: number;
  box: CropBox;
  /** Width divided by height, as drawn on the page, or null to resize freely. */
  ratio: number | null;
  onBox: (box: CropBox) => void;
  onPageSize: (size: PageSize) => void;
  disabled: boolean;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<Drag | null>(null);

  const [available, setAvailable] = useState({ width: 0, height: 0 });
  const [base, setBase] = useState<PageSize | null>(null);
  const [drawn, setDrawn] = useState(false);

  // How much room there is. Changes of a few pixels are ignored, so a
  // scrollbar appearing can't make the page redraw again and again.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;

    const update = () => {
      const width = Math.floor(el.clientWidth);
      const height = Math.floor(el.clientHeight);
      setAvailable((prev) =>
        Math.abs(prev.width - width) < 3 && Math.abs(prev.height - height) < 3
          ? prev
          : { width, height }
      );
    };

    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // The size of the page as it is shown.
  useEffect(() => {
    if (!doc) return;
    let cancelled = false;

    doc.getPage(pageIndex + 1).then((page) => {
      if (cancelled) return;
      const view = page.getViewport({ scale: 1 });
      const size = { width: view.width, height: view.height };
      setBase(size);
      onPageSize(size);
      page.cleanup();
    });

    return () => {
      cancelled = true;
    };
  }, [doc, pageIndex, onPageSize]);

  // Width divided by height of the crop area, as shares of the page.
  const k = ratio && base ? ratio / (base.width / base.height) : null;

  // The whole page is shown, as large as the room allows.
  const padding = 24;
  const roomW = Math.max(0, available.width - padding);
  const roomH = Math.max(0, available.height - padding);
  let cssW = 0;
  let cssH = 0;
  if (base && roomW > 0 && roomH > 0) {
    const scale = Math.min(roomW / base.width, roomH / base.height);
    cssW = Math.floor(base.width * scale);
    cssH = Math.floor(base.height * scale);
  }

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!doc || !base || !canvas || cssW < 20) return;

    let cancelled = false;
    let task: RenderTask | null = null;

    (async () => {
      try {
        const page = await doc.getPage(pageIndex + 1);
        if (cancelled) return;

        const ratio = Math.min(window.devicePixelRatio || 1, 2);
        const view = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: (cssW * ratio) / view.width });

        // Drawn off screen first, so the page never flashes blank.
        const buffer = document.createElement("canvas");
        buffer.width = Math.ceil(viewport.width);
        buffer.height = Math.ceil(viewport.height);
        const context = buffer.getContext("2d");
        if (!context) return;
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, buffer.width, buffer.height);

        task = page.render({ canvas: buffer, canvasContext: context, viewport } as never);
        await task.promise;
        if (cancelled) return;

        canvas.width = buffer.width;
        canvas.height = buffer.height;
        canvas.getContext("2d")?.drawImage(buffer, 0, 0);
        page.cleanup();
        setDrawn(true);
      } catch (error) {
        if ((error as Error)?.name !== "RenderingCancelledException") {
          console.error("Page could not be drawn:", error);
        }
      }
    })();

    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [doc, base, pageIndex, cssW]);

  /* ---------- moving and resizing ---------- */

  const point = (event: ReactPointerEvent<HTMLDivElement>) => {
    const rect = stageRef.current!.getBoundingClientRect();
    return {
      x: clamp((event.clientX - rect.left) / rect.width, 0, 1),
      y: clamp((event.clientY - rect.top) / rect.height, 0, 1),
    };
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled || event.button > 0 || !stageRef.current) return;

    const handle = (event.target as HTMLElement)
      .closest<HTMLElement>("[data-handle]")
      ?.dataset.handle as Handle | undefined;
    const at = point(event);
    const inside = at.x >= box.left && at.x <= box.right && at.y >= box.top && at.y <= box.bottom;

    stageRef.current.setPointerCapture(event.pointerId);
    dragRef.current = {
      mode: handle ?? (inside ? "move" : "new"),
      pointerId: event.pointerId,
      startX: at.x,
      startY: at.y,
      startBox: box,
    };
    event.preventDefault();
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;

    const at = point(event);
    const dx = at.x - drag.startX;
    const dy = at.y - drag.startY;
    const start = drag.startBox;
    const minW = Math.max(MIN_SHARE, 28 / Math.max(cssW, 1));
    const minH = Math.max(MIN_SHARE, 28 / Math.max(cssH, 1));

    let next: CropBox;

    if (drag.mode === "move") {
      const width = start.right - start.left;
      const height = start.bottom - start.top;
      const left = clamp(start.left + dx, 0, 1 - width);
      const top = clamp(start.top + dy, 0, 1 - height);
      next = { left, top, right: left + width, bottom: top + height };
    } else if (k && (drag.mode === "new" || drag.mode.length === 2)) {
      // The shape is locked: the area is resized from the opposite corner.
      let ax: number;
      let ay: number;
      let dirX: number;
      let dirY: number;
      if (drag.mode === "new") {
        if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) return;
        ax = drag.startX;
        ay = drag.startY;
        dirX = dx >= 0 ? 1 : -1;
        dirY = dy >= 0 ? 1 : -1;
      } else {
        dirX = drag.mode.includes("e") ? 1 : -1;
        dirY = drag.mode.includes("s") ? 1 : -1;
        ax = dirX > 0 ? start.left : start.right;
        ay = dirY > 0 ? start.top : start.bottom;
      }

      const limit = Math.min(dirX > 0 ? 1 - ax : ax, (dirY > 0 ? 1 - ay : ay) * k);
      if (limit < 0.01) return;

      let width = Math.max(dirX * (at.x - ax), dirY * (at.y - ay) * k, 0);
      width = clamp(Math.max(width, Math.min(Math.max(minW, minH * k), limit)), 0, limit);

      const x2 = ax + dirX * width;
      const y2 = ay + (dirY * width) / k;
      next = {
        left: Math.min(ax, x2),
        right: Math.max(ax, x2),
        top: Math.min(ay, y2),
        bottom: Math.max(ay, y2),
      };
    } else if (drag.mode === "new") {
      const x0 = Math.min(drag.startX, at.x);
      const x1 = Math.max(drag.startX, at.x);
      const y0 = Math.min(drag.startY, at.y);
      const y1 = Math.max(drag.startY, at.y);
      if (x1 - x0 < 0.01 && y1 - y0 < 0.01) return;

      const right = Math.min(1, Math.max(x1, x0 + minW));
      const bottom = Math.min(1, Math.max(y1, y0 + minH));
      next = {
        left: Math.min(x0, right - minW),
        top: Math.min(y0, bottom - minH),
        right,
        bottom,
      };
    } else {
      next = { ...start };
      if (drag.mode.includes("n")) next.top = clamp(start.top + dy, 0, start.bottom - minH);
      if (drag.mode.includes("s")) next.bottom = clamp(start.bottom + dy, start.top + minH, 1);
      if (drag.mode.includes("w")) next.left = clamp(start.left + dx, 0, start.right - minW);
      if (drag.mode.includes("e")) next.right = clamp(start.right + dx, start.left + minW, 1);
    }

    onBox(next);
  };

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === event.pointerId) dragRef.current = null;
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    const step = event.shiftKey ? 0.05 : 0.005;
    const move = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[
      event.key as "ArrowLeft"
    ];
    if (!move) return;

    event.preventDefault();
    const width = box.right - box.left;
    const height = box.bottom - box.top;
    const left = clamp(box.left + move[0], 0, 1 - width);
    const top = clamp(box.top + move[1], 0, 1 - height);
    onBox({ left, top, right: left + width, bottom: top + height });
  };

  const percent = (value: number) => `${(value * 100).toFixed(3)}%`;
  const frame = {
    left: percent(box.left),
    top: percent(box.top),
    width: percent(box.right - box.left),
    height: percent(box.bottom - box.top),
  };

  return (
    <div
      ref={wrapRef}
      className="relative flex h-[52vh] min-h-[300px] items-center justify-center overflow-hidden rounded-2xl border border-border bg-surface-secondary p-3 lg:h-auto lg:min-h-0 lg:flex-1"
    >
      {cssW > 0 && (
        <div
          ref={stageRef}
          role="group"
          tabIndex={0}
          aria-label="Crop area. Drag the corners to change it, or use the arrow keys to move it."
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onKeyDown={onKeyDown}
          className={`relative shrink-0 touch-none select-none rounded-sm shadow-md outline-none focus-visible:ring-2 focus-visible:ring-primary ${
            disabled ? "cursor-not-allowed" : "cursor-crosshair"
          }`}
          style={{ width: cssW, height: cssH }}
        >
          <div className="absolute inset-0 overflow-hidden bg-white">
            <canvas
              ref={canvasRef}
              className={`h-full w-full transition-opacity ${drawn ? "opacity-100" : "opacity-0"}`}
            />
            {/* Everything outside the area to keep is darkened. */}
            <div
              className="pointer-events-none absolute"
              style={{ ...frame, boxShadow: "0 0 0 9999px rgba(0, 0, 0, 0.5)" }}
            />
          </div>

          {!drawn && (
            <div className="absolute inset-0 flex items-center justify-center">
              <LoaderCircle size={22} className="animate-spin text-muted" />
            </div>
          )}

          <div
            className={`absolute border-2 border-primary ${disabled ? "" : "cursor-move"}`}
            style={frame}
          >
            {/* Thirds, to line things up. */}
            <div className="pointer-events-none absolute inset-0">
              <span className="absolute inset-y-0 left-1/3 w-px bg-white/50" />
              <span className="absolute inset-y-0 left-2/3 w-px bg-white/50" />
              <span className="absolute inset-x-0 top-1/3 h-px bg-white/50" />
              <span className="absolute inset-x-0 top-2/3 h-px bg-white/50" />
            </div>

            {!disabled &&
              HANDLES.filter((handle) => !k || handle.id.length === 2).map((handle) => (
                <span
                  key={handle.id}
                  data-handle={handle.id}
                  className="absolute flex h-8 w-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center"
                  style={{ left: handle.left, top: handle.top, cursor: handle.cursor }}
                >
                  <span className="h-3.5 w-3.5 rounded-full border-2 border-white bg-primary shadow" />
                </span>
              ))}
          </div>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Shapes, like the crop tool on a phone                               */
/* ------------------------------------------------------------------ */

type ShapeId = "free" | "original" | "1:1" | "4:3" | "3:4" | "16:9";

const SHAPES: { id: ShapeId; label: string; ratio: number | null }[] = [
  { id: "free", label: "Free", ratio: null },
  { id: "original", label: "Original", ratio: null },
  { id: "1:1", label: "1:1", ratio: 1 },
  { id: "4:3", label: "4:3", ratio: 4 / 3 },
  { id: "3:4", label: "3:4", ratio: 3 / 4 },
  { id: "16:9", label: "16:9", ratio: 16 / 9 },
];

/**
 * The biggest area of the given shape that fits inside `within`, in the middle of it.
 * `k` is width divided by height, in shares of the page.
 */
function fitShape(box: CropBox, k: number): CropBox {
  const width = box.right - box.left;
  const height = box.bottom - box.top;

  let newWidth = width;
  let newHeight = width / k;
  if (newHeight > height) {
    newHeight = height;
    newWidth = height * k;
  }

  const left = clamp((box.left + box.right) / 2 - newWidth / 2, 0, 1 - newWidth);
  const top = clamp((box.top + box.bottom) / 2 - newHeight / 2, 0, 1 - newHeight);
  return { left, top, right: left + newWidth, bottom: top + newHeight };
}

/* ------------------------------------------------------------------ */
/* One page thumbnail                                                  */
/* ------------------------------------------------------------------ */

function CropThumb({
  index,
  current,
  checked,
  box,
  getThumb,
  onGo,
  onToggle,
  disabled,
}: {
  index: number; // zero-based
  current: boolean;
  checked: boolean;
  box: CropBox;
  getThumb: (index: number) => Promise<string>;
  onGo: (index: number) => void;
  onToggle: (index: number) => void;
  disabled: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [aspect, setAspect] = useState(3 / 4);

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
      { rootMargin: "200px" }
    );

    observer.observe(el);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [getThumb, index, src]);

  const percent = (value: number) => `${(value * 100).toFixed(2)}%`;
  const frame = {
    left: percent(box.left),
    top: percent(box.top),
    width: percent(box.right - box.left),
    height: percent(box.bottom - box.top),
  };

  return (
    <div ref={ref} data-thumb={index} className="relative w-full">
      <button
        type="button"
        onClick={() => onGo(index)}
        aria-label={`Show page ${index + 1}`}
        aria-current={current ? "page" : undefined}
        className={`relative block w-full touch-manipulation overflow-hidden rounded-lg border-2 bg-white transition ${
          current ? "border-primary shadow-md" : "border-border hover:border-primary/60"
        } ${checked ? "" : "opacity-45"}`}
        style={{ aspectRatio: String(aspect) }}
      >
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={src}
            alt=""
            draggable={false}
            onLoad={(event) => {
              const { naturalWidth, naturalHeight } = event.currentTarget;
              if (naturalWidth && naturalHeight) setAspect(naturalWidth / naturalHeight);
            }}
            className="h-full w-full select-none object-contain"
          />
        ) : (
          <span className="block h-full w-full animate-pulse bg-border/40" />
        )}

        {/* What will be left of this page. */}
        {checked && src && (
          <span className="pointer-events-none absolute inset-0 overflow-hidden">
            <span
              className="absolute border border-primary"
              style={{ ...frame, boxShadow: "0 0 0 999px rgba(0, 0, 0, 0.45)" }}
            />
          </span>
        )}
      </button>

      <button
        type="button"
        role="checkbox"
        aria-checked={checked}
        aria-label={`Crop page ${index + 1}`}
        onClick={() => onToggle(index)}
        disabled={disabled}
        className={`absolute right-1 top-1 flex h-6 w-6 touch-manipulation items-center justify-center rounded-full border-2 shadow-sm before:absolute before:-inset-2.5 before:content-[''] disabled:opacity-60 ${
          checked
            ? "border-primary bg-primary text-primary-foreground"
            : "border-white bg-black/35 text-transparent"
        }`}
      >
        <Check size={13} strokeWidth={3} />
      </button>

      <span
        className={`mt-1 block text-center text-[11px] ${
          current ? "font-semibold text-foreground" : "text-muted"
        }`}
      >
        {index + 1}
      </span>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Choosing pages from thumbnails                                      */
/* ------------------------------------------------------------------ */

function PagesSheet({
  pageCount,
  pageIndex,
  selected,
  boxes,
  getThumb,
  onGo,
  onToggle,
  onChoose,
  onClose,
}: {
  pageCount: number;
  pageIndex: number;
  selected: Set<number>;
  boxes: CropBox[];
  getThumb: (index: number) => Promise<string>;
  onGo: (index: number) => void;
  onToggle: (index: number) => void;
  onChoose: (pages: number[]) => void;
  onClose: () => void;
}) {
  // The page behind doesn't scroll, and Escape closes the sheet.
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

  const all = Array.from({ length: pageCount }, (_, i) => i);
  const chips = [
    { label: "This page", pages: [pageIndex] },
    { label: "All", pages: all },
    { label: "Odd", pages: all.filter((i) => i % 2 === 0) },
    { label: "Even", pages: all.filter((i) => i % 2 === 1) },
    { label: "None", pages: [] as number[] },
  ];

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-6"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Choose the pages to crop"
        className="flex h-full w-full flex-col bg-surface sm:h-[min(85vh,760px)] sm:max-w-4xl sm:rounded-3xl sm:border sm:border-border sm:shadow-xl"
      >
        <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-6">
          <div className="min-w-0">
            <h2 className="font-semibold">Pages to crop</h2>
            <p className="text-xs text-muted" aria-live="polite">
              {selected.size} of {pageCount} selected
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            autoFocus
            className="min-h-10 shrink-0 rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover"
          >
            Done
          </button>
        </div>

        <div className="flex gap-2 overflow-x-auto px-4 py-3 [scrollbar-width:none] sm:px-6">
          {chips.map((chip) => (
            <button
              key={chip.label}
              type="button"
              onClick={() => onChoose(chip.pages)}
              className={chipClass(false)}
            >
              {chip.label}
            </button>
          ))}
        </div>

        <div className="grid min-h-0 flex-1 grid-cols-3 content-start gap-3 overflow-y-auto overscroll-contain px-4 pb-4 sm:grid-cols-4 sm:gap-4 sm:px-6 lg:grid-cols-5">
          {all.map((index) => (
            <CropThumb
              key={index}
              index={index}
              current={index === pageIndex}
              checked={selected.has(index)}
              box={boxes[index] ?? START_BOX}
              getThumb={getThumb}
              onGo={onGo}
              onToggle={onToggle}
              disabled={false}
            />
          ))}
        </div>

        <p className="border-t border-border px-4 py-2.5 text-xs text-muted sm:px-6">
          Tap a page to open it and set its crop. Tap its circle to include or skip it.
        </p>
      </div>
    </div>,
    document.body
  );
}

/* ------------------------------------------------------------------ */
/* The page                                                            */
/* ------------------------------------------------------------------ */

export default function CropPDFPage() {
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [pageIndex, setPageIndex] = useState(0);
  const [pageDraft, setPageDraft] = useState<string | null>(null);
  const [pageSize, setPageSize] = useState<PageSize | null>(null);

  const [boxes, setBoxes] = useState<CropBox[]>([]);
  const [unitChoice, setUnitChoice] = useState<Unit | null>(null);
  const [isPagesOpen, setIsPagesOpen] = useState(false);
  const [shape, setShape] = useState<ShapeId>("free");
  const [selected, setSelected] = useState<Set<number>>(() => new Set());

  const [isLoading, setIsLoading] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [scan, setScan] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [resultBlob, setResultBlob] = useState<Blob | null>(null);
  const [resultPages, setResultPages] = useState(0);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);

  const isDesktop = useMediaQuery("(min-width: 1024px)");
  // Below the large-screen layout the action buttons sit in a bar at the bottom of the screen.
  const useBar = !isDesktop;

  const loadCounter = useRef(0);
  const scanCounter = useRef(0);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const docRef = useRef<PDFDocumentProxy | null>(null);
  const thumbCache = useRef(new Map<number, string>());

  const showNotice = (message: string) => {
    setNotice(message);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(""), 5000);
  };

  useEffect(() => {
    return () => {
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
      scanCounter.current += 1;
      const open = docRef.current;
      docRef.current = null;
      open?.loadingTask.destroy();
    };
  }, []);

  // Keep the end of the page clear of the fixed action bar.
  useEffect(() => {
    if (!useBar || !pdfFile) return;

    const previous = document.body.style.paddingBottom;
    document.body.style.paddingBottom = "160px";
    return () => {
      document.body.style.paddingBottom = previous;
    };
  }, [useBar, pdfFile]);

  /* ---------- what will be cropped ---------- */

  const allPages = useMemo(() => Array.from({ length: pageCount }, (_, i) => i), [pageCount]);
  const cropPages = useMemo(() => [...selected].sort((a, b) => a - b), [selected]);
  const currentIsCropped = selected.has(pageIndex);

  // Every page has its own area to keep. This is the one on the page being shown.
  const box = boxes[pageIndex] ?? START_BOX;
  const allSame = boxes.length > 0 && boxes.every((other) => sameBox(other, box));
  const unit: Unit = unitChoice ?? (pageSize && looksImperial(pageSize) ? "in" : "mm");

  const clearResult = useCallback(() => {
    setResultBlob(null);
    setIsPreviewOpen(false);
    setError("");
  }, []);

  const updateBox = useCallback(
    (next: CropBox) => {
      setBoxes((previous) => {
        const copy = previous.slice();
        copy[pageIndex] = next;
        return copy;
      });
      clearResult();
    },
    [pageIndex, clearResult]
  );

  const applyToAll = () => {
    setBoxes((previous) => previous.map(() => box));
    clearResult();
  };

  const changeSelection = (pages: number[]) => {
    setSelected(new Set(pages));
    clearResult();
  };

  const togglePage = (index: number) => {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
    clearResult();
  };

  const goToPage = (index: number) => {
    setPageIndex(clamp(index, 0, Math.max(0, pageCount - 1)));
    setPageDraft(null);
  };

  /* ---------- the shape of the crop area ---------- */

  const pageAspect = pageSize ? pageSize.width / pageSize.height : null;

  const shapeRatio = (id: ShapeId): number | null => {
    if (id === "free") return null;
    if (id === "original") return pageAspect;
    return SHAPES.find((item) => item.id === id)?.ratio ?? null;
  };

  const chooseShape = (id: ShapeId) => {
    setShape(id);
    const ratio = shapeRatio(id);
    // Like the crop tool on a phone: each shape starts from a fresh, centred area.
    if (ratio && pageAspect) updateBox(fitShape(START_BOX, ratio / pageAspect));
  };

  /* ---------- thumbnails ---------- */

  const getThumb = useCallback(async (index: number) => {
    const cached = thumbCache.current.get(index);
    if (cached) return cached;

    const open = docRef.current;
    if (!open) throw new Error("No document");

    const page = await open.getPage(index + 1);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: 240 / base.width });

    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("No canvas");

    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas, canvasContext: context, viewport } as never).promise;
    page.cleanup();

    const url = canvas.toDataURL("image/jpeg", 0.75);
    thumbCache.current.set(index, url);
    return url;
  }, []);

  /* ---------- finding the content ---------- */

  const handleAutoTrim = async () => {
    if (!doc || scan) return;

    const id = ++scanCounter.current;
    setScan({ done: 0, total: 1 });

    try {
      const found = await findContent(
        doc,
        [pageIndex],
        () => scanCounter.current !== id,
        (done, total) => setScan({ done, total })
      );
      if (scanCounter.current !== id) return;

      if (!found) {
        showNotice("No content was found on this page, so there is nothing to trim to.");
      } else if (
        found.left < 0.02 &&
        found.top < 0.02 &&
        found.right > 0.98 &&
        found.bottom > 0.98
      ) {
        showNotice("The content already reaches the edges of this page, so there are no margins to trim.");
      } else {
        setShape("free");
        updateBox(found);
      }
    } catch (err) {
      console.error("Finding content failed:", err);
      if (scanCounter.current === id) showNotice("Couldn't find the content on this page.");
    } finally {
      if (scanCounter.current === id) setScan(null);
    }
  };

  /* ---------- the file ---------- */

  const resetFile = () => {
    loadCounter.current += 1;
    scanCounter.current += 1;
    const open = docRef.current;
    docRef.current = null;
    open?.loadingTask.destroy();
    thumbCache.current.clear();

    setDoc(null);
    setPdfFile(null);
    setPageCount(0);
    setPageIndex(0);
    setPageSize(null);
    setBoxes([]);
    setUnitChoice(null);
    setIsPagesOpen(false);
    setShape("free");
    setSelected(new Set());
    setScan(null);
    clearResult();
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

      let opened: PDFDocumentProxy;
      try {
        opened = await task.promise;
      } catch (err) {
        task.destroy();
        throw err;
      }

      if (loadCounter.current !== id) {
        task.destroy();
        return;
      }

      scanCounter.current += 1;
      const previous = docRef.current;
      docRef.current = opened;
      previous?.loadingTask.destroy();
      thumbCache.current.clear();

      setDoc(opened);
      setPdfFile(file);
      setPageCount(opened.numPages);
      setPageIndex(0);
      setPageSize(null);
      setBoxes(Array.from({ length: opened.numPages }, () => START_BOX));
      setUnitChoice(null);
      setShape("free");
      setSelected(new Set(Array.from({ length: opened.numPages }, (_, i) => i)));
      setScan(null);
      clearResult();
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

  /* ---------- cropping ---------- */

  // Pages whose area is the whole page would come out unchanged.
  const nothingToCrop = cropPages.every((index) => keepsWholePage(boxes[index] ?? START_BOX));

  const blocker =
    isProcessing || scan
      ? ""
      : cropPages.length === 0
      ? "Select at least one page to crop."
      : nothingToCrop
      ? "Drag the corners to choose the area to keep."
      : "";

  const canCrop =
    Boolean(pdfFile) && !isProcessing && !scan && !nothingToCrop && cropPages.length > 0;

  const handleCrop = async () => {
    if (!pdfFile || !canCrop) return;

    setIsProcessing(true);
    setError("");
    setResultBlob(null);

    try {
      const bytes = await cropPdfPages(await pdfFile.arrayBuffer(), boxes, cropPages);

      const buffer = new ArrayBuffer(bytes.byteLength);
      new Uint8Array(buffer).set(bytes);

      setResultPages(cropPages.length);
      setResultBlob(new Blob([buffer], { type: "application/pdf" }));
    } catch (err) {
      console.error("Crop failed:", err);
      setError("Couldn't crop this PDF. Please try another file.");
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
    link.download = `${baseName}-cropped.pdf`;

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
            Cropped {plural(resultPages, "page")} · {formatSize(resultBlob.size)}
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
            Crop another PDF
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
            onClick={handleCrop}
            disabled={!canCrop}
            className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-primary px-6 py-3.5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-40"
          >
            {isProcessing ? (
              <LoaderCircle size={18} className="animate-spin" />
            ) : (
              <Crop size={18} />
            )}
            {isProcessing
              ? "Cropping..."
              : cropPages.length > 1
              ? `Crop ${plural(cropPages.length, "page")}`
              : "Crop PDF"}
          </button>
        </>
      )}
    </div>
  );

  const keptWidth = pageSize ? (box.right - box.left) * pageSize.width : 0;
  const keptHeight = pageSize ? (box.bottom - box.top) * pageSize.height : 0;
  const sizeText = (width: number, height: number) =>
    `${formatLength(width, unit)} × ${formatLength(height, unit)} ${unit}`;

  /* ---------- render ---------- */

  return (
    <>
      <SiteHeader />

      <ToolWorkspace
        category="Edit PDF"
        title="Crop PDF"
        description="Drag the corners to choose the area to keep, then crop every page, or only the ones you pick. Preview and download the result."
        hasFiles={Boolean(pdfFile)}
        uploadPanel={
          <FileDropzone
            accept=".pdf,application/pdf"
            multiple={false}
            title="Drop your PDF here"
            description={
              isLoading ? "Reading your PDF..." : "Select a PDF to trim its margins or crop it."
            }
            buttonLabel="Choose PDF file"
            helperText="Your file stays on your device."
            onFilesSelected={handleFileSelected}
          />
        }
        filesPanel={
          pdfFile && (
            <section className="flex h-full min-h-0 flex-1 flex-col overflow-y-auto rounded-3xl border border-border bg-surface p-4 sm:p-6 lg:overflow-hidden">
              {/* Header */}
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="sr-only">Choose the area to keep</h2>
                  <p className="line-clamp-2 break-all text-sm font-semibold">{pdfFile.name}</p>
                  <p className="mt-0.5 text-xs text-muted">
                    {plural(pageCount, "page")} · {formatSize(pdfFile.size)}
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

              <div className="mt-3 flex min-h-0 min-w-0 flex-1 flex-col gap-3">
                {/* The page */}
                <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        aria-label="Previous page"
                        onClick={() => goToPage(pageIndex - 1)}
                        disabled={pageIndex === 0}
                        className="flex h-9 w-9 items-center justify-center rounded-full border border-border bg-surface transition hover:border-primary disabled:opacity-40 sm:h-10 sm:w-10"
                      >
                        <ChevronLeft size={18} />
                      </button>

                      <span className="flex items-center gap-1.5 text-sm text-muted">
                        <span className="hidden sm:inline">Page</span>
                        <input
                          type="text"
                          inputMode="numeric"
                          aria-label="Page number"
                          value={pageDraft ?? String(pageIndex + 1)}
                          onFocus={(event) => {
                            setPageDraft(String(pageIndex + 1));
                            event.currentTarget.select();
                          }}
                          onChange={(event) => {
                            setPageDraft(event.target.value);
                            const number = Number(event.target.value);
                            if (Number.isInteger(number) && number >= 1 && number <= pageCount) {
                              setPageIndex(number - 1);
                            }
                          }}
                          onBlur={() => setPageDraft(null)}
                          className="w-11 rounded-lg border border-border bg-surface py-1.5 text-center text-base text-foreground outline-none focus:border-primary sm:w-12 sm:text-sm"
                        />
                        <span className="sm:hidden">/</span>
                        <span className="hidden sm:inline">of</span> {pageCount}
                      </span>

                      <button
                        type="button"
                        aria-label="Next page"
                        onClick={() => goToPage(pageIndex + 1)}
                        disabled={pageIndex >= pageCount - 1}
                        className="flex h-9 w-9 items-center justify-center rounded-full border border-border bg-surface transition hover:border-primary disabled:opacity-40 sm:h-10 sm:w-10"
                      >
                        <ChevronRight size={18} />
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleAutoTrim}
                        disabled={isProcessing || Boolean(scan)}
                        className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-full border border-border bg-surface px-3 text-xs font-semibold transition hover:border-primary disabled:opacity-50 sm:px-4"
                      >
                        {scan ? (
                          <LoaderCircle size={15} className="animate-spin" />
                        ) : (
                          <Sparkles size={15} />
                        )}
                        {scan ? (
                          "Scanning..."
                        ) : (
                          <>
                            <span className="sm:hidden">Auto trim</span>
                            <span className="hidden sm:inline">Trim white margins</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        aria-label="Reset the crop area on this page"
                        title="Reset this page"
                        onClick={() => {
                          setShape("free");
                          updateBox(START_BOX);
                        }}
                        disabled={isProcessing || Boolean(scan)}
                        className="flex h-10 w-10 items-center justify-center rounded-full border border-border bg-surface transition hover:border-primary disabled:opacity-50"
                      >
                        <RotateCcw size={16} />
                      </button>
                    </div>
                  </div>

                  {/* Shapes */}
                  <div
                    role="group"
                    aria-label="Crop shape"
                    className="-mx-1 flex gap-2 overflow-x-auto px-1 [scrollbar-width:none]"
                  >
                    {SHAPES.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => chooseShape(item.id)}
                        aria-pressed={shape === item.id}
                        disabled={isProcessing || !pageSize}
                        className={chipClass(shape === item.id)}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>

                  <div className="relative flex min-h-0 flex-col lg:flex-1">
                    <CropViewer
                      doc={doc}
                      pageIndex={pageIndex}
                      box={box}
                      ratio={shapeRatio(shape)}
                      onBox={updateBox}
                      onPageSize={setPageSize}
                      disabled={isProcessing}
                    />

                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                    {pageSize && (
                      <div
                        className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted"
                        aria-live="polite"
                      >
                        <span>
                          Kept area:{" "}
                          <span className="font-medium text-foreground">
                            {sizeText(keptWidth, keptHeight)}
                          </span>
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>Page: {sizeText(pageSize.width, pageSize.height)}</span>

                        <div
                          role="group"
                          aria-label="Unit"
                          className="flex rounded-full border border-border bg-surface p-0.5"
                        >
                          {(["mm", "in"] as const).map((value) => (
                            <button
                              key={value}
                              type="button"
                              onClick={() => setUnitChoice(value)}
                              aria-pressed={unit === value}
                              className={`min-h-7 rounded-full px-2.5 text-xs font-medium transition ${
                                unit === value
                                  ? "bg-primary text-primary-foreground"
                                  : "text-muted hover:text-foreground"
                              }`}
                            >
                              {value}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {pageCount > 1 && (
                      <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto">
                        <button
                          type="button"
                          onClick={applyToAll}
                          disabled={isProcessing || allSame}
                          className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-full border border-border bg-surface px-3.5 text-xs font-semibold transition hover:border-primary disabled:cursor-default disabled:opacity-70 disabled:hover:border-border"
                        >
                          {allSame ? (
                            <Check size={15} className="text-primary" />
                          ) : (
                            <Copy size={15} />
                          )}
                          {allSame ? "Same on all pages" : "Apply to all pages"}
                        </button>

                        <button
                          type="button"
                          onClick={() => setIsPagesOpen(true)}
                          disabled={isProcessing}
                          className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-full border border-border bg-surface px-3.5 text-xs font-semibold transition hover:border-primary disabled:opacity-50"
                        >
                          <LayoutGrid size={15} />
                          Pages: {selected.size} of {pageCount}
                        </button>
                      </div>
                    )}
                  </div>

                  {currentIsCropped ? (
                    <p className="flex min-h-8 items-center justify-center text-center text-xs text-muted">
                      Drag the corners, or drag the box to move it. What you crop away is hidden,
                      not erased from the file.
                    </p>
                  ) : (
                    <p className="flex min-h-8 items-center justify-center gap-2 text-center text-xs text-muted">
                      This page won&apos;t be cropped.
                      <button
                        type="button"
                        onClick={() => togglePage(pageIndex)}
                        className="min-h-8 rounded-full border border-border bg-surface px-3 font-semibold text-foreground transition hover:border-primary"
                      >
                        Include
                      </button>
                    </p>
                  )}

                  {/* On large screens the actions sit under the page, always in view */}
                  {!useBar && <div className="shrink-0">{actions}</div>}
                </div>

              </div>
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
        useBar &&
        createPortal(
          <div className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 shadow-[0_-8px_24px_rgba(0,0,0,0.08)] backdrop-blur">
            {actions}
          </div>,
          document.body
        )}

      {isPagesOpen && pdfFile && (
        <PagesSheet
          pageCount={pageCount}
          pageIndex={pageIndex}
          selected={selected}
          boxes={boxes}
          getThumb={getThumb}
          onGo={(index) => {
            goToPage(index);
            setIsPagesOpen(false);
          }}
          onToggle={togglePage}
          onChoose={changeSelection}
          onClose={() => setIsPagesOpen(false)}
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