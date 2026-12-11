"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import {
  Lock,
  ShieldCheck,
  Download,
  Eye,
  EyeOff,
  LoaderCircle,
  X,
  Info,
  KeyRound,
  Copy,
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

const MIN_LENGTH = 8;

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

const STRENGTH = [
  { label: "Too short", bar: "bg-red-500", text: "text-red-600" },
  { label: "Weak", bar: "bg-red-500", text: "text-red-600" },
  { label: "Fair", bar: "bg-amber-500", text: "text-amber-600" },
  { label: "Good", bar: "bg-lime-500", text: "text-lime-700" },
  { label: "Strong", bar: "bg-green-500", text: "text-green-600" },
] as const;

/** 0 = too short … 4 = strong. */
function passwordStrength(password: string): number {
  if (password.length < MIN_LENGTH) return 0;

  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((rule) =>
    rule.test(password)
  ).length;

  const points =
    classes + (password.length >= 12 ? 1 : 0) + (password.length >= 16 ? 1 : 0);

  if (points <= 2) return 1;
  if (points === 3) return 2;
  if (points === 4) return 3;
  return 4;
}

/** Random 16-character password using the browser's secure generator. */
function generatePassword(length = 16): string {
  const sets = [
    "abcdefghijkmnopqrstuvwxyz",
    "ABCDEFGHJKLMNPQRSTUVWXYZ",
    "23456789",
    "!@#$%&*?-_",
  ];
  const all = sets.join("");

  const randomIndex = (max: number) => {
    // Rejection sampling, so every character is equally likely.
    const limit = 256 - (256 % max);
    const buffer = new Uint8Array(1);
    do {
      crypto.getRandomValues(buffer);
    } while (buffer[0] >= limit);
    return buffer[0] % max;
  };

  for (;;) {
    const chars = Array.from(
      { length },
      () => all[randomIndex(all.length)]
    );
    const text = chars.join("");
    if (sets.every((set) => [...set].some((c) => text.includes(c)))) return text;
  }
}

/** The PDF being protected is already locked (the toolkit asks for its password). */
function isAlreadyLocked(err: unknown): boolean {
  const name = err instanceof Error ? err.name : "";
  const message = err instanceof Error ? err.message : "";
  return /PdfPasswordError|PasswordError/i.test(name) || /password|encrypt/i.test(message);
}

