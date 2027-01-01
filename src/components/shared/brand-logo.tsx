import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Exact Asset Vault brand colors from the brand identity specification.
 * - Primary Navy:    #0F2137
 * - Metallic Gold:   #CBA154
 * - White / Light:   #F8F9FA
 * - Secondary Slate: #3A4D62
 */
export const BRAND_COLORS = {
  navy: "#0F2137",
  gold: "#CBA154",
  light: "#F8F9FA",
  slate: "#3A4D62",
} as const;

/**
 * Geometric Asset Vault emblem — interlocking upward A-triangle and downward
 * metallic-gold V-triangle framing a central vault keyhole wheel.
 *
 * `tone="light"` uses Primary Navy (#0F2137) + Metallic Gold (#CBA154).
 * `tone="dark"` uses Light (#F8F9FA) + Metallic Gold (#CBA154) for dark surfaces.
 */
export function BrandMark({
  className,
  tone = "light",
  ...props
}: React.SVGProps<SVGSVGElement> & {
  tone?: "light" | "dark";
}) {
  const primary = tone === "dark" ? BRAND_COLORS.light : BRAND_COLORS.navy;
  const gold = BRAND_COLORS.gold;
  const hubBg = tone === "dark" ? BRAND_COLORS.navy : "#FFFFFF";

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 100 100"
      fill="none"
      aria-hidden="true"
      className={cn("shrink-0", className)}
      {...props}
    >
      {/* Upward A-triangle */}
      <path d="M50 8L11 76H29.5L50 38L70.5 76H89L50 8Z" fill={primary} />
      {/* Bottom inner wings closing the A-triangle */}
      <path d="M18 65H33L27 76H11L18 65Z" fill={primary} />
      <path d="M82 65H67L73 76H89L82 65Z" fill={primary} />

      {/* Central vault wheel spokes */}
      <g stroke={primary} strokeWidth="3.8" strokeLinecap="round">
        <line x1="50" y1="30" x2="50" y2="70" />
        <line x1="36" y1="42" x2="64" y2="58" />
        <line x1="64" y1="42" x2="36" y2="58" />
      </g>

      {/* Wheel hub ring */}
      <circle cx="50" cy="50" r="10.5" fill={hubBg} stroke={primary} strokeWidth="3.8" />

      {/* Keyhole silhouette */}
      <circle cx="50" cy="48.2" r="2.7" fill={primary} />
      <path d="M48.4 49.5H51.6L52.6 54.4H47.4L48.4 49.5Z" fill={primary} />

      {/* Downward interlocking V-triangle (Metallic Gold #CBA154) */}
      <path
        d="M11 26H35L28 34.5H24.5L50 78L75.5 34.5H72L65 26H89L50 93L11 26Z"
        fill={gold}
      />
    </svg>
  );
}
