import { groupIntoLines, type PageText, type TextItem } from "./pdf-text";
import type { Fill, PageGraphics, Stroke } from "./pdf-graphics";

/**
 * Rebuilds tables that are drawn with cell colours and borders. The grid of the
 * table comes from the coloured boxes and lines of the page, so cells that sit
 * close together stay apart, empty cells keep their colour, and a heading
 * that runs across several columns becomes one merged cell.
 */

export type BorderStyle = "thin" | "medium" | "thick";

export interface Border {
  style: BorderStyle;
  color: string;
}

export interface GridCell {
  text: string;
  /** Background, "#rrggbb", or null for none. */
  fill: string | null;
  /** Text colour, "#rrggbb". */
  color: string;
  bold: boolean;
  italic: boolean;
  size: number;
  font: string;
  halign: "left" | "center" | "right";
  valign: "top" | "center" | "bottom";
  wrap: boolean;
  borders: { left?: Border; right?: Border; top?: Border; bottom?: Border };
  /** Where the text sits on the page, in points. Used to read its colour. */
  box: { x0: number; y0: number; x1: number; y1: number } | null;
}

export interface GridMerge {
  r0: number;
  c0: number;
  r1: number;
  c1: number;
}

export interface GridTable {
  page: number;
  /** Top of the table on the page, to keep sheets in page order. */
  top: number;
  /** Widths and heights in points. */
  colWidths: number[];
  rowHeights: number[];
  cells: GridCell[][];
  merges: GridMerge[];
  textCells: number;
}

export interface GridResult {
  tables: GridTable[];
  /** The text pieces that belong to the tables found. */
  used: Set<TextItem>;
}

const MAX_SHAPES = 3000;
const MAX_COLUMNS = 80;
const MAX_ROWS = 600;

interface Shape {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/* ------------------------------------------------------------------ */
/* Finding the regions                                                 */
/* ------------------------------------------------------------------ */

function cluster(shapes: Shape[], tolerance: number): number[][] {
  const parent = shapes.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };

  const order = shapes.map((_, i) => i).sort((a, b) => shapes[a].x0 - shapes[b].x0);
  for (let i = 0; i < order.length; i++) {
    const a = shapes[order[i]];
    for (let j = i + 1; j < order.length; j++) {
      const b = shapes[order[j]];
      if (b.x0 > a.x1 + tolerance) break;
      if (b.y0 <= a.y1 + tolerance && a.y0 <= b.y1 + tolerance) {
        parent[find(order[j])] = find(order[i]);
      }
    }
  }

  const groups = new Map<number, number[]>();
  shapes.forEach((_, i) => {
    const root = find(i);
    const list = groups.get(root);
    if (list) list.push(i);
    else groups.set(root, [i]);
  });
  return [...groups.values()];
}

/** Positions that are close together become one line. Each keeps how much drawing backs it. */
function boundaries(entries: { pos: number; weight: number }[], tolerance: number) {
  const sorted = [...entries].sort((a, b) => a.pos - b.pos);
  const groups: { pos: number; weight: number }[] = [];
  let sum = 0;
  let weight = 0;
  let last = -Infinity;

  const flush = () => {
    if (weight > 0) groups.push({ pos: sum / weight, weight });
    sum = 0;
    weight = 0;
  };

  for (const entry of sorted) {
    if (entry.pos - last > tolerance) flush();
    const w = Math.max(entry.weight, 0.01);
    sum += entry.pos * w;
    weight += w;
    last = entry.pos;
  }
  flush();
  return groups;
}

const luminance = (hexColor: string) => {
  const n = parseInt(hexColor.slice(1), 16);
  return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
};

/* ------------------------------------------------------------------ */
/* Free-form blocks                                                    */
/* ------------------------------------------------------------------ */

/**
 * A big block with text laid out freely, such as the head of an invoice, has
 * no lines to say where its cells are. It gets its rows from the lines of
 * text and its columns from the gaps between pieces of text, so each piece
 * can sit in a cell of its own.
 */
