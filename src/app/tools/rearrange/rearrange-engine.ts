import { PDFDocument } from "pdf-lib";

/**
 * Builds a copy of the PDF with its pages in a new order.
 * `order` lists the original page numbers (1-based) in the order they should appear.
 *
 * The pages are moved inside the same document instead of being copied into a
 * new one, so the title, author and other document details are kept.
 */
export async function reorderPdf(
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