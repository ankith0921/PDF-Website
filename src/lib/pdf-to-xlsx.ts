import JSZip from "jszip";

import { readPageGraphics } from "./pdf-graphics";
import {
  findGridTables,
  readTextColors,
  type Border,
  type GridCell as StyledCell,
  type GridTable,
} from "./pdf-grid";
import {
  groupIntoLines,
  hasText,
  nextTick,
  openPdf,
  readPageText,
  throwIfAborted,
  type PageText,
} from "./pdf-text";

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

export type SheetLayout = "tables" | "pages" | "one";

export interface PdfToXlsxOptions {
  /**
   * "tables": one sheet for each table found (tables that carry on over
   * several pages are joined). "pages": one sheet for each page.
   * "one": everything on a single sheet.
   */
  layout?: SheetLayout;
  /** Turn text such as 1,234.50 or 12% into real Excel numbers. */
  convertNumbers?: boolean;
  /** Also keep text that isn't part of a table. */
  includeText?: boolean;
  /**
   * Keep the colours, borders, fonts and merged cells of tables that are
   * drawn that way. Such a table is always written to a sheet of its own,
   * also when the layout is "one".
   */
  keepStyle?: boolean;
  /** Called after each page, so the page can show progress. */
  onProgress?: (page: number, total: number) => void;
  /** Aborting stops the conversion with an AbortError. */
  signal?: AbortSignal;
}

export interface PdfToXlsxResult {
  blob: Blob;
  sheets: number;
  /** Tables found, after tables that carry on over pages are joined. */
  tables: number;
  rows: number;
  /** True when no table was found and the text was copied line by line. */
  noTables: boolean;
  pagesWithoutText: number;
  /** The top left of the first table, to show as a preview. */
  preview: string[][];
}

/* ------------------------------------------------------------------ */
/* Rows and cells                                                      */
/* ------------------------------------------------------------------ */

interface Cell {
  text: string;
  x0: number;
  x1: number;
  bold: boolean;
}

interface Row {
  y: number;
  size: number;
  cells: Cell[];
  page: number;
}

/** A gap wider than this starts a new cell. Narrower gaps are spaces in a sentence. */
const CELL_GAP = 0.7;

function buildRows(page: PageText, pageNumber: number): Row[] {
  const rows: Row[] = [];

  for (const line of groupIntoLines(page.items)) {
    const cells: Cell[] = [];
    let boldChars = 0;
    let chars = 0;
    let prevEnd = 0;
    let prevSize = 0;

    const closeBold = () => {
      const last = cells[cells.length - 1];
      if (last) last.bold = chars > 0 && boldChars / chars > 0.6;
      boldChars = 0;
      chars = 0;
    };

    for (const item of line) {
      const size = Math.max(item.size, prevSize);
      const gap = item.x - prevEnd;
      const last = cells[cells.length - 1];

      if (!last || gap >= CELL_GAP * size) {
        if (last) closeBold();
        cells.push({
          text: item.text,
          x0: item.x,
          x1: item.x + item.width,
          bold: false,
        });
      } else {
        if (gap >= 0.12 * size && !/\s$/.test(last.text) && !/^\s/.test(item.text)) {
          last.text += " ";
        }
        last.text += item.text;
        last.x1 = Math.max(last.x1, item.x + item.width);
      }

      const length = item.text.trim().length;
      chars += length;
      if (item.font.bold) boldChars += length;

      prevEnd = item.x + item.width;
      prevSize = item.size;
    }
    closeBold();

    for (const cell of cells) cell.text = cell.text.replace(/\s+/g, " ").trim();

    const kept = cells.filter((cell) => cell.text);
    if (!kept.length) continue;

    rows.push({
      y: line.reduce((sum, item) => sum + item.y, 0) / line.length,
      size: Math.max(...line.map((item) => item.size)),
      cells: kept,
      page: pageNumber,
    });
  }

  return rows;
}

/* ------------------------------------------------------------------ */
/* Finding tables                                                      */
/* ------------------------------------------------------------------ */

interface Column {
  x0: number;
  x1: number;
}

interface Block {
  kind: "table" | "text";
  rows: Row[];
  page: number;
}

/** The farthest apart two rows of one table can be, in font sizes. */
const MAX_ROW_GAP = 3.2;

/**
 * Splits a page's rows into runs that look like a table (rows with two or
 * more cells, one under the other) and runs of ordinary text.
 */