function friendlyError(err: unknown): string {
  const message = err instanceof Error ? err.message : "";

  if (isAlreadyLocked(err)) {
    return "This PDF already has a password.";
  }
  if (/fetch|network|wasm|chunk|import/i.test(message)) {
    return "Couldn't load the encryption tool. Check your connection and try again.";
  }
  return "Couldn't protect this PDF. The file may be damaged.";
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export default function ProtectPdfPage() {
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [reveal, setReveal] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [copied, setCopied] = useState(false);
  const [generated, setGenerated] = useState(false);

  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [resultBlob, setResultBlob] = useState<Blob | null>(null);

  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isPhone = useMediaQuery("(max-width: 639px)");

  const strength = passwordStrength(password);
  const longEnough = password.length >= MIN_LENGTH;
  const matches = password === confirmPassword;
  const canProtect =
    Boolean(pdfFile) && longEnough && confirmPassword.length > 0 && matches;

  const showNotice = (message: string) => {
    setNotice(message);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(""), 5000);
  };

  // Changing the password or file makes an earlier result out of date.
  useEffect(() => {
    setResultBlob(null);
    setError("");
  }, [password, confirmPassword, pdfFile]);

  useEffect(() => {
    return () => {
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
      if (copyTimer.current) clearTimeout(copyTimer.current);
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
    setPdfFile(null);
    setPassword("");
    setConfirmPassword("");
    setReveal(false);
    setGenerated(false);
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

    setPdfFile(file);
    setPassword("");
    setConfirmPassword("");
    setReveal(false);
    setGenerated(false);
    setResultBlob(null);
    setError("");
  };

  const handleGenerate = () => {
    const generated = generatePassword();
    setPassword(generated);
    setConfirmPassword(generated);
    setReveal(true); // so the person can see (and save) what was made
    setCopied(false);
    setGenerated(true);
  };

  const handleCopy = async () => {
    if (!password) return;

    try {
      await navigator.clipboard.writeText(password);
      setCopied(true);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      showNotice("Couldn't copy automatically. Select the password and copy it.");
    }
  };

  const handleProtect = async () => {
    if (!pdfFile || isProcessing) return;

    setError("");
    setResultBlob(null);

    if (!longEnough) {
      setError(`Please use a password with at least ${MIN_LENGTH} characters.`);
      return;
    }

    if (!matches || confirmPassword.length === 0) {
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

      const outputBuffer = new ArrayBuffer(protectedBytes.byteLength);
      new Uint8Array(outputBuffer).set(protectedBytes);

      setResultBlob(new Blob([outputBuffer], { type: "application/pdf" }));
    } catch (err) {
      // A locked input file is an expected situation, not a bug worth a console error.
      if (!isAlreadyLocked(err)) console.error("Protect PDF failed:", err);
      setError(friendlyError(err));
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
            Download Protected PDF
          </button>

          <button
            type="button"
            onClick={resetFile}
            className="min-h-10 w-full text-sm font-medium text-muted transition-colors hover:text-red-500"
          >
            Protect another PDF
          </button>
        </>
      ) : (
        <button
          type="button"
          onClick={handleProtect}
          disabled={!canProtect || isProcessing}
          className="flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isProcessing ? (
            <LoaderCircle size={18} className="animate-spin" />
          ) : (
            <Lock size={17} />
          )}
          {isProcessing ? "Protecting PDF..." : "Protect PDF"}
        </button>
      )}
    </div>
  );

  const fieldClass = (invalid: boolean) =>
    `w-full rounded-xl border bg-surface-secondary px-4 py-3.5 pr-14 text-base outline-none transition focus:border-primary sm:text-sm ${
      invalid ? "border-red-500" : "border-border"
    }`;

  const eyeButton = (
    <button
      type="button"
      onClick={() => setReveal((value) => !value)}
      aria-label={reveal ? "Hide passwords" : "Show passwords"}
      aria-pressed={reveal}
      className="absolute right-1 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-lg text-muted transition hover:text-foreground"
    >
      {reveal ? <EyeOff size={18} /> : <Eye size={18} />}
    </button>
  );

  /* ---------- render ---------- */

  return (
    <>
      <SiteHeader />

      <ToolWorkspace
        category="Security PDF"
        title="Protect PDF"
        description="Add strong password protection to your PDF documents."
        hasFiles={Boolean(pdfFile)}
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
            <section className="flex h-full min-h-0 flex-1 flex-col overflow-y-auto rounded-3xl border border-border bg-surface p-4 sm:p-6">
              {/* File information */}
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <Lock size={21} />
                </div>

                <div className="min-w-0 flex-1">
                  <h2 className="line-clamp-2 break-all text-sm font-semibold">
                    {pdfFile.name}
                  </h2>
                  <p className="text-xs text-muted">{formatSize(pdfFile.size)}</p>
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

              {/* Password form */}
              <form
                className="mt-6 space-y-5"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (canProtect) handleProtect();
                }}
                autoComplete="off"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold">Set PDF password</h3>

                  <button
                    type="button"
                    onClick={handleGenerate}
                    disabled={isProcessing}
                    className="flex min-h-10 touch-manipulation items-center gap-1.5 rounded-full border border-border bg-background px-3.5 text-xs font-semibold transition-colors hover:bg-surface-secondary"
                  >
                    <KeyRound size={14} />
                    Generate strong password
                  </button>
                </div>

                {/* Password */}
                <div>
                  <label
                    htmlFor="pdf-password"
                    className="mb-2 block text-sm font-medium"
                  >
                    Password
                  </label>

                  <div className="relative">
                    <input
                      id="pdf-password"
                      type={reveal ? "text" : "password"}
                      value={password}
                      disabled={isProcessing}
                      onChange={(event) => {
                        setPassword(event.target.value);
                        setGenerated(false);
                      }}
                      onKeyUp={(event) =>
                        setCapsLock(event.getModifierState("CapsLock"))
                      }
                      placeholder="Enter a strong password"
                      autoComplete="new-password"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      aria-describedby="password-help"
                      className={fieldClass(false)}
                    />
                    {eyeButton}
                  </div>

                  {/* Strength meter */}
                  <div id="password-help" className="mt-2.5" aria-live="polite">
                    <div className="flex gap-1.5">
                      {[1, 2, 3, 4].map((level) => (
                        <span
                          key={level}
                          className={`h-1.5 flex-1 rounded-full transition-colors ${
                            password && strength >= level
                              ? STRENGTH[strength].bar
                              : "bg-border"
                          }`}
                        />
                      ))}
                    </div>

                    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span
                        className={password ? STRENGTH[strength].text : "text-muted"}
                      >
                        {password
                          ? STRENGTH[strength].label
                          : `Use at least ${MIN_LENGTH} characters.`}
                      </span>

                      {password && (
                        <button
                          type="button"
                          onClick={handleCopy}
                          className="flex min-h-8 items-center gap-1 font-medium text-muted transition-colors hover:text-foreground"
                        >
                          {copied ? <Check size={13} /> : <Copy size={13} />}
                          {copied ? "Copied" : "Copy"}
                        </button>
                      )}
                    </div>

                    {generated && (
                      <div
                        role="status"
                        className="mt-3 flex items-start gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs leading-relaxed"
                      >
                        <Info size={15} className="mt-0.5 shrink-0 text-amber-600" />
                        <p>
                          <span className="font-semibold">
                            Save this password before you continue.
                          </span>{" "}
                          If you lose it, your PDF can't be opened again.
                        </p>
                      </div>
                    )}

                    {capsLock && (
                      <p className="mt-1.5 flex items-center gap-1.5 text-xs text-amber-600">
                        <Info size={13} />
                        Caps Lock is on.
                      </p>
                    )}
                  </div>
                </div>

                {/* Confirm password */}
                <div>
                  <label
                    htmlFor="confirm-password"
                    className="mb-2 block text-sm font-medium"
                  >
                    Confirm password
                  </label>

                  <div className="relative">
                    <input
                      id="confirm-password"
                      type={reveal ? "text" : "password"}
                      value={confirmPassword}
                      disabled={isProcessing}
                      onChange={(event) => setConfirmPassword(event.target.value)}
                      placeholder="Re-enter your password"
                      autoComplete="new-password"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      aria-invalid={confirmPassword.length > 0 && !matches}
                      className={fieldClass(confirmPassword.length > 0 && !matches)}
                    />
                    {eyeButton}
                  </div>

                  <p
                    className={`mt-2 min-h-4 text-xs ${
                      confirmPassword.length === 0
                        ? "text-transparent"
                        : matches
                          ? "text-green-600"
                          : "text-red-600"
                    }`}
                    aria-live="polite"
                  >
                    {confirmPassword.length === 0
                      ? "\u00a0"
                      : matches
                        ? "Passwords match."
                        : "Passwords don't match yet."}
                  </p>
                </div>

                {/* Encryption information */}
                <div className="rounded-xl border border-border bg-surface-secondary p-4">
                  <div className="flex items-center gap-2">
                    <ShieldCheck size={17} className="text-primary" />
                    <h3 className="text-sm font-semibold">AES-256 encryption</h3>
                  </div>

                  <p className="mt-2 text-xs leading-relaxed text-muted">
                    Your PDF will be encrypted with AES-256. The password will be
                    required to open the document. Your password never leaves
                    your device, and we can't recover it if you lose it.
                  </p>
                </div>

                {/* Enter key submits, even though the buttons live elsewhere */}
                <button type="submit" className="hidden" tabIndex={-1} aria-hidden="true" />
              </form>

              {/* Result summary */}
              {resultBlob && (
                <div className="mt-5 rounded-2xl border border-primary/30 bg-primary/5 p-4">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                      <ShieldCheck size={20} />
                    </div>

                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold">PDF protected!</h3>
                      <p className="text-xs text-muted">
                        {formatSize(resultBlob.size)} · password required to open
                      </p>
                    </div>
                  </div>

                  <p className="mt-3 text-xs text-muted">
                    Remember your password. You will need it to open this PDF.
                  </p>
                </div>
              )}

              {/* Desktop action area */}
              {!isPhone && <div className="mt-6">{actions}</div>}
            </section>
          )
        }
        bottomAd={<AdSlot placement="tool" />}
        footer={
          <>
            <ShieldCheck size={15} />
            Files are encrypted locally in your browser.
          </>
        }
      />

      {pdfFile &&
        isPhone &&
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