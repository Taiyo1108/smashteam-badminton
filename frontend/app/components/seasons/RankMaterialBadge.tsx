"use client";

import React from "react";
import { getRankMeta } from "./seasonTypes";

export type RankBadgeSize = "xs" | "sm" | "md" | "lg";

interface RankMaterialBadgeProps {
  rank?: string | null;
  elo?: number | null;
  showElo?: boolean;
  size?: RankBadgeSize;
  shimmer?: boolean;
  className?: string;
}

interface MaterialSpec {
  key: string;
  label: string;
  outerBorder: string;
  surfaceGradient: string;
  innerHighlight: string;
  textColor: string;
  textShadow: string;
  eloBg: string;
  eloColor: string;
  boxShadow: string;
  gemPrimary: string;
  gemSecondary: string;
  gemHighlight: string;
  rimStroke: string;
}

const MATERIAL_SPECS: Record<string, MaterialSpec> = {
  Challenger: {
    key: "Challenger",
    label: "Thách Đấu",
    outerBorder: "linear-gradient(135deg, #FEF08A 0%, #F59E0B 35%, #E11D48 70%, #FDE047 100%)",
    surfaceGradient:
      "linear-gradient(135deg, #500724 0%, #9F1239 28%, #E11D48 52%, #BE123C 76%, #4C0519 100%)",
    innerHighlight: "inset 0 1px 1px rgba(254, 240, 138, 0.75), inset 0 -1px 2px rgba(0,0,0,0.45)",
    textColor: "#FEF9C3",
    textShadow: "0 1px 2px rgba(0,0,0,0.65)",
    eloBg: "rgba(0, 0, 0, 0.32)",
    eloColor: "#FDE047",
    boxShadow: "0 4px 18px -2px rgba(225, 29, 72, 0.55), 0 0 12px rgba(250, 204, 21, 0.35)",
    gemPrimary: "#F43F5E",
    gemSecondary: "#9F1239",
    gemHighlight: "#FEF08A",
    rimStroke: "#FACC15",
  },
  Diamond: {
    key: "Diamond",
    label: "Kim Cương",
    outerBorder: "linear-gradient(135deg, #FFFFFF 0%, #7DD3FC 40%, #6366F1 75%, #E0F2FE 100%)",
    surfaceGradient:
      "linear-gradient(135deg, #0C4A6E 0%, #0284C7 30%, #38BDF8 52%, #4F46E5 82%, #1E1B4B 100%)",
    innerHighlight: "inset 0 1px 2px rgba(255, 255, 255, 0.85), inset 0 -1px 2px rgba(12, 74, 110, 0.6)",
    textColor: "#F0F9FF",
    textShadow: "0 1px 2px rgba(15, 23, 42, 0.6)",
    eloBg: "rgba(15, 23, 42, 0.32)",
    eloColor: "#BAE6FD",
    boxShadow: "0 4px 18px -2px rgba(56, 189, 248, 0.5), 0 0 10px rgba(99, 102, 241, 0.3)",
    gemPrimary: "#7DD3FC",
    gemSecondary: "#0284C7",
    gemHighlight: "#FFFFFF",
    rimStroke: "#E0F2FE",
  },
  Platinum: {
    key: "Platinum",
    label: "Bạch Kim",
    // Chất liệu Bạch Kim (Titanium-Platinum) ánh kim lạnh pha ngọc lục bảo sang trọng
    outerBorder: "linear-gradient(135deg, #FFFFFF 0%, #99F6E4 35%, #94A3B8 68%, #CCFBF1 100%)",
    surfaceGradient:
      "linear-gradient(135deg, #134E4A 0%, #0F766E 24%, #2DD4BF 48%, #E2E8F0 64%, #0D9488 84%, #115E59 100%)",
    innerHighlight: "inset 0 1.5px 2px rgba(255, 255, 255, 0.9), inset 0 -1px 2px rgba(19, 78, 74, 0.6)",
    textColor: "#042F2E",
    textShadow: "0 1px 0 rgba(255, 255, 255, 0.65)",
    eloBg: "rgba(4, 47, 46, 0.82)",
    eloColor: "#99F6E4",
    boxShadow: "0 4px 16px -2px rgba(20, 184, 166, 0.45), 0 1px 4px rgba(148, 163, 184, 0.35)",
    gemPrimary: "#5EEAD4",
    gemSecondary: "#0F766E",
    gemHighlight: "#FFFFFF",
    rimStroke: "#F8FAFC",
  },
  Gold: {
    key: "Gold",
    label: "Vàng",
    // Chất liệu Vàng 24K đúc nguyên khối có ánh kim phản chiếu
    outerBorder: "linear-gradient(135deg, #FEF9C3 0%, #F59E0B 38%, #92400E 72%, #FDE047 100%)",
    surfaceGradient:
      "linear-gradient(135deg, #92400E 0%, #D97706 22%, #FDE047 47%, #FEF9C3 56%, #F59E0B 76%, #B45309 100%)",
    innerHighlight: "inset 0 1.5px 2px rgba(255, 255, 255, 0.92), inset 0 -1px 2px rgba(120, 53, 15, 0.55)",
    textColor: "#451A03",
    textShadow: "0 1px 0 rgba(254, 249, 195, 0.8)",
    eloBg: "rgba(69, 26, 3, 0.85)",
    eloColor: "#FDE047",
    boxShadow: "0 4px 18px -2px rgba(245, 158, 11, 0.48), 0 1px 3px rgba(180, 83, 9, 0.35)",
    gemPrimary: "#FACC15",
    gemSecondary: "#B45309",
    gemHighlight: "#FFFFFF",
    rimStroke: "#FEF9C3",
  },
  Silver: {
    key: "Silver",
    label: "Bạc",
    // Chất liệu Bạc Chrome phay xước ánh thép sáng
    outerBorder: "linear-gradient(135deg, #FFFFFF 0%, #CBD5E1 42%, #64748B 75%, #F1F5F9 100%)",
    surfaceGradient:
      "linear-gradient(135deg, #64748B 0%, #CBD5E1 26%, #F8FAFC 50%, #FFFFFF 58%, #94A3B8 82%, #475569 100%)",
    innerHighlight: "inset 0 1.5px 2px rgba(255, 255, 255, 0.95), inset 0 -1px 2px rgba(71, 85, 105, 0.45)",
    textColor: "#0F172A",
    textShadow: "0 1px 0 rgba(255, 255, 255, 0.85)",
    eloBg: "rgba(15, 23, 42, 0.8)",
    eloColor: "#F1F5F9",
    boxShadow: "0 3px 12px -2px rgba(100, 116, 139, 0.38)",
    gemPrimary: "#E2E8F0",
    gemSecondary: "#64748B",
    gemHighlight: "#FFFFFF",
    rimStroke: "#FFFFFF",
  },
  Bronze: {
    key: "Bronze",
    label: "Đồng",
    // Chất liệu Đồng đỏ rèn ánh kim ấm
    outerBorder: "linear-gradient(135deg, #FED7AA 0%, #C2410C 45%, #7C2D12 78%, #FDBA74 100%)",
    surfaceGradient:
      "linear-gradient(135deg, #5C1D0C 0%, #9A3412 26%, #EA580C 48%, #FDBA74 60%, #B45309 82%, #7C2D12 100%)",
    innerHighlight: "inset 0 1px 1.5px rgba(255, 237, 213, 0.8), inset 0 -1px 2px rgba(67, 20, 7, 0.6)",
    textColor: "#FFF7ED",
    textShadow: "0 1px 2px rgba(67, 20, 7, 0.75)",
    eloBg: "rgba(67, 20, 7, 0.55)",
    eloColor: "#FED7AA",
    boxShadow: "0 3px 12px -2px rgba(194, 65, 12, 0.4)",
    gemPrimary: "#FB923C",
    gemSecondary: "#9A3412",
    gemHighlight: "#FFEDD5",
    rimStroke: "#FED7AA",
  },
};

