
"use client";

import { useState } from "react";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { Hash, ShieldCheck, Eye } from "lucide-react";
import SiteHeader from "@/components/site-header";
import FileDropzone from "@/components/upload/file-dropzone";
import ToolWorkspace from "@/components/workspace/tool-workspace";
import AdSlot from "@/components/ads/ad-slot";
import PdfPreview from "@/components/workspace/pdf-preview";

type NumberPosition = "top" | "bottom";
type NumberAlignment = "left" | "center" | "right";
type NumberFormat =
  | "1"
  | "Page 1"
  | "1 of 10"
  | "- 1 -"
  | "(1)"
  | "Page 1 of 10";
type NumberFontSize = "small" | "medium" | "large";

async function addPageNumbers(
  file: File,
  position: NumberPosition,
  alignment: NumberAlignment,
  format: NumberFormat,
  startingNumber: number,
  fontSize: number
): Promise<Blob> {
  const bytes = await file.arrayBuffer();
  const pdf = await PDFDocument.load(bytes);
  const pages = pdf.getPages();

  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const totalPages = pages.length;

  pages.forEach((page, index) => {
    const { width, height } = page.getSize();
    const number = startingNumber + index;

    let text = String(number);

    switch (format) {
      case "Page 1":
        text = `Page ${number}`;
        break;

      case "1 of 10":
        text = `${number} of ${totalPages}`;
        break;

      case "- 1 -":
        text = `- ${number} -`;
        break;

      case "(1)":
        text = `(${number})`;
        break;

      case "Page 1 of 10":
        text = `Page ${number} of ${totalPages}`;
        break;
    }

    const textWidth = font.widthOfTextAtSize(text, fontSize);
    const margin = 36;

    let x = margin;

    if (alignment === "center") {
      x = (width - textWidth) / 2;
    } else if (alignment === "right") {
      x = width - textWidth - margin;
    }

    const y =
      position === "bottom"
        ? margin
        : height - margin - fontSize;

    page.drawText(text, {
      x,
      y,
      size: fontSize,
      font,
      color: rgb(0.25, 0.25, 0.25),
    });
  });

  const pdfBytes = await pdf.save();

  const arrayBuffer = new ArrayBuffer(pdfBytes.byteLength);
  new Uint8Array(arrayBuffer).set(pdfBytes);

  return new Blob([arrayBuffer], { type: "application/pdf" });
}

