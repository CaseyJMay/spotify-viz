import React, { useId } from "react";

/** The Halo: a waveform wrapped into a ring. Same geometry as the app icon. */
export function haloPath(ticks = 24): string {
  let d = "";
  for (let i = 0; i < ticks; i++) {
    const a = (i / ticks) * Math.PI * 2 - Math.PI / 2;
    const len = 3 + Math.abs(Math.sin(i * (ticks > 16 ? 0.9 : 1.3))) * 9;
    const x1 = 24 + Math.cos(a) * 11;
    const y1 = 24 + Math.sin(a) * 11;
    const x2 = 24 + Math.cos(a) * (11 + len);
    const y2 = 24 + Math.sin(a) * (11 + len);
    d += `M${x1.toFixed(2)} ${y1.toFixed(2)}L${x2.toFixed(2)} ${y2.toFixed(2)}`;
  }
  return d;
}

const PATH_24 = haloPath(24);
const PATH_12 = haloPath(12);

interface HaloMarkProps {
  size: number;
  /** Fewer, bolder ticks for small sizes. */
  compact?: boolean;
  /** Rose-to-periwinkle gradient; otherwise currentColor. */
  gradient?: boolean;
  glow?: boolean;
  strokeWidth?: number;
  className?: string;
  label?: string;
}

export const HaloMark: React.FC<HaloMarkProps> = ({
  size,
  compact = false,
  gradient = false,
  glow = false,
  strokeWidth,
  className,
  label,
}) => {
  const id = useId().replace(/:/g, "");
  const d = compact ? PATH_12 : PATH_24;
  const width = strokeWidth ?? (compact ? 3.6 : size < 40 ? 2.6 : 1.6);
  const stroke = gradient ? `url(#halo-${id})` : "currentColor";
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {gradient && (
        <defs>
          <linearGradient id={`halo-${id}`} x1="0" y1="0" x2="1" y2="1">
            {/* CSS variables only resolve in style, not in presentation attributes. */}
            <stop offset="0" style={{ stopColor: "var(--ag-accent, #ffd9e8)" }} />
            <stop offset="1" style={{ stopColor: "var(--ag-accent-2, #8e9bff)" }} />
          </linearGradient>
        </defs>
      )}
      {glow && (
        <path d={d} stroke={stroke} strokeWidth={width * 1.6} strokeLinecap="round" opacity={0.55} style={{ filter: "blur(3px)" }} />
      )}
      <path d={d} stroke={stroke} strokeWidth={width} strokeLinecap="round" />
    </svg>
  );
};
