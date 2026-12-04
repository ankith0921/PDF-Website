
"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, X } from "lucide-react";
import Brand from "@/components/brand";
import ThemeToggle from "@/components/theme-toggle";

const navigation = [
  { label: "How It Works", href: "/#how-it-works" },
  { label: "Privacy", href: "/#privacy" },
];

export default function SiteHeader() {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);

  const isActive = (href: string) => {
    if (href === "/") return pathname === "/";

    if (href === "/tools") {
      return pathname === "/tools" || pathname.startsWith("/tools/");
    }

    return false;
  };

  const navLinkClass = (href: string) =>
    `relative py-2 text-sm font-medium transition-colors duration-200 ${
      isActive(href)
        ? "text-foreground after:absolute after:inset-x-0 after:-bottom-1 after:h-[2px] after:rounded-full after:bg-primary"
        : "text-muted hover:text-foreground"
    }`;

  const mobileLinkClass = (href: string) =>
    `relative rounded-xl px-4 py-3 text-sm font-medium transition-all duration-200 ${
      isActive(href)
        ? "bg-surface text-foreground before:absolute before:bottom-3 before:left-0 before:top-3 before:w-[3px] before:rounded-full before:bg-primary"
        : "text-muted hover:bg-surface hover:text-foreground"
    }`;

  return (
    <header className="sticky top-0 z-50 border-b border-border bg-background/85 backdrop-blur-xl">
      <div className="mx-auto flex h-[76px] max-w-7xl items-center justify-between px-5 sm:px-8 lg:px-10">

        {/* Brand */}
        <Brand />

        {/* Desktop navigation */}
        <nav className="hidden items-center gap-9 md:flex">
          <Link
            href="/"
            className={navLinkClass("/")}
            aria-current={isActive("/") ? "page" : undefined}
          >
            Home
          </Link>

          <Link
            href="/tools"
            className={navLinkClass("/tools")}
            aria-current={isActive("/tools") ? "page" : undefined}
          >
            All Tools
          </Link>

          {navigation.map((item) => (
            <Link
              key={item.label}
              href={item.href}
              className="text-[13px] font-medium text-muted transition-colors duration-200 hover:text-foreground"
            >
              {item.label}
            </Link>
          ))}
        </nav>

        {/* Desktop theme toggle */}
        <div className="hidden md:block">
          <ThemeToggle />
        </div>

        {/* Mobile actions */}
        <div className="flex items-center gap-2 md:hidden">
          <ThemeToggle />

          <button
            type="button"
            onClick={() => setMobileOpen(!mobileOpen)}
            aria-label={mobileOpen ? "Close menu" : "Open menu"}
            aria-expanded={mobileOpen}
            className="flex h-10 w-10 items-center justify-center rounded-full border border-border transition-colors hover:bg-surface-hover"
          >
            {mobileOpen ? <X size={19} /> : <Menu size={19} />}
          </button>
        </div>
      </div>

      {/* Mobile navigation */}
      {mobileOpen && (
        <div className="border-t border-border bg-background px-5 py-5 md:hidden">
          <nav className="flex flex-col gap-1">
            <Link
              href="/"
              onClick={() => setMobileOpen(false)}
              className={mobileLinkClass("/")}
              aria-current={isActive("/") ? "page" : undefined}
            >
              Home
            </Link>

            <Link
              href="/tools"
              onClick={() => setMobileOpen(false)}
              className={mobileLinkClass("/tools")}
              aria-current={isActive("/tools") ? "page" : undefined}
            >
              All Tools
            </Link>

            {navigation.map((item) => (
              <Link
                key={item.label}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                className="rounded-xl px-4 py-3 text-sm font-medium text-muted transition-colors hover:bg-surface hover:text-foreground"
              >
                {item.label}
              </Link>
            ))}
          </nav>
        </div>
      )}
    </header>
  );
}