function refineFreeForm(
  xs: number[],
  ys: number[],
  items: TextItem[],
  strokes: Stroke[]
): { xs: number[]; ys: number[]; free: [number, number][] } {
  const free: [number, number][] = [];
  const rows = ys.length - 1;
  if (rows < 3) return { xs, ys, free };

  const heights = ys.slice(1).map((y, i) => y - ys[i]).sort((a, b) => a - b);
  const median = heights[Math.floor(heights.length / 2)];
  const left = xs[0];
  const right = xs[xs.length - 1];

  const extraY: number[] = [];
  const extraX: { pos: number }[] = [];

  for (let r = 0; r < rows; r++) {
    const y0 = ys[r];
    const y1 = ys[r + 1];
    const height = y1 - y0;
    if (height < 80 || height < 5 * median) continue;

    // A line inside the block means it has real cells.
    const ruled = strokes.some(
      (stroke) =>
        Math.abs(stroke.x1 - stroke.x2) < 0.06 &&
        stroke.x1 > left + 3 &&
        stroke.x1 < right - 3 &&
        Math.min(y1, Math.max(stroke.y1, stroke.y2)) - Math.max(y0, Math.min(stroke.y1, stroke.y2)) >= 0.5 * height
    );
    if (ruled) continue;

    const inBand = items.filter((item) => {
      const cy = item.y - 0.32 * item.size;
      return cy >= y0 && cy < y1;
    });
    const lines = groupIntoLines(inBand);
    if (lines.length < 3) continue;
    free.push([y0, y1]);

    for (const line of lines) {
      const size = Math.max(...line.map((item) => item.size));
      const baseline = line[0].y;
      extraY.push(baseline - 0.95 * size, baseline + 0.3 * size);

      // A column starts where each piece of text starts, so it lands where it was.
      const sorted = [...line].sort((p, q) => p.x - q.x);
      sorted.forEach((item, i) => {
        const gap = i === 0 ? Infinity : item.x - (sorted[i - 1].x + sorted[i - 1].width);
        if (gap >= Math.max(8, 0.9 * size) && item.x - 1 > left + 12 && item.x - 1 < right - 6) {
          extraX.push({ pos: item.x - 1 });
        }
      });
    }
  }

  if (!extraY.length) return { xs, ys, free };

  const merge = (base: number[], more: number[], tolerance: number) => {
    const all = [...base];
    for (const pos of more.sort((a, b) => a - b)) {
      if (pos <= base[0] + 2 || pos >= base[base.length - 1] - 2) continue;
      if (all.every((x) => Math.abs(x - pos) >= tolerance)) all.push(pos);
    }
    return all.sort((a, b) => a - b);
  };

  return {
    free,
    ys: merge(ys, extraY, 2.5),
    // Gaps found on different lines are the same column when they are close.
    xs: merge(xs, extraX.map((e) => e.pos), 9),
  };
}

/* ------------------------------------------------------------------ */
/* Building a table from one region                                    */
/* ------------------------------------------------------------------ */

