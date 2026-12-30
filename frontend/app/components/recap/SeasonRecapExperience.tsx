"use client";

import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import Link from "next/link";
import { motion, AnimatePresence } from "framer-motion";
import confetti from "canvas-confetti";
import { toPng } from "html-to-image";
import {
  ChevronLeft, ChevronRight, X, Download, Share2, RotateCcw,
  Crown, Flame, Trophy, Calendar, Users, Gift, Sparkles,
  CheckCircle2, Lock, Globe, EyeOff, ArrowRight, TrendingUp,
  TrendingDown, Award, Loader2, Swords, QrCode
} from "lucide-react";
import { API_URL } from "@/app/config";
import {
  SeasonRecapApiResponse,
  getRankMeta,
  formatVnDate,
  getInitials,
  getAuthHeaders,
} from "@/app/components/seasons/seasonTypes";
import RankMaterialBadge from "@/app/components/seasons/RankMaterialBadge";
import CountUpNumber from "./CountUpNumber";
import FinalSharePoster from "./FinalSharePoster";

type ChapterId =
  | "opening"
  | "numbers"
  | "grind"
  | "competitive"
  | "moment"
  | "teammates"
  | "rivals"
  | "rewards"
  | "identity"
  | "share";

interface SeasonRecapExperienceProps {
  initialData: SeasonRecapApiResponse;
}

