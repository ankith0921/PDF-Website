"use client";

import PdfConvertTool, {
  formatSize,
  type ConvertHelpers,
  type PdfConvertResult,
} from "@/components/tools/pdf-convert-tool";

const baseName = (name: string) => name.replace(/\.pdf$/i, "") || "converted";

export default function PdfToExcelPage() {
  const convert = async (
    file: File,
    { signal, onProgress }: ConvertHelpers
  ): Promise<PdfConvertResult> => {
    const { convertPdfToXlsx } = await import("@/lib/pdf-to-xlsx");
    // One setup that stays closest to the original: each table on its own
    // sheet with its colours and borders, real numbers, and any other text kept.
    const converted = await convertPdfToXlsx(file, {
      layout: "tables",
      convertNumbers: true,
      includeText: true,
      keepStyle: true,
      signal,
      onProgress,
    });

    const notes: string[] = [];

    if (converted.noTables) {
      notes.push(
        "No tables were found, so the text was copied into the sheet line by line."
      );
    }

    if (converted.pagesWithoutText > 0) {
      notes.push(
        `${converted.pagesWithoutText} ${
          converted.pagesWithoutText === 1 ? "page has" : "pages have"
        } no selectable text, so nothing was copied from ${
          converted.pagesWithoutText === 1 ? "it" : "them"
        }. Scanned pages can't be converted yet.`
      );
    }

    notes.push(
      "Check the columns and numbers in Excel before you rely on them, especially tables without lines or with merged cells."
    );

    const plural = (n: number, one: string, many: string) =>
      `${n} ${n === 1 ? one : many}`;

    return {
      blob: converted.blob,
      fileName: `${baseName(file.name)}.xlsx`,
      summary:
        `${plural(converted.sheets, "sheet", "sheets")}` +
        (converted.tables > 0 ? ` · ${plural(converted.tables, "table", "tables")}` : "") +
        ` · ${formatSize(converted.blob.size)}`,
      notes,
      extra:
        converted.preview.length > 0 ? (
          <div className="rounded-xl border border-border bg-background p-3">
            <p className="mb-2 text-xs font-semibold">Start of the first table</p>
            <div className="overflow-x-auto">
              <table className="w-full min-w-max border-collapse text-xs">
                <tbody>
                  {converted.preview.map((row, r) => (
                    <tr key={r} className={r === 0 ? "font-semibold" : ""}>
                      {row.map((cell, c) => (
                        <td
                          key={c}
                          className="max-w-[10rem] truncate border border-border px-2 py-1"
                        >
                          {cell}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : undefined,
    };
  };

  return (
    <PdfConvertTool
      title="PDF to Excel"
      description="Turn tables in a PDF into an Excel spreadsheet. Everything happens in your browser."
      dropDescription="Select one PDF document to convert into an Excel spreadsheet."
      privacyText="The conversion runs in your browser. Nothing is uploaded. It works best on PDFs with real text and tables. Scanned pages can't be converted yet."
      buttonLabel="Convert to Excel"
      resultTitle="Excel file ready!"
      downloadLabel="Download Excel file"
      preload={() => void import("@/lib/pdf-to-xlsx")}
      convert={convert}
    />
  );
}