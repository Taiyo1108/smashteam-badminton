"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Clock, Coins, Crown, Gift, Lock, QrCode, Sparkles, X } from "lucide-react";
import { SeasonItem, SeasonRewardItem, formatVnDate } from "./seasonTypes";

// Thứ tự từ trái qua phải: Thấp nhất -> Cao nhất
export const ASCENDING_RANKS = [
  "Bronze",
  "Silver",
  "Gold",
  "Platinum",
  "Diamond",
  "Challenger",
] as const;

type AscendingRankKey = (typeof ASCENDING_RANKS)[number];

interface TierVisualTheme {
  key: AscendingRankKey;
  name: string;
  eloLabel: string;
  levelIndex: number;
  bannerBg: string;
  frameBorder: string;
  activeGlow: string;
  titleGradient: string;
  accentHex: string;
  secondaryHex: string;
  gemCore: string;
  gemHighlight: string;
  metalLight: string;
  metalDark: string;
}

const TIER_THEMES: Record<AscendingRankKey, TierVisualTheme> = {
  Bronze: {
    key: "Bronze",
    name: "Hạng Đồng",
    eloLabel: "< 1000 ELO",
    levelIndex: 1,
    bannerBg: "linear-gradient(180deg, #271714 0%, #1B1214 55%, #120D12 100%)",
    frameBorder: "linear-gradient(180deg, #FDBA74 0%, #9A3412 50%, #5C1D0C 100%)",
    activeGlow: "0 0 28px rgba(234, 88, 12, 0.45)",
    titleGradient: "linear-gradient(180deg, #FFEDD5 0%, #FB923C 55%, #C2410C 100%)",
    accentHex: "#EA580C",
    secondaryHex: "#7C2D12",
    gemCore: "#F97316",
    gemHighlight: "#FFEDD5",
    metalLight: "#FDBA74",
    metalDark: "#7C2D12",
  },
  Silver: {
    key: "Silver",
    name: "Hạng Bạc",
    eloLabel: "1000+ ELO",
    levelIndex: 2,
    bannerBg: "linear-gradient(180deg, #1E2636 0%, #151B28 55%, #0F131D 100%)",
    frameBorder: "linear-gradient(180deg, #FFFFFF 0%, #94A3B8 50%, #475569 100%)",
    activeGlow: "0 0 28px rgba(203, 213, 225, 0.42)",
    titleGradient: "linear-gradient(180deg, #FFFFFF 0%, #E2E8F0 55%, #94A3B8 100%)",
    accentHex: "#CBD5E1",
    secondaryHex: "#475569",
    gemCore: "#94A3B8",
    gemHighlight: "#FFFFFF",
    metalLight: "#F8FAFC",
    metalDark: "#475569",
  },
  Gold: {
    key: "Gold",
    name: "Hạng Vàng",
    eloLabel: "1200+ ELO",
    levelIndex: 3,
    bannerBg: "linear-gradient(180deg, #2D200E 0%, #1E1610 55%, #130F0C 100%)",
    frameBorder: "linear-gradient(180deg, #FEF08A 0%, #F59E0B 48%, #92400E 100%)",
    activeGlow: "0 0 32px rgba(245, 158, 11, 0.55)",
    titleGradient: "linear-gradient(180deg, #FEF9C3 0%, #FACC15 50%, #D97706 100%)",
    accentHex: "#F59E0B",
    secondaryHex: "#92400E",
    gemCore: "#FACC15",
    gemHighlight: "#FEF9C3",
    metalLight: "#FEF08A",
    metalDark: "#B45309",
  },
  Platinum: {
    key: "Platinum",
    name: "Bạch Kim",
    eloLabel: "1400+ ELO",
    levelIndex: 4,
    bannerBg: "linear-gradient(180deg, #102B2B 0%, #0F2027 55%, #0B151C 100%)",
    frameBorder: "linear-gradient(180deg, #CCFBF1 0%, #2DD4BF 45%, #64748B 80%, #0F766E 100%)",
    activeGlow: "0 0 34px rgba(45, 212, 191, 0.52)",
    titleGradient: "linear-gradient(180deg, #FFFFFF 0%, #99F6E4 50%, #2DD4BF 100%)",
    accentHex: "#2DD4BF",
    secondaryHex: "#0F766E",
    gemCore: "#14B8A6",
    gemHighlight: "#CCFBF1",
    metalLight: "#E2E8F0",
    metalDark: "#0F766E",
  },
  Diamond: {
    key: "Diamond",
    name: "Kim Cương",
    eloLabel: "1600+ ELO",
    levelIndex: 5,
    bannerBg: "linear-gradient(180deg, #132242 0%, #131832 55%, #0C1022 100%)",
    frameBorder: "linear-gradient(180deg, #E0F2FE 0%, #38BDF8 45%, #6366F1 85%, #1E3A8A 100%)",
    activeGlow: "0 0 36px rgba(56, 189, 248, 0.58)",
    titleGradient: "linear-gradient(180deg, #FFFFFF 0%, #BAE6FD 48%, #38BDF8 100%)",
    accentHex: "#38BDF8",
    secondaryHex: "#1D4ED8",
    gemCore: "#0EA5E9",
    gemHighlight: "#E0F2FE",
    metalLight: "#BAE6FD",
    metalDark: "#312E81",
  },
  Challenger: {
    key: "Challenger",
    name: "Thách Đấu",
    eloLabel: "1800+ ELO",
    levelIndex: 6,
    bannerBg: "linear-gradient(180deg, #351020 0%, #220E1D 55%, #140914 100%)",
    frameBorder: "linear-gradient(180deg, #FEF08A 0%, #F59E0B 32%, #E11D48 70%, #FACC15 100%)",
    activeGlow: "0 0 40px rgba(225, 29, 72, 0.65)",
    titleGradient: "linear-gradient(180deg, #FEF9C3 0%, #FDE047 42%, #FB7185 100%)",
    accentHex: "#F43F5E",
    secondaryHex: "#9F1239",
    gemCore: "#E11D48",
    gemHighlight: "#FEF08A",
    metalLight: "#FDE047",
    metalDark: "#881337",
  },
};

