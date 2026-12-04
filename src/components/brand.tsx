
import Link from "next/link";
import { brand } from "@/config/brand";
import { FileText } from "lucide-react";

interface BrandProps {
  showTagline?: boolean;
}

export default function Brand({ showTagline = false }: BrandProps) {
  return (
    <Link
      href="/"
      aria-label={`${brand.name} home`}
      className="group inline-flex items-center gap-3"
    >
      <span className="relative flex h-9 w-9 items-center justify-center">
        <FileText
          size={27}
          strokeWidth={1.6}
          className="text-foreground transition-transform duration-300 group-hover:-rotate-6"
        />

        <span className="absolute bottom-[5px] right-[3px] h-2.5 w-2.5 rounded-full border-2 border-background bg-primary" />
      </span>

      <span className="flex flex-col">
        <span className="text-[16px] font-semibold tracking-[-0.6px] text-foreground">
          {brand.name}
        </span>

        {showTagline && (
          <span className="text-[10px] tracking-wide text-muted">
            {brand.tagline}
          </span>
        )}
      </span>
    </Link>
  );
}
