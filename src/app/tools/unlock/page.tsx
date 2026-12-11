"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import {
  Unlock,
  ShieldCheck,
  Download,
  Eye,
  EyeOff,
  LoaderCircle,
  X,
  Info,
  Check,
} from "lucide-react";

import SiteHeader from "@/components/site-header";
import FileDropzone from "@/components/upload/file-dropzone";
import ToolWorkspace from "@/components/workspace/tool-workspace";
import AdSlot from "@/components/ads/ad-slot";

// Reuse one qpdf WebAssembly toolkit instance.
let toolkitPromise: Promise<import("pdfstudio").PdfToolkit> | null = null;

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

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

type LockState = "checking" | "locked" | "open" | "unknown";

const isPdf = (file: File) =>
  file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");

const formatSize = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${(bytes / 1024).toFixed(1)} KB`
    : `${(bytes / (1024 * 1024)).toFixed(2)} MB`;

function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const media = window.matchMedia(query);
      media.addEventListener("change", onChange);
      return () => media.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
    () => false
  );
}

/** The toolkit rejects with a password error when the password is missing or wrong. */
function isPasswordProblem(err: unknown): boolean {
  const name = err instanceof Error ? err.name : "";
  const message = err instanceof Error ? err.message : "";
  return (
    /PdfPasswordError|PasswordError/i.test(name) ||
    /password/i.test(message)
  );
}

function unlockErrorMessage(err: unknown, hadPassword: boolean): string {
  const message = err instanceof Error ? err.message : "";

  if (isPasswordProblem(err)) {
    return hadPassword
      ? "That password didn't work. Check it and try again."
      : "This PDF needs a password to open. Enter it above.";
  }
  if (/fetch|network|wasm|chunk|import/i.test(message)) {
    return "Couldn't load the unlock tool. Check your connection and try again.";
  }
  return "Couldn't unlock this PDF. It may be damaged or use unsupported encryption.";
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export default function UnlockPdfPage() {
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [lockState, setLockState] = useState<LockState>("checking");
  const [password, setPassword] = useState("");
  const [reveal, setReveal] = useState(false);
  const [capsLock, setCapsLock] = useState(false);

  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [resultBlob, setResultBlob] = useState<Blob | null>(null);

  const loadRef = useRef<File | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isPhone = useMediaQuery("(max-width: 639px)");

  const canUnlock =
    Boolean(pdfFile) &&
    (lockState === "locked" || lockState === "unknown") &&
    !isProcessing;

  const showNotice = (message: string) => {
    setNotice(message);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(""), 5000);
  };

  // Typing a new password makes an earlier result or error out of date.
  useEffect(() => {
    setResultBlob(null);
    setError("");
  }, [password, pdfFile]);

  useEffect(() => {
    return () => {
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
    };
  }, []);

  // Keep the end of the page clear of the fixed action bar on phones.
  useEffect(() => {
    if (!isPhone || !pdfFile) return;

    const previous = document.body.style.paddingBottom;
    document.body.style.paddingBottom = "150px";
    return () => {
      document.body.style.paddingBottom = previous;
    };
  }, [isPhone, pdfFile]);

  /* ---------- actions ---------- */

  const resetFile = () => {
    loadRef.current = null;
    setPdfFile(null);
    setPassword("");
    setReveal(false);
    setResultBlob(null);
    setError("");
    setIsProcessing(false);
  };

  const handleFileSelected = (files: FileList) => {
    const file = Array.from(files).find(isPdf);

    if (!file) {
      showNotice("That file isn't a PDF. Please choose a PDF document.");
      return;
    }

    loadRef.current = file;
    setPdfFile(file);
    setLockState("checking");
    setPassword("");
    setReveal(false);
    setResultBlob(null);
    setError("");

    // Find out right away whether the PDF is locked at all.
    getPdfToolkit()
      .then((pdf) => pdf.isEncrypted(file))
      .then((encrypted) => {
        if (loadRef.current !== file) return;
        setLockState(encrypted ? "locked" : "open");
      })
      .catch((err) => {
        if (loadRef.current !== file) return;
        // If the check itself fails, still let the person try to unlock.
        console.warn("Could not check the PDF:", err);
        setLockState("unknown");
      });
  };

  const handleUnlock = async () => {
    if (!pdfFile || !canUnlock) return;

    setError("");
    setResultBlob(null);
    setIsProcessing(true);

    try {
      const pdf = await getPdfToolkit();

      // An empty password is fine: some PDFs only restrict printing or copying.
      const unlockedBytes = await pdf.unlock(pdfFile, { password });

      const outputBuffer = new ArrayBuffer(unlockedBytes.byteLength);
      new Uint8Array(outputBuffer).set(unlockedBytes);

      setResultBlob(new Blob([outputBuffer], { type: "application/pdf" }));
    } catch (err) {
      // A wrong password is an expected situation, not a bug worth logging.
      if (!isPasswordProblem(err)) console.error("Unlock PDF failed:", err);
      setError(unlockErrorMessage(err, password.length > 0));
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

  /* ---------- action area (inline on desktop, fixed bar on phones) ---------- */

  const actions = (
    <div className="space-y-2">
      {error && (
        <p
          role="alert"
          className="rounded-xl border border-red-500/20 bg-red-500/5 p-3 text-sm text-red-600"
        >
          {error}
        </p>
      )}

      {resultBlob ? (
        <>
          <button
            type="button"
            onClick={handleDownload}
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover"
          >
            <Download size={17} />
            Download Unlocked PDF
          </button>

          <button
            type="button"
            onClick={resetFile}
            className="min-h-10 w-full text-sm font-medium text-muted transition-colors hover:text-red-500"
          >
            Unlock another PDF
          </button>
        </>
      ) : lockState === "open" ? (
        <button
          type="button"
          onClick={resetFile}
          className="flex min-h-12 w-full items-center justify-center rounded-full border border-border bg-surface px-6 py-3 text-sm font-semibold transition-colors hover:bg-surface-secondary"
        >
          Choose another PDF
        </button>
      ) : (
        <button
          type="button"
          onClick={handleUnlock}
          disabled={!canUnlock}
          className="flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isProcessing ? (
            <LoaderCircle size={18} className="animate-spin" />
          ) : (
            <Unlock size={17} />
          )}
          {isProcessing ? "Unlocking PDF..." : "Unlock PDF"}
        </button>
      )}
    </div>
  );

  /* ---------- render ---------- */

  return (
    <>
      <SiteHeader />

      <ToolWorkspace
        category="Security PDF"
        title="Unlock PDF"
        description="Remove password protection from your PDF documents."
        hasFiles={Boolean(pdfFile)}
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
            <section className="flex h-full min-h-0 flex-1 flex-col overflow-y-auto rounded-3xl border border-border bg-surface p-4 sm:p-6">
              {/* File information */}
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <Unlock size={21} />
                </div>

                <div className="min-w-0 flex-1">
                  <h2 className="line-clamp-2 break-all text-sm font-semibold">
                    {pdfFile.name}
                  </h2>
                  <p className="flex items-center gap-1.5 text-xs text-muted">
                    {formatSize(pdfFile.size)}
                    {lockState === "checking" && (
                      <>
                        <span aria-hidden="true">·</span>
                        <LoaderCircle size={12} className="animate-spin" />
                        Checking...
                      </>
                    )}
                    {lockState === "locked" && (
                      <>
                        <span aria-hidden="true">·</span>
                        Password protected
                      </>
                    )}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={resetFile}
                  aria-label="Remove PDF"
                  className="-m-1 shrink-0 rounded-lg p-3 text-muted transition-colors hover:bg-surface-secondary hover:text-red-500 sm:m-0 sm:p-2"
                >
                  <X size={18} />
                </button>
              </div>

              {/* Not locked at all */}
              {lockState === "open" && (
                <div
                  role="status"
                  className="mt-6 flex items-start gap-3 rounded-2xl border border-primary/30 bg-primary/5 p-4"
                >
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                    <Check size={18} />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold">
                      This PDF isn't password protected
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed text-muted">
                      It already opens without a password, so there is nothing
                      to unlock.
                    </p>
                  </div>
                </div>
              )}

              {/* Password form */}
              {(lockState === "locked" || lockState === "unknown") && (
                <form
                  className="mt-6 space-y-5"
                  autoComplete="off"
                  onSubmit={(event) => {
                    event.preventDefault();
                    handleUnlock();
                  }}
                >
                  <div>
                    <h3 className="mb-3 text-sm font-semibold">Enter PDF password</h3>

                    <label
                      htmlFor="pdf-password"
                      className="mb-2 block text-sm font-medium"
                    >
                      Existing password
                    </label>

                    <div className="relative">
                      <input
                        id="pdf-password"
                        type={reveal ? "text" : "password"}
                        value={password}
                        disabled={isProcessing}
                        autoFocus={!isPhone}
                        onChange={(event) => setPassword(event.target.value)}
                        onKeyUp={(event) =>
                          setCapsLock(event.getModifierState("CapsLock"))
                        }
                        placeholder="Enter your PDF password"
                        autoComplete="current-password"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        aria-invalid={Boolean(error)}
                        className={`w-full rounded-xl border bg-surface-secondary px-4 py-3.5 pr-14 text-base outline-none transition focus:border-primary sm:text-sm ${
                          error ? "border-red-500" : "border-border"
                        }`}
                      />

                      <button
                        type="button"
                        onClick={() => setReveal((value) => !value)}
                        aria-label={reveal ? "Hide password" : "Show password"}
                        aria-pressed={reveal}
                        className="absolute right-1 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-lg text-muted transition hover:text-foreground"
                      >
                        {reveal ? <EyeOff size={18} /> : <Eye size={18} />}
                      </button>
                    </div>

                    {capsLock && (
                      <p className="mt-2 flex items-center gap-1.5 text-xs text-amber-600">
                        <Info size={13} />
                        Caps Lock is on.
                      </p>
                    )}
                  </div>

                  {/* Privacy information */}
                  <div className="rounded-xl border border-border bg-surface-secondary p-4">
                    <div className="flex items-center gap-2">
                      <ShieldCheck size={17} className="text-primary" />
                      <h3 className="text-sm font-semibold">
                        Your document stays private
                      </h3>
                    </div>

                    <p className="mt-2 text-xs leading-relaxed text-muted">
                      Your existing password is used to unlock the PDF locally
                      in your browser. No document upload is required.
                    </p>
                  </div>

                  {/* Enter key submits, even though the buttons live elsewhere */}
                  <button
                    type="submit"
                    className="hidden"
                    tabIndex={-1}
                    aria-hidden="true"
                  />
                </form>
              )}

              {/* Result summary */}
              {resultBlob && (
                <div className="mt-5 rounded-2xl border border-primary/30 bg-primary/5 p-4">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                      <ShieldCheck size={20} />
                    </div>

                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold">PDF unlocked!</h3>
                      <p className="text-xs text-muted">
                        {formatSize(resultBlob.size)} · opens without a password
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {/* Desktop action area */}
              {!isPhone && lockState !== "checking" && (
                <div className="mt-6">{actions}</div>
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

      {pdfFile &&
        isPhone &&
        lockState !== "checking" &&
        createPortal(
          <div className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 shadow-[0_-8px_24px_rgba(0,0,0,0.08)] backdrop-blur">
            {actions}
          </div>,
          document.body
        )}

      {notice &&
        createPortal(
          <div
            role="alert"
            className="fixed inset-x-4 top-4 z-50 mx-auto flex max-w-sm items-start gap-2 rounded-xl border border-border bg-surface p-3 text-sm shadow-lg"
          >
            <Info size={16} className="mt-0.5 shrink-0" />
            <span className="flex-1">{notice}</span>
            <button
              type="button"
              onClick={() => setNotice("")}
              aria-label="Dismiss"
              className="-m-1 shrink-0 rounded p-1 text-muted"
            >
              <X size={14} />
            </button>
          </div>,
          document.body
        )}
    </>
  );
}