
"use client";

import { useState } from "react";
import {
  Lock,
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

export default function ProtectPdfPage() {
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] =
    useState(false);

  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState("");
  const [resultBlob, setResultBlob] = useState<Blob | null>(null);

  const handleProtect = async () => {
    if (!pdfFile || isProcessing) return;

    setError("");
    setResultBlob(null);

    if (password.length < 8) {
      setError("Please use a password with at least 8 characters.");
      return;
    }

    if (password !== confirmPassword) {
      setError("Passwords do not match. Please try again.");
      return;
    }

    setIsProcessing(true);

    try {
      const pdf = await getPdfToolkit();

      const protectedBytes = await pdf.lock(pdfFile, {
        userPassword: password,
        ownerPassword: password,
        keyLength: 256,
      });

      const outputBuffer = new ArrayBuffer(
        protectedBytes.byteLength
      );

      new Uint8Array(outputBuffer).set(protectedBytes);

      const blob = new Blob([outputBuffer], {
        type: "application/pdf",
      });

      setResultBlob(blob);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to protect this PDF. Please check the file and try again."
      );
    } finally {
      setIsProcessing(false);
    }
  };

  const handleDownload = () => {
    if (!resultBlob || !pdfFile) return;

    const url = URL.createObjectURL(resultBlob);
    const link = document.createElement("a");

    link.href = url;
    link.download = `${pdfFile.name.replace(/\.pdf$/i, "")}-protected.pdf`;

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
    setConfirmPassword("");
    setResultBlob(null);
    setError("");
  };

  return (
    <>
      <SiteHeader />

      <ToolWorkspace
        category="Security PDF"
        title="Protect PDF"
        description="Add strong password protection to your PDF documents."
        hasFiles={!!pdfFile}
        uploadPanel={
          <FileDropzone
            accept=".pdf,application/pdf"
            multiple={false}
            title="Drop your PDF here"
            description="Select a PDF file to add password protection."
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
                  <Lock size={21} />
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

              {/* Password settings */}
              <div className="mt-6 space-y-5">
                <div>
                  <h3 className="mb-3 text-sm font-semibold text-foreground">
                    Set PDF password
                  </h3>

                  {/* Password */}
                  <label
                    htmlFor="pdf-password"
                    className="mb-2 block text-sm font-medium text-foreground"
                  >
                    Password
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
                      placeholder="Enter a strong password"
                      autoComplete="new-password"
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

                  <p className="mt-2 text-xs text-muted">
                    Use at least 8 characters.
                  </p>
                </div>

                {/* Confirm password */}
                <div>
                  <label
                    htmlFor="confirm-password"
                    className="mb-2 block text-sm font-medium text-foreground"
                  >
                    Confirm password
                  </label>

                  <div className="relative">
                    <input
                      id="confirm-password"
                      type={showConfirmPassword ? "text" : "password"}
                      value={confirmPassword}
                      onChange={(event) => {
                        setConfirmPassword(event.target.value);
                        setResultBlob(null);
                        setError("");
                      }}
                      placeholder="Re-enter your password"
                      autoComplete="new-password"
                      className="w-full rounded-xl border border-border bg-surface-secondary px-4 py-3 pr-12 text-sm text-foreground outline-none transition focus:border-primary"
                    />

                    <button
                      type="button"
                      onClick={() =>
                        setShowConfirmPassword((value) => !value)
                      }
                      aria-label={
                        showConfirmPassword
                          ? "Hide password"
                          : "Show password"
                      }
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-muted transition hover:text-foreground"
                    >
                      {showConfirmPassword ? (
                        <EyeOff size={18} />
                      ) : (
                        <Eye size={18} />
                      )}
                    </button>
                  </div>
                </div>

                {/* Encryption information */}
                <div className="rounded-xl border border-border bg-surface-secondary p-4">
                  <div className="flex items-center gap-2">
                    <ShieldCheck size={17} className="text-primary" />

                    <h3 className="text-sm font-semibold text-foreground">
                      AES-256 encryption
                    </h3>
                  </div>

                  <p className="mt-2 text-xs leading-relaxed text-muted">
                    Your PDF will be encrypted with AES-256.
                    The password will be required to open the document.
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

              {/* Protect button */}
              {!resultBlob && (
                <button
                  type="button"
                  onClick={handleProtect}
                  disabled={isProcessing}
                  className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-5 py-3.5 text-sm font-semibold text-primary-foreground transition hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isProcessing ? (
                    <LoaderCircle
                      size={18}
                      className="animate-spin"
                    />
                  ) : (
                    <Lock size={17} />
                  )}

                  {isProcessing
                    ? "Protecting PDF..."
                    : "Protect PDF"}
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
                        PDF protected!
                      </h3>

                      <p className="text-xs text-muted">
                        Your password-protected PDF is ready.
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleDownload}
                    className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground transition hover:bg-primary-hover"
                  >
                    <Download size={17} />
                    Download Protected PDF
                  </button>

                  <p className="mt-3 text-center text-xs text-muted">
                    Remember your password. You will need it to open this PDF.
                  </p>
                </div>
              )}
            </section>
          )
        }
        bottomAd={<AdSlot placement="tool" />}
        footer={
          <div className="flex items-center justify-center gap-2 text-xs text-muted">
            <ShieldCheck size={14} />
            Files are encrypted locally in your browser
          </div>
        }
      />
    </>
  );
}
