
"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  FileText,
  ArrowUpRight,
  ShieldCheck,
  Lock,
  FileCheck2,
} from "lucide-react";

export default function SiteFooter() {
  const pathname = usePathname();
  const isToolsPage = pathname === "/tools";

  return (
    <footer className="border-t border-border bg-surface">
      <div className="mx-auto max-w-7xl px-5 py-16 sm:px-8 sm:py-20">

        {/* Main message and explore card */}
        <div className="flex flex-col justify-between gap-8 md:flex-row md:items-center">
          <div className="max-w-2xl md:flex-1">
            <p className="mb-5 text-xs font-semibold uppercase tracking-[0.2em] text-muted">
              YOUR DOCUMENT WORKSPACE
            </p>

            <h2 className="text-4xl font-semibold tracking-[-0.05em] sm:text-5xl">
              PDFs, without
              <br />
              <span className="text-muted">the hassle.</span>
            </h2>

            <p className="mt-5 max-w-lg text-sm leading-7 text-muted">
              Everything you need to work with documents.
              Free, simple and right in your browser.
            </p>
          </div>

          {isToolsPage ? (
            <button
              type="button"
              onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
              className="group flex w-full flex-col justify-between gap-5 rounded-2xl border border-border bg-background p-6 text-left transition-all duration-300 hover:border-primary sm:p-8 md:w-[55%] md:flex-row md:items-center"
            >
              <div>
                <h3 className="text-lg font-semibold">
                  Explore the toolkit
                </h3>
                <p className="mt-2 text-sm text-muted">
                  Discover all our free PDF tools.
                </p>
              </div>

              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-surface-secondary transition-all duration-300 group-hover:bg-primary">
                <ArrowUpRight
                  size={20}
                  className="transition-transform duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                />
              </span>
            </button>
          ) : (
            <Link
              href="/tools"
              className="group flex w-full flex-col justify-between gap-5 rounded-2xl border border-border bg-background p-6 transition-all duration-300 hover:border-primary sm:p-8 md:w-[55%] md:flex-row md:items-center"
            >
              <div>
                <h3 className="text-lg font-semibold">
                  Explore the toolkit
                </h3>
                <p className="mt-2 text-sm text-muted">
                  Discover all our free PDF tools.
                </p>
              </div>

              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-surface-secondary transition-all duration-300 group-hover:bg-primary">
                <ArrowUpRight
                  size={20}
                  className="transition-transform duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                />
              </span>
            </Link>
          )}
        </div>

        {/* Bottom bar */}
        <div className="mt-12 flex flex-col justify-between gap-6 border-t border-border pt-7 sm:flex-row sm:items-center">
          <Link href="/" className="inline-flex items-center gap-2">
            <FileText size={23} strokeWidth={1.7} />
            <span className="font-bold tracking-tight">YourBrand</span>
            <span className="h-2 w-2 rounded-full bg-primary" />
          </Link>

          <div className="flex items-center gap-5 text-muted">
            <span className="flex items-center gap-2 text-xs">
              <ShieldCheck size={15} />
              Browser-based
            </span>
            <span className="flex items-center gap-2 text-xs">
              <Lock size={15} />
              Privacy focused
            </span>
            <span className="flex items-center gap-2 text-xs">
              <FileCheck2 size={15} />
              Free tools
            </span>
          </div>

          <p className="text-xs text-muted">
            © {new Date().getFullYear()} YourBrand. All rights reserved.
          </p>
        </div>
      </div>
    </footer>
  );
}