/**
 * Biểu tượng Huy hiệu Đá quý / Kim loại 3D đa diện (Faceted Crest SVG) riêng cho từng bậc Rank
 */
function FacetedCrestIcon({ spec, iconPx }: { spec: MaterialSpec; iconPx: number }) {
  if (spec.key === "Challenger" || spec.key === "Gold") {
    // Vương miện đa diện đính ngọc (24K Gold / Sovereign Challenger)
    return (
      <svg width={iconPx} height={iconPx} viewBox="0 0 24 24" fill="none" aria-hidden="true" className="shrink-0">
        <path
          d="M3 18L5 8L9.5 12.5L12 5L14.5 12.5L19 8L21 18H3Z"
          fill={spec.gemPrimary}
          stroke={spec.rimStroke}
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
        <path d="M12 5L14.5 12.5L12 18V5Z" fill={spec.gemSecondary} opacity="0.45" />
        <path d="M12 5L9.5 12.5L12 18V5Z" fill={spec.gemHighlight} opacity="0.55" />
        <circle cx="12" cy="14" r="1.7" fill={spec.gemHighlight} />
      </svg>
    );
  }

  if (spec.key === "Platinum") {
    // Khiên lục giác Bạch Kim có cánh & mặt cắt kim khí
    return (
      <svg width={iconPx} height={iconPx} viewBox="0 0 24 24" fill="none" aria-hidden="true" className="shrink-0">
        <polygon
          points="12,2.5 20,7 20,17 12,21.5 4,17 4,7"
          fill={spec.gemPrimary}
          stroke={spec.rimStroke}
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
        <polygon points="12,2.5 20,7 12,12" fill={spec.gemHighlight} opacity="0.7" />
        <polygon points="12,12 20,7 20,17" fill={spec.gemSecondary} opacity="0.45" />
        <polygon points="12,21.5 4,17 12,12" fill={spec.gemSecondary} opacity="0.65" />
        <polygon points="12,6.5 16.5,12 12,17.5 7.5,12" fill={spec.gemHighlight} opacity="0.85" />
      </svg>
    );
  }

  if (spec.key === "Diamond") {
    // Viên Kim Cương cắt giác khúc xạ ánh sáng
    return (
      <svg width={iconPx} height={iconPx} viewBox="0 0 24 24" fill="none" aria-hidden="true" className="shrink-0">
        <polygon
          points="7,4 17,4 21.5,9.5 12,21 2.5,9.5"
          fill={spec.gemPrimary}
          stroke={spec.rimStroke}
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
        <polygon points="7,4 12,9.5 2.5,9.5" fill={spec.gemHighlight} opacity="0.75" />
        <polygon points="7,4 17,4 12,9.5" fill={spec.gemHighlight} opacity="0.45" />
        <polygon points="12,9.5 21.5,9.5 12,21" fill={spec.gemSecondary} opacity="0.55" />
        <polyline points="2.5,9.5 21.5,9.5" stroke={spec.rimStroke} strokeWidth="1" opacity="0.8" />
      </svg>
    );
  }

  // Bạc & Đồng: Khiên chiến binh vát cạnh ánh kim
  return (
    <svg width={iconPx} height={iconPx} viewBox="0 0 24 24" fill="none" aria-hidden="true" className="shrink-0">
      <path
        d="M12 2.5L19.5 5.5V12C19.5 16.6 16.3 20.3 12 21.8C7.7 20.3 4.5 16.6 4.5 12V5.5L12 2.5Z"
        fill={spec.gemPrimary}
        stroke={spec.rimStroke}
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M12 2.5V21.8C7.7 20.3 4.5 16.6 4.5 12V5.5L12 2.5Z"
        fill={spec.gemHighlight}
        opacity="0.5"
      />
      <polygon points="12,7 15,12 12,17 9,12" fill={spec.gemSecondary} opacity="0.65" />
    </svg>
  );
}