export default function AddPageNumbersPage() {
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [numberPosition, setNumberPosition] =
    useState<NumberPosition>("bottom");
  const [numberAlignment, setNumberAlignment] =
    useState<NumberAlignment>("center");
  const [numberFormat, setNumberFormat] =
    useState<NumberFormat>("1");
  const [numberFontSize, setNumberFontSize] =
    useState<NumberFontSize>("medium");
  const [startNumber, setStartNumber] = useState("1");
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState("");
  const [resultBlob, setResultBlob] = useState<Blob | null>(null);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);

  const handleAddNumbers = async () => {
    if (!pdfFile || isProcessing) return;

    const parsedStartNumber = Number(startNumber);

    if (
      !Number.isSafeInteger(parsedStartNumber) ||
      parsedStartNumber < 1
    ) {
      setError("Please enter a valid starting number greater than 0.");
      return;
    }

    setIsProcessing(true);
    setError("");
    setResultBlob(null);

    try {
      const fontSizeMap: Record<NumberFontSize, number> = {
        small: 9,
        medium: 11,
        large: 15,
      };

      const blob = await addPageNumbers(
        pdfFile,
        numberPosition,
        numberAlignment,
        numberFormat,
        parsedStartNumber,
        fontSizeMap[numberFontSize]
      );

      setResultBlob(blob);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to add page numbers to this PDF."
      );
    } finally {
      setIsProcessing(false);
    }
  };

  const handleDownload = () => {
    if (!resultBlob) return;

    const url = URL.createObjectURL(resultBlob);
    const link = document.createElement("a");

    link.href = url;
    link.download = "numbered.pdf";

    document.body.appendChild(link);
    link.click();
    link.remove();

    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <>
      <SiteHeader />

      <ToolWorkspace
        category="Edit PDF"
        title="Add Page Numbers"
        description="Add clean, customizable page numbers to your PDF."
        hasFiles={!!pdfFile}
        uploadPanel={
          <FileDropzone
            accept=".pdf,application/pdf"
            multiple={false}
            title="Drop your PDF here"
            description="Select a PDF to add page numbers."
            buttonLabel="Choose PDF"
            helperText="PDF files only"
            onFilesSelected={(files) => {
              const file = files[0];

              if (file && file.type === "application/pdf") {
                setPdfFile(file);
                setResultBlob(null);
                setError("");
                setIsPreviewOpen(false);
              }
            }}
          />
        }
        filesPanel={
          pdfFile && (
            <section className="flex h-full min-h-0 flex-1 flex-col overflow-y-auto rounded-3xl border border-border bg-surface p-5 sm:p-6">
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <Hash size={21} />
                </div>

                <div className="min-w-0 flex-1">
                  <h2 className="truncate text-sm font-semibold text-foreground">
                    {pdfFile.name}
                  </h2>
                  <p className="text-xs text-muted">
                    {(pdfFile.size / 1024 / 1024).toFixed(2)} MB
                  </p>
                </div>
              </div>

              <div className="mt-6 space-y-5">
                {/* Starting number */}
                <div>
                  <label className="mb-2 block text-sm font-medium text-foreground">
                    Starting number
                  </label>

                  <input
                    type="number"
                    min="1"
                    value={startNumber}
                    onChange={(event) => {
                      setStartNumber(event.target.value);
                      setResultBlob(null);
                      setError("");
                    }}
                    className="w-full rounded-xl border border-border bg-surface-secondary px-4 py-3 text-sm text-foreground outline-none transition focus:border-primary"
                  />
                </div>

                {/* Number format */}
                <div>
                  <h3 className="mb-3 text-sm font-semibold text-foreground">
                    Number format
                  </h3>

                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {(
                      [
                        "1",
                        "Page 1",
                        "1 of 10",
                        "- 1 -",
                        "(1)",
                        "Page 1 of 10",
                      ] as NumberFormat[]
                    ).map((format) => (
                        <button
                          key={format}
                          type="button"
                          onClick={() => {
                            setNumberFormat(format);
                            setResultBlob(null);
                            setError("");
                          }}
                          className={`rounded-xl border px-2 py-3 text-sm font-medium transition ${
                            numberFormat === format
                              ? "border-primary bg-primary/10 text-foreground"
                              : "border-border bg-surface-secondary text-muted hover:bg-surface-hover"
                          }`}
                        >
                          {format}
                        </button>
                      ))}
                  </div>
                </div>

                {/* Position */}
                <div>
                  <h3 className="mb-3 text-sm font-semibold text-foreground">
                    Position
                  </h3>

                  <div className="grid grid-cols-2 gap-2">
                    {(["top", "bottom"] as NumberPosition[]).map((position) => (
                      <button
                        key={position}
                        type="button"
                        onClick={() => {
                          setNumberPosition(position);
                          setResultBlob(null);
                          setError("");
                        }}
                        className={`rounded-xl border px-3 py-3 text-sm font-medium capitalize transition ${
                          numberPosition === position
                            ? "border-primary bg-primary/10 text-foreground"
                            : "border-border bg-surface-secondary text-muted hover:bg-surface-hover"
                        }`}
                      >
                        {position}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Alignment */}
                <div>
                  <h3 className="mb-3 text-sm font-semibold text-foreground">
                    Alignment
                  </h3>

                  <div className="grid grid-cols-3 gap-2">
                    {(["left", "center", "right"] as NumberAlignment[]).map(
                      (alignment) => (
                        <button
                          key={alignment}
                          type="button"
                          onClick={() => {
                            setNumberAlignment(alignment);
                            setResultBlob(null);
                            setError("");
                          }}
                          className={`rounded-xl border px-3 py-3 text-sm font-medium capitalize transition ${
                            numberAlignment === alignment
                              ? "border-primary bg-primary/10 text-foreground"
                              : "border-border bg-surface-secondary text-muted hover:bg-surface-hover"
                          }`}
                        >
                          {alignment}
                        </button>
                      )
                    )}
                  </div>
                </div>

                {/* Font size */}
                <div>
                  <h3 className="mb-3 text-sm font-semibold text-foreground">
                    Font size
                  </h3>

                  <div className="grid grid-cols-3 gap-2">
                    {(["small", "medium", "large"] as NumberFontSize[]).map(
                      (size) => (
                        <button
                          key={size}
                          type="button"
                          onClick={() => {
                            setNumberFontSize(size);
                            setResultBlob(null);
                            setError("");
                          }}
                          className={`rounded-xl border px-3 py-3 text-sm font-medium capitalize transition ${
                            numberFontSize === size
                              ? "border-primary bg-primary/10 text-foreground"
                              : "border-border bg-surface-secondary text-muted hover:bg-surface-hover"
                          }`}
                        >
                          {size}
                        </button>
                      )
                    )}
                  </div>
                </div>
              </div>

              {/* Error message */}
              {error && (
                <p className="mt-4 rounded-xl bg-red-500/10 px-4 py-3 text-sm text-red-500">
                  {error}
                </p>
              )}

              {/* Add page numbers button */}
              {!resultBlob && (
                <button
                  type="button"
                  onClick={handleAddNumbers}
                  disabled={isProcessing}
                  className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-5 py-3.5 text-sm font-semibold text-primary-foreground transition hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isProcessing ? "Adding page numbers..." : "Add page numbers"}
                </button>
              )}

              {/* Result panel */}
              {resultBlob && (
                <div className="mt-6 rounded-2xl border border-border bg-surface-secondary p-4">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                      <ShieldCheck size={20} />
                    </div>

                    <div>
                      <h3 className="text-sm font-semibold text-foreground">
                        PDF ready!
                      </h3>
                      <p className="text-xs text-muted">
                        Your numbered PDF is ready to download.
                      </p>
                    </div>
                  </div>

                  <div className="mt-4 grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => setIsPreviewOpen(true)}
                      className="flex items-center justify-center gap-2 rounded-xl border border-border bg-surface px-4 py-3 text-sm font-medium text-foreground transition hover:bg-surface-hover"
                    >
                      <Eye size={16} />
                      Preview PDF
                    </button>

                    <button
                      type="button"
                      onClick={handleDownload}
                      className="rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground transition hover:bg-primary-hover"
                    >
                      Download PDF
                    </button>
                  </div>
                </div>
              )}
            </section>
          )
        }
        bottomAd={<AdSlot placement="tool" />}
        footer={
          <div className="flex items-center justify-center gap-2 text-xs text-muted">
            <ShieldCheck size={14} />
            Files are processed locally in your browser
          </div>
        }
      />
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
