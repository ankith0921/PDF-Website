"use client";

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useMotionValue, useSpring } from "motion/react";
import { ArrowUpRight, Check, FileCheck2, Files, X } from "lucide-react";

interface StagedPileFile {
  id: string;
  file: File;
}

interface FileDropzoneProps {
  onFilesSelected: (files: FileList) => void;
  accept?: string;
  multiple?: boolean;
  title?: string;
  description?: string;
  buttonLabel?: string;
  helperText?: string;
  stagedFiles?: StagedPileFile[];
  onRemoveStagedFile?: (id: string) => void;
}

function getExtensionBadge(fileName: string) {
  const ext = fileName.split(".").pop()?.toUpperCase() || "FILE";

  switch (ext) {
    case "PDF":
      return {
        label: "PDF",
        pillClass:
          "border-rose-500/30 bg-rose-500/12 text-rose-600 dark:text-rose-400",
        accentClass: "border-rose-500/35",
      };
    case "PNG":
    case "JPG":
    case "JPEG":
    case "WEBP":
      return {
        label: ext,
        pillClass:
          "border-sky-500/30 bg-sky-500/12 text-sky-600 dark:text-sky-400",
        accentClass: "border-sky-500/35",
      };
    case "DOC":
    case "DOCX":
      return {
        label: ext,
        pillClass:
          "border-indigo-500/30 bg-indigo-500/12 text-indigo-600 dark:text-indigo-400",
        accentClass: "border-indigo-500/35",
      };
    default:
      return {
        label: ext.slice(0, 4),
        pillClass: "border-border bg-surface-secondary text-muted",
        accentClass: "border-border",
      };
  }
}