const SIZE_MAP: Record<
  RankBadgeSize,
  { pad: string; text: string; iconPx: number; eloPad: string; eloText: string; radius: string }
> = {
  xs: {
    pad: "px-2.5 py-0.5 gap-1",
    text: "text-[10.5px]",
    iconPx: 13,
    eloPad: "px-1.5 py-0.2",
    eloText: "text-[10px]",
    radius: "rounded-full",
  },
  sm: {
    pad: "px-3 py-1 gap-1.5",
    text: "text-xs",
    iconPx: 15,
    eloPad: "px-2 py-0.5",
    eloText: "text-[11px]",
    radius: "rounded-full",
  },
  md: {
    pad: "px-4 py-1.5 gap-2",
    text: "text-xs sm:text-sm",
    iconPx: 18,
    eloPad: "px-2.5 py-0.5",
    eloText: "text-xs",
    radius: "rounded-full",
  },
  lg: {
    pad: "px-5 py-2 gap-2.5",
    text: "text-sm sm:text-base",
    iconPx: 22,
    eloPad: "px-3 py-0.5",
    eloText: "text-xs sm:text-sm",
    radius: "rounded-2xl",
  },
};

export default function RankMaterialBadge({
  rank,
  elo,
  showElo = false,
  size = "sm",
  shimmer = true,
  className = "",
}: RankMaterialBadgeProps) {
  const meta = getRankMeta(rank, elo ?? undefined);
  const spec = MATERIAL_SPECS[meta.key] || MATERIAL_SPECS.Silver;
  const sz = SIZE_MAP[size];

  return (
    <span
      style={{
        background: spec.outerBorder,
        boxShadow: spec.boxShadow,
      }}
      className={`inline-flex p-[1.5px] ${sz.radius} select-none align-middle ${className}`}
    >
      <span
        style={{
          background: spec.surfaceGradient,
          boxShadow: spec.innerHighlight,
          color: spec.textColor,
          textShadow: spec.textShadow,
        }}
        className={`relative overflow-hidden inline-flex items-center font-black uppercase tracking-wider leading-none ${sz.radius} ${sz.pad} ${sz.text}`}
      >
        {/* Vệt phản quang kim loại chéo nhẹ tạo chiều sâu vật liệu */}
        {shimmer && (
          <span
            aria-hidden="true"
            style={{
              background:
                "linear-gradient(115deg, transparent 20%, rgba(255,255,255,0.42) 48%, transparent 72%)",
            }}
            className="pointer-events-none absolute inset-0 opacity-55"
          />
        )}

        <FacetedCrestIcon spec={spec} iconPx={sz.iconPx} />
        <span className="relative z-10 whitespace-nowrap">{spec.label}</span>

        {showElo && elo !== null && elo !== undefined && (
          <span
            style={{
              backgroundColor: spec.eloBg,
              color: spec.eloColor,
              textShadow: "none",
            }}
            className={`relative z-10 ml-0.5 rounded-full font-extrabold tabular-nums tracking-normal ${sz.eloPad} ${sz.eloText}`}
          >
            {elo} ELO
          </span>
        )}
      </span>
    </span>
  );
}