function buildTable(
  fills: Fill[],
  strokes: Stroke[],
  items: TextItem[],
  pageNumber: number
): { table: GridTable; used: TextItem[] } | null {
  // The region's lines.
  const xEntries: { pos: number; weight: number }[] = [];
  const yEntries: { pos: number; weight: number }[] = [];

  for (const fill of fills) {
    xEntries.push({ pos: fill.x, weight: fill.height }, { pos: fill.x + fill.width, weight: fill.height });
    yEntries.push({ pos: fill.y, weight: fill.width }, { pos: fill.y + fill.height, weight: fill.width });
  }
  for (const stroke of strokes) {
    if (Math.abs(stroke.x1 - stroke.x2) < 0.06) {
      xEntries.push({ pos: stroke.x1, weight: Math.abs(stroke.y2 - stroke.y1) });
    } else {
      yEntries.push({ pos: stroke.y1, weight: Math.abs(stroke.x2 - stroke.x1) });
    }
  }

  const xAll = boundaries(xEntries, 1.5);
  const yAll = boundaries(yEntries, 1.5);
  if (xAll.length < 3 || yAll.length < 3) return null;

  const spanX = xAll[xAll.length - 1].pos - xAll[0].pos;
  const spanY = yAll[yAll.length - 1].pos - yAll[0].pos;

  // A line counts when enough drawing sits on it, or when it is an outer edge.
  const keep = (list: { pos: number; weight: number }[], span: number) =>
    list
      .filter((b, i) => i === 0 || i === list.length - 1 || b.weight >= 0.2 * span)
      .map((b) => b.pos)
      .reduce<number[]>((out, pos) => {
        if (out.length === 0 || pos - out[out.length - 1] >= 2.5) out.push(pos);
        return out;
      }, []);

  let xs = keep(xAll, spanY);
  let ys = keep(yAll, spanX);
  if (xs.length - 1 < 2 || ys.length - 1 < 2) return null;

  const left = xs[0];
  const right = xs[xs.length - 1];
  const top = ys[0];
  const bottom = ys[ys.length - 1];

  const inside = items.filter((item) => {
    const cx = item.x + item.width / 2;
    const cy = item.y - 0.32 * item.size;
    return (
      Math.abs(item.angle) < 0.035 &&
      item.text.trim().length > 0 &&
      cx >= left - 1.5 &&
      cx <= right + 1.5 &&
      cy >= top - 1.5 &&
      cy <= bottom + 1.5
    );
  });
  if (inside.length < 3) return null;

  const refined = refineFreeForm(xs, ys, inside, strokes);
  xs = refined.xs;
  ys = refined.ys;
  const freeBands = refined.free;
  const cols = xs.length - 1;
  const rows = ys.length - 1;
  if (cols < 2 || rows < 2 || cols > MAX_COLUMNS || rows > MAX_ROWS) return null;

  const rowOf = (y: number) => {
    for (let r = 0; r < rows; r++) if (y >= ys[r] - 0.5 && y < ys[r + 1] + 0.5) return r;
    return -1;
  };

  /* ---------- put each piece of text in a cell, or across several ---------- */

  interface Placed {
    items: TextItem[];
    row: number;
    c0: number;
    c1: number;
    /** The cell that holds the middle of the text. */
    centre: number;
  }
  const placed: Placed[] = [];

  for (const item of inside) {
    const row = rowOf(item.y - 0.32 * item.size);
    if (row < 0) continue;

    const x0 = item.x;
    const x1 = item.x + item.width;
    const width = Math.max(item.width, 0.1);

    const covered: number[] = [];
    for (let c = 0; c < cols; c++) {
      const overlap = Math.min(x1, xs[c + 1]) - Math.max(x0, xs[c]);
      if (overlap >= Math.max(1.5, 0.2 * width)) covered.push(c);
    }
    let centre = covered.length ? covered[0] : -1;
    if (covered.length > 1) {
      // The cell that holds the middle of the text.
      const mid = (x0 + x1) / 2;
      centre = covered.find((c) => mid >= xs[c] && mid < xs[c + 1]) ?? covered[0];
    }
    if (centre < 0) {
      const mid = (x0 + x1) / 2;
      centre = xs.findIndex((x, i) => i < cols && mid >= x && mid < xs[i + 1]);
      if (centre < 0) continue;
    }

    placed.push({
      items: [item],
      row,
      c0: covered.length > 1 ? covered[0] : centre,
      c1: covered.length > 1 ? covered[covered.length - 1] : centre,
      centre,
    });
  }

  // A text that runs over several columns merges them, unless another text sits there.
  const claimed = new Map<string, number>(); // "row:col" -> index in placed
  const singles = placed.filter((p) => p.c0 === p.c1);
  singles.forEach((p) => claimed.set(`${p.row}:${p.c0}`, 1));

  const mergedRanges: { row: number; c0: number; c1: number }[] = [];
  for (const p of placed) {
    if (p.c0 === p.c1) continue;
    let clear = true;
    for (let c = p.c0; c <= p.c1; c++) if (claimed.has(`${p.row}:${c}`)) clear = false;
    if (clear) {
      for (let c = p.c0; c <= p.c1; c++) claimed.set(`${p.row}:${c}`, 1);
      mergedRanges.push({ row: p.row, c0: p.c0, c1: p.c1 });
    } else {
      // A line that sits under or over another one joins its merged cell.
      const into = mergedRanges.find((m) => m.row === p.row && p.centre >= m.c0 && p.centre <= m.c1);
      p.c0 = into ? into.c0 : p.centre;
      p.c1 = into ? into.c1 : p.centre;
    }
  }

  // Texts in the same cell are joined.
  interface Anchor {
    row: number;
    c0: number;
    c1: number;
    items: TextItem[];
  }
  const anchors = new Map<string, Anchor>();
  for (const p of placed) {
    const key = `${p.row}:${p.c0}`;
    const found = anchors.get(key);
    if (found) {
      found.items.push(...p.items);
      found.c1 = Math.max(found.c1, p.c1);
    } else {
      anchors.set(key, { row: p.row, c0: p.c0, c1: p.c1, items: [...p.items] });
    }
  }

  /* ---------- the cells ---------- */

  const strokeList = strokes;
  const fillList = fills;

  const fillAt = (x: number, y: number): string | null => {
    let found: string | null = null;
    for (const fill of fillList) {
      if (x >= fill.x - 0.3 && x <= fill.x + fill.width + 0.3 && y >= fill.y - 0.3 && y <= fill.y + fill.height + 0.3) {
        found = fill.color;
      }
    }
    return found && found !== "#ffffff" ? found : null;
  };

  const borderAt = (horizontal: boolean, pos: number, from: number, to: number): Border | undefined => {
    const length = to - from;
    if (length <= 0) return undefined;
    const spans: [number, number][] = [];
    let width = 0;
    let color = "#000000";

    for (const stroke of strokeList) {
      const isHorizontal = Math.abs(stroke.y1 - stroke.y2) < 0.06;
      const isVertical = Math.abs(stroke.x1 - stroke.x2) < 0.06;
      if (horizontal ? !isHorizontal : !isVertical) continue;
      const at = horizontal ? stroke.y1 : stroke.x1;
      if (Math.abs(at - pos) > 1.3 + stroke.width / 2) continue;
      const a = horizontal ? Math.min(stroke.x1, stroke.x2) : Math.min(stroke.y1, stroke.y2);
      const b = horizontal ? Math.max(stroke.x1, stroke.x2) : Math.max(stroke.y1, stroke.y2);
      const s = Math.max(a, from);
      const e = Math.min(b, to);
      if (e - s <= 0) continue;
      spans.push([s, e]);
      if (stroke.width >= width) {
        width = stroke.width;
        color = stroke.color;
      }
    }
    if (!spans.length) return undefined;

    spans.sort((p, q) => p[0] - q[0]);
    let covered = 0;
    let [curStart, curEnd] = spans[0];
    for (const [s, e] of spans.slice(1)) {
      if (s <= curEnd + 0.5) curEnd = Math.max(curEnd, e);
      else {
        covered += curEnd - curStart;
        curStart = s;
        curEnd = e;
      }
    }
    covered += curEnd - curStart;
    if (covered < 0.6 * length) return undefined;

    return { style: width <= 0.95 ? "thin" : width <= 2.2 ? "medium" : "thick", color };
  };

  const cells: GridCell[][] = [];
  for (let r = 0; r < rows; r++) {
    const line: GridCell[] = [];
    for (let c = 0; c < cols; c++) {
      line.push({
        text: "",
        fill: fillAt((xs[c] + xs[c + 1]) / 2, (ys[r] + ys[r + 1]) / 2),
        color: "#000000",
        bold: false,
        italic: false,
        size: 10,
        font: "Arial",
        halign: "left",
        valign: "center",
        wrap: false,
        borders: {
          left: borderAt(false, xs[c], ys[r], ys[r + 1]),
          right: borderAt(false, xs[c + 1], ys[r], ys[r + 1]),
          top: borderAt(true, ys[r], xs[c], xs[c + 1]),
          bottom: borderAt(true, ys[r + 1], xs[c], xs[c + 1]),
        },
        box: null,
      });
    }
    cells.push(line);
  }

  const merges: GridMerge[] = [];
  let textCells = 0;

  for (const anchor of anchors.values()) {
    const cell = cells[anchor.row][anchor.c0];
    const lines = groupIntoLines(anchor.items);
    if (!lines.length) continue;

    const lineTexts = lines.map((line) => {
      let out = "";
      let prevEnd = 0;
      line.forEach((item, i) => {
        const gap = item.x - prevEnd;
        if (i > 0 && gap >= 0.12 * item.size && !/\s$/.test(out) && !/^\s/.test(item.text)) out += " ";
        out += item.text;
        prevEnd = item.x + item.width;
      });
      return out.replace(/\s+/g, " ").trim();
    });
    cell.text = lineTexts.filter(Boolean).join("\n");
    if (!cell.text) continue;
    cell.wrap = lines.length > 1;
    textCells++;

    const flat = lines.flat();
    const boldChars = flat.filter((i) => i.font.bold).reduce((n, i) => n + i.text.trim().length, 0);
    const allChars = flat.reduce((n, i) => n + i.text.trim().length, 0);
    cell.bold = allChars > 0 && boldChars / allChars > 0.5;
    cell.italic = flat.some((i) => i.font.italic);
    const sizes = flat.map((i) => i.size).sort((a, b) => a - b);
    cell.size = Math.min(72, Math.max(4, Math.round(sizes[Math.floor(sizes.length / 2)] * 2) / 2));
    cell.font = flat[0].font.family || "Arial";

    const x0 = Math.min(...flat.map((i) => i.x));
    const x1 = Math.max(...flat.map((i) => i.x + i.width));
    const y0 = Math.min(...flat.map((i) => i.y - 0.85 * i.size));
    const y1 = Math.max(...flat.map((i) => i.y + 0.2 * i.size));
    cell.box = { x0, y0, x1, y1 };

    // Where the text sits in its cell (or in the merged cell).
    const cx0 = xs[anchor.c0];
    const cx1 = xs[anchor.c1 + 1];
    const cy0 = ys[anchor.row];
    const cy1 = ys[anchor.row + 1];
    const leftGap = x0 - cx0;
    const rightGap = cx1 - x1;
    const widthCell = cx1 - cx0;
    const inFree = freeBands.some(([a, b]) => cy0 >= a - 1 && cy1 <= b + 1);
    // Text that doesn't fit its cell spills over to the right, so it is left aligned.
    if (inFree) cell.halign = "left"; // columns start where the text starts
    else if (leftGap < 1 || rightGap < 1) cell.halign = leftGap <= rightGap + 0.5 || leftGap <= 12 ? "left" : "right";
    else if (Math.abs(leftGap - rightGap) <= 0.16 * widthCell) cell.halign = "center";
    else cell.halign = leftGap < rightGap ? "left" : "right";
    if (x1 - x0 > widthCell - 1 && cell.halign === "right") cell.halign = "left";

    const topGap = y0 - cy0;
    const bottomGap = cy1 - y1;
    const heightCell = cy1 - cy0;
    if (Math.abs(topGap - bottomGap) <= 0.2 * heightCell) cell.valign = "center";
    else cell.valign = topGap < bottomGap ? "top" : "bottom";

    if (anchor.c1 > anchor.c0) {
      merges.push({ r0: anchor.row, c0: anchor.c0, r1: anchor.row, c1: anchor.c1 });
    }
  }

  if (textCells < 3) return null;

  return {
    table: {
      page: pageNumber,
      top,
      colWidths: xs.slice(1).map((x, i) => x - xs[i]),
      rowHeights: ys.slice(1).map((y, i) => y - ys[i]),
      cells,
      merges,
      textCells,
    },
    used: inside,
  };
}