export default function SeasonRecapExperience({ initialData }: SeasonRecapExperienceProps) {
  const [data, setData] = useState<SeasonRecapApiResponse>(initialData);
  const { season, recap, rewards, awards, isOwner } = data;

  const [chapterIndex, setChapterIndex] = useState(0);
  const [direction, setDirection] = useState(1);
  const [exporting, setExporting] = useState(false);
  const [privacyLoading, setPrivacyLoading] = useState(false);
  const [claimingId, setClaimingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const posterRef = useRef<HTMLDivElement | null>(null);
  const touchStartX = useRef<number | null>(null);

  const showFeedback = (msg: string) => {
    setFeedback(msg);
    setTimeout(() => setFeedback(null), 3500);
  };

  // Tự động lọc chapter phù hợp với dữ liệu thực (bỏ chapter rỗng cho trải nghiệm mượt mà)
  const chapters = useMemo<ChapterId[]>(() => {
    const list: ChapterId[] = ["opening", "numbers", "grind"];
    if ((recap.total_matches || 0) > 0) {
      list.push("competitive");
    }
    list.push("moment");
    if (Array.isArray(recap.top_teammates) && recap.top_teammates.length > 0) {
      list.push("teammates");
    }
    if (Array.isArray(recap.top_rivals) && recap.top_rivals.length > 0) {
      list.push("rivals");
    }
    list.push("rewards", "identity", "share");
    return list;
  }, [recap.total_matches, recap.top_teammates, recap.top_rivals]);

  const activeChapter = chapters[chapterIndex] || "opening";
  const isFirst = chapterIndex === 0;
  const isLast = chapterIndex === chapters.length - 1;

  const goNext = useCallback(() => {
    setChapterIndex((prev) => {
      if (prev >= chapters.length - 1) return prev;
      setDirection(1);
      return prev + 1;
    });
  }, [chapters.length]);

  const goPrev = useCallback(() => {
    setChapterIndex((prev) => {
      if (prev <= 0) return prev;
      setDirection(-1);
      return prev - 1;
    });
  }, []);

  const jumpTo = (idx: number) => {
    if (idx < 0 || idx >= chapters.length) return;
    setDirection(idx >= chapterIndex ? 1 : -1);
    setChapterIndex(idx);
  };

  // Phím tắt Desktop: ArrowRight / Space (Next), ArrowLeft (Prev)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === "ArrowRight" || e.key === " ") {
        e.preventDefault();
        goNext();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        goPrev();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [goNext, goPrev]);

  // Pháo giấy nhẹ ở Chapter Identity / Moment (tôn trọng prefers-reduced-motion)
  useEffect(() => {
    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (prefersReduced) return;
    if (activeChapter === "identity" || activeChapter === "moment") {
      confetti({
        particleCount: 38,
        spread: 65,
        origin: { y: 0.65 },
        colors: ["#E53935", "#E8C46A", "#FFFFFF"],
      });
    }
  }, [activeChapter]);

  // Mobile swipe navigation
  const onTouchStart = (e: React.TouchEvent) => {
    touchStartX.current = e.touches[0].clientX;
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    if (touchStartX.current === null) return;
    const delta = e.changedTouches[0].clientX - touchStartX.current;
    touchStartX.current = null;
    if (Math.abs(delta) > 55) {
      if (delta < 0) goNext();
      else goPrev();
    }
  };

  // Tải ảnh Poster 9:16 bằng html-to-image
  const handleDownloadPoster = async () => {
    if (!posterRef.current || exporting) return;
    setExporting(true);
    try {
      const dataUrl = await toPng(posterRef.current, {
        cacheBust: true,
        pixelRatio: 3,
        backgroundColor: "#0B0D12",
      });
      const link = document.createElement("a");
      const safeName = (recap.full_name || "SmashTeam").replace(/\s+/g, "_");
      link.download = `SmashTeam_Recap_${season.id}_${safeName}.png`;
      link.href = dataUrl;
      link.click();
      showFeedback("Đã tải ảnh Season Recap (9:16) về máy!");
    } catch (err) {
      console.error("Poster export failed:", err);
      showFeedback("Không thể xuất ảnh tự động (lỗi CORS avatar). Vui lòng thử chụp màn hình poster!");
    } finally {
      setExporting(false);
    }
  };

  // Chia sẻ link hoặc ảnh
  const handleShare = async () => {
    const url = typeof window !== "undefined" ? window.location.href : "";
    const text = `Xem Season Recap ${season.name} của ${recap.full_name} tại SmashTeam Badminton Club!`;
    if (typeof navigator !== "undefined" && navigator.share) {
      try {
        await navigator.share({ title: `SmashTeam ${season.name} Recap`, text, url });
        return;
      } catch (_) {}
    }
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      await navigator.clipboard.writeText(url);
      showFeedback("Đã sao chép đường dẫn Season Recap!");
    }
  };

  // Toggle chia sẻ lên Recap Gallery (chỉ chính chủ)
  const handleTogglePrivacy = async () => {
    if (!isOwner || privacyLoading) return;
    setPrivacyLoading(true);
    try {
      const nextVal = !recap.is_public;
      const res = await fetch(`${API_URL}/api/seasons/${season.id}/recap/privacy`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...getAuthHeaders(),
        },
        body: JSON.stringify({ is_public: nextVal }),
      });
      if (res.ok) {
        setData((prev) => ({
          ...prev,
          recap: { ...prev.recap, is_public: nextVal },
        }));
        showFeedback(
          nextVal
            ? "Đã bật chia sẻ lên Recap Gallery công khai của CLB!"
            : "Đã chuyển Recap về chế độ riêng tư."
        );
      } else {
        const d = await res.json();
        showFeedback(d.error || "Không thể cập nhật quyền riêng tư.");
      }
    } catch (_) {
      showFeedback("Lỗi kết nối khi cập nhật quyền riêng tư.");
    } finally {
      setPrivacyLoading(false);
    }
  };

  // Nhận thưởng ngay trong Chapter 08
  const handleClaimReward = async (rewardId: string) => {
    if (!isOwner || claimingId) return;
    setClaimingId(rewardId);
    try {
      const res = await fetch(`${API_URL}/api/seasons/${season.id}/rewards/${rewardId}/claim`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...getAuthHeaders(),
        },
      });
      const d = await res.json();
      if (!res.ok) {
        showFeedback(d.error || "Không thể nhận thưởng.");
      } else {
        showFeedback(d.message || "Nhận thưởng mùa giải thành công!");
        setData((prev) => ({
          ...prev,
          rewards: prev.rewards.map((r) =>
            r.id === rewardId
              ? {
                  ...r,
                  claim_status: d.claim?.status || "CLAIMED",
                  coupon_code: d.couponCode || d.claim?.coupon_code || r.coupon_code,
                }
              : r
          ),
        }));
      }
    } catch (_) {
      showFeedback("Lỗi kết nối khi nhận thưởng.");
    } finally {
      setClaimingId(null);
    }
  };

  const higherMeta = getRankMeta(recap.reward_rank, recap.reward_elo);
  const doublesMeta = getRankMeta(recap.doubles_final_rank, recap.doubles_end_elo);
  const singlesMeta = getRankMeta(recap.singles_final_rank, recap.singles_end_elo);

  const minAtt = recap.eligibility_thresholds?.min_attendance ?? 5;
  const minMat = recap.eligibility_thresholds?.min_matches ?? 25;

  const topTeammates = Array.isArray(recap.top_teammates) ? recap.top_teammates : [];
  const top1 = topTeammates[0] || null;
  const subTeammates = topTeammates.slice(1, 3); // Top 2 & Top 3 hiển thị nhỏ ở dưới!

  const topRivals = Array.isArray(recap.top_rivals) ? recap.top_rivals : [];
  const top1Rival = topRivals[0] || null;
  const subRivals = topRivals.slice(1, 3); // Top 2 & Top 3 đối thủ hiển thị nhỏ ở dưới!

  const isClaimWindowOpen =
    (season.status === "CLOSING" || season.status === "CLOSED") && Boolean((season as any).recap_published_at || true);

  const weekly = Array.isArray(recap.weekly_activity) ? recap.weekly_activity : [];
  const maxWeekActivity = Math.max(
    1,
    ...weekly.map((w) => (w.matches || 0) + (w.sessions || 0) * 2)
  );

  const slideVariants = {
    enter: (dir: number) => ({ opacity: 0, x: dir > 0 ? 48 : -48, scale: 0.98 }),
    center: { opacity: 1, x: 0, scale: 1 },
    exit: (dir: number) => ({ opacity: 0, x: dir > 0 ? -48 : 48, scale: 0.98 }),
  };

  return (
    <div
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
      className="fixed inset-0 z-50 bg-[#0B0D12] text-white flex flex-col overflow-hidden select-none"
      style={{ fontFamily: "'Be Vietnam Pro', 'Inter', sans-serif" }}
    >
      {/* Dynamic Atmospheric Background */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div
          className="absolute -top-32 left-1/2 -translate-x-1/2 w-[620px] h-[360px] rounded-full blur-[140px] opacity-25 transition-all duration-700"
          style={{
            background:
              activeChapter === "identity" || activeChapter === "rewards"
                ? `radial-gradient(circle, ${higherMeta.color} 0%, transparent 70%)`
                : "radial-gradient(circle, #E53935 0%, transparent 70%)",
          }}
        />
        <div
          className="absolute -bottom-32 right-0 w-[480px] h-[340px] rounded-full blur-[140px] opacity-15"
          style={{ background: "radial-gradient(circle, #E8C46A 0%, transparent 70%)" }}
        />
      </div>

      {/* Feedback Toast */}
      {feedback && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-[60] px-4 py-2.5 rounded-full bg-[#171B23]/95 border border-[#E8C46A]/50 text-xs sm:text-sm font-bold text-white shadow-2xl whitespace-nowrap max-w-[90vw] truncate">
          {feedback}
        </div>
      )}

      {/* ================= TOP STORY PROGRESS BAR & CONTROLS ================= */}
      <header className="relative z-20 w-full max-w-3xl mx-auto px-4 pt-4 pb-2 shrink-0">
        {/* Segmented Progress Bars */}
        <div className="flex items-center gap-1.5 mb-3">
          {chapters.map((ch, idx) => (
            <button
              key={ch}
              onClick={() => jumpTo(idx)}
              aria-label={`Chuyển đến phần ${idx + 1}`}
              className="h-1.5 flex-1 rounded-full bg-white/15 overflow-hidden cursor-pointer group"
            >
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  idx < chapterIndex
                    ? "w-full bg-[#E8C46A]"
                    : idx === chapterIndex
                    ? "w-full bg-[#E53935]"
                    : "w-0"
                }`}
              />
            </button>
          ))}
        </div>

        {/* Top Bar Meta */}
        <div className="flex items-center justify-between text-xs">
          <div className="flex items-center gap-2 min-w-0">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo.png" alt="SmashTeam" className="w-6 h-6 rounded-md object-cover" />
            <span className="font-bold text-white/90 truncate">{season.name}</span>
            <span className="text-white/30">·</span>
            <span className="text-slate-400 font-mono">
              {String(chapterIndex + 1).padStart(2, "0")}/{String(chapters.length).padStart(2, "0")}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {isFirst && (
              <button
                onClick={() => jumpTo(chapters.length - 1)}
                className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-bold text-slate-200 cursor-pointer"
              >
                Đến Thẻ Tổng Kết
              </button>
            )}
            <Link
              href="/?tab=seasons"
              aria-label="Thoát Recap"
              className="p-1.5 rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors"
            >
              <X className="w-4 h-4" />
            </Link>
          </div>
        </div>
      </header>

      {/* ================= MAIN STAGE ================= */}
      <main className="relative z-10 flex-1 overflow-y-auto flex items-center justify-center px-4 py-4">
        <div className="w-full max-w-2xl my-auto">
          <AnimatePresence mode="wait" custom={direction}>
            <motion.div
              key={activeChapter}
              custom={direction}
              variants={slideVariants}
              initial="enter"
              animate="center"
              exit="exit"
              transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
              className="w-full"
            >
              {/* ========== CHAPTER 01: THE OPENING ========== */}
              {activeChapter === "opening" && (
                <div className="text-center space-y-6 py-4">
                  <motion.div
                    initial={{ scaleX: 0 }}
                    animate={{ scaleX: 1 }}
                    transition={{ duration: 0.6 }}
                    className="h-1 w-28 mx-auto rounded-full bg-gradient-to-r from-transparent via-[#E53935] to-[#E8C46A]"
                  />

                  <div className="flex justify-center">
                    <div className="p-1 rounded-3xl bg-gradient-to-br from-[#E53935] via-[#E8C46A] to-transparent shadow-[0_0_40px_rgba(229,57,53,0.4)]">
                      {recap.avatar_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={recap.avatar_url}
                          alt={recap.full_name}
                          className="w-24 h-24 sm:w-28 sm:h-28 rounded-[20px] object-cover bg-[#0B0D12]"
                        />
                      ) : (
                        <div className="w-24 h-24 sm:w-28 sm:h-28 rounded-[20px] bg-[#171B23] flex items-center justify-center text-3xl font-black text-white">
                          {getInitials(recap.full_name)}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="text-xs font-black uppercase tracking-[0.28em] text-[#E8C46A]">
                      SMASHTEAM SEASON WRAPPED
                    </div>
                    <h1
                      className="text-5xl sm:text-6xl font-black uppercase tracking-tight leading-[0.95] text-white"
                      style={{ fontFamily: "'Barlow Condensed', sans-serif" }}
                    >
                      {season.name}
                    </h1>
                    <p className="text-slate-300 text-sm sm:text-base font-semibold pt-1">
                      Hành trình mùa giải của <span className="text-white font-black">{recap.full_name}</span>
                    </p>
                    <p className="text-xs text-slate-400">
                      {formatVnDate(season.start_date)} — {formatVnDate(season.end_date)}
                    </p>
                  </div>

                  <div className="pt-4">
                    <button
                      onClick={goNext}
                      className="inline-flex items-center gap-2.5 px-8 py-4 rounded-2xl bg-gradient-to-r from-[#E53935] to-[#C62828] hover:from-[#F44336] hover:to-[#D32F2F] text-white font-black text-sm uppercase tracking-widest shadow-[0_0_35px_rgba(229,57,53,0.5)] transition-all hover:scale-105 cursor-pointer"
                    >
                      Khám phá mùa giải
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}

              {/* ========== CHAPTER 02: YOUR SEASON IN NUMBERS ========== */}
              {activeChapter === "numbers" && (
                <div className="text-center space-y-6">
                  <div className="text-xs font-black uppercase tracking-[0.25em] text-[#E53935]">
                    CHƯƠNG 02 · NHỮNG CON SỐ BIẾT NÓI
                  </div>

                  <div className="py-2">
                    <div
                      className="text-8xl sm:text-9xl font-black leading-none text-white drop-shadow-[0_0_30px_rgba(229,57,53,0.35)]"
                      style={{ fontFamily: "'Barlow Condensed', sans-serif" }}
                    >
                      <CountUpNumber
                        value={recap.total_matches > 0 ? recap.total_matches : recap.valid_attendance_sessions}
                      />
                    </div>
                    <div className="text-base sm:text-lg font-bold text-[#E8C46A] uppercase tracking-widest mt-2">
                      {recap.total_matches > 0 ? "TRẬN ĐẤU CHÍNH THỨC" : "BUỔI THAM GIA CÙNG CLB"}
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-3 max-w-lg mx-auto">
                    <div className="rounded-2xl bg-[#171B23]/90 border border-white/10 p-4">
                      <div
                        className="text-3xl sm:text-4xl font-black text-emerald-400"
                        style={{ fontFamily: "'Barlow Condensed', sans-serif" }}
                      >
                        <CountUpNumber value={recap.total_wins} />
                      </div>
                      <div className="text-[11px] text-slate-400 font-semibold mt-1">Chiến thắng</div>
                    </div>
                    <div className="rounded-2xl bg-[#171B23]/90 border border-white/10 p-4">
                      <div
                        className="text-3xl sm:text-4xl font-black text-[#E8C46A]"
                        style={{ fontFamily: "'Barlow Condensed', sans-serif" }}
                      >
                        <CountUpNumber value={Math.round(Number(recap.overall_win_rate || 0))} suffix="%" />
                      </div>
                      <div className="text-[11px] text-slate-400 font-semibold mt-1">Tỷ lệ thắng</div>
                    </div>
                    <div className="rounded-2xl bg-[#171B23]/90 border border-white/10 p-4">
                      <div
                        className="text-3xl sm:text-4xl font-black text-white"
                        style={{ fontFamily: "'Barlow Condensed', sans-serif" }}
                      >
                        <CountUpNumber value={recap.valid_attendance_sessions} />
                      </div>
                      <div className="text-[11px] text-slate-400 font-semibold mt-1">Buổi điểm danh</div>
                    </div>
                  </div>

                  <p className="text-xs sm:text-sm text-slate-400 max-w-md mx-auto">
                    {recap.total_matches > 0
                      ? `Trong suốt mùa giải, bạn đã bước ra sân ${recap.total_matches} lần với ${recap.doubles_matches} trận Đôi và ${recap.singles_matches} trận Đơn.`
                      : "Cảm ơn bạn đã trở thành một phần của SmashTeam trong mùa giải này. Những trận cầu bùng nổ đang chờ ở mùa tới!"}
                  </p>
                </div>
              )}

              {/* ========== CHAPTER 03: THE GRIND (ATTENDANCE & ACTIVITY) ========== */}
              {activeChapter === "grind" && (
                <div className="space-y-6">
                  <div className="text-center space-y-1.5">
                    <div className="text-xs font-black uppercase tracking-[0.25em] text-[#E8C46A]">
                      CHƯƠNG 03 · SỰ BỀN BỈ TRÊN SÂN
                    </div>
                    <h2
                      className="text-4xl sm:text-5xl font-black uppercase text-white"
                      style={{ fontFamily: "'Barlow Condensed', sans-serif" }}
                    >
                      NHỊP ĐỘ CẦM VỢT CỦA BẠN
                    </h2>
                  </div>

                  <div className="grid grid-cols-2 gap-3.5">
                    <div className="rounded-2xl bg-[#171B23] border border-white/10 p-5 text-center">
                      <Calendar className="w-6 h-6 text-[#E53935] mx-auto mb-2" />
                      <div
                        className="text-5xl font-black text-white"
                        style={{ fontFamily: "'Barlow Condensed', sans-serif" }}
                      >
                        <CountUpNumber value={recap.valid_attendance_sessions} />
                      </div>
                      <div className="text-xs text-slate-400 font-semibold mt-1">Buổi điểm danh hợp lệ</div>
                    </div>

                    <div className="rounded-2xl bg-[#171B23] border border-white/10 p-5 text-center">
                      <Flame className="w-6 h-6 text-[#E8C46A] mx-auto mb-2" />
                      <div
                        className="text-5xl font-black text-[#E8C46A]"
                        style={{ fontFamily: "'Barlow Condensed', sans-serif" }}
                      >
                        <CountUpNumber value={recap.active_weeks} />
                      </div>
                      <div className="text-xs text-slate-400 font-semibold mt-1">Tuần năng nổ hoạt động</div>
                    </div>
                  </div>

                  {/* Weekly Activity Bar Chart */}
                  {weekly.length > 0 && (
                    <div className="rounded-2xl bg-[#171B23]/90 border border-white/10 p-5 space-y-3">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-slate-300 uppercase tracking-wider">
                          Biểu đồ hoạt động theo tuần
                        </span>
                        {recap.most_active_week && (
                          <span className="px-2.5 py-0.5 rounded-full bg-[#E8C46A]/20 text-[#E8C46A] font-bold">
                            Đỉnh cao: {recap.most_active_week.label || recap.most_active_week.week}
                          </span>
                        )}
                      </div>
                      <div className="flex items-end gap-1.5 h-28 pt-2">
                        {weekly.slice(-14).map((w) => {
                          const score = (w.matches || 0) + (w.sessions || 0) * 2;
                          const pct = Math.max(12, Math.round((score / maxWeekActivity) * 100));
                          const isPeak = recap.most_active_week?.week === w.week;
                          return (
                            <div key={w.week} className="flex-1 flex flex-col items-center gap-1.5 h-full justify-end">
                              <div
                                title={`${w.week}: ${w.sessions} buổi, ${w.matches} trận`}
                                className={`w-full rounded-t-md transition-all ${
                                  isPeak
                                    ? "bg-gradient-to-t from-[#E53935] to-[#E8C46A] shadow-[0_0_12px_rgba(232,196,106,0.5)]"
                                    : "bg-white/20 hover:bg-[#E53935]/70"
                                }`}
                                style={{ height: `${pct}%` }}
                              />
                              <span className="text-[9px] text-slate-500 font-mono">
                                W{w.week.split("-W")[1] || ""}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* ========== CHAPTER 04: YOUR COMPETITIVE JOURNEY (SINGLES & DOUBLES + HIGHER RANK) ========== */}
              {activeChapter === "competitive" && (
                <div className="space-y-5">
                  <div className="text-center space-y-1.5">
                    <div className="text-xs font-black uppercase tracking-[0.25em] text-[#E53935]">
                      CHƯƠNG 04 · HÀNH TRÌNH LEO RANK
                    </div>
                    <h2
                      className="text-4xl sm:text-5xl font-black uppercase text-white"
                      style={{ fontFamily: "'Barlow Condensed', sans-serif" }}
                    >
                      ĐỈNH CAO BẢNG XẾP HẠNG
                    </h2>
                    <p className="text-xs text-slate-400">
                      Phần thưởng cuối mùa được xét theo nội dung có bậc Rank cao hơn của bạn
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {[
                      {
                        mode: "doubles" as const,
                        title: "Nội dung Đôi",
                        start: recap.doubles_start_elo,
                        end: recap.doubles_end_elo,
                        change: recap.doubles_elo_change,
                        pos: recap.doubles_position ?? recap.doubles_final_position,
                        matches: recap.doubles_matches,
                        wins: recap.doubles_wins,
                        meta: doublesMeta,
                      },
                      {
                        mode: "singles" as const,
                        title: "Nội dung Đơn",
                        start: recap.singles_start_elo,
                        end: recap.singles_end_elo,
                        change: recap.singles_elo_change,
                        pos: recap.singles_position ?? recap.singles_final_position,
                        matches: recap.singles_matches,
                        wins: recap.singles_wins,
                        meta: singlesMeta,
                      },
                    ].map((card) => {
                      const isRewardMode = recap.reward_mode === card.mode;
                      return (
                        <div
                          key={card.mode}
                          className={`rounded-3xl p-5 bg-[#171B23] border relative overflow-hidden ${
                            isRewardMode
                              ? "border-[#E8C46A]/80 shadow-[0_0_30px_rgba(232,196,106,0.18)]"
                              : "border-white/10 opacity-90"
                          }`}
                        >
                          <div className="flex items-center justify-between mb-3">
                            <span className="text-xs font-black uppercase tracking-wider text-slate-300">
                              {card.title}
                            </span>
                            {isRewardMode && (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#E8C46A]/20 text-[#E8C46A] text-[10px] font-black uppercase">
                                <Crown className="w-3 h-3" /> Rank xét thưởng
                              </span>
                            )}
                          </div>

                          <div className="flex items-baseline gap-2.5">
                            <span
                              className="text-5xl font-black text-white"
                              style={{ fontFamily: "'Barlow Condensed', sans-serif" }}
                            >
                              <CountUpNumber value={card.end} />
                            </span>
                            <span className="text-xs font-bold text-slate-400">ELO cuối mùa</span>
                          </div>

                          <div className="mt-2.5 flex items-center gap-2.5 flex-wrap">
                            <RankMaterialBadge rank={card.meta.key} size="sm" />
                            <span
                              className={`inline-flex items-center gap-0.5 text-xs font-black ${
                                card.change > 0
                                  ? "text-emerald-400"
                                  : card.change < 0
                                  ? "text-red-400"
                                  : "text-slate-400"
                              }`}
                            >
                              {card.change > 0 ? (
                                <TrendingUp className="w-3.5 h-3.5" />
                              ) : card.change < 0 ? (
                                <TrendingDown className="w-3.5 h-3.5" />
                              ) : null}
                              {card.change > 0 ? `+${card.change}` : card.change} ELO
                            </span>
                          </div>

                          <div className="mt-4 pt-3 border-t border-white/10 flex items-center justify-between text-xs text-slate-400">
                            <span>Đầu mùa: {card.start}</span>
                            <span>
                              {card.pos ? `Hạng #${card.pos}` : `${card.matches} trận (${card.wins}W)`}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* ========== CHAPTER 05: YOUR SIGNATURE MOMENT ========== */}
              {activeChapter === "moment" && (
                <div className="text-center space-y-6">
                  <div className="text-xs font-black uppercase tracking-[0.25em] text-[#E8C46A]">
                    CHƯƠNG 05 · KHOẢNH KHẮC ĐÁNG NHỚ NHẤT
                  </div>

                  <div className="rounded-3xl bg-gradient-to-b from-[#1C1F2B] to-[#12151D] border border-[#E8C46A]/40 p-7 sm:p-8 shadow-[0_0_50px_rgba(232,196,106,0.16)] space-y-4">
                    <div className="w-16 h-16 mx-auto rounded-2xl bg-gradient-to-br from-[#E53935] to-[#E8C46A] flex items-center justify-center shadow-lg">
                      <Trophy className="w-8 h-8 text-white" />
                    </div>

                    <div className="inline-block px-4 py-1 rounded-full bg-[#E8C46A]/15 border border-[#E8C46A]/40 text-[#E8C46A] text-xs font-black uppercase tracking-widest">
                      {recap.signature_moment?.badge || "SMASH HIGHLIGHT"}
                    </div>

                    <div
                      className="text-5xl sm:text-6xl font-black uppercase text-white leading-none"
                      style={{ fontFamily: "'Barlow Condensed', sans-serif" }}
                    >
                      {recap.signature_moment?.value || `${recap.longest_win_streak} TRẬN THẮNG`}
                    </div>

                    <p className="text-sm text-slate-300 max-w-md mx-auto leading-relaxed">
                      {recap.signature_moment?.subtitle ||
                        "Một dấu ấn khó quên trong hành trình thi đấu của bạn cùng SmashTeam."}
                    </p>

                    {awards.length > 0 && (
                      <div className="pt-4 border-t border-white/10 flex flex-wrap justify-center gap-2">
                        {awards.map((aw, i) => (
                          <span
                            key={i}
                            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#E53935]/20 border border-[#E53935]/40 text-xs font-bold text-white"
                          >
                            <Award className="w-3.5 h-3.5 text-[#E8C46A]" />
                            {aw.award_title}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* ========== CHAPTER 06: YOUR FAVORITE TEAMMATE (TOP 1 BIG + TOP 2 & 3 SMALLER UNDERNEATH!) ========== */}
              {activeChapter === "teammates" && top1 && (
                <div className="space-y-5">
                  <div className="text-center space-y-1">
                    <div className="text-xs font-black uppercase tracking-[0.25em] text-[#E53935]">
                      CHƯƠNG 06 · ĐỒNG ĐỘI ĂN Ý NHẤT
                    </div>
                    <h2
                      className="text-4xl sm:text-5xl font-black uppercase text-white"
                      style={{ fontFamily: "'Barlow Condensed', sans-serif" }}
                    >
                      CẶP BÀI TRÙNG CỦA BẠN
                    </h2>
                  </div>

                  {/* TOP #1 TEAMMATE — LỚN & NỔI BẬT NHẤT */}
                  <div className="rounded-3xl bg-gradient-to-br from-[#1D161B] via-[#171B23] to-[#121620] border-2 border-[#E8C46A]/65 p-6 sm:p-7 shadow-[0_0_45px_rgba(229,57,53,0.22)] text-center space-y-4">
                    <div className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-gradient-to-r from-[#E53935] to-[#E8C46A] text-slate-950 text-[11px] font-black uppercase tracking-widest">
                      <Crown className="w-3.5 h-3.5" /> TOP 1 · ĐỒNG ĐỘI CHƠI CÙNG NHIỀU NHẤT
                    </div>

                    {/* Dual Avatars with glowing link */}
                    <div className="flex items-center justify-center gap-3 sm:gap-5 py-1">
                      {/* You */}
                      <div className="flex flex-col items-center">
                        {recap.avatar_url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={recap.avatar_url}
                            alt={recap.full_name}
                            className="w-16 h-16 sm:w-20 sm:h-20 rounded-full object-cover border-2 border-white/40"
                          />
                        ) : (
                          <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-white/10 border-2 border-white/40 flex items-center justify-center font-black text-xl">
                            {getInitials(recap.full_name)}
                          </div>
                        )}
                        <span className="text-[11px] text-slate-400 font-semibold mt-1.5 max-w-[90px] truncate">
                          Bạn
                        </span>
                      </div>

                      <div className="flex flex-col items-center">
                        <div className="w-10 sm:w-14 h-0.5 bg-gradient-to-r from-[#E53935] via-[#E8C46A] to-[#E53935]" />
                        <Users className="w-5 h-5 text-[#E8C46A] my-1" />
                        <div className="w-10 sm:w-14 h-0.5 bg-gradient-to-r from-[#E53935] via-[#E8C46A] to-[#E53935]" />
                      </div>

                      {/* Top #1 Teammate */}
                      <div className="flex flex-col items-center">
                        <div className="p-[3px] rounded-full bg-gradient-to-tr from-[#E53935] to-[#E8C46A] shadow-[0_0_25px_rgba(232,196,106,0.45)]">
                          {top1.avatar_url ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={top1.avatar_url}
                              alt={top1.full_name}
                              className="w-20 h-20 sm:w-24 sm:h-24 rounded-full object-cover bg-[#0B0D12]"
                            />
                          ) : (
                            <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-full bg-[#171B23] flex items-center justify-center font-black text-2xl text-[#E8C46A]">
                              {getInitials(top1.full_name)}
                            </div>
                          )}
                        </div>
                        <span className="text-xs font-black text-[#E8C46A] mt-1.5">TOP #1</span>
                      </div>
                    </div>

                    <div>
                      <h3 className="text-2xl sm:text-3xl font-black text-white leading-tight">
                        {top1.full_name}
                      </h3>
                      <div className="mt-2 flex items-center justify-center gap-4 text-sm">
                        <span className="px-3.5 py-1 rounded-xl bg-[#E53935]/20 border border-[#E53935]/40 text-white font-black">
                          <CountUpNumber value={top1.matches_together} /> trận chơi cùng
                        </span>
                        <span className="px-3.5 py-1 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-bold">
                          {top1.win_rate_together}% thắng ({top1.wins_together}W)
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* TOP #2 & TOP #3 TEAMMATES — NHỎ GỌN Ở DƯỚI KÈM SỐ TRẬN CHƠI CÙNG */}
                  {subTeammates.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-[11px] font-bold uppercase tracking-widest text-slate-400 text-center">
                        Những đồng đội sát cánh tiếp theo
                      </div>
                      <div
                        className={`grid gap-3 ${
                          subTeammates.length === 1 ? "grid-cols-1 max-w-sm mx-auto" : "grid-cols-1 sm:grid-cols-2"
                        }`}
                      >
                        {subTeammates.map((mate, idx) => (
                          <div
                            key={mate.user_id}
                            className="rounded-2xl bg-[#171B23]/90 border border-white/10 px-4 py-3 flex items-center justify-between gap-3"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <span className="w-7 h-7 rounded-lg bg-white/10 text-[#E8C46A] font-black text-xs flex items-center justify-center shrink-0">
                                #{idx + 2}
                              </span>
                              {mate.avatar_url ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  src={mate.avatar_url}
                                  alt={mate.full_name}
                                  className="w-10 h-10 rounded-full object-cover border border-white/20 shrink-0"
                                />
                              ) : (
                                <div className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center text-xs font-bold text-white shrink-0">
                                  {getInitials(mate.full_name)}
                                </div>
                              )}
                              <div className="min-w-0">
                                <div className="text-sm font-bold text-white truncate">{mate.full_name}</div>
                                <div className="text-[11px] text-slate-400">
                                  {mate.win_rate_together}% thắng cùng nhau
                                </div>
                              </div>
                            </div>
                            <div className="text-right shrink-0">
                              <div
                                className="text-xl font-black text-white leading-none"
                                style={{ fontFamily: "'Barlow Condensed', sans-serif" }}
                              >
                                {mate.matches_together}
                              </div>
                              <div className="text-[10px] text-slate-400 font-semibold">trận cùng</div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* ========== CHAPTER 07: KỲ PHÙNG ĐỊCH THỦ CỦA BẠN (TOP 1 LỚN + TOP 2 & 3 NHỎ Ở DƯỚI) ========== */}
              {activeChapter === "rivals" && top1Rival && (
                <div className="space-y-5">
                  <div className="text-center space-y-1">
                    <div className="text-xs font-black uppercase tracking-[0.25em] text-[#FF5252]">
                      CHƯƠNG 07 · KỲ PHÙNG ĐỊCH THỦ
                    </div>
                    <h2
                      className="text-4xl sm:text-5xl font-black uppercase text-white"
                      style={{ fontFamily: "'Barlow Condensed', sans-serif" }}
                    >
                      ĐỐI THỦ DUYÊN NỢ NHẤT
                    </h2>
                  </div>

                  {/* TOP #1 RIVAL — LỚN & NỔI BẬT Ở TRUNG TÂM */}
                  <div className="rounded-3xl bg-gradient-to-br from-[#281216] via-[#171B23] to-[#1A1118] border-2 border-[#E53935]/75 p-6 sm:p-7 shadow-[0_0_50px_rgba(229,57,53,0.28)] text-center space-y-4">
                    <div className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-gradient-to-r from-[#E53935] via-rose-500 to-amber-500 text-white text-[11px] font-black uppercase tracking-widest shadow-md">
                      <Swords className="w-3.5 h-3.5" /> TOP 1 · ĐỐI THỦ CHẠM TRÁN NHIỀU NHẤT
                    </div>

                    {/* Dual Avatars VS Clash */}
                    <div className="flex items-center justify-center gap-3 sm:gap-5 py-1">
                      {/* Bạn */}
                      <div className="flex flex-col items-center">
                        {recap.avatar_url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={recap.avatar_url}
                            alt={recap.full_name}
                            className="w-16 h-16 sm:w-20 sm:h-20 rounded-full object-cover border-2 border-white/40"
                          />
                        ) : (
                          <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-white/10 border-2 border-white/40 flex items-center justify-center font-black text-xl">
                            {getInitials(recap.full_name)}
                          </div>
                        )}
                        <span className="text-[11px] text-slate-400 font-semibold mt-1.5 max-w-[90px] truncate">
                          Bạn
                        </span>
                      </div>

                      {/* VS Emblem */}
                      <div className="flex flex-col items-center px-1">
                        <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-[#E53935] to-amber-600 border border-amber-300/60 flex flex-col items-center justify-center shadow-[0_0_20px_rgba(229,57,53,0.55)]">
                          <Swords className="w-4 h-4 text-white" />
                          <span className="text-[10px] font-black tracking-wider text-amber-200 leading-none mt-0.5">
                            VS
                          </span>
                        </div>
                      </div>

                      {/* Top #1 Rival */}
                      <div className="flex flex-col items-center">
                        <div className="p-[3px] rounded-full bg-gradient-to-tr from-[#E53935] via-rose-500 to-[#E8C46A] shadow-[0_0_28px_rgba(229,57,53,0.55)]">
                          {top1Rival.avatar_url ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={top1Rival.avatar_url}
                              alt={top1Rival.full_name}
                              className="w-20 h-20 sm:w-24 sm:h-24 rounded-full object-cover bg-[#0B0D12]"
                            />
                          ) : (
                            <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-full bg-[#171B23] flex items-center justify-center font-black text-2xl text-[#FF7A7A]">
                              {getInitials(top1Rival.full_name)}
                            </div>
                          )}
                        </div>
                        <span className="text-xs font-black text-[#FF7A7A] mt-1.5">ĐỐI THỦ #1</span>
                      </div>
                    </div>

                    <div>
                      <h3 className="text-2xl sm:text-3xl font-black text-white leading-tight">
                        {top1Rival.full_name}
                      </h3>
                      <div className="mt-2.5 flex flex-wrap items-center justify-center gap-3 text-sm">
                        <span className="px-3.5 py-1 rounded-xl bg-[#E53935]/25 border border-[#E53935]/50 text-white font-black">
                          <CountUpNumber value={top1Rival.matches_against} /> trận đối đầu
                        </span>
                        <span className="px-3.5 py-1 rounded-xl bg-amber-500/15 border border-amber-400/35 text-amber-200 font-bold">
                          Thắng {top1Rival.wins_against} - Thua {top1Rival.losses_against} ({top1Rival.win_rate_against}%)
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* TOP #2 & TOP #3 RIVALS — NHỎ GỌN Ở DƯỚI KÈM SỐ TRẬN ĐỐI ĐẦU */}
                  {subRivals.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-[11px] font-bold uppercase tracking-widest text-slate-400 text-center">
                        Những đối thủ duyên nợ tiếp theo
                      </div>
                      <div
                        className={`grid gap-3 ${
                          subRivals.length === 1 ? "grid-cols-1 max-w-sm mx-auto" : "grid-cols-1 sm:grid-cols-2"
                        }`}
                      >
                        {subRivals.map((rv, idx) => (
                          <div
                            key={rv.user_id}
                            className="rounded-2xl bg-[#171B23]/90 border border-rose-500/20 px-4 py-3 flex items-center justify-between gap-3"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <span className="w-7 h-7 rounded-lg bg-[#E53935]/20 text-[#FF7A7A] font-black text-xs flex items-center justify-center shrink-0">
                                #{idx + 2}
                              </span>
                              {rv.avatar_url ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  src={rv.avatar_url}
                                  alt={rv.full_name}
                                  className="w-10 h-10 rounded-full object-cover border border-white/20 shrink-0"
                                />
                              ) : (
                                <div className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center text-xs font-bold text-white shrink-0">
                                  {getInitials(rv.full_name)}
                                </div>
                              )}
                              <div className="min-w-0">
                                <div className="text-sm font-bold text-white truncate">{rv.full_name}</div>
                                <div className="text-[11px] text-slate-400">
                                  Thắng {rv.wins_against} - Thua {rv.losses_against} ({rv.win_rate_against}%)
                                </div>
                              </div>
                            </div>
                            <div className="text-right shrink-0">
                              <div
                                className="text-xl font-black text-[#FF7A7A] leading-none"
                                style={{ fontFamily: "'Barlow Condensed', sans-serif" }}
                              >
                                {rv.matches_against}
                              </div>
                              <div className="text-[10px] text-slate-400 font-semibold">trận gặp</div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* ========== CHAPTER 08: YOUR REWARDS & MISSIONS ========== */}
              {activeChapter === "rewards" && (
                <div className="space-y-5">
                  <div className="text-center space-y-1.5">
                    <div className="text-xs font-black uppercase tracking-[0.25em] text-[#E53935]">
                      CHƯƠNG 08 · PHẦN THƯỞNG &amp; NHIỆM VỤ
                    </div>
                    <h2
                      className="text-4xl sm:text-5xl font-black uppercase text-white"
                      style={{ fontFamily: "'Barlow Condensed', sans-serif" }}
                    >
                      THÀNH QUẢ MÙA GIẢI
                    </h2>
                  </div>

                  {/* Higher-Rank Reward Tier Box */}
                  <div className="rounded-3xl bg-[#171B23] border border-white/10 p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/10">
                      <div className="flex items-center gap-3">
                        <Gift className="w-6 h-6 text-[#E8C46A] shrink-0" />
                        <div>
                          <div className="text-xs text-slate-400 mb-1.5">
                            Xét theo hạng cao hơn ({recap.reward_mode === "singles" ? "Nội dung Đơn" : "Nội dung Đôi"})
                          </div>
                          <RankMaterialBadge
                            rank={higherMeta.key}
                            elo={recap.reward_elo}
                            showElo
                            size="md"
                          />
                        </div>
                      </div>
                      <div className="text-right text-xs">
                        <div className="text-slate-400">Nhiệm vụ hoàn thành</div>
                        <div className="font-black text-white text-base">{recap.missions_completed} nhiệm vụ</div>
                      </div>
                    </div>

                    {/* Eligibility Status */}
                    {recap.reward_eligible ? (
                      <div className="space-y-3">
                        <div className="flex items-center gap-2 text-emerald-400 text-xs sm:text-sm font-bold">
                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                          Chúc mừng! Bạn đã đạt đủ điều kiện ({recap.valid_attendance_sessions}/{minAtt} buổi &amp;{" "}
                          {recap.total_matches}/{minMat} trận).
                        </div>

                        {rewards.length === 0 ? (
                          <div className="text-xs text-slate-400 bg-[#0B0D12] rounded-xl p-3">
                            Phần thưởng cho bậc {higherMeta.label} sẽ được Ban Quản Trị công bố và trao tại sân CLB.
                          </div>
                        ) : (
                          <div className="space-y-2.5">
                            {rewards.map((rw) => (
                              <div
                                key={rw.id}
                                className="rounded-2xl bg-[#0B0D12] border border-white/10 p-3.5 flex items-center justify-between gap-3"
                              >
                                <div className="flex items-center gap-3 min-w-0">
                                  {rw.reward_image && (
                                    // eslint-disable-next-line @next/next/no-img-element
                                    <img
                                      src={rw.reward_image}
                                      alt={rw.reward_name}
                                      className="w-11 h-11 rounded-xl object-cover border border-white/15 shrink-0"
                                    />
                                  )}
                                  <div className="min-w-0">
                                    <div className="font-bold text-white text-sm truncate">{rw.reward_name}</div>
                                    {rw.reward_description && (
                                      <div className="text-[11px] text-slate-400 truncate">{rw.reward_description}</div>
                                    )}
                                  </div>
                                </div>
                                {rw.claim_status === "DELIVERED" ? (
                                  <span className="px-3 py-1 rounded-xl bg-emerald-500/20 text-emerald-300 text-xs font-bold shrink-0">
                                    Đã nhận / Đã trao
                                  </span>
                                ) : rw.claim_status === "CLAIMED" ? (
                                  <Link
                                    href="/profile"
                                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-sky-500/20 border border-sky-400/40 text-sky-200 text-xs font-bold shrink-0 hover:bg-sky-500/30"
                                  >
                                    <QrCode className="w-3.5 h-3.5" />
                                    {rw.coupon_code ? `Kho đồ (${rw.coupon_code})` : "Xem QR trong Kho đồ"}
                                  </Link>
                                ) : isOwner && (season.status === "CLOSING" || season.status === "CLOSED") ? (
                                  <button
                                    onClick={() => handleClaimReward(rw.id)}
                                    disabled={claimingId === rw.id}
                                    className="px-4 py-2 rounded-xl bg-gradient-to-r from-[#E8C46A] to-amber-500 text-slate-950 font-black text-xs uppercase shrink-0 cursor-pointer disabled:opacity-50"
                                  >
                                    {claimingId === rw.id ? "Đang nhận..." : "Nhận vào Kho đồ"}
                                  </button>
                                ) : (
                                  <span className="text-xs text-slate-400 shrink-0">Đủ điều kiện</span>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="rounded-2xl bg-[#0B0D12] border border-amber-500/30 p-4 space-y-2.5">
                        <div className="flex items-center gap-2 text-amber-300 text-xs font-bold">
                          <Lock className="w-4 h-4 shrink-0" />
                          Chưa đạt mốc nhận thưởng cuối mùa — hẹn bứt phá mùa tới nhé!
                        </div>
                        <div className="grid grid-cols-2 gap-3 text-xs">
                          <div className="bg-white/5 rounded-xl p-2.5">
                            <div className="text-slate-400">Điểm danh hợp lệ</div>
                            <div className="text-white font-black mt-0.5">
                              {recap.valid_attendance_sessions} / {minAtt} buổi
                            </div>
                          </div>
                          <div className="bg-white/5 rounded-xl p-2.5">
                            <div className="text-slate-400">Tổng số trận</div>
                            <div className="text-white font-black mt-0.5">
                              {recap.total_matches} / {minMat} trận
                            </div>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* ========== CHAPTER 09: YOUR SEASON IDENTITY ========== */}
              {activeChapter === "identity" && (
                <div className="text-center space-y-6">
                  <div className="text-xs font-black uppercase tracking-[0.25em] text-[#E8C46A]">
                    CHƯƠNG 09 · BẢN SẮC MÙA GIẢI CỦA BẠN
                  </div>

                  <div
                    className="relative rounded-[28px] p-7 sm:p-9 border-2 overflow-hidden shadow-2xl"
                    style={{
                      background:
                        "radial-gradient(circle at 50% 0%, rgba(229,57,53,0.28) 0%, #141821 55%, #0D1017 100%)",
                      borderColor: `${higherMeta.color}88`,
                      boxShadow: `0 0 60px ${higherMeta.bgGlow}`,
                    }}
                  >
                    <div className="mb-3 flex justify-center">
                      <RankMaterialBadge
                        rank={higherMeta.key}
                        elo={recap.reward_elo}
                        showElo
                        size="md"
                      />
                    </div>

                    <div className="text-xs font-bold uppercase tracking-[0.25em] text-slate-400">
                      DANH HIỆU ĐỘC QUYỀN {season.name}
                    </div>

                    <h2
                      className="text-5xl sm:text-6xl font-black uppercase tracking-wide text-white mt-2 leading-none"
                      style={{ fontFamily: "'Barlow Condensed', sans-serif" }}
                    >
                      {recap.season_identity?.title || "SMASH COMPETITOR"}
                    </h2>

                    {recap.season_identity?.subtitle && (
                      <div className="text-lg font-extrabold text-[#E8C46A] mt-2">
                        {recap.season_identity.subtitle}
                      </div>
                    )}

                    <p className="text-sm text-slate-300 max-w-md mx-auto mt-3 leading-relaxed">
                      {recap.season_identity?.description}
                    </p>

                    {(recap.season_identity as any)?.stat_value && (
                      <div className="mt-5 inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white/10 border border-white/15 text-xs font-bold">
                        <span className="text-slate-400">{(recap.season_identity as any).stat_label}:</span>
                        <span className="text-white font-black">{(recap.season_identity as any).stat_value}</span>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* ========== CHAPTER 10: FINAL SHARE CARD (9:16 EXPORTABLE POSTER) ========== */}
              {activeChapter === "share" && (
                <div className="flex flex-col md:flex-row items-center justify-center gap-6 py-2">
                  {/* Exportable 9:16 Poster */}
                  <div className="shrink-0 transform scale-[0.86] sm:scale-95 origin-center">
                    <FinalSharePoster ref={posterRef} season={season} recap={recap} />
                  </div>

                  {/* Actions Panel */}
                  <div className="w-full max-w-xs space-y-3 text-center md:text-left">
                    <div className="text-xs font-black uppercase tracking-[0.22em] text-[#E8C46A]">
                      LƯU GIỮ KHOẢNH KHẮC
                    </div>
                    <h3
                      className="text-3xl font-black uppercase text-white leading-tight"
                      style={{ fontFamily: "'Barlow Condensed', sans-serif" }}
                    >
                      CHIA SẺ HÀNH TRÌNH CỦA BẠN
                    </h3>
                    <p className="text-xs text-slate-400 leading-relaxed">
                      Tải poster tỉ lệ 9:16 sắc nét để đăng Story Facebook, Instagram hoặc gửi vào nhóm SmashTeam!
                    </p>

                    <div className="space-y-2.5 pt-1">
                      <button
                        onClick={handleDownloadPoster}
                        disabled={exporting}
                        className="w-full py-3.5 px-4 rounded-2xl bg-gradient-to-r from-[#E53935] to-[#C62828] hover:from-[#F44336] hover:to-[#D32F2F] text-white font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 shadow-lg cursor-pointer disabled:opacity-50"
                      >
                        {exporting ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Download className="w-4 h-4" />
                        )}
                        {exporting ? "Đang xuất ảnh PNG..." : "Tải ảnh Recap (9:16)"}
                      </button>

                      <button
                        onClick={handleShare}
                        className="w-full py-3 px-4 rounded-2xl bg-white/10 hover:bg-white/15 text-white font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <Share2 className="w-4 h-4" />
                        Chia sẻ đường dẫn
                      </button>

                      {isOwner && (
                        <button
                          onClick={handleTogglePrivacy}
                          disabled={privacyLoading}
                          className={`w-full py-3 px-4 rounded-2xl border font-bold text-xs flex items-center justify-center gap-2 cursor-pointer transition-all ${
                            recap.is_public
                              ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-300"
                              : "bg-white/5 border-white/15 text-slate-300 hover:bg-white/10"
                          }`}
                        >
                          {recap.is_public ? (
                            <>
                              <Globe className="w-4 h-4" /> Đang hiển thị trên Recap Gallery
                            </>
                          ) : (
                            <>
                              <EyeOff className="w-4 h-4" /> Bật chia sẻ lên Recap Gallery
                            </>
                          )}
                        </button>
                      )}

                      <div className="grid grid-cols-2 gap-2 pt-1">
                        <button
                          onClick={() => jumpTo(0)}
                          className="py-2.5 px-3 rounded-xl bg-white/5 hover:bg-white/10 text-slate-300 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" /> Xem lại
                        </button>
                        <Link
                          href="/?tab=seasons"
                          className="py-2.5 px-3 rounded-xl bg-white/5 hover:bg-white/10 text-slate-300 text-xs font-bold flex items-center justify-center gap-1.5"
                        >
                          Về Mùa giải
                        </Link>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </main>

      {/* ================= BOTTOM NAVIGATION BAR ================= */}
      <footer className="relative z-20 w-full max-w-3xl mx-auto px-4 pb-5 pt-2 shrink-0 flex items-center justify-between">
        <button
          onClick={goPrev}
          disabled={isFirst}
          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 disabled:opacity-25 text-xs sm:text-sm font-bold text-white transition-all cursor-pointer disabled:cursor-not-allowed"
        >
          <ChevronLeft className="w-4 h-4" />
          Trước
        </button>

        <span className="text-[11px] text-slate-500 hidden sm:inline">
          Dùng phím ← / → hoặc vuốt ngang để chuyển trang
        </span>

        <button
          onClick={goNext}
          disabled={isLast}
          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#E53935] hover:bg-[#F44336] disabled:opacity-25 text-xs sm:text-sm font-bold text-white transition-all cursor-pointer disabled:cursor-not-allowed"
        >
          Tiếp
          <ChevronRight className="w-4 h-4" />
        </button>
      </footer>
    </div>
  );
}