function formatCompactSize(bytes: number) {
  return bytes < 1024 * 1024
    ? `${(bytes / 1024).toFixed(0)} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getPileTilt(index: number) {
  const tilts = [-4.5, 3.8, -2.5, 5.2, -5.5, 2.2];
  return tilts[index % tilts.length];
}

export default function FileDropzone({
  onFilesSelected,
  accept = ".pdf,application/pdf",
  multiple = true,
  title = "Drop your files here",
  description = "Select files from your device or drag them here.",
  buttonLabel = "Choose files",
  helperText = "Your files stay on your device.",
  stagedFiles,
  onRemoveStagedFile,
}: FileDropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [isDragging, setIsDragging] = useState(false);
  const [dropBurstKey, setDropBurstKey] = useState(0);
  const [isJustLoaded, setIsJustLoaded] = useState(false);
  const [internalPile, setInternalPile] = useState<StagedPileFile[]>([]);

  const activePile = stagedFiles ?? internalPile;

  // Smooth spring-driven magnetic tilt & offset toward cursor while dragging
  const rawX = useMotionValue(0);
  const rawY = useMotionValue(0);
  const springX = useSpring(rawX, { stiffness: 260, damping: 22 });
  const springY = useSpring(rawY, { stiffness: 260, damping: 22 });

  useEffect(() => {
    return () => {
      if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
    };
  }, []);

  const updatePointerMagnet = (clientX: number, clientY: number) => {
    const rect = sectionRef.current?.getBoundingClientRect();
    if (!rect) return;
    const normX = (clientX - (rect.left + rect.width / 2)) / (rect.width / 2);
    const normY = (clientY - (rect.top + rect.height / 2)) / (rect.height / 2);
    rawX.set(Math.max(-1, Math.min(1, normX)) * 14);
    rawY.set(Math.max(-1, Math.min(1, normY)) * 10);
  };

  const resetMagnet = () => {
    rawX.set(0);
    rawY.set(0);
  };

  const triggerDropCelebration = () => {
    setDropBurstKey((prev) => prev + 1);
    setIsJustLoaded(true);

    if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
    flashTimerRef.current = setTimeout(() => {
      setIsJustLoaded(false);
    }, 850);
  };

  const handleFiles = (selectedFiles: FileList | null) => {
    if (!selectedFiles || selectedFiles.length === 0) return;

    const incoming = Array.from(selectedFiles).map((file) => ({
      id: crypto.randomUUID(),
      file,
    }));

    setInternalPile((prev) => (multiple ? [...prev, ...incoming] : incoming));
    triggerDropCelebration();
    onFilesSelected(selectedFiles);
  };

  const handleRemoveCard = (id: string) => {
    if (onRemoveStagedFile) {
      onRemoveStagedFile(id);
    }
    setInternalPile((prev) => prev.filter((item) => item.id !== id));
  };

  return (
    <motion.section
      ref={sectionRef}
      layout
      onDragEnter={(event) => {
        event.preventDefault();
        setIsDragging(true);
        updatePointerMagnet(event.clientX, event.clientY);
      }}
      onDragOver={(event) => {
        event.preventDefault();
        setIsDragging(true);
        if (event.clientX || event.clientY) {
          updatePointerMagnet(event.clientX, event.clientY);
        }
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node)) {
          setIsDragging(false);
          resetMagnet();
        }
      }}
      onDrop={(event) => {
        event.preventDefault();
        setIsDragging(false);
        resetMagnet();
        handleFiles(event.dataTransfer.files);
      }}
      animate={{
        scale: isJustLoaded ? [1.02, 0.995, 1] : isDragging ? 1.012 : 1,
        borderColor:
          isJustLoaded || isDragging ? "var(--primary)" : "var(--border)",
      }}
      transition={{ type: "spring", stiffness: 340, damping: 26 }}
      className="relative overflow-hidden rounded-3xl border-2 border-dashed bg-surface p-8 text-center transition-colors sm:p-12"
    >
      {/* File-loaded surface flash overlay */}
      <AnimatePresence>
        {isJustLoaded && (
          <motion.div
            key={`loaded-flash-${dropBurstKey}`}
            aria-hidden="true"
            initial={{ opacity: 0.55 }}
            animate={{ opacity: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.75, ease: "easeOut" }}
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_center,color-mix(in_oklab,var(--primary)_26%,transparent),transparent_72%)]"
          />
        )}
      </AnimatePresence>

      {/* Ambient radial wash while dragging */}
      <motion.div
        aria-hidden="true"
        animate={{ opacity: isDragging ? 1 : 0.45 }}
        transition={{ duration: 0.3 }}
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,color-mix(in_oklab,var(--primary)_12%,transparent),transparent_68%)]"
      />

      {/* Fanned 3-page document stack stage */}
      <div className="relative mx-auto flex h-16 w-28 items-center justify-center perspective-[700px]">
        {/* Celebratory expanding burst rings on drop */}
        <AnimatePresence>
          {dropBurstKey > 0 && (
            <motion.span
              key={`burst-primary-${dropBurstKey}`}
              aria-hidden="true"
              initial={{ opacity: 0.85, scale: 0.55 }}
              animate={{ opacity: 0, scale: 2.15 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.65, ease: [0.16, 1, 0.3, 1] }}
              className="pointer-events-none absolute h-20 w-20 rounded-full border-2 border-primary"
            />
          )}
        </AnimatePresence>

        <AnimatePresence>
          {dropBurstKey > 0 && (
            <motion.span
              key={`burst-secondary-${dropBurstKey}`}
              aria-hidden="true"
              initial={{ opacity: 0.55, scale: 0.7 }}
              animate={{ opacity: 0, scale: 1.65 }}
              exit={{ opacity: 0 }}
              transition={{
                duration: 0.5,
                delay: 0.06,
                ease: "easeOut",
              }}
              className="pointer-events-none absolute h-20 w-20 rounded-2xl border border-primary/60"
            />
          )}
        </AnimatePresence>

        <motion.div
          style={{ x: springX, y: springY }}
          className="relative flex h-20 w-20 items-center justify-center"
        >
          {/* Back-left page */}
          <motion.div
            aria-hidden="true"
            animate={{
              x: isJustLoaded ? -10 : isDragging ? -18 : -7,
              y: isJustLoaded ? 0 : isDragging ? -3 : 2,
              rotate: isJustLoaded ? -8 : isDragging ? -16 : -6,
              scale: isJustLoaded ? 0.98 : isDragging ? 0.96 : 0.92,
            }}
            transition={{ type: "spring", stiffness: 360, damping: 20 }}
            className="absolute h-14 w-11 rounded-xl border border-border/80 bg-surface-secondary/90 shadow-xs"
          />

          {/* Back-right page */}
          <motion.div
            aria-hidden="true"
            animate={{
              x: isJustLoaded ? 10 : isDragging ? 18 : 7,
              y: isJustLoaded ? 0 : isDragging ? -3 : 2,
              rotate: isJustLoaded ? 8 : isDragging ? 16 : 6,
              scale: isJustLoaded ? 0.98 : isDragging ? 0.96 : 0.92,
            }}
            transition={{ type: "spring", stiffness: 360, damping: 20 }}
            className="absolute h-14 w-11 rounded-xl border border-border/80 bg-surface-secondary/90 shadow-xs"
          />

          {/* Front hero sheet with live laser/shimmer sweep */}
          <motion.div
            animate={{
              y: isJustLoaded ? -2 : isDragging ? -8 : [0, -4, 0],
              scale: isJustLoaded ? [1.14, 1] : isDragging ? 1.08 : 1,
              rotateX: isDragging ? 10 : 0,
            }}
            transition={
              isJustLoaded
                ? { type: "spring", stiffness: 460, damping: 22 }
                : isDragging
                  ? { type: "spring", stiffness: 380, damping: 22 }
                  : { duration: 2.8, repeat: Infinity, ease: "easeInOut" }
            }
            className="relative z-10 flex h-15 w-12 flex-col items-center justify-center overflow-hidden rounded-xl border border-primary/40 bg-background shadow-md"
          >
            {/* Sweeping optical scan beam */}
            <motion.div
              aria-hidden="true"
              animate={{
                y: ["-120%", "220%"],
                opacity: isJustLoaded
                  ? [0.6, 1, 0]
                  : isDragging
                    ? [0.2, 0.95, 0.2]
                    : [0, 0.55, 0],
              }}
              transition={{
                duration: isJustLoaded ? 0.55 : isDragging ? 1.15 : 2.6,
                repeat: Infinity,
                ease: "easeInOut",
              }}
              className="pointer-events-none absolute inset-x-0 h-4 bg-gradient-to-b from-transparent via-primary/35 to-transparent"
            />

            <AnimatePresence mode="wait">
              {isJustLoaded ? (
                <motion.div
                  key="loaded-icon"
                  initial={{ scale: 0.4, rotate: -20, opacity: 0 }}
                  animate={{ scale: 1.08, rotate: 0, opacity: 1 }}
                  exit={{ scale: 0.6, opacity: 0 }}
                  transition={{ type: "spring", stiffness: 500, damping: 22 }}
                >
                  <Check
                    size={22}
                    strokeWidth={2.3}
                    className="text-primary"
                  />
                </motion.div>
              ) : isDragging ? (
                <motion.div
                  key="ready-icon"
                  initial={{ scale: 0.5, rotate: -12, opacity: 0 }}
                  animate={{ scale: 1, rotate: 0, opacity: 1 }}
                  exit={{ scale: 0.5, rotate: 12, opacity: 0 }}
                  transition={{ duration: 0.16 }}
                >
                  <FileCheck2
                    size={22}
                    strokeWidth={1.9}
                    className="text-primary"
                  />
                </motion.div>
              ) : (
                <motion.div
                  key="stack-icon"
                  initial={{ scale: 0.5, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0.5, opacity: 0 }}
                  transition={{ duration: 0.16 }}
                >
                  <Files size={22} strokeWidth={1.8} />
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        </motion.div>
      </div>

      <AnimatePresence mode="wait">
        <motion.div
          key={isJustLoaded ? "loaded-drop" : isDragging ? "active-drop" : "ready-drop"}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8 }}
          transition={{ duration: 0.18 }}
        >
          <h2 className="mt-3 text-lg font-semibold">
            {isJustLoaded
              ? "Files loaded into workspace"
              : isDragging
                ? "Drop to capture in workspace"
                : title}
          </h2>

          <p className="mt-1.5 text-sm text-muted">
            {isJustLoaded
              ? "Ready for compression"
              : isDragging
                ? "Release anywhere inside this frame to load"
                : description}
          </p>
        </motion.div>
      </AnimatePresence>

      <motion.button
        type="button"
        whileHover={{ y: -2, scale: 1.02 }}
        whileTap={{ scale: 0.96 }}
        transition={{ type: "spring", stiffness: 460, damping: 24 }}
        onClick={() => inputRef.current?.click()}
        className="mt-6 inline-flex items-center gap-2 rounded-full bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground shadow-sm transition-colors hover:bg-primary-hover"
      >
        {buttonLabel}
        <ArrowUpRight size={16} />
      </motion.button>

      <input
        ref={inputRef}
        type="file"
        accept={accept}
        multiple={multiple}
        className="hidden"
        onChange={(event) => {
          handleFiles(event.target.files);
          event.target.value = "";
        }}
      />

      <p className="mt-4 text-xs text-muted">{helperText}</p>

      {/* Tumbling magnetic miniature card pile at bottom of dropzone */}
      <AnimatePresence initial={false}>
        {activePile.length > 0 && (
          <motion.div
            layout
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 10 }}
            transition={{ type: "spring", stiffness: 320, damping: 26 }}
            onClick={(event) => event.stopPropagation()}
            className="relative z-10 mt-6 rounded-2xl border border-border/80 bg-background/85 px-3.5 py-3 text-left backdrop-blur-xs"
          >
            <div className="mb-2 flex items-center justify-between px-0.5 text-[11px] text-muted">
              <span className="font-medium text-foreground/80">
                Staged pile ({activePile.length})
              </span>
              <span>Magnetic tray</span>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
              <AnimatePresence mode="popLayout">
                {activePile.map((entry, idx) => {
                  const badge = getExtensionBadge(entry.file.name);
                  const restTilt = getPileTilt(idx);

                  return (
                    <motion.div
                      key={entry.id}
                      layout
                      initial={{
                        opacity: 0,
                        y: -68,
                        scale: 0.82,
                        rotate: idx % 2 === 0 ? -18 : 18,
                      }}
                      animate={{
                        opacity: 1,
                        y: isDragging ? -3 : (idx % 3) * -1.5,
                        scale: 1,
                        rotate: isDragging ? restTilt * 1.45 : restTilt,
                      }}
                      exit={{
                        opacity: 0,
                        y: 18,
                        scale: 0.72,
                        rotate: 0,
                      }}
                      whileHover={{
                        y: -6,
                        rotate: 0,
                        scale: 1.04,
                        zIndex: 20,
                      }}
                      transition={{
                        type: "spring",
                        stiffness: 380,
                        damping: 22,
                        mass: 0.85,
                      }}
                      className={`group relative flex min-w-[116px] max-w-[168px] items-center gap-2 rounded-xl border bg-surface px-2.5 py-2 shadow-sm ${badge.accentClass}`}
                    >
                      <span
                        className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-bold tracking-tight ${badge.pillClass}`}
                      >
                        {badge.label}
                      </span>

                      <div className="min-w-0 flex-1 pr-3">
                        <p className="truncate text-xs font-medium text-foreground">
                          {entry.file.name}
                        </p>
                        <p className="text-[10px] text-muted">
                          {formatCompactSize(entry.file.size)}
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          handleRemoveCard(entry.id);
                        }}
                        aria-label={`Remove ${entry.file.name}`}
                        className="absolute top-1 right-1 flex h-4 w-4 items-center justify-center rounded-full text-muted opacity-75 transition-all hover:bg-surface-secondary hover:text-red-500 hover:opacity-100"
                      >
                        <X size={11} strokeWidth={2.4} />
                      </button>
                    </motion.div>
                  );
                })}
              </AnimatePresence>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.section>
  );
}