function findBlocks(rows: Row[], page: number): Block[] {
  const blocks: Block[] = [];
  let table: Row[] = [];
  let text: Row[] = [];

  const closeTable = () => {
    const candidates = table.filter((row) => row.cells.length >= 2).length;
    if (candidates >= 2) {
      // Trailing single cells belong to the text that follows, not the table.
      while (table.length && table[table.length - 1].cells.length < 2) {
        text.push(table.pop() as Row);
      }
      if (text.length) {
        // They come after the table in reading order.
        const tail = text.splice(0).reverse();
        blocks.push({ kind: "table", rows: table, page });
        text = tail;
      } else {
        blocks.push({ kind: "table", rows: table, page });
      }
    } else {
      text.push(...table);
    }
    table = [];
  };

  const closeText = () => {
    if (text.length) blocks.push({ kind: "text", rows: text, page });
    text = [];
  };

  const near = (a: Row, b: Row) => b.y - a.y <= MAX_ROW_GAP * Math.max(a.size, b.size);

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const previous = rows[i - 1];
    const next = rows[i + 1];
    const isCandidate = row.cells.length >= 2;

    if (isCandidate) {
      if (table.length && previous && !near(previous, row)) closeTable();
      if (!table.length) closeText();
      table.push(row);
    } else if (table.length) {
      // A single cell between two table rows is part of the table, such as
      // a section heading or a row with only one filled cell.
      const bridges =
        next && next.cells.length >= 2 && near(previous, row) && near(row, next);

      // So is a line right under a row that doesn't start at the table's left
      // edge: it is the wrapped end of a cell, such as a long note.
      const tableLeft = Math.min(...table.map((item) => item.cells[0].x0));
      const wraps =
        row.cells.length === 1 &&
        row.y - previous.y <= 1.6 * Math.max(row.size, previous.size) &&
        row.cells[0].x0 > tableLeft + 0.5 * row.size;

      if (bridges || wraps) {
        table.push(row);
      } else {
        closeTable();
        text.push(row);
      }
    } else {
      text.push(row);
    }
  }

  closeTable();
  closeText();

  // Keep reading order: closeTable may have placed text before its table.
  return blocks;
}

/**
 * Columns are the stretches of the page where table cells appear. A few cells
 * that span several columns don't count, so they don't join the columns.
 */
function detectColumns(rows: Row[]): Column[] {
  const candidates = rows.filter((row) => row.cells.length >= 2);
  const cells = candidates.flatMap((row) => row.cells);
  if (!cells.length) return [];

  const minX = Math.floor(Math.min(...cells.map((cell) => cell.x0)));
  const maxX = Math.ceil(Math.max(...cells.map((cell) => cell.x1)));
  const coverage = new Array<number>(maxX - minX + 2).fill(0);

  for (const row of candidates) {
    for (const cell of row.cells) {
      const from = Math.floor(cell.x0) - minX;
      const to = Math.ceil(cell.x1) - minX;
      for (let x = from; x < to; x++) coverage[x]++;
    }
  }

  const tolerance = candidates.length >= 6 ? Math.floor(candidates.length * 0.12) : 0;
  const size = candidates.reduce((sum, row) => sum + row.size, 0) / candidates.length;

  const columns: Column[] = [];
  let start = -1;
  for (let x = 0; x <= coverage.length; x++) {
    const covered = x < coverage.length && coverage[x] > tolerance;
    if (covered && start < 0) start = x;
    if (!covered && start >= 0) {
      columns.push({ x0: start + minX, x1: x + minX });
      start = -1;
    }
  }

  // Columns that nearly touch are one column.
  const merged: Column[] = [];
  for (const column of columns) {
    const last = merged[merged.length - 1];
    if (last && column.x0 - last.x1 < 0.35 * size) last.x1 = column.x1;
    else merged.push({ ...column });
  }

  return merged.filter((column) => column.x1 - column.x0 >= 2);
}

/** The column a cell belongs to: the leftmost one it overlaps. */
function columnOf(cell: Cell, columns: Column[]): number {
  for (let i = 0; i < columns.length; i++) {
    if (cell.x1 > columns[i].x0 && cell.x0 < columns[i].x1) return i;
  }
  // Fall back to the nearest column.
  const centre = (cell.x0 + cell.x1) / 2;
  let best = 0;
  let bestDistance = Infinity;
  columns.forEach((column, i) => {
    const distance = Math.abs((column.x0 + column.x1) / 2 - centre);
    if (distance < bestDistance) {
      best = i;
      bestDistance = distance;
    }
  });
  return best;
}

interface GridCell {
  text: string;
  bold: boolean;
  wrap: boolean;
}

interface Table {
  /** Rows of cells, in columns. Empty cells are null. */
  rows: (GridCell | null)[][];
  columns: Column[];
  page: number;
  firstY: number;
  lastY: number;
  lastPage: number;
  /** True when the first row is a bold header. */
  header: boolean;
}

