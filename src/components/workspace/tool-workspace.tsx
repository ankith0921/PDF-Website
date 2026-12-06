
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
          ? "min-h-[calc(100dvh-88px)] overflow-visible bg-background px-5 pb-3 pt-4 sm:px-8 lg:h-[calc(100dvh-88px)] lg:min-h-0 lg:overflow-hidden"
          : "min-h-[calc(100dvh-88px)] bg-background px-5 pb-12 pt-5 sm:px-8"
      }
    >
      <div className="mx-auto flex h-full min-h-0 w-full max-w-6xl flex-col">

        {hasFiles ? (
          <>
            {/* Active workspace: heading and upload on left, files on right */}
            <div className="grid min-h-0 flex-1 grid-cols-1 gap-6 lg:grid-cols-[0.9fr_1.1fr]">

              <motion.section
                layout
                className="flex min-h-0 flex-col gap-6"
              >
                <header className="shrink-0">
                  <span className="inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.15em] text-muted">
                    <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                    {category}
                  </span>

                  <h1 className="mt-4 text-3xl font-semibold tracking-tight sm:text-4xl">
                    {title}
                  </h1>
                </header>

                <div className="min-h-0">
                  {uploadPanel}
                </div>
              </motion.section>

              <AnimatePresence initial={false}>
                {filesPanel && (
                  <motion.section
                    key="files-panel"
                    initial={{ opacity: 0, x: 24 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: 24 }}
                    transition={{ duration: 0.35 }}
                    className="flex min-h-0 flex-col"
                  >
                    {filesPanel}
                  </motion.section>
                )}
              </AnimatePresence>
            </div>

            {/* Full-width advertisement below both columns */}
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