/* ------------------------------------------------------------------ */
/* Public                                                              */
/* ------------------------------------------------------------------ */

export function findGridTables(
  text: PageText,
  graphics: PageGraphics,
  pageNumber: number
): GridResult {
  const result: GridResult = { tables: [], used: new Set() };
  const pageArea = text.width * text.height;

  const fills = graphics.fills.filter(
    (fill) => fill.width * fill.height < 0.9 * pageArea && fill.width >= 2 && fill.height >= 2
  );
  const strokes = graphics.strokes;
  if (fills.length + strokes.length < 6 || fills.length + strokes.length > MAX_SHAPES) return result;

  const shapes: Shape[] = [
    ...fills.map((f) => ({ x0: f.x, y0: f.y, x1: f.x + f.width, y1: f.y + f.height })),
    ...strokes.map((s) => {
      const half = Math.max(s.width, 0.5) / 2;
      return {
        x0: Math.min(s.x1, s.x2) - half,
        y0: Math.min(s.y1, s.y2) - half,
        x1: Math.max(s.x1, s.x2) + half,
        y1: Math.max(s.y1, s.y2) + half,
      };
    }),
  ];

  const groups = cluster(shapes, 2.5);

  for (const group of groups) {
    if (group.length < 4) continue;
    const groupFills: Fill[] = [];
    const groupStrokes: Stroke[] = [];
    for (const index of group) {
      if (index < fills.length) groupFills.push(fills[index]);
      else groupStrokes.push(strokes[index - fills.length]);
    }

    // Keep the drawing order, so the top-most colour wins.
    const built = buildTable(groupFills, groupStrokes, text.items, pageNumber);
    if (!built) continue;

    result.tables.push(built.table);
    built.used.forEach((item) => result.used.add(item));
  }

  result.tables.sort((a, b) => a.top - b.top);
  return result;
}