/** Puts a block's rows into a grid. Wrapped lines in one cell are joined. */
function buildTable(block: Row[], columns: Column[], page: number): Table | null {
  if (columns.length < 2) return null;

  const grid: (GridCell | null)[][] = [];
  const ys: number[] = [];
  const sizes: number[] = [];

  for (const row of block) {
    const cells: (GridCell | null)[] = new Array(columns.length).fill(null);

    for (const cell of row.cells) {
      const index = columnOf(cell, columns);
      const existing = cells[index];
      if (existing) {
        existing.text += " " + cell.text;
        existing.bold = existing.bold && cell.bold;
      } else {
        cells[index] = { text: cell.text, bold: cell.bold, wrap: false };
      }
    }

    // A line with nothing in the first column, close under the row above,
    // is usually a wrapped line of that row.
    const previous = grid[grid.length - 1];
    const closeUnder =
      previous &&
      row.y - ys[ys.length - 1] < 1.5 * Math.max(row.size, sizes[sizes.length - 1]);
    const fitsAbove =
      previous &&
      cells.every((cell, i) => !cell || previous[i]);

    if (closeUnder && fitsAbove && !cells[0]) {
      cells.forEach((cell, i) => {
        const above = previous[i];
        if (cell && above) {
          above.text += "\n" + cell.text;
          above.wrap = true;
        }
      });
      ys[ys.length - 1] = row.y;
      continue;
    }

    grid.push(cells);
    ys.push(row.y);
    sizes.push(row.size);
  }

  if (grid.length < 2) return null;

  const first = grid[0].filter((cell): cell is GridCell => Boolean(cell));
  const header = first.length >= 2 && first.every((cell) => cell.bold);

  return {
    rows: grid,
    columns,
    page,
    firstY: block[0].y,
    lastY: block[block.length - 1].y,
    lastPage: page,
    header,
  };
}

/** Whether a table on the next page is the rest of the one before it. */
function continues(previous: Table, next: Table, previousHeight: number, nextHeight: number) {
  if (next.page !== previous.lastPage + 1) return false;
  if (next.columns.length !== previous.columns.length) return false;
  if (previous.lastY < previousHeight * 0.6) return false; // it didn't reach the bottom
  if (next.firstY > nextHeight * 0.4) return false; // it doesn't start at the top

  const width = Math.max(
    previous.columns[previous.columns.length - 1].x1 - previous.columns[0].x0,
    1
  );
  return previous.columns.every(
    (column, i) =>
      Math.abs(column.x0 - next.columns[i].x0) < width * 0.08 &&
      Math.abs(column.x1 - next.columns[i].x1) < width * 0.08
  );
}

/* ------------------------------------------------------------------ */
/* Numbers                                                             */
/* ------------------------------------------------------------------ */

interface Numeric {
  value: number;
  /** Excel number format, or null for General. */
  format: string | null;
}

const CURRENCY = /^[$€£₹¥]/;

/**
 * Reads text such as 1,234.50, (500), $12.99, 12% or 1.234,56 as a number.
 * Text that only looks like a number, such as 007 or a phone number, stays text.
 */
export function parseNumber(raw: string): Numeric | null {
  let text = raw.trim();
  if (!text || text.length > 24) return null;

  let negative = false;
  // $(45.00) puts the currency outside the brackets.
  const outside = /^([$€£₹¥])\((.*)\)$/.exec(text);
  if (outside) {
    negative = true;
    text = outside[1] + outside[2].trim();
  } else if (/^\(.*\)$/.test(text)) {
    negative = true;
    text = text.slice(1, -1).trim();
  }
  if (/^[-−–]/.test(text)) {
    negative = !negative;
    text = text.slice(1).trim();
  }

  let currency = "";
  const symbol = CURRENCY.exec(text);
  if (symbol) {
    currency = symbol[0];
    text = text.slice(1).trim();
  }

  let percent = false;
  if (text.endsWith("%")) {
    percent = true;
    text = text.slice(0, -1).trim();
  }

  if (!/^\d/.test(text) && !/^\.\d/.test(text)) return null;

  let decimals = 0;
  let grouped = false;
  let number: string;

  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(text)) {
    grouped = true;
    number = text.replace(/,/g, "");
    decimals = (text.split(".")[1] ?? "").length;
  } else if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(text)) {
    // 1.234,56: dots group thousands, the comma is the decimal point
    grouped = true;
    number = text.replace(/\./g, "").replace(",", ".");
    decimals = (text.split(",")[1] ?? "").length;
  } else if (/^\d+(\.\d+)?$/.test(text) || /^\.\d+$/.test(text)) {
    number = text;
    decimals = (text.split(".")[1] ?? "").length;
    // 007 and 0123 are codes, not numbers. So are very long digit strings.
    if (/^0\d/.test(text)) return null;
    if (text.replace(".", "").length > 15) return null;
  } else {
    return null;
  }

  let value = Number(number);
  if (!Number.isFinite(value)) return null;
  if (percent) value /= 100;
  if (negative) value = -value;
  // 20.8 / 100 is 0.20800000000000002 in floating point. Keep the digits that matter.
  value = Number(value.toPrecision(15));

  const digits = decimals > 0 ? "." + "0".repeat(decimals) : "";
  let format: string | null = null;

  if (percent) {
    format = `0${digits}%`;
  } else if (currency) {
    const base = `${grouped ? "#,##0" : "0"}${digits}`;
    format = `"${currency}"${base}`;
  } else if (grouped) {
    format = `#,##0${digits}`;
  } else if (decimals > 0) {
    format = `0${digits}`;
  }

  return { value, format };
}

/* ------------------------------------------------------------------ */
/* Writing the Excel file                                              */
/* ------------------------------------------------------------------ */