/**
 * Huy hiệu Chiến thần có cánh & thanh kiếm/đá quý trung tâm (tăng cấp độ hoành tráng từ Đồng -> Thách Đấu)
 */
function GrandTierCrestSvg({ theme }: { theme: TierVisualTheme }) {
  const uid = `crest-${theme.key}`;
  const isHigh = theme.levelIndex >= 3;
  const isElite = theme.levelIndex >= 5;

  return (
    <svg
      viewBox="0 0 120 110"
      className="w-[52px] h-[48px] sm:w-[74px] sm:h-[68px] lg:w-[82px] lg:h-[76px] mx-auto drop-shadow-[0_6px_14px_rgba(0,0,0,0.65)] select-none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`${uid}-metal`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor={theme.gemHighlight} />
          <stop offset="45%" stopColor={theme.metalLight} />
          <stop offset="100%" stopColor={theme.metalDark} />
        </linearGradient>
        <linearGradient id={`${uid}-gem`} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor={theme.gemHighlight} />
          <stop offset="40%" stopColor={theme.accentHex} />
          <stop offset="100%" stopColor={theme.secondaryHex} />
        </linearGradient>
        <radialGradient id={`${uid}-aura`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={theme.accentHex} stopOpacity="0.55" />
          <stop offset="100%" stopColor={theme.accentHex} stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* Hào quang nền phía sau huy hiệu */}
      <circle cx="60" cy="54" r="46" fill={`url(#${uid}-aura)`} />

      {/* Cánh ngoài cùng cho Kim Cương & Thách Đấu */}
      {isElite && (
        <g opacity="0.92">
          <path
            d="M60 54 L10 24 L18 44 L6 48 L24 64 L60 62 Z"
            fill={`url(#${uid}-metal)`}
            stroke={theme.gemHighlight}
            strokeWidth="0.8"
          />
          <path
            d="M60 54 L110 24 L102 44 L114 48 L96 64 L60 62 Z"
            fill={`url(#${uid}-metal)`}
            stroke={theme.gemHighlight}
            strokeWidth="0.8"
          />
        </g>
      )}

      {/* Đôi cánh kim khí hai bên (từ Vàng trở lên mở rộng sải cánh lớn) */}
      {isHigh ? (
        <g>
          <path
            d="M60 56 L18 34 L25 52 L16 58 L34 72 L60 68 Z"
            fill={`url(#${uid}-metal)`}
            stroke={theme.gemHighlight}
            strokeWidth="1"
          />
          <path
            d="M60 56 L102 34 L95 52 L104 58 L86 72 L60 68 Z"
            fill={`url(#${uid}-metal)`}
            stroke={theme.gemHighlight}
            strokeWidth="1"
          />
        </g>
      ) : (
        <g>
          <path
            d="M60 55 L28 42 L34 58 L28 65 L44 72 L60 68 Z"
            fill={`url(#${uid}-metal)`}
            stroke={theme.gemHighlight}
            strokeWidth="0.9"
          />
          <path
            d="M60 55 L92 42 L86 58 L92 65 L76 72 L60 68 Z"
            fill={`url(#${uid}-metal)`}
            stroke={theme.gemHighlight}
            strokeWidth="0.9"
          />
        </g>
      )}

      {/* Vòng nguyệt quế / Vòng hào quang kim loại ôm trung tâm */}
      <circle
        cx="60"
        cy="54"
        r="27"
        fill="none"
        stroke={`url(#${uid}-metal)`}
        strokeWidth={isHigh ? "4.5" : "3.5"}
      />

      {/* Khiên đá quý đa diện trung tâm */}
      <polygon
        points="60,22 82,38 76,72 60,88 44,72 38,38"
        fill={`url(#${uid}-gem)`}
        stroke={theme.gemHighlight}
        strokeWidth="1.6"
      />
      {/* Mặt cắt khúc xạ ánh sáng bên trái khiên */}
      <polygon points="60,22 60,88 44,72 38,38" fill={theme.gemHighlight} opacity="0.24" />

      {/* Vương miện đỉnh cho bậc Kim Cương & Thách Đấu */}
      {isElite && (
        <path
          d="M48 22 L53 11 L60 17 L67 11 L72 22 Z"
          fill="#FDE047"
          stroke="#FEF9C3"
          strokeWidth="1"
        />
      )}

      {/* Thanh bảo kiếm danh dự dọc chính giữa (giống phong cách huy hiệu RPG/Esports) */}
      <polygon
        points="60,15 65,28 63,76 60,97 57,76 55,28"
        fill={`url(#${uid}-metal)`}
        stroke="#FFFFFF"
        strokeWidth="0.9"
      />
      {/* Chuôi chữ thập bảo kiếm */}
      <polygon
        points="43,40 60,35 77,40 60,46"
        fill={`url(#${uid}-metal)`}
        stroke={theme.gemHighlight}
        strokeWidth="1"
      />
      {/* Viên ngọc tâm kiếm */}
      <polygon points="60,34 65,40 60,46 55,40" fill={theme.gemHighlight} />
    </svg>
  );
}

