
export type AdPlacement = "homepage" | "directory" | "tool";

interface AdSlotProps {
  placement: AdPlacement;
  className?: string;
}

export const ADS_ENABLED = false;

const placementStyles: Record<AdPlacement, string> = {
  homepage: "min-h-[100px] sm:min-h-[110px]",
  directory: "min-h-[100px] sm:min-h-[110px]",
  tool: "min-h-[90px] sm:min-h-[100px]",
};

export default function AdSlot({
  placement,
  className = "",
}: AdSlotProps) {
  return (
    <div
      aria-label="Advertisement space reserved"
      className={`relative flex w-full items-center justify-center overflow-hidden rounded-2xl border border-dashed border-border bg-surface-secondary/40 ${placementStyles[placement]} ${className}`}
    >
      <span className="text-[10px] font-medium uppercase tracking-[0.2em] text-muted">
        Advertisement
      </span>
    </div>
  );
}
