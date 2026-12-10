"use client";

import { useState } from "react";
import { FileText, X, ShieldCheck } from "lucide-react";

import SiteHeader from "@/components/site-header";
import FileDropzone from "@/components/upload/file-dropzone";
import ToolWorkspace from "@/components/workspace/tool-workspace";
import AdSlot from "@/components/ads/ad-slot";
import PdfPreview from "@/components/workspace/pdf-preview";
import {
  detectDocumentFonts,
  loadDocumentFonts,
} from "@/lib/fonts/document-fonts";

interface WordFile {
  id: string;
  file: File;
}

export default function WordToPdfPage() {
  const [wordFile, setWordFile] = useState<WordFile | null>(null);

  const [isConverting, setIsConverting] = useState(false);
  const [pdfBlob, setPdfBlob] = useState<Blob | null>(null);
  const [conversionError, setConversionError] = useState("");
  const [showPdfPreview, setShowPdfPreview] = useState(false);

  const addFile = (selectedFiles: FileList) => {
    const file = Array.from(selectedFiles).find((item) =>
      item.name.toLowerCase().endsWith(".docx")
    );

    if (!file) {
      setConversionError("Please select a valid .docx Word document.");
      return;
    }

    setWordFile({
      id: crypto.randomUUID(),
      file,
    });

    setPdfBlob(null);
    setConversionError("");
    setShowPdfPreview(false);
  };

  const removeFile = () => {
    setWordFile(null);
    setPdfBlob(null);
    setConversionError("");
    setShowPdfPreview(false);
  };

  const convertToPdf = async () => {
    if (!wordFile) return;

    setIsConverting(true);
    setConversionError("");
    setPdfBlob(null);
    setShowPdfPreview(false);

    try {
      const bytes = await wordFile.file.arrayBuffer();
      const detectedFonts = await detectDocumentFonts(wordFile.file);

      const fonts = await loadDocumentFonts(detectedFonts);

      const moduleUrl = new URL(
        "/libreoffice/libreoffice.js",
        window.location.origin
      ).href;

      const { convert } = await import(
        /* webpackIgnore: true */ moduleUrl
      );

      const convertedFiles = await convert(
        [{ name: wordFile.file.name, bytes }],
        "pdf",
        { fonts }
      );

      const pdfFile = convertedFiles.find(
        (file: { name: string }) =>
          file.name.toLowerCase().endsWith(".pdf")
      );

      if (!pdfFile?.bytes) {
        throw new Error("LibreOffice did not return a PDF file.");
      }

      setPdfBlob(
        new Blob([pdfFile.bytes], { type: "application/pdf" })
      );
    } catch (err) {
      console.error("Word to PDF conversion failed:", err);
      setConversionError(
        "Unable to convert this document. Please try again."
      );
    } finally {
      setIsConverting(false);
    }
  };


  const formatSize = (bytes: number) => {
    if (bytes < 1024 * 1024) {
      return `${(bytes / 1024).toFixed(1)} KB`;
    }

    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  return (
    <>
      <SiteHeader />

      <ToolWorkspace
        category="Convert"
        title="Word to PDF"
        description="Convert Word documents into PDF files in seconds."
        hasFiles={Boolean(wordFile)}
        uploadPanel={
          <FileDropzone
            accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            multiple={false}
            title="Drop your Word document here"
            description="Select a DOCX document to convert into PDF."
            buttonLabel="Choose Word document"
            helperText="Your document stays on your device."
            onFilesSelected={addFile}
          />
        }
        filesPanel={
          wordFile && (
            <section className="flex h-full min-h-0 flex-1 flex-col overflow-y-auto rounded-3xl border border-border bg-surface p-5 sm:p-6">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="font-semibold">Your document</h2>
                  <p className="mt-1 text-xs text-muted">
                    1 Word document selected
                  </p>
                </div>

                <button
                  type="button"
                  onClick={removeFile}
                  aria-label="Remove document"
                  className="rounded-lg p-2 text-muted transition-colors hover:bg-surface-secondary hover:text-red-500"
                >
                  <X size={17} />
                </button>
              </div>

              <div className="mt-5 flex items-center gap-3 rounded-xl border border-border bg-background p-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-surface-secondary">
                  <FileText size={20} />
                </div>

                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">
                    {wordFile.file.name}
                  </p>
                  <p className="mt-1 text-xs text-muted">
                    {formatSize(wordFile.file.size)}
                  </p>
                </div>
              </div>

              <div className="mt-5 flex min-h-[180px] items-center justify-center rounded-xl border border-border bg-background p-6">
                <div className="text-center">
                  <FileText size={32} className="mx-auto text-muted" />
                  <p className="mt-3 text-sm font-medium">
                    Your Word document is ready
                  </p>
                  <p className="mt-1 text-xs text-muted">
                    Click below to convert it into a PDF.
                  </p>
                </div>
              </div>

              <div className="mt-4 rounded-xl border border-amber-500/20 bg-amber-500/5 p-4">
                <div className="flex items-start gap-3">
                  <div className="mt-0.5 text-amber-600 dark:text-amber-400">
                    <FileText size={18} />
                  </div>

                  <div>
                    <p className="text-sm font-semibold">
                      This tool is under development
                    </p>

                    <p className="mt-1 text-xs leading-6 text-muted">
                      You can convert Word documents to PDF, but formatting,
                      fonts, page breaks and decorative elements may not
                      perfectly match the original document. We're working
                      to improve conversion accuracy.
                    </p>

                    <p className="mt-2 text-xs font-medium text-amber-700 dark:text-amber-400">
                      Please review your PDF before downloading.
                    </p>
                  </div>
                </div>
              </div>

              <div className="mt-5 space-y-3">
                {conversionError && (
                  <p className="text-sm text-red-500">{conversionError}</p>
                )}

                {!pdfBlob && (
                  <button
                    type="button"
                    onClick={convertToPdf}
                    disabled={isConverting}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-5 py-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {isConverting ? "Converting document..." : "Convert to PDF"}
                  </button>
                )}
              </div>

              {pdfBlob && (
                <div className="mt-5 rounded-2xl border border-border bg-surface p-4 sm:p-5">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <h3 className="font-semibold">PDF ready!</h3>
                      <p className="mt-1 text-xs text-muted">
                        Your Word document has been converted.
                      </p>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => setShowPdfPreview(true)}
                        className="rounded-xl border border-border px-4 py-2.5 text-sm font-medium transition-colors hover:bg-surface-secondary"
                      >
                        Preview PDF
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          const url = URL.createObjectURL(pdfBlob);
                          const link = document.createElement("a");
                          link.href = url;
                          link.download =
                            wordFile?.file.name.replace(/\.docx$/i, ".pdf") ||
                            "converted.pdf";
                          link.click();
                          URL.revokeObjectURL(url);
                        }}
                        className="rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover"
                      >
                        Download PDF
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setPdfBlob(null);
                          setShowPdfPreview(false);
                        }}
                        className="rounded-xl border border-border px-4 py-2.5 text-sm font-medium transition-colors hover:bg-surface-secondary"
                      >
                        Convert again
                      </button>
                    </div>
                  </div>

                  {showPdfPreview && (
                    <PdfPreview
                      pdfBlob={pdfBlob}
                      onClose={() => setShowPdfPreview(false)}
                      onDownload={() => {
                        const url = URL.createObjectURL(pdfBlob);
                        const link = document.createElement("a");
                        link.href = url;
                        link.download =
                          wordFile?.file.name.replace(/\.docx$/i, ".pdf") ||
                          "converted.pdf";
                        link.click();
                        URL.revokeObjectURL(url);
                      }}
                    />
                  )}
                </div>
              )}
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
    </>
  );
}