/**
 * Minh họa mặc định đẹp mắt khi Admin chưa tải ảnh riêng cho phần thưởng
 */
function FallbackRewardArtwork({
  rewardType,
  accentHex,
}: {
  rewardType?: string;
  accentHex: string;
}) {
  if (rewardType === "coin") {
    return (
      <div className="w-6 h-6 sm:w-8 sm:h-8 rounded-md sm:rounded-lg bg-gradient-to-br from-amber-300 via-amber-500 to-yellow-700 p-[1.5px] shadow-[0_0_12px_rgba(245,158,11,0.45)] flex items-center justify-center">
        <div className="w-full h-full rounded-[5px] sm:rounded-[6.5px] bg-amber-950/60 flex items-center justify-center">
          <Coins className="w-3 h-3 sm:w-4 sm:h-4 text-amber-200" />
        </div>
      </div>
    );
  }
  return (
    <div
      style={{ boxShadow: `0 0 12px ${accentHex}44` }}
      className="w-6 h-6 sm:w-8 sm:h-8 rounded-md sm:rounded-lg bg-white/10 border border-white/20 flex items-center justify-center"
    >
      <Gift className="w-3 h-3 sm:w-4 sm:h-4 text-amber-300" />
    </div>
  );
}

interface RankRewardColumnsShowcaseProps {
  season: SeasonItem | null;
  rewards: (SeasonRewardItem & {
    claim_id?: string | null;
    claim_status?: string | null;
    coupon_code?: string | null;
    can_claim?: boolean;
  })[];
  mySummary: any | null;
  claimingId: string | null;
  onClaimReward: (rewardId: string) => Promise<void> | void;
}