/* ------------------------------------------------------------------ */
/* Text colours                                                        */
/* ------------------------------------------------------------------ */

const toHex = (r: number, g: number, b: number) =>
  `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("")}`;

/**
 * Reads each cell's text colour from a picture of the page. `scale` is
 * pixels per point.
 */
export function readTextColors(
  tables: GridTable[],
  image: { data: Uint8ClampedArray; width: number; height: number },
  scale: number
) {
  for (const table of tables) {
    for (const row of table.cells) {
      for (const cell of row) {
        if (!cell.box || !cell.text) continue;

        const bg = cell.fill ?? "#ffffff";
        const br = parseInt(bg.slice(1, 3), 16);
        const bgG = parseInt(bg.slice(3, 5), 16);
        const bb = parseInt(bg.slice(5, 7), 16);

        const x0 = Math.max(0, Math.floor(cell.box.x0 * scale));
        const x1 = Math.min(image.width - 1, Math.ceil(cell.box.x1 * scale));
        const y0 = Math.max(0, Math.floor(cell.box.y0 * scale));
        const y1 = Math.min(image.height - 1, Math.ceil(cell.box.y1 * scale));

        const samples: { d: number; r: number; g: number; b: number }[] = [];
        for (let y = y0; y <= y1; y++) {
          for (let x = x0; x <= x1; x++) {
            const i = (y * image.width + x) * 4;
            const d = Math.abs(image.data[i] - br) + Math.abs(image.data[i + 1] - bgG) + Math.abs(image.data[i + 2] - bb);
            samples.push({ d, r: image.data[i], g: image.data[i + 1], b: image.data[i + 2] });
          }
        }

        if (!samples.length) continue;
        samples.sort((a, b) => b.d - a.d);
        if (samples[0].d < 90) {
          // Nothing stands out from the background, so pick a readable colour.
          cell.color = luminance(bg) < 0.5 ? "#ffffff" : "#000000";
          continue;
        }

        const top = samples.slice(0, Math.max(1, Math.ceil(samples.length * 0.08)));
        const r = top.reduce((n, s) => n + s.r, 0) / top.length;
        const g = top.reduce((n, s) => n + s.g, 0) / top.length;
        const b = top.reduce((n, s) => n + s.b, 0) / top.length;

        // Small text is blurred by the picture, so near-black and near-white are made exact.
        if (Math.max(r, g, b) < 75 && Math.max(r, g, b) - Math.min(r, g, b) < 28) cell.color = "#000000";
        else if (Math.min(r, g, b) > 215 && Math.max(r, g, b) - Math.min(r, g, b) < 28) cell.color = "#ffffff";
        else cell.color = toHex(r, g, b);
      }
    }
  }
}