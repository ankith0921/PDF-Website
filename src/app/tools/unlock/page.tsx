
"use client";

import { useState } from "react";
import {
  Unlock,
  ShieldCheck,
  Download,
  Eye,
  EyeOff,
  LoaderCircle,
} from "lucide-react";

import SiteHeader from "@/components/site-header";
import FileDropzone from "@/components/upload/file-dropzone";
import ToolWorkspace from "@/components/workspace/tool-workspace";
import AdSlot from "@/components/ads/ad-slot";

// Reuse one qpdf WebAssembly toolkit instance.
let toolkitPromise:
  | Promise<import("pdfstudio").PdfToolkit>
  | null = null;

async function getPdfToolkit() {
  if (!toolkitPromise) {
    toolkitPromise = import("pdfstudio")
      .then(({ createPdfToolkit }) => createPdfToolkit())
      .catch((error) => {
        toolkitPromise = null;
        throw error;
      });
  }

  return toolkitPromise;
}

export default function UnlockPdfPage() {
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [password, setPassword] = useState("");

  const [showPassword, setShowPassword] = useState(false);

  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState("");
  const [resultBlob, setResultBlob] = useState<Blob | null>(null);

  const handleUnlock = async () => {
    if (!pdfFile || isProcessing) return;

    setError("");
    setResultBlob(null);
    setIsProcessing(true);

    try {
      const pdf = await getPdfToolkit();

      // Check whether the PDF is encrypted.
      const isEncrypted = await pdf.isEncrypted(pdfFile);

      if (!isEncrypted) {
        setError("This PDF is not password-protected. It is already unlocked.");
        return;
      }

      if (!password.trim()) {
        setError("Please enter the PDF password.");
        return;
      }

      // Remove password protection.
      const unlockedBytes = await pdf.unlock(pdfFile, {
        password,
      });

      const outputBuffer = new ArrayBuffer(
        unlockedBytes.byteLength
      );

      new Uint8Array(outputBuffer).set(unlockedBytes);

      const blob = new Blob([outputBuffer], {
        type: "application/pdf",
      });

      setResultBlob(blob);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "";

      if (/password|encrypted|decrypt/i.test(message)) {
        setError(
          "Unable to unlock this PDF. The password may be incorrect, or the document may use unsupported encryption."
        );
      } else {
        setError(
          "Unable to unlock this PDF. Please check the file and try again."
        );
      }
    } finally {
      setIsProcessing(false);
    }
  };

  const handleDownload = () => {
    if (!resultBlob || !pdfFile) return;

    const url = URL.createObjectURL(resultBlob);
    const link = document.createElement("a");

    link.href = url;
    link.download = `${pdfFile.name.replace(/\.pdf$/i, "")}-unlocked.pdf`;

    document.body.appendChild(link);
    link.click();
    link.remove();

    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleFileSelected = (files: FileList) => {
    const file = files[0];

    if (!file) return;

    if (
      file.type !== "application/pdf" &&
      !file.name.toLowerCase().endsWith(".pdf")
    ) {
      setError("Please select a valid PDF file.");
      return;
    }

    setPdfFile(file);
    setPassword("");
    setResultBlob(null);
    setError("");
  };

  return (
    <>
      <SiteHeader />

      <ToolWorkspace
        category="Security PDF"
        title="Unlock PDF"
        description="Remove password protection from your PDF documents."
        hasFiles={!!pdfFile}
        uploadPanel={
          <FileDropzone
            accept=".pdf,application/pdf"
            multiple={false}
            title="Drop your PDF here"
            description="Select a password-protected PDF to unlock."
            buttonLabel="Choose PDF"
            helperText="PDF files only"
            onFilesSelected={handleFileSelected}
          />
        }
        filesPanel={
          pdfFile && (
            <section className="flex h-full min-h-0 flex-1 flex-col overflow-y-auto rounded-3xl border border-border bg-surface p-5 sm:p-6">
              {/* File information */}
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <Unlock size={21} />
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

              {/* Password input */}
              <div className="mt-6 space-y-5">
                <div>
                  <h3 className="mb-3 text-sm font-semibold text-foreground">
                    Enter PDF password
                  </h3>

                  <label
                    htmlFor="pdf-password"
                    className="mb-2 block text-sm font-medium text-foreground"
                  >
                    Existing password
                  </label>

                  <div className="relative">
                    <input
                      id="pdf-password"
                      type={showPassword ? "text" : "password"}
                      value={password}
                      onChange={(event) => {
                        setPassword(event.target.value);
                        setResultBlob(null);
                        setError("");
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          handleUnlock();
                        }
                      }}
                      placeholder="Enter your PDF password"
                      autoComplete="current-password"
                      className="w-full rounded-xl border border-border bg-surface-secondary px-4 py-3 pr-12 text-sm text-foreground outline-none transition focus:border-primary"
                    />

                    <button
                      type="button"
                      onClick={() =>
                        setShowPassword((value) => !value)
                      }
                      aria-label={
                        showPassword ? "Hide password" : "Show password"
                      }
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-muted transition hover:text-foreground"
                    >
                      {showPassword ? (
                        <EyeOff size={18} />
                      ) : (
                        <Eye size={18} />
                      )}
                    </button>
                  </div>
                </div>

                {/* Privacy information */}
                <div className="rounded-xl border border-border bg-surface-secondary p-4">
                  <div className="flex items-center gap-2">
                    <ShieldCheck size={17} className="text-primary" />

                    <h3 className="text-sm font-semibold text-foreground">
                      Your document stays private
                    </h3>
                  </div>

                  <p className="mt-2 text-xs leading-relaxed text-muted">
                    Your existing password is used to unlock the PDF
                    locally in your browser. No document upload is required.
                  </p>
                </div>
              </div>

              {/* Error message */}
              {error && (
                <p
                  role="alert"
                  className="mt-4 rounded-xl bg-red-500/10 px-4 py-3 text-sm text-red-500"
                >
                  {error}
                </p>
              )}

              {/* Unlock button */}
              {!resultBlob && (
                <button
                  type="button"
                  onClick={handleUnlock}
                  disabled={isProcessing}
                  className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-5 py-3.5 text-sm font-semibold text-primary-foreground transition hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isProcessing ? (
                    <LoaderCircle
                      size={18}
                      className="animate-spin"
                    />
                  ) : (
                    <Unlock size={17} />
                  )}

                  {isProcessing ? "Unlocking PDF..." : "Unlock PDF"}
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
                        PDF unlocked!
                      </h3>

                      <p className="text-xs text-muted">
                        Password protection has been removed.
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleDownload}
                    className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground transition hover:bg-primary-hover"
                  >
                    <Download size={17} />
                    Download Unlocked PDF
                  </button>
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
    </>
  );
}
