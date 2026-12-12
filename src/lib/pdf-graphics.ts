import { OPS } from "pdfjs-dist";
import type { PDFPageProxy } from "pdfjs-dist";

/**
 * Reads the coloured boxes and straight lines of a PDF page. A table drawn
 * with cell colours and borders keeps its grid here, so the cells can be
 * rebuilt exactly. Everything runs in the browser.
 */

/** A filled box, in points, measured from the top-left of the page as shown. */
export interface Fill {
  x: number;
  y: number;
  width: number;
  height: number;
  /** "#rrggbb" */
  color: string;
}

/** A horizontal or vertical line, in points, measured the same way. */
export interface Stroke {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  width: number;
  color: string;
}

export interface PageGraphics {
  fills: Fill[];
  strokes: Stroke[];
}

type Matrix = [number, number, number, number, number, number];
type Point = [number, number];

// Path commands in the newer operator list.
const MOVE = 0;
const LINE = 1;
const CURVE = 2;
const QUAD = 3;
const CLOSE = 4;

/** a × b, as PDF matrices (apply b first, then a). Written here because pdf.js changed its helpers between versions. */
function multiply(a: Matrix, b: Matrix): Matrix {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

const hex = (value: number) =>
  Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, "0");

/** Colours come as "#rrggbb" or, in older versions, as three numbers. */
function toColor(args: unknown): string | null {
  if (typeof args === "string" && /^#[0-9a-f]{6}$/i.test(args)) return args.toLowerCase();
  if (Array.isArray(args)) {
    if (typeof args[0] === "string") return toColor(args[0]);
    if (args.length >= 3 && args.slice(0, 3).every((n) => typeof n === "number")) {
      return `#${hex(args[0])}${hex(args[1])}${hex(args[2])}`;
    }
  }
  return null;
}

const numbers = (value: unknown): number[] =>
  value && typeof (value as ArrayLike<number>).length === "number"
    ? Array.from(value as ArrayLike<number>)
    : [];

/** Paths as lists of points. Curves only keep their end point. */
function pathsFromNewFormat(data: number[]): Point[][] {
  const paths: Point[][] = [];
  let current: Point[] = [];
  const flush = () => {
    if (current.length) paths.push(current);
    current = [];
  };

  for (let i = 0; i < data.length; ) {
    const op = data[i++];
    if (op === MOVE) {
      flush();
      current.push([data[i], data[i + 1]]);
      i += 2;
    } else if (op === LINE) {
      current.push([data[i], data[i + 1]]);
      i += 2;
    } else if (op === CURVE) {
      current.push([data[i + 4], data[i + 5]]);
      i += 6;
    } else if (op === QUAD) {
      current.push([data[i + 2], data[i + 3]]);
      i += 4;
    } else if (op === CLOSE) {
      if (current.length) current.push([...current[0]] as Point);
    } else {
      break; // Unknown command. Stop rather than misread the rest.
    }
  }
  flush();
  return paths;
}

/** The older format: a list of operations and a list of coordinates. */
function pathsFromOldFormat(ops: number[], coords: number[]): Point[][] {
  const paths: Point[][] = [];
  let current: Point[] = [];
  let c = 0;
  const flush = () => {
    if (current.length) paths.push(current);
    current = [];
  };

  for (const op of ops) {
    if (op === OPS.moveTo) {
      flush();
      current.push([coords[c], coords[c + 1]]);
      c += 2;
    } else if (op === OPS.lineTo) {
      current.push([coords[c], coords[c + 1]]);
      c += 2;
    } else if (op === OPS.curveTo) {
      current.push([coords[c + 4], coords[c + 5]]);
      c += 6;
    } else if (op === OPS.curveTo2 || op === OPS.curveTo3) {
      current.push([coords[c + 2], coords[c + 3]]);
      c += 4;
    } else if (op === OPS.closePath) {
      if (current.length) current.push([...current[0]] as Point);
    } else if (op === OPS.rectangle) {
      flush();
      const [x, y, w, h] = coords.slice(c, c + 4);
      c += 4;
      paths.push([
        [x, y],
        [x + w, y],
        [x + w, y + h],
        [x, y + h],
        [x, y],
      ]);
    }
  }
  flush();
  return paths;
}

const FILL_OPS = new Set<number>([
  OPS.fill,
  OPS.eoFill,
  OPS.fillStroke,
  OPS.eoFillStroke,
  OPS.closeFillStroke,
  OPS.closeEOFillStroke,
]);
const STROKE_OPS = new Set<number>([
  OPS.stroke,
  OPS.closeStroke,
  OPS.fillStroke,
  OPS.eoFillStroke,
  OPS.closeFillStroke,
  OPS.closeEOFillStroke,
]);

const THIN = 1.6; // A filled box thinner than this is really a line.
const EPS = 0.05;

export async function readPageGraphics(page: PDFPageProxy): Promise<PageGraphics> {
  const viewport = page.getViewport({ scale: 1 });
  const view = viewport.transform as Matrix;
  const list = await page.getOperatorList();

  const fills: Fill[] = [];
  const strokes: Stroke[] = [];

  let ctm: Matrix = [1, 0, 0, 1, 0, 0];
  const stack: Matrix[] = [];
  let fillColor = "#000000";
  let strokeColor = "#000000";
  let lineWidth = 1;
  let pending: Point[][] = [];

  const toPage = (p: Point): Point => {
    const m = multiply(view, ctm);
    return [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];
  };
  const scale = () => {
    const m = multiply(view, ctm);
    return Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
  };

  const addLine = (a: Point, b: Point, width: number, color: string) => {
    const dx = Math.abs(a[0] - b[0]);
    const dy = Math.abs(a[1] - b[1]);
    if (dx > EPS && dy > EPS) return; // Only straight, horizontal or vertical lines.
    if (dx + dy < 1.5) return;
    strokes.push({ x1: a[0], y1: a[1], x2: b[0], y2: b[1], width, color });
  };

  const paint = (paths: Point[][], doFill: boolean, doStroke: boolean) => {
    const pagePaths = paths.map((path) => path.map(toPage));

    if (doFill) {
      for (const points of pagePaths) {
        const closed =
          points.length >= 4 &&
          Math.hypot(points[0][0] - points[points.length - 1][0], points[0][1] - points[points.length - 1][1]) < 0.01;
        const corners = closed ? points.slice(0, -1) : points;
        if (corners.length !== 4) continue;

        const xs = corners.map((p) => p[0]);
        const ys = corners.map((p) => p[1]);
        const x0 = Math.min(...xs);
        const x1 = Math.max(...xs);
        const y0 = Math.min(...ys);
        const y1 = Math.max(...ys);

        // A box has only two distinct x values and two distinct y values.
        const onEdge = corners.every(
          (p) =>
            (Math.abs(p[0] - x0) < 0.02 || Math.abs(p[0] - x1) < 0.02) &&
            (Math.abs(p[1] - y0) < 0.02 || Math.abs(p[1] - y1) < 0.02)
        );
        if (!onEdge) continue;

        const width = x1 - x0;
        const height = y1 - y0;
        if (Math.min(width, height) < THIN) {
          // A thin box is how many programs draw a line.
          if (Math.max(width, height) >= 1.5) {
            const thickness = Math.max(Math.min(width, height), 0.25);
            if (width >= height) {
              addLine([x0, (y0 + y1) / 2], [x1, (y0 + y1) / 2], thickness, fillColor);
            } else {
              addLine([(x0 + x1) / 2, y0], [(x0 + x1) / 2, y1], thickness, fillColor);
            }
          }
          continue;
        }
        fills.push({ x: x0, y: y0, width, height, color: fillColor });
      }
    }

    if (doStroke) {
      const width = Math.max(0.25, lineWidth * scale());
      for (const points of pagePaths) {
        for (let i = 1; i < points.length; i++) {
          addLine(points[i - 1], points[i], width, strokeColor);
        }
      }
    }
  };

  for (let i = 0; i < list.fnArray.length; i++) {
    const fn = list.fnArray[i];
    const args = list.argsArray[i] as unknown[] | null;

    switch (fn) {
      case OPS.save:
        stack.push([...ctm] as Matrix);
        break;
      case OPS.restore:
        ctm = stack.pop() ?? ctm;
        break;
      case OPS.transform:
        if (args) ctm = multiply(ctm, numbers(args) as unknown as Matrix);
        break;
      case OPS.paintFormXObjectBegin:
        stack.push([...ctm] as Matrix);
        if (args && args[0]) {
          const matrix = numbers(args[0]);
          if (matrix.length === 6) ctm = multiply(ctm, matrix as unknown as Matrix);
        }
        break;
      case OPS.paintFormXObjectEnd:
        ctm = stack.pop() ?? ctm;
        break;
      case OPS.setFillRGBColor:
        fillColor = toColor(args) ?? fillColor;
        break;
      case OPS.setStrokeRGBColor:
        strokeColor = toColor(args) ?? strokeColor;
        break;
      case OPS.setLineWidth:
        if (args && typeof args[0] === "number") lineWidth = args[0];
        break;
      case OPS.constructPath: {
        if (!args) break;
        if (typeof args[0] === "number") {
          // Newer format: the paint operation comes with the path.
          const op = args[0];
          const data = numbers(Array.isArray(args[1]) ? args[1][0] : args[1]);
          const paths = pathsFromNewFormat(data);
          paint(paths, FILL_OPS.has(op), STROKE_OPS.has(op));
        } else {
          // Older format: the path is kept until a paint operation follows.
          pending.push(...pathsFromOldFormat(numbers(args[0]), numbers(args[1])));
        }
        break;
      }
      default:
        if (FILL_OPS.has(fn) || STROKE_OPS.has(fn)) {
          paint(pending, FILL_OPS.has(fn), STROKE_OPS.has(fn));
          pending = [];
        } else if (fn === OPS.endPath) {
          pending = [];
        }
    }
  }

  return { fills, strokes };
}