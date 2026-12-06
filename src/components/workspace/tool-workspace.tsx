"use client";

import type { ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";

interface ToolWorkspaceProps {
  category: string;
  title: string;
  description?: string;
  hasFiles: boolean;
  uploadPanel: ReactNode;
  filesPanel?: ReactNode;
  bottomAd?: ReactNode;
  footer?: ReactNode;
}

function Pdf3DProcessingVisual() {
  return (
    <div className="relative mt-4 flex min-h-0 flex-1 flex-col items-center justify-center overflow-hidden rounded-3xl border border-border/80 bg-surface/65 p-5 text-center">
      {/* Ambient radial glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute h-40 w-40 rounded-full bg-primary/12 blur-2xl"
      />

      {/* 3D tilting & orbiting PDF sheets */}
      <div className="relative flex h-36 w-44 scale-125 items-center justify-center [perspective:900px]">
        <motion.div
          animate={{
            rotateY: [-14, 14, -14],
            rotateX: [8, -6, 8],
          }}
          transition={{
            duration: 6,
            repeat: Infinity,
            ease: "easeInOut",
          }}
          className="relative flex h-28 w-36 items-center justify-center [transform-style:preserve-3d]"
        >
          {/* Back-left 3D PDF page */}
          <motion.div
            aria-hidden="true"
            animate={{
              x: [-22, -14, -22],
              y: [4, -3, 4],
              rotateZ: [-12, -7, -12],
              translateZ: [-18, -10, -18],
            }}
            transition={{
              duration: 3.4,
              repeat: Infinity,
              ease: "easeInOut",
            }}
            className="absolute h-20 w-16 rounded-xl border border-border/90 bg-surface-secondary/95 p-2 shadow-md"
          >
            <div className="h-1.5 w-8 rounded-full bg-muted/40" />
            <div className="mt-2 h-1.5 w-10 rounded-full bg-muted/25" />
            <div className="mt-1.5 h-1.5 w-7 rounded-full bg-muted/25" />
            <span className="mt-4 inline-block rounded bg-muted/20 px-1 py-0.5 text-[8px] font-bold tracking-wider text-muted">
              PDF
            </span>
          </motion.div>

          {/* Back-right 3D PDF page */}
          <motion.div
            aria-hidden="true"
            animate={{
              x: [22, 14, 22],
              y: [-3, 5, -3],
              rotateZ: [12, 7, 12],
              translateZ: [-12, -22, -12],
            }}
            transition={{
              duration: 3.4,
              delay: 0.4,
              repeat: Infinity,
              ease: "easeInOut",
            }}
            className="absolute h-20 w-16 rounded-xl border border-border/90 bg-surface-secondary/95 p-2 shadow-md"
          >
            <div className="h-1.5 w-9 rounded-full bg-muted/40" />
            <div className="mt-2 h-1.5 w-7 rounded-full bg-muted/25" />
            <div className="mt-1.5 h-1.5 w-10 rounded-full bg-muted/25" />
            <span className="mt-4 inline-block rounded bg-muted/20 px-1 py-0.5 text-[8px] font-bold tracking-wider text-muted">
              PDF
            </span>
          </motion.div>

          {/* Front primary 3D PDF page with moving scan wave */}
          <motion.div
            animate={{
              y: [-5, 5, -5],
              translateZ: [18, 28, 18],
              rotateZ: [-2, 2, -2],
            }}
            transition={{
              duration: 2.8,
              repeat: Infinity,
              ease: "easeInOut",
            }}
            className="relative z-10 flex h-24 w-18 flex-col justify-between overflow-hidden rounded-2xl border border-primary/50 bg-background p-2.5 shadow-xl"
          >
            {/* Moving optical beam */}
            <motion.div
              aria-hidden="true"
              animate={{ y: ["-110%", "230%"] }}
              transition={{
                duration: 2.1,
                repeat: Infinity,
                ease: "easeInOut",
              }}
              className="pointer-events-none absolute inset-x-0 h-5 bg-gradient-to-b from-transparent via-primary/30 to-transparent"
            />

            <div>
              <div className="h-1.5 w-10 rounded-full bg-primary/45" />
              <div className="mt-2 h-1.5 w-12 rounded-full bg-muted/35" />
              <div className="mt-1.5 h-1.5 w-8 rounded-full bg-muted/35" />
              <div className="mt-1.5 h-1.5 w-11 rounded-full bg-muted/25" />
            </div>

            <div className="flex items-center justify-between">
              <span className="rounded-md bg-primary/15 px-1.5 py-0.5 text-[9px] font-bold tracking-wider text-primary">
                PDF
              </span>
              <span className="h-1.5 w-1.5 rounded-full bg-primary" />
            </div>
          </motion.div>
        </motion.div>
      </div>

    </div>
  );
}

export default function ToolWorkspace({
  category,
  title,
  description,
  hasFiles,
  uploadPanel,
  filesPanel,
  bottomAd,
  footer,
}: ToolWorkspaceProps) {
  return (
    <main
      className={
        hasFiles
          ? "min-h-[calc(100dvh-88px)] overflow-visible bg-background px-5 pb-3 pt-3 sm:px-8 lg:h-[calc(100dvh-88px)] lg:min-h-0 lg:overflow-hidden"
          : "min-h-[calc(100dvh-88px)] bg-background px-5 pb-12 pt-5 sm:px-8"
      }
    >
      <div className="mx-auto flex h-full min-h-0 w-full max-w-6xl flex-col">
        {hasFiles ? (
          <>
            {/* Active workspace: heading & 3D PDF animation on left, files panel on right */}
            <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)] gap-4 lg:grid-cols-[310px_minmax(0,1fr)]">
              <motion.section
                layout
                initial={{ opacity: 0, x: -16 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ duration: 0.28 }}
                className="flex min-h-0 flex-col"
              >
                <header className="shrink-0">
                  <span className="inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.15em] text-muted">
                    <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                    {category}
                  </span>

                  <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">
                    {title}
                  </h1>

                  {description && (
                    <p className="mt-2.5 text-xs leading-5 text-muted sm:text-sm">
                      {description}
                    </p>
                  )}
                </header>

                <Pdf3DProcessingVisual />
              </motion.section>

              {/* Expanded primary files & action workspace */}
              <AnimatePresence initial={false}>
                {filesPanel && (
                  <motion.section
                    key="files-panel"
                    initial={{ opacity: 0, x: 20 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: 20 }}
                    transition={{ duration: 0.3 }}
                    className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
                  >
                    {filesPanel}
                  </motion.section>
                )}
              </AnimatePresence>
            </div>

            {/* Full-width advertisement below workspace (unchanged position) */}
            {bottomAd && (
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                className="mt-3 shrink-0"
              >
                {bottomAd}
              </motion.div>
            )}

            {footer && (
              <div className="mt-2 flex shrink-0 items-center justify-center gap-2 text-xs text-muted">
                {footer}
              </div>
            )}
          </>
        ) : (
          /* Initial state: centered heading and upload */
          <div className="my-auto w-full">
            <header className="mb-10 text-center">
              <span className="inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.15em] text-muted">
                <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                {category}
              </span>

              <h1 className="mt-5 text-4xl font-semibold tracking-tight sm:text-5xl">
                {title}
              </h1>

              {description && (
                <p className="mx-auto mt-4 max-w-xl text-sm leading-7 text-muted sm:text-base">
                  {description}
                </p>
              )}
            </header>

            <div className="mx-auto w-full max-w-3xl">
              {uploadPanel}
            </div>

            {bottomAd && (
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                className="mx-auto mt-6 w-full"
              >
                {bottomAd}
              </motion.div>
            )}
          </div>
        )}
      </div>
    </main>
  );
}