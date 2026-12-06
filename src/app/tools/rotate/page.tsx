
"use client";

import { useState } from "react";
import { PDFDocument, degrees } from "pdf-lib";
import { RotateCw, ShieldCheck } from "lucide-react";
import SiteHeader from "@/components/site-header";
import FileDropzone from "@/components/upload/file-dropzone";
import ToolWorkspace from "@/components/workspace/tool-workspace";
import AdSlot from "@/components/ads/ad-slot";
import PdfPreview from "@/components/workspace/pdf-preview";

type RotationAngle = 90 | 180 | 270;
type RotationMode = "all" | "selected";

async function rotatePdf(
  file: File,
  angle: RotationAngle,
  mode: RotationMode,
  pageInput: string
): Promise<Blob> {
  const bytes = await file.arrayBuffer();
  const pdf = await PDFDocument.load(bytes);
  const pages = pdf.getPages();

  let pageIndexes = pages.map((_, index) => index);

  if (mode === "selected") {
    const selected = new Set<number>();

    const parts = pageInput.split(",").map((part) => part.trim());

    for (const part of parts) {
      if (!part) continue;

      if (/^\d+-\d+$/.test(part)) {
        const [start, end] = part.split("-").map(Number);

        if (start < 1 || end > pages.length || start > end) {
          throw new Error(
            `This PDF contains ${pages.length} pages. Enter a number between 1 and ${pages.length}.`
          );
        }

        for (let page = start; page <= end; page++) {
          selected.add(page - 1);
        }
      } else if (/^\d+$/.test(part)) {
        const page = Number(part);

        if (page < 1 || page > pages.length) {
          throw new Error(
            `Please enter a page number between 1 and ${pages.length}.`
          );
        }

        selected.add(page - 1);
      } else {
        throw new Error(`Invalid page entry: ${part}`);
      }
    }

    if (selected.size === 0) {
      throw new Error("Please enter at least one page number.");
    }

    pageIndexes = [...selected];
  }

  for (const index of pageIndexes) {
    const page = pages[index];
    const currentAngle = page.getRotation().angle;
    page.setRotation(degrees((currentAngle + angle) % 360));
  }

  const pdfBytes = await pdf.save();

  const arrayBuffer = new ArrayBuffer(pdfBytes.byteLength);
  new Uint8Array(arrayBuffer).set(pdfBytes);

  return new Blob([arrayBuffer], { type: "application/pdf" });
}

export default function RotatePdfPage() {
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [rotationAngle, setRotationAngle] =
    useState<RotationAngle>(90);
  const [rotationMode, setRotationMode] =
    useState<RotationMode>("all");
  const [selectedPages, setSelectedPages] = useState("");
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState("");
  const [resultBlob, setResultBlob] = useState<Blob | null>(null);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);

  const handleRotate = async () => {
    if (!pdfFile || isProcessing) return;

    setIsProcessing(true);
    setError("");
    setResultBlob(null);

    try {
      const blob = await rotatePdf(
        pdfFile,
        rotationAngle,
        rotationMode,
        selectedPages
      );

      setResultBlob(blob);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to rotate this PDF."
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
    link.download = "rotated.pdf";

    document.body.appendChild(link);
    link.click();
    link.remove();

    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <>
      <SiteHeader />

      <ToolWorkspace
        category="Organize PDF"
        title="Rotate PDF"
        description="Rotate PDF pages to the correct orientation."
        hasFiles={!!pdfFile}
        uploadPanel={
          <FileDropzone
            accept=".pdf,application/pdf"
            multiple={false}
            title="Drop your PDF here"
            description="Select a PDF file to rotate its pages."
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
                  <RotateCw size={21} />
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
                {/* Rotation angle */}
                <div>
                  <h3 className="mb-3 text-sm font-semibold text-foreground">
                    Rotation angle
                  </h3>

                  <div className="grid grid-cols-3 gap-2">
                    {([90, 180, 270] as RotationAngle[]).map((angle) => (
                      <button
                        key={angle}
                        type="button"
                        onClick={() => {
                          setRotationAngle(angle);
                          setResultBlob(null);
                          setError("");
                        }}
                        className={`rounded-xl border px-3 py-3 text-sm font-medium transition ${
                          rotationAngle === angle
                            ? "border-primary bg-primary/10 text-foreground"
                            : "border-border bg-surface-secondary text-muted hover:bg-surface-hover"
                        }`}
                      >
                        <RotateCw size={16} className="mx-auto mb-2" />
                        {angle}°
                      </button>
                    ))}
                  </div>
                </div>

                {/* Rotation mode */}
                <div>
                  <h3 className="mb-3 text-sm font-semibold text-foreground">
                    Apply rotation to
                  </h3>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setRotationMode("all");
                        setResultBlob(null);
                        setError("");
                      }}
                      className={`rounded-xl border px-3 py-3 text-sm font-medium transition ${
                        rotationMode === "all"
                          ? "border-primary bg-primary/10 text-foreground"
                          : "border-border bg-surface-secondary text-muted hover:bg-surface-hover"
                      }`}
                    >
                      All pages
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setRotationMode("selected");
                        setResultBlob(null);
                        setError("");
                      }}
                      className={`rounded-xl border px-3 py-3 text-sm font-medium transition ${
                        rotationMode === "selected"
                          ? "border-primary bg-primary/10 text-foreground"
                          : "border-border bg-surface-secondary text-muted hover:bg-surface-hover"
                      }`}
                    >
                      Selected pages
                    </button>
                  </div>
                </div>

                {/* Selected page numbers */}
                {rotationMode === "selected" && (
                  <div>
                    <label className="mb-2 block text-sm font-medium text-foreground">
                      Page numbers
                    </label>

                    <input
                      type="text"
                      value={selectedPages}
                      onChange={(event) => {
                        setSelectedPages(event.target.value);
                        setResultBlob(null);
                        setError("");
                      }}
                      placeholder="Example: 1, 3, 5-8"
                      className="w-full rounded-xl border border-border bg-surface-secondary px-4 py-3 text-sm text-foreground outline-none transition focus:border-primary"
                    />

                    <p className="mt-2 text-xs text-muted">
                      Enter individual pages or ranges, separated by commas.
                    </p>
                  </div>
                )}
              </div>

              {/* Error message */}
              {error && (
                <p className="mt-4 rounded-xl bg-red-500/10 px-4 py-3 text-sm text-red-500">
                  {error}
                </p>
              )}

              {/* Rotate button */}
              {!resultBlob && (
                <button
                  type="button"
                  onClick={handleRotate}
                  disabled={isProcessing}
                  className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-5 py-3.5 text-sm font-semibold text-primary-foreground transition hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <RotateCw
                    size={17}
                    className={isProcessing ? "animate-spin" : ""}
                  />
                  {isProcessing ? "Rotating PDF..." : "Rotate PDF"}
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
                        Your rotated PDF is ready to download.
                      </p>
                    </div>
                  </div>

                  <div className="mt-4 grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => setIsPreviewOpen(true)}
                      className="rounded-xl border border-border bg-surface px-4 py-3 text-sm font-medium text-foreground transition hover:bg-surface-hover"
                    >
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