const NS_MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const NS_R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

/** Excel allows 32,767 characters in a cell. */
const MAX_CELL = 32767;

const escapeXml = (value: string) =>
  value
    // Characters XML can't hold.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/** A1, B1, ... AA1 */
function columnName(index: number): string {
  let name = "";
  let n = index + 1;
  while (n > 0) {
    const rest = (n - 1) % 26;
    name = String.fromCharCode(65 + rest) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

/** Everything a cell can look like. */
interface StyleSpec {
  bold?: boolean;
  italic?: boolean;
  size?: number;
  font?: string;
  /** "#rrggbb" */
  color?: string | null;
  fill?: string | null;
  borders?: { left?: Border; right?: Border; top?: Border; bottom?: Border };
  halign?: "left" | "center" | "right";
  valign?: "top" | "center" | "bottom";
  wrap?: boolean;
  format?: string | null;
}

interface Styles {
  /** Index of the cell style for these settings. */
  xf: (bold: boolean, wrap: boolean, format: string | null) => number;
  /** Index of the cell style for any look. */
  style: (spec: StyleSpec) => number;
  xml: () => string;
}

const argb = (color: string) => `FF${color.replace("#", "").toUpperCase()}`;

function createStyles(): Styles {
  const formats: string[] = [];
  const fonts: string[] = [
    `<font><sz val="11"/><name val="Calibri"/><family val="2"/></font>`,
  ];
  const fills: string[] = [
    `<fill><patternFill patternType="none"/></fill>`,
    `<fill><patternFill patternType="gray125"/></fill>`,
  ];
  const borders: string[] = [`<border><left/><right/><top/><bottom/><diagonal/></border>`];
  const xfs: string[] = [];
  const xfIndex = new Map<string, number>();

  const intern = (list: string[], xml: string) => {
    const found = list.indexOf(xml);
    if (found >= 0) return found;
    list.push(xml);
    return list.length - 1;
  };

  const side = (name: string, border?: Border) =>
    border
      ? `<${name} style="${border.style}"><color rgb="${argb(border.color)}"/></${name}>`
      : `<${name}/>`;

  const style = (spec: StyleSpec) => {
    let formatId = 0;
    if (spec.format) {
      let index = formats.indexOf(spec.format);
      if (index < 0) {
        formats.push(spec.format);
        index = formats.length - 1;
      }
      formatId = 164 + index;
    }

    const fontXml =
      `<font>${spec.bold ? "<b/>" : ""}${spec.italic ? "<i/>" : ""}` +
      `<sz val="${spec.size ?? 11}"/>` +
      (spec.color ? `<color rgb="${argb(spec.color)}"/>` : "") +
      `<name val="${escapeXml(spec.font ?? "Calibri")}"/><family val="2"/></font>`;
    const fontId = intern(fonts, fontXml);

    const fillId = spec.fill
      ? intern(
          fills,
          `<fill><patternFill patternType="solid"><fgColor rgb="${argb(spec.fill)}"/><bgColor indexed="64"/></patternFill></fill>`
        )
      : 0;

    const b = spec.borders;
    const borderId =
      b && (b.left || b.right || b.top || b.bottom)
        ? intern(
            borders,
            `<border>${side("left", b.left)}${side("right", b.right)}${side("top", b.top)}${side("bottom", b.bottom)}<diagonal/></border>`
          )
        : 0;

    const alignAttrs =
      (spec.halign ? ` horizontal="${spec.halign}"` : "") +
      (spec.valign ? ` vertical="${spec.valign}"` : "") +
      (spec.wrap ? ` wrapText="1"` : "");

    const xml =
      `<xf numFmtId="${formatId}" fontId="${fontId}" fillId="${fillId}" borderId="${borderId}" xfId="0"` +
      `${formatId ? ' applyNumberFormat="1"' : ""}${fontId ? ' applyFont="1"' : ""}` +
      `${fillId ? ' applyFill="1"' : ""}${borderId ? ' applyBorder="1"' : ""}` +
      (alignAttrs ? ` applyAlignment="1"><alignment${alignAttrs}/></xf>` : "/>");

    const known = xfIndex.get(xml);
    if (known !== undefined) return known;
    xfs.push(xml);
    xfIndex.set(xml, xfs.length - 1);
    return xfs.length - 1;
  };

  // Style 0 is the plain default.
  style({});

  const xf = (bold: boolean, wrap: boolean, format: string | null) =>
    style({
      bold,
      wrap,
      format,
      valign: wrap ? "top" : undefined,
    });

  const xml = () =>
    `${XML_HEAD}<styleSheet xmlns="${NS_MAIN}">` +
    (formats.length
      ? `<numFmts count="${formats.length}">${formats
          .map((code, i) => `<numFmt numFmtId="${164 + i}" formatCode="${escapeXml(code)}"/>`)
          .join("")}</numFmts>`
      : "") +
    `<fonts count="${fonts.length}">${fonts.join("")}</fonts>` +
    `<fills count="${fills.length}">${fills.join("")}</fills>` +
    `<borders count="${borders.length}">${borders.join("")}</borders>` +
    `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
    `<cellXfs count="${xfs.length}">${xfs.join("")}</cellXfs>` +
    `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

  return { xf, style, xml };
}

/** One value in a sheet. */
interface SheetCell {
  text: string;
  bold: boolean;
  wrap: boolean;
}

interface Sheet {
  name: string;
  rows: (SheetCell | null)[][];
  /** Freeze the first row, for a table with a header. */
  freezeHeader: boolean;
  /** A table drawn with colours and borders, written with its look. */
  grid?: GridTable;
}

/** Sheet names: at most 31 characters, none of []:*?/\, and not repeated. */
function uniqueName(wanted: string, used: Set<string>): string {
  const base = wanted.replace(/[[\]:*?/\\]/g, " ").replace(/\s+/g, " ").trim().slice(0, 31) || "Sheet";
  let name = base;
  let n = 2;
  while (used.has(name.toLowerCase())) {
    const suffix = ` ${n++}`;
    name = base.slice(0, 31 - suffix.length) + suffix;
  }
  used.add(name.toLowerCase());
  return name;
}

/** Points on the page to Excel column width (characters). */
const pointsToWidth = (pt: number) =>
  Math.min(255, Math.max(1, Math.round((((pt * 96) / 72 - 5) / 7) * 100) / 100));

/** A table drawn with colours and borders, written with its fills, borders, fonts and merged cells. */
function gridSheetXml(grid: GridTable, styles: Styles, convertNumbers: boolean): string {
  const covered = new Set<string>();
  const mergeList = grid.merges.map((m) => {
    for (let c = m.c0; c <= m.c1; c++) for (let r = m.r0; r <= m.r1; r++) covered.add(`${r}:${c}`);
    return `<mergeCell ref="${columnName(m.c0)}${m.r0 + 1}:${columnName(m.c1)}${m.r1 + 1}"/>`;
  });

  const rows = grid.cells
    .map((line, r) => {
      const cells = line
        .map((cell, c) => {
          const ref = `${columnName(c)}${r + 1}`;
          const inMerge = covered.has(`${r}:${c}`);
          // A merged cell takes its colour and borders from the cells it covers.
          const base = {
            fill: cell.fill,
            borders: cell.borders,
          };

          if (!cell.text) {
            if (!base.fill && !Object.values(base.borders).some(Boolean)) return "";
            const style = styles.style({ ...base, bold: false });
            return `<c r="${ref}" s="${style}"/>`;
          }

          const text = cell.text.slice(0, MAX_CELL);
          const numeric = convertNumbers && !cell.wrap && !inMerge ? parseNumber(text) : null;
          const spec = {
            ...base,
            bold: cell.bold,
            italic: cell.italic,
            size: cell.size,
            font: cell.font,
            color: cell.color,
            halign: cell.halign,
            valign: cell.valign,
            wrap: cell.wrap,
            format: numeric?.format ?? null,
          };
          const style = styles.style(spec);
          if (numeric) return `<c r="${ref}" s="${style}"><v>${numeric.value}</v></c>`;
          return (
            `<c r="${ref}" t="inlineStr" s="${style}">` +
            `<is><t xml:space="preserve">${escapeXml(text)}</t></is></c>`
          );
        })
        .join("");
      const height = Math.min(409, Math.max(6, Math.round(grid.rowHeights[r] * 4) / 4));
      return `<row r="${r + 1}" ht="${height}" customHeight="1">${cells}</row>`;
    })
    .join("");

  const cols = grid.colWidths
    .map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${pointsToWidth(w)}" customWidth="1"/>`)
    .join("");

  // A long table with a header row keeps the header in view.
  const head = grid.cells[0];
  const second = grid.cells[1];
  const headTexts = head.filter((cell) => cell.text).length;
  const headCells = head.filter((cell) => cell.text);
  const freeze =
    grid.cells.length >= 4 &&
    !grid.merges.some((m) => m.r0 === 0) &&
    headTexts >= 2 &&
    (headCells.every((cell) => cell.bold) ||
      (headCells.every((cell) => cell.fill && cell.fill === headCells[0].fill) &&
        headCells[0].fill !== second?.[0]?.fill));
  const view = freeze
    ? `<sheetViews><sheetView showGridLines="0" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    : `<sheetViews><sheetView showGridLines="0" workbookViewId="0"/></sheetViews>`;

  return (
    `${XML_HEAD}<worksheet xmlns="${NS_MAIN}" xmlns:r="${NS_R}">` +
    view +
    `<sheetFormatPr defaultRowHeight="15"/><cols>${cols}</cols><sheetData>${rows}</sheetData>` +
    (mergeList.length ? `<mergeCells count="${mergeList.length}">${mergeList.join("")}</mergeCells>` : "") +
    `</worksheet>`
  );
}

function sheetXml(sheet: Sheet, styles: Styles, convertNumbers: boolean): string {
  if (sheet.grid) return gridSheetXml(sheet.grid, styles, convertNumbers);
  const widths: number[] = [];

  const rows = sheet.rows
    .map((row, r) => {
      const cells = row
        .map((cell, c) => {
          if (!cell || !cell.text) return "";
          const ref = `${columnName(c)}${r + 1}`;
          const text = cell.text.slice(0, MAX_CELL);

          // The width follows the longest line of text in the column.
          const longest = Math.max(...text.split("\n").map((line) => line.length));
          widths[c] = Math.max(widths[c] ?? 0, longest);

          const numeric = convertNumbers && !cell.wrap ? parseNumber(text) : null;
          if (numeric) {
            const style = styles.xf(cell.bold, false, numeric.format);
            return `<c r="${ref}"${style ? ` s="${style}"` : ""}><v>${numeric.value}</v></c>`;
          }

          const style = styles.xf(cell.bold, cell.wrap || text.includes("\n"), null);
          return (
            `<c r="${ref}" t="inlineStr"${style ? ` s="${style}"` : ""}>` +
            `<is><t xml:space="preserve">${escapeXml(text)}</t></is></c>`
          );
        })
        .join("");
      return cells ? `<row r="${r + 1}">${cells}</row>` : "";
    })
    .join("");

  const cols = widths
    .map((width, c) =>
      width === undefined
        ? ""
        : `<col min="${c + 1}" max="${c + 1}" width="${Math.min(60, Math.max(8, Math.ceil(width * 1.15) + 2))}" customWidth="1"/>`
    )
    .join("");

  const view = sheet.freezeHeader
    ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    : `<sheetViews><sheetView workbookViewId="0"/></sheetViews>`;

  return `${XML_HEAD}<worksheet xmlns="${NS_MAIN}" xmlns:r="${NS_R}">${view}<sheetFormatPr defaultRowHeight="15"/>${
    cols ? `<cols>${cols}</cols>` : ""
  }<sheetData>${rows}</sheetData></worksheet>`;
}

async function writeWorkbook(sheets: Sheet[], convertNumbers: boolean): Promise<Blob> {
  const styles = createStyles();
  const zip = new JSZip();

  sheets.forEach((sheet, i) => {
    zip.file(`xl/worksheets/sheet${i + 1}.xml`, sheetXml(sheet, styles, convertNumbers));
  });

  zip.file(
    "[Content_Types].xml",
    `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets
      .map(
        (_, i) =>
          `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
      )
      .join("")}</Types>`
  );

  const rel = (id: string, type: string, target: string) =>
    `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`;

  zip.file(
    "_rels/.rels",
    `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rel(
      "rId1",
      "officeDocument",
      "xl/workbook.xml"
    )}</Relationships>`
  );

  zip.file(
    "xl/workbook.xml",
    `${XML_HEAD}<workbook xmlns="${NS_MAIN}" xmlns:r="${NS_R}"><sheets>${sheets
      .map((sheet, i) => `<sheet name="${escapeXml(sheet.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
      .join("")}</sheets></workbook>`
  );

  zip.file(
    "xl/_rels/workbook.xml.rels",
    `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets
      .map((_, i) => rel(`rId${i + 1}`, "worksheet", `worksheets/sheet${i + 1}.xml`))
      .join("")}${rel(`rId${sheets.length + 1}`, "styles", "styles.xml")}</Relationships>`
  );

  // The styles are only complete after every sheet has been written.
  zip.file("xl/styles.xml", styles.xml());

  return zip.generateAsync({
    type: "blob",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    compression: "DEFLATE",
  });
}

/* ------------------------------------------------------------------ */
/* Conversion                                                          */
/* ------------------------------------------------------------------ */

const toSheetRows = (table: Table): (SheetCell | null)[][] =>
  table.rows.map((row) => row.map((cell) => (cell ? { ...cell } : null)));

/** Text rows become one row each, with cells spread over the columns they were in. */
function textRows(rows: Row[]): (SheetCell | null)[][] {
  return rows.map((row) =>
    row.cells.map((cell) => ({ text: cell.text, bold: cell.bold, wrap: false }))
  );
}

/** Reads the text colours of styled tables from a picture of the page. */
async function readColors(
  page: { getViewport: (o: { scale: number }) => { width: number; height: number }; render: (o: never) => { promise: Promise<void> } },
  tables: GridTable[]
) {
  if (typeof document === "undefined") return;
  const base = page.getViewport({ scale: 1 });
  const scale = Math.min(2, 2600 / Math.max(base.width, base.height));
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(viewport.width));
  canvas.height = Math.max(1, Math.ceil(viewport.height));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return;
  try {
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas, canvasContext: context, viewport } as never).promise;
    readTextColors(tables, context.getImageData(0, 0, canvas.width, canvas.height), scale);
  } finally {
    canvas.width = canvas.height = 0;
  }
}

export async function convertPdfToXlsx(
  file: File,
  options: PdfToXlsxOptions = {}
): Promise<PdfToXlsxResult> {
  const layout = options.layout ?? "tables";
  const convertNumbers = options.convertNumbers ?? true;
  const includeText = options.includeText ?? true;
  const keepStyle = options.keepStyle ?? true;

  const opened = await openPdf(file);

  try {
    const { pdf } = opened;
    const total = pdf.numPages;

    interface PageResult {
      page: number;
      height: number;
      blocks: Block[];
      tables: (Table | null)[];
    }
    const pages: PageResult[] = [];
    const gridTables: GridTable[] = [];
    let pagesWithoutText = 0;

    for (let pageNumber = 1; pageNumber <= total; pageNumber++) {
      throwIfAborted(options.signal);

      const page = await pdf.getPage(pageNumber);
      const text = await readPageText(page);

      if (!hasText(text)) pagesWithoutText++;

      // Tables drawn with colours or lines keep their look.
      let grids: GridTable[] = [];
      if (keepStyle && hasText(text)) {
        try {
          const found = findGridTables(text, await readPageGraphics(page), pageNumber);
          if (found.tables.length) {
            await readColors(page, found.tables);
            grids = found.tables;
            text.items = text.items.filter((item) => !found.used.has(item));
          }
        } catch (error) {
          if ((error as Error)?.name === "AbortError") throw error;
          console.warn("Styled table detection failed on page", pageNumber, error);
        }
      }
      gridTables.push(...grids);

      const rows = buildRows(text, pageNumber);
      const blocks = findBlocks(rows, pageNumber);
      const tables = blocks.map((block) =>
        block.kind === "table"
          ? buildTable(block.rows, detectColumns(block.rows), pageNumber)
          : null
      );

      // A block that didn't make a table is plain text.
      blocks.forEach((block, i) => {
        if (block.kind === "table" && !tables[i]) block.kind = "text";
      });

      pages.push({ page: pageNumber, height: text.height, blocks, tables });
      page.cleanup();

      options.onProgress?.(pageNumber, total);
      await nextTick();
    }

    // A scan is only a picture, so there is no text to put in cells.
    if (pagesWithoutText === total) {
      const error = new Error(
        "No selectable text was found. This PDF may be a scan or a picture of a document. Scanned pages can't be converted yet."
      );
      error.name = "NoTextError";
      throw error;
    }

    /* ---------- join tables that carry on over pages ---------- */

    interface Joined {
      table: Table;
    }
    const joined: Joined[] = [];
    // Where each table of each page ended up, so sheets can follow page order.
    const joinedOf = new Map<Table, Joined>();
    let lastJoined: Joined | null = null;
    let lastHeight = 0;

    for (const result of pages) {
      for (const table of result.tables) {
        if (!table) continue;

        if (lastJoined && continues(lastJoined.table, table, lastHeight, result.height)) {
          // A repeated header row is only kept once.
          const head = table.rows[0]?.map((cell) => cell?.text ?? "").join("|");
          const firstHead = lastJoined.table.rows[0]?.map((cell) => cell?.text ?? "").join("|");
          const rows = lastJoined.table.header && head === firstHead ? table.rows.slice(1) : table.rows;
          lastJoined.table.rows.push(...rows);
          lastJoined.table.lastY = table.lastY;
          lastJoined.table.lastPage = table.lastPage;
          joinedOf.set(table, lastJoined);
        } else {
          const entry: Joined = { table };
          joined.push(entry);
          joinedOf.set(table, entry);
          lastJoined = entry;
        }
        lastHeight = result.height;
      }
    }

    /* ---------- join styled tables that carry on over pages ---------- */

    const pageHeights = new Map(pages.map((result) => [result.page, result.height]));
    const gridJoined: GridTable[] = [];
    let lastGrid: GridTable | null = null;
    let lastGridPage = 0;

    for (const grid of [...gridTables].sort((p, q) => p.page - q.page || p.top - q.top)) {
      const previous: GridTable | null = lastGrid;
      const sameColumns =
        previous !== null &&
        previous.colWidths.length === grid.colWidths.length &&
        previous.colWidths.every((w, i) => Math.abs(w - grid.colWidths[i]) <= 2);
      const previousBottom = previous ? previous.top + previous.rowHeights.reduce((n, h) => n + h, 0) : 0;
      const continued =
        previous !== null &&
        sameColumns &&
        grid.page === lastGridPage + 1 &&
        previousBottom > 0.72 * (pageHeights.get(lastGridPage) ?? 0) &&
        grid.top < 0.28 * (pageHeights.get(grid.page) ?? 0);

      if (previous && continued) {
        // A header that is repeated on the next page is only kept once.
        const same =
          grid.cells[0].every((cell, i) => cell.text === previous.cells[0][i].text) &&
          grid.cells[0].some((cell) => cell.text);
        const skip = same ? 1 : 0;
        const offset = previous.cells.length - skip;
        previous.cells.push(...grid.cells.slice(skip));
        previous.rowHeights.push(...grid.rowHeights.slice(skip));
        previous.merges.push(
          ...grid.merges
            .filter((m) => m.r0 >= skip)
            .map((m) => ({ ...m, r0: m.r0 + offset, r1: m.r1 + offset }))
        );
        previous.textCells += grid.textCells;
        lastGridPage = grid.page;
      } else {
        gridJoined.push(grid);
        lastGrid = grid;
        lastGridPage = grid.page;
      }
    }
    gridTables.length = 0;
    gridTables.push(...gridJoined);

    /* ---------- lay the sheets out ---------- */

    const used = new Set<string>();
    const sheets: Sheet[] = [];
    const noTables = joined.length === 0 && gridTables.length === 0;

    const stack = (list: (SheetCell | null)[][][]): (SheetCell | null)[][] => {
      const rows: (SheetCell | null)[][] = [];
      list.forEach((part, i) => {
        if (i > 0) rows.push([]);
        rows.push(...part);
      });
      return rows;
    };

    // The blocks of a page, in reading order. A joined table is only
    // written where it starts.
    const written = new Set<Joined>();
    const pageParts = (result: PageResult) => {
      const parts: (SheetCell | null)[][][] = [];
      result.blocks.forEach((block, i) => {
        const table = result.tables[i];
        if (block.kind === "table" && table) {
          const entry = joinedOf.get(table);
          if (entry && !written.has(entry)) {
            written.add(entry);
            parts.push(toSheetRows(entry.table));
          }
        } else if (includeText || noTables) {
          parts.push(textRows(block.rows));
        }
      });
      return parts;
    };

    const sheetRows = (sheet: Sheet) => (sheet.grid ? sheet.grid.cells.length : sheet.rows.length);

    if (layout === "tables" && !noTables) {
      // Tables that keep their look and plain tables, in page order.
      const entries: { page: number; top: number; rows: (SheetCell | null)[][]; header: boolean; grid?: GridTable }[] = [
        ...joined.map((entry) => ({
          page: entry.table.page,
          top: entry.table.firstY,
          rows: toSheetRows(entry.table),
          header: entry.table.header,
        })),
        ...gridTables.map((grid) => ({ page: grid.page, top: grid.top, rows: [], header: false, grid })),
      ].sort((p, q) => p.page - q.page || p.top - q.top);

      entries.forEach((entry, i) => {
        sheets.push({
          name: uniqueName(`Table ${i + 1}`, used),
          rows: entry.rows,
          freezeHeader: entry.header,
          grid: entry.grid,
        });
      });

      if (includeText) {
        const parts: (SheetCell | null)[][][] = [];
        for (const result of pages) {
          result.blocks.forEach((block) => {
            if (block.kind === "text") parts.push(textRows(block.rows));
          });
        }
        if (parts.length) {
          sheets.push({ name: uniqueName("Text", used), rows: stack(parts), freezeHeader: false });
        }
      }
    } else if (layout === "one" || (layout === "tables" && noTables && total === 1)) {
      const parts = pages.flatMap((result) => pageParts(result));
      if (parts.length || !gridTables.length) {
        sheets.push({ name: uniqueName("PDF", used), rows: stack(parts), freezeHeader: false });
      }
      gridTables.forEach((grid, i) => {
        sheets.push({ name: uniqueName(`Table ${i + 1}`, used), rows: [], freezeHeader: false, grid });
      });
    } else {
      for (const result of pages) {
        const parts = pageParts(result);
        const grids = gridTables.filter((grid) => grid.page === result.page);

        grids.forEach((grid, i) => {
          sheets.push({
            name: uniqueName(grids.length > 1 ? `Page ${result.page} table ${i + 1}` : `Page ${result.page}`, used),
            rows: [],
            freezeHeader: false,
            grid,
          });
        });

        if (parts.length) {
          sheets.push({
            name: uniqueName(grids.length ? `Page ${result.page} text` : `Page ${result.page}`, used),
            rows: stack(parts),
            freezeHeader: false,
          });
        }
      }
    }

    if (!sheets.length) {
      // Every page had text, but none of it was kept (text switched off, no tables).
      sheets.push({ name: uniqueName("PDF", used), rows: [], freezeHeader: false });
    }

    const blob = await writeWorkbook(sheets, convertNumbers);

    const firstTable = joined[0]?.table;
    const firstGrid = [...gridTables].sort((p, q) => p.page - q.page || p.top - q.top)[0];
    const previewFromGrid =
      firstGrid && (!firstTable || firstGrid.page < firstTable.page || (firstGrid.page === firstTable.page && firstGrid.top <= firstTable.firstY));
    const preview = previewFromGrid
      ? firstGrid.cells.slice(0, 6).map((row) => row.slice(0, 6).map((cell) => cell.text.replace(/\n/g, " ")))
      : firstTable
        ? firstTable.rows
            .slice(0, 6)
            .map((row) => row.slice(0, 6).map((cell) => cell?.text.replace(/\n/g, " ") ?? ""))
        : [];

    return {
      blob,
      sheets: sheets.length,
      tables: joined.length + gridTables.length,
      rows: sheets.reduce((sum, sheet) => sum + sheetRows(sheet), 0),
      noTables,
      pagesWithoutText,
      preview,
    };
  } finally {
    opened.destroy();
  }
}