export default function RankRewardColumnsShowcase({
  season,
  rewards,
  mySummary,
  claimingId,
  onClaimReward,
}: RankRewardColumnsShowcaseProps) {
  const [selectedRewardDetail, setSelectedRewardDetail] = useState<{
    reward: RankRewardColumnsShowcaseProps["rewards"][number];
    theme: TierVisualTheme;
    isMyHighestTier: boolean;
  } | null>(null);

  useEffect(() => {
    if (!selectedRewardDetail) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSelectedRewardDetail(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedRewardDetail]);

  const myHighestRank: string | null = mySummary?.higherReward?.rewardRank || null;
  const myHighestIndex = myHighestRank
    ? ASCENDING_RANKS.indexOf(myHighestRank as AscendingRankKey)
    : -1;

  // CHỈ mở nút bấm Nhận thưởng khi Admin đã bấm Kết thúc mùa giải VÀ Công bố Recap
  const isClaimWindowOpen = Boolean(
    season &&
      (season.status === "CLOSING" || season.status === "CLOSED") &&
      Boolean(season.recap_published_at)
  );
  // Nhóm phần thưởng vào đúng cột của từng bậc Rank (từ Đồng -> Thách Đấu)
  const rewardsByRank = React.useMemo(() => {
    const grouped: Record<AscendingRankKey, typeof rewards> = {
      Bronze: [],
      Silver: [],
      Gold: [],
      Platinum: [],
      Diamond: [],
      Challenger: [],
    };
    for (const rw of rewards) {
      const k = rw.rank_tier as AscendingRankKey;
      if (grouped[k]) {
        grouped[k].push(rw);
      }
    }
    return grouped;
  }, [rewards]);

  // Xử lý nhận quà 1 lần cho bậc Rank cao nhất của VĐV
  const handleClaimColumn = async (tierRewards: typeof rewards) => {
    const claimable = tierRewards.filter((r) => r.can_claim);
    for (const rw of claimable) {
      await onClaimReward(rw.id);
    }
  };

  return (
    <div className="rounded-2xl sm:rounded-[28px] bg-gradient-to-b from-[#130E24] via-[#181331] to-[#0D0A1A] border-2 border-purple-900/60 p-3 sm:p-6 shadow-2xl text-white relative overflow-hidden">
      {/* Ánh sáng vòm đấu trường phía sau giống giao diện game */}
      <div
        className="pointer-events-none absolute -top-28 left-1/2 -translate-x-1/2 w-[680px] h-72 rounded-full blur-3xl opacity-25"
        style={{
          background:
            "radial-gradient(circle, rgba(250,204,21,0.45) 0%, rgba(122,34,224,0.45) 50%, transparent 75%)",
        }}
      />

      {/* ================= HEADER THƯỞNG CẤP BẬC ================= */}
      <div className="relative z-10 flex flex-col md:flex-row md:items-end justify-between gap-2 sm:gap-3 pb-2.5 sm:pb-4 mb-2 sm:mb-3 border-b border-white/10">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg bg-gradient-to-br from-amber-300 to-amber-600 text-slate-950 flex items-center justify-center shadow-md shrink-0">
              <Crown className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </span>
            <h3 className="text-sm sm:text-xl font-black tracking-wide text-white uppercase">
              Thưởng Cấp Bậc Mùa Giải
            </h3>
          </div>
          <p className="text-[11px] sm:text-xs text-amber-200/90 font-medium leading-snug">
            • Kết thúc mùa giải, VĐV được nhận thưởng <strong>1 lần duy nhất</strong> ở vị trí{" "}
            <strong>Rank cao nhất</strong>{" "}đạt được trong mùa (yêu cầu ≥ 5 buổi điểm danh &amp; ≥ 25 trận).
          </p>
        </div>

        {season && (
          <div className="flex items-center justify-between md:block md:text-right shrink-0 gap-2">
            <div className="inline-flex items-center gap-1 sm:gap-1.5 px-2.5 py-0.5 sm:px-3 sm:py-1 rounded-full bg-white/10 border border-amber-300/30 text-[10.5px] sm:text-xs font-extrabold text-amber-300">
              <Sparkles className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
              <span>{season.name}</span>
            </div>
            <div className="text-[10px] sm:text-[11px] text-slate-400 md:mt-1">
              {formatVnDate(season.start_date)} — {formatVnDate(season.end_date)}
            </div>
          </div>
        )}
      </div>

      {/* ================= 6 CỘT RANK TỪ THẤP ĐẾN CAO (TRÁI -> PHẢI: ĐỒNG -> THÁCH ĐẤU) ================= */}
      <div className="relative z-10 flex lg:grid lg:grid-cols-6 gap-2 sm:gap-3 overflow-x-auto pb-1.5 sm:pb-2 snap-x snap-mandatory">
        {ASCENDING_RANKS.map((rankKey, colIdx) => {
          const theme = TIER_THEMES[rankKey];
          const tierRewards = rewardsByRank[rankKey];
          const isMyHighestTier = myHighestRank === rankKey;
          const isLowerThanMine = myHighestIndex > colIdx;

          const allDelivered =
            tierRewards.length > 0 &&
            tierRewards.every((r) => r.claim_status === "DELIVERED");
          const anyClaimedOrDelivered =
            tierRewards.length > 0 &&
            tierRewards.every(
              (r) => r.claim_status === "CLAIMED" || r.claim_status === "DELIVERED"
            );
          const claimableRewards = tierRewards.filter((r) => r.can_claim);
          const isClaimingThisCol = tierRewards.some((r) => r.id === claimingId);

          return (
            <div
              key={rankKey}
              className="snap-start shrink-0 w-[136px] sm:w-[172px] lg:w-auto min-w-0 flex flex-col"
            >
              {/* Nhãn nổi "Cao nhất" ngay trên đỉnh cột Rank cao nhất của VĐV */}
              <div className="h-5 sm:h-7 flex items-center justify-center mb-0.5 sm:mb-1">
                {isMyHighestTier && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 sm:px-3 rounded-full bg-gradient-to-r from-amber-300 via-yellow-400 to-amber-400 text-slate-950 text-[9px] sm:text-[10.5px] font-black uppercase tracking-wider shadow-[0_0_16px_rgba(250,204,21,0.65)]">
                    <Crown className="w-2.5 h-2.5 sm:w-3 sm:h-3" />
                    Cao nhất
                  </span>
                )}
              </div>

              {/* THÂN CỘT CỜ HIỆU / KHIÊN RANK */}
              <div
                style={{
                  background: isMyHighestTier
                    ? "linear-gradient(180deg, #FEF08A 0%, #F59E0B 45%, #D97706 100%)"
                    : theme.frameBorder,
                  boxShadow: isMyHighestTier ? theme.activeGlow : "0 8px 20px rgba(0,0,0,0.45)",
                }}
                className={`flex-1 rounded-xl sm:rounded-2xl p-[1.5px] transition-transform duration-300 ${
                  isMyHighestTier ? "lg:-translate-y-1" : "opacity-95 hover:opacity-100"
                }`}
              >
                <div
                  style={{ background: theme.bannerBg }}
                  className="h-full w-full rounded-[10.5px] sm:rounded-[14.5px] px-1.5 py-2 sm:px-2.5 sm:py-3.5 flex flex-col justify-between items-center text-center relative overflow-hidden"
                >
                  {/* Hoa văn viền mảnh bên trong cờ hiệu */}
                  <div className="pointer-events-none absolute inset-1 sm:inset-1.5 rounded-lg sm:rounded-xl border border-white/[0.07]" />

                  {/* PHẦN ĐỈNH CỘT: HUY HIỆU 3D CÓ CÁNH + TÊN BẬC RANK */}
                  <div className="relative z-10 w-full flex flex-col items-center">
                    <GrandTierCrestSvg theme={theme} />

                    <h4
                      style={{
                        backgroundImage: theme.titleGradient,
                        WebkitBackgroundClip: "text",
                        WebkitTextFillColor: "transparent",
                      }}
                      className="mt-1 sm:mt-1.5 text-[12px] sm:text-[15px] font-black uppercase tracking-wide leading-tight truncate max-w-full"
                    >
                      {theme.name}
                    </h4>
                    <span className="text-[9px] sm:text-[10px] font-bold text-slate-400 tracking-wider mt-0.5">
                      {theme.eloLabel}
                    </span>

                    {/* Đường phân cách kim loại mảnh */}
                    <div
                      style={{
                        background: `linear-gradient(90deg, transparent, ${theme.accentHex}88, transparent)`,
                      }}
                      className="w-4/5 h-[1px] my-1.5 sm:my-2.5"
                    />
                  </div>

                  {/* PHẦN GIỮA CỘT: ẢNH QUÀ BÊN TRÁI + TÊN & MÔ TẢ NGẮN BÊN PHẢI (NẰM GỌN TRONG CỘT) */}
                  <div className="relative z-10 w-full flex-1 flex flex-col justify-start gap-1.5 sm:gap-2 min-w-0">
                    {tierRewards.length === 0 ? (
                      <div className="w-full rounded-lg sm:rounded-xl bg-black/25 border border-white/[0.06] py-2 px-1.5 sm:py-3 sm:px-2.5 flex items-center gap-1.5 sm:gap-2 text-left">
                        <div className="w-7 h-7 sm:w-9 sm:h-9 rounded-md sm:rounded-lg bg-white/[0.05] border border-white/[0.08] flex items-center justify-center shrink-0">
                          <Gift className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-slate-500" />
                        </div>
                        <span className="text-[9.5px] sm:text-[10.5px] font-semibold text-slate-400 leading-tight">
                          Đang cập nhật quà
                        </span>
                      </div>
                    ) : (
                      tierRewards.map((rw) => {
                        const imgUrl = rw.reward_image || rw.shop_item_image || null;
                        const shortDesc =
                          rw.reward_type === "coin" && rw.reward_value > 0
                            ? `+${rw.reward_value} Smash Coins`
                            : rw.reward_description?.trim() ||
                              (rw.reward_type === "physical" ? "Quà hiện vật CLB" : "");

                        return (
                          <button
                            key={rw.id}
                            type="button"
                            onClick={() =>
                              setSelectedRewardDetail({
                                reward: rw,
                                theme,
                                isMyHighestTier,
                              })
                            }
                            className="group/rw w-full rounded-lg sm:rounded-xl bg-black/40 hover:bg-black/60 border border-white/10 hover:border-amber-300/50 p-1 sm:p-1.5 flex items-center gap-1.5 sm:gap-2 text-left transition-all cursor-pointer active:scale-[0.98]"
                            title="Bấm để xem chi tiết phần quà"
                          >
                            {/* Ảnh quà full-bleed không khoảng hở lề bên trái */}
                            <div className="w-8 h-8 sm:w-10 sm:h-10 shrink-0 rounded-md sm:rounded-lg bg-black/40 border border-white/15 flex items-center justify-center overflow-hidden relative">
                              {imgUrl ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  src={imgUrl}
                                  alt={rw.reward_name}
                                  className="w-full h-full object-cover block"
                                />
                              ) : (
                                <FallbackRewardArtwork
                                  rewardType={rw.reward_type}
                                  accentHex={theme.accentHex}
                                />
                              )}
                            </div>

                            {/* Tên quà hiển thị rõ ràng, tối ưu không bị cắt chữ */}
                            <div className="flex-1 min-w-0">
                              <div className="text-[10.5px] sm:text-[11.5px] font-extrabold text-white group-hover/rw:text-amber-200 leading-[1.2] break-words transition-colors">
                                {rw.reward_name}
                                {rw.reward_type !== "coin" && Number(rw.quantity || 1) > 1 && (
                                  <span className="ml-1 inline-block px-1 py-0.2 rounded bg-amber-400/20 border border-amber-300/40 text-amber-200 text-[9px] font-black align-middle">
                                    ×{rw.quantity}
                                  </span>
                                )}
                              </div>
                              {shortDesc && (
                                <p className="text-[9px] sm:text-[10px] text-amber-200/85 font-semibold leading-tight line-clamp-1 break-words mt-0.5">
                                  {shortDesc}
                                </p>
                              )}
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>

                  {/* PHẦN CHÂN CỘT: TRONG MÙA CHỈ XEM TRƯỚC, CHỈ KHI KẾT THÚC MÙA & CÔNG BỐ RECAP MỚI HIỆN NÚT NHẬN QUÀ */}
                  {mySummary && (
                    <div className="relative z-10 w-full pt-1.5 mt-1.5 sm:pt-2.5 sm:mt-2.5 border-t border-white/10">
                      {isMyHighestTier ? (
                        allDelivered ? (
                          <div className="inline-flex items-center justify-center gap-1 text-[9.5px] sm:text-[11px] font-extrabold text-emerald-400">
                            <CheckCircle2 className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
                            <span>Đã nhận thưởng</span>
                          </div>
                        ) : anyClaimedOrDelivered ? (
                          <Link
                            href="/profile"
                            className="w-full py-1 px-1.5 sm:py-1.5 sm:px-2 rounded-lg sm:rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/40 text-sky-200 text-[9.5px] sm:text-[10.5px] font-extrabold inline-flex items-center justify-center gap-1 transition-colors"
                          >
                            <QrCode className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
                            <span>Xem QR Kho đồ</span>
                          </Link>
                        ) : isClaimWindowOpen && claimableRewards.length > 0 ? (
                          <button
                            type="button"
                            disabled={isClaimingThisCol}
                            onClick={() => handleClaimColumn(tierRewards)}
                            className="w-full py-1.5 px-1.5 sm:py-2 sm:px-2 rounded-lg sm:rounded-xl bg-gradient-to-r from-amber-300 via-yellow-400 to-amber-500 hover:brightness-105 text-slate-950 font-black text-[9.5px] sm:text-[11px] uppercase tracking-wider shadow-[0_0_16px_rgba(250,204,21,0.45)] transition-all cursor-pointer disabled:opacity-50"
                          >
                            {isClaimingThisCol ? "Đang nhận..." : "Nhận quà ngay"}
                          </button>
                        ) : !isClaimWindowOpen ? (
                          <div className="inline-flex items-center justify-center gap-1 text-[9.5px] sm:text-[10.5px] font-bold text-amber-300 leading-tight">
                            <Clock className="w-2.5 h-2.5 sm:w-3 sm:h-3 shrink-0" />
                            <span>Quà dự kiến</span>
                          </div>
                        ) : !mySummary.rewardEligible ? (
                          <div className="inline-flex items-center justify-center gap-1 text-[9px] sm:text-[10px] font-semibold text-slate-400 leading-tight">
                            <Lock className="w-2.5 h-2.5 sm:w-3 sm:h-3 shrink-0" />
                            <span>≥5 buổi &amp; ≥25 trận</span>
                          </div>
                        ) : (
                          <div className="text-[9.5px] sm:text-[10.5px] font-bold text-amber-200/80">
                            Bậc thưởng của bạn
                          </div>
                        )
                      ) : isLowerThanMine ? (
                        <div className="text-[9px] sm:text-[10px] font-medium text-slate-500 leading-tight">
                          Nhận ở bậc cao nhất
                        </div>
                      ) : (
                        <div className="inline-flex items-center justify-center gap-1 text-[9px] sm:text-[10px] font-medium text-slate-500">
                          <Lock className="w-2.5 h-2.5 sm:w-3 sm:h-3 shrink-0" />
                          <span>Chưa đạt mốc</span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* ================= POP-UP CHI TIẾT MÓN QUÀ & ẢNH SẮC NÉT TRÀN VIỀN ================= */}
      {selectedRewardDetail && (() => {
        const { reward: rw, theme, isMyHighestTier } = selectedRewardDetail;
        const imgUrl = rw.reward_image || rw.shop_item_image || null;
        const isCoin = rw.reward_type === "coin";
        const qty = Math.max(1, Number(rw.quantity || 1));

        return (
          <div
            className="fixed inset-0 z-[80] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-fade-in"
            onClick={() => setSelectedRewardDetail(null)}
          >
            <div
              style={{
                background: theme.frameBorder,
                boxShadow: theme.activeGlow,
              }}
              className="w-full max-w-md rounded-3xl p-[2px] overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div
                style={{ background: theme.bannerBg }}
                className="w-full rounded-[22px] overflow-hidden text-white flex flex-col"
              >
                {/* KHU VỰC HÌNH ẢNH MÓN QUÀ TRÀN VIỀN 100% — KHÔNG KHOẢNG HỞ LỀ */}
                <div className="relative w-full aspect-square max-h-[340px] bg-slate-950 overflow-hidden">
                  {imgUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={imgUrl}
                      alt={rw.reward_name}
                      className="w-full h-full object-cover block select-none"
                    />
                  ) : (
                    <div
                      style={{
                        background: `radial-gradient(circle at center, ${theme.accentHex}44 0%, #0D0A1A 75%)`,
                      }}
                      className="w-full h-full flex flex-col items-center justify-center gap-3"
                    >
                      {isCoin ? (
                        <div className="w-24 h-24 rounded-3xl bg-gradient-to-br from-amber-300 via-amber-500 to-yellow-700 p-[3px] shadow-[0_0_40px_rgba(245,158,11,0.55)]">
                          <div className="w-full h-full rounded-[21px] bg-amber-950/70 flex items-center justify-center">
                            <Coins className="w-12 h-12 text-amber-200" />
                          </div>
                        </div>
                      ) : (
                        <div
                          style={{ boxShadow: `0 0 36px ${theme.accentHex}55` }}
                          className="w-24 h-24 rounded-3xl bg-white/10 border border-white/25 flex items-center justify-center"
                        >
                          <Gift className="w-12 h-12 text-amber-300" />
                        </div>
                      )}
                      <span className="text-xs font-bold uppercase tracking-widest text-amber-200/80">
                        {isCoin ? "Smash Coins" : "Phần thưởng SmashTeam"}
                      </span>
                    </div>
                  )}

                  {/* Gradient phủ nhẹ chân ảnh để tách lớp sang phần thông tin */}
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/75 via-black/25 to-transparent" />

                  {/* Nhãn Bậc Rank nổi góc trên trái */}
                  <div className="absolute top-3 left-3 flex items-center gap-1.5 flex-wrap">
                    <span
                      style={{
                        background: theme.frameBorder,
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-black uppercase tracking-wider text-slate-950 shadow-lg"
                    >
                      <Crown className="w-3 h-3" />
                      {theme.name}
                    </span>
                    {isMyHighestTier && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-400 text-slate-950 text-[10.5px] font-black uppercase tracking-wider shadow-lg">
                        Bậc cao nhất của bạn
                      </span>
                    )}
                  </div>

                  {/* Nút đóng nổi góc trên phải */}
                  <button
                    type="button"
                    onClick={() => setSelectedRewardDetail(null)}
                    aria-label="Đóng chi tiết phần quà"
                    className="absolute top-3 right-3 w-9 h-9 rounded-full bg-black/60 hover:bg-black/85 border border-white/20 text-white flex items-center justify-center transition-colors cursor-pointer backdrop-blur-xs"
                  >
                    <X className="w-4 h-4" />
                  </button>

                  {/* Badge Số lượng / Số Xu nổi góc dưới trái của ảnh */}
                  <div className="absolute bottom-3 left-3">
                    {isCoin && rw.reward_value > 0 ? (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-400 text-slate-950 text-xs font-black shadow-lg">
                        <Coins className="w-3.5 h-3.5" />+{rw.reward_value} Smash Coins
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-black/70 border border-white/25 text-amber-200 text-xs font-black backdrop-blur-xs">
                        <Gift className="w-3.5 h-3.5 text-amber-300" />
                        Số lượng: ×{qty}
                      </span>
                    )}
                  </div>
                </div>

                {/* THÔNG TIN CHI TIẾT MÓN QUÀ */}
                <div className="p-5 space-y-3.5 text-left">
                  <div>
                    <h4 className="text-lg sm:text-xl font-black text-white leading-snug break-words">
                      {rw.reward_name}
                    </h4>
                    <div className="flex items-center gap-2 flex-wrap mt-1.5 text-[11px] font-bold">
                      <span className="px-2.5 py-0.5 rounded-full bg-white/10 border border-white/15 text-purple-200">
                        {isCoin
                          ? "Tự động cộng vào ví Smash Coins"
                          : rw.reward_type === "physical"
                          ? "Vật phẩm — Nhận mã QR trong Kho đồ"
                          : "Voucher / Danh hiệu CLB"}
                      </span>
                      <span className="text-slate-400">{theme.eloLabel}</span>
                    </div>
                  </div>

                  <div className="rounded-2xl bg-black/30 border border-white/10 p-3.5 text-xs sm:text-sm text-slate-200 leading-relaxed">
                    {rw.reward_description?.trim()
                      ? rw.reward_description
                      : isCoin
                      ? `Khi bạn bấm nhận thưởng cuối mùa ở ${theme.name}, +${rw.reward_value} Smash Coins sẽ được cộng trực tiếp vào ví xu của bạn ngay lập tức.`
                      : `Khi bạn bấm nhận thưởng cuối mùa ở ${theme.name}, vật phẩm (×${qty}) sẽ được chuyển vào Kho đồ cá nhân kèm mã QR riêng để đổi trực tiếp với Ban Quản Trị tại sân.`}
                  </div>

                  <div className="flex items-center justify-between gap-3 pt-1">
                    <div className="text-[11px] text-amber-200/80 font-medium leading-tight">
                      Điều kiện: ≥ {rw.min_attendance || 5} buổi &amp; ≥ {rw.min_matches || 25} trận
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedRewardDetail(null)}
                      className="px-5 py-2 rounded-xl bg-white/15 hover:bg-white/25 border border-white/20 text-white text-xs font-black uppercase tracking-wider transition-colors cursor-pointer shrink-0"
                    >
                      Đóng
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
