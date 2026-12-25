"use client";

import React, { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import {
  Flame,
  X,
  Calendar,
  MapPin,
  Check,
  Loader2,
  Swords,
  Eye,
} from "lucide-react";
import { useNotifications } from "./NotificationContext";
import {
  getMemberInitials,
  formatSessionDateTimeShort,
} from "@/app/components/invitations/invitationTypes";

// Các hạt tàn lửa bay lên tạo khí thế bùng cháy rực lửa
const FIRE_EMBERS = [
  { left: "10%", size: 7, duration: 2.4, delay: 0.1 },
  { left: "22%", size: 5, duration: 2.9, delay: 0.5 },
  { left: "35%", size: 8, duration: 2.2, delay: 0.2 },
  { left: "48%", size: 6, duration: 2.7, delay: 0.7 },
  { left: "62%", size: 9, duration: 2.3, delay: 0.3 },
  { left: "76%", size: 6, duration: 2.8, delay: 0.6 },
  { left: "88%", size: 7, duration: 2.5, delay: 0.15 },
];

export default function InvitationBlazePopupModal() {
  const router = useRouter();
  const {
    activeInvitationPopup,
    isInvitationPopupOpen,
    closeInvitationPopupTemporarily,
    confirmInvitationPopupViewed,
    respondToInvitation,
  } = useNotifications();

  const [submittingAction, setSubmittingAction] = useState<
    "ACCEPT" | "DECLINE" | "VIEWED" | null
  >(null);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);

  useEffect(() => {
    setFeedbackError(null);
  }, [activeInvitationPopup?.id]);

  // Lắng nghe phím Escape để đóng tạm thời giống popup hệ thống
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isInvitationPopupOpen && !submittingAction) {
        closeInvitationPopupTemporarily();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isInvitationPopupOpen, submittingAction, closeInvitationPopupTemporarily]);

  if (!isInvitationPopupOpen || !activeInvitationPopup) {
    return null;
  }

  const inv = activeInvitationPopup;
  const hasMessage = Boolean(inv.message && inv.message.trim().length > 0);

  const navigateToSessionRegistration = (sessionId: string, invitationId?: string) => {
    if (typeof window !== "undefined" && invitationId) {
      try {
        sessionStorage.setItem(`smashteam_accepted_invite_${sessionId}`, invitationId);
      } catch {}
    }
    if (typeof window !== "undefined" && window.location.pathname === "/") {
      window.dispatchEvent(
        new CustomEvent("smashteam:open-session", {
          detail: { sessionId },
        })
      );
    } else {
      router.push(`/?tab=schedule&session=${sessionId}`);
    }
  };

  const handleOpenSessionPage = async () => {
    const sid = inv.session_id;
    await confirmInvitationPopupViewed(inv.id);
    navigateToSessionRegistration(sid, inv.id);
  };

  const executeAction = async (action: "ACCEPT" | "DECLINE") => {
    if (submittingAction) return;
    setSubmittingAction(action);
    setFeedbackError(null);
    try {
      const res = await respondToInvitation(inv.id, action);
      if (!res.ok) {
        setFeedbackError(res.message);
        return;
      }
      await confirmInvitationPopupViewed(inv.id, true);
      if (action === "ACCEPT") {
        navigateToSessionRegistration(inv.session_id, inv.id);
      }
    } finally {
      setSubmittingAction(null);
    }
  };

  const handleMarkViewedAndClose = async () => {
    if (submittingAction) return;
    setSubmittingAction("VIEWED");
    try {
      await confirmInvitationPopupViewed(inv.id);
    } finally {
      setSubmittingAction(null);
    }
  };

  return (
    <AnimatePresence>
      <motion.div
        key={inv.id}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-[105] flex items-center justify-center p-4 sm:p-6 bg-black/75 backdrop-blur-md"
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.86, y: 24 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.9, y: 16 }}
          transition={{ type: "spring", stiffness: 330, damping: 23 }}
          role="dialog"
          aria-modal="true"
          className="relative w-full max-w-lg rounded-[30px] bg-gradient-to-b from-[#330A02] via-[#1E070D] to-[#0E0518] border-2 border-orange-500/85 text-white overflow-hidden shadow-[0_0_80px_rgba(249,115,22,0.68),0_0_150px_rgba(220,38,38,0.4)] flex flex-col max-h-[92vh]"
        >
          {/* ================= HIỆU ỨNG BÙNG LỬA RỰC CHÁY BACKGROUND ================= */}
          {/* Quầng lửa đỉnh & đáy rực sáng */}
          <motion.div
            animate={{
              scale: [1, 1.14, 0.96, 1.08, 1],
              opacity: [0.55, 0.82, 0.6, 0.8, 0.55],
            }}
            transition={{ duration: 2.6, repeat: Infinity, ease: "easeInOut" }}
            className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-[420px] h-64 rounded-full blur-3xl"
            style={{
              background:
                "radial-gradient(circle, rgba(251,191,36,0.75) 0%, rgba(249,115,22,0.58) 42%, rgba(220,38,38,0.28) 70%, transparent 100%)",
            }}
          />
          <motion.div
            animate={{
              scale: [1, 1.12, 1],
              opacity: [0.35, 0.62, 0.35],
            }}
            transition={{ duration: 2.1, repeat: Infinity, ease: "easeInOut" }}
            className="pointer-events-none absolute -bottom-20 left-1/2 -translate-x-1/2 w-[440px] h-52 rounded-full blur-3xl"
            style={{
              background:
                "radial-gradient(circle, rgba(249,115,22,0.65) 0%, rgba(220,38,38,0.45) 55%, transparent 100%)",
            }}
          />

          {/* Các hạt tàn lửa bay lên liên tục */}
          <div className="pointer-events-none absolute inset-0 overflow-hidden">
            {FIRE_EMBERS.map((ember, idx) => (
              <motion.span
                key={idx}
                initial={{ y: 340, opacity: 0, scale: 0.6 }}
                animate={{
                  y: [-10, -280],
                  opacity: [0, 0.95, 0.7, 0],
                  scale: [0.7, 1.25, 0.5],
                  x: [0, idx % 2 === 0 ? 14 : -14, 0],
                }}
                transition={{
                  duration: ember.duration,
                  repeat: Infinity,
                  delay: ember.delay,
                  ease: "easeOut",
                }}
                style={{
                  left: ember.left,
                  bottom: "8px",
                  width: `${ember.size}px`,
                  height: `${ember.size}px`,
                }}
                className="absolute rounded-full bg-gradient-to-t from-orange-500 via-amber-300 to-yellow-100 shadow-[0_0_12px_#fb923c]"
              />
            ))}
          </div>

          {/* Nút đóng tạm thời góc phải */}
          <button
            type="button"
            onClick={closeInvitationPopupTemporarily}
            aria-label="Đóng tạm thời"
            className="absolute top-4 right-4 z-20 p-2 rounded-full bg-black/35 hover:bg-white/15 border border-orange-300/25 text-orange-100 transition-colors cursor-pointer"
          >
            <X className="w-4.5 h-4.5" />
          </button>

          {/* ================= NỘI DUNG CHÍNH KHÍ THẾ HỪNG HỰC ================= */}
          <div className="relative z-10 px-6 pt-6 pb-5 overflow-y-auto space-y-4 text-center">
            {/* Huy hiệu lửa & Độ ưu tiên 1 */}
            <div className="flex items-center justify-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full text-[11px] font-black uppercase tracking-wider bg-gradient-to-r from-amber-500 via-orange-600 to-red-600 text-white shadow-[0_0_20px_rgba(249,115,22,0.65)] border border-amber-300/60">
                <Flame className="w-3.5 h-3.5 fill-yellow-200 text-yellow-200 animate-bounce" />
                LỜI TRIỆU HỒI RA SÂN
              </span>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-black uppercase bg-amber-400/20 text-amber-200 border border-amber-300/45">
                🔥 Ưu tiên #1
              </span>
            </div>

            {/* Vòng lửa bao quanh Avatar người rủ */}
            <div className="pt-1 flex flex-col items-center">
              <div className="relative">
                <motion.div
                  animate={{ rotate: [0, 360] }}
                  transition={{ duration: 8, repeat: Infinity, ease: "linear" }}
                  className="absolute -inset-1.5 rounded-full bg-gradient-to-tr from-yellow-300 via-orange-500 to-red-600 blur-[3px] opacity-90"
                />
                <div className="relative p-1 rounded-full bg-gradient-to-b from-yellow-300 via-orange-500 to-red-600 shadow-[0_0_30px_rgba(249,115,22,0.75)]">
                  {inv.inviter.avatar_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={inv.inviter.avatar_url}
                      alt={inv.inviter.full_name}
                      className="w-20 h-20 sm:w-22 sm:h-22 rounded-full object-cover border-3 border-[#1E070D]"
                    />
                  ) : (
                    <div className="w-20 h-20 sm:w-22 sm:h-22 rounded-full bg-gradient-to-br from-orange-600 to-red-900 border-3 border-[#1E070D] flex items-center justify-center text-2xl font-black text-white">
                      {getMemberInitials(inv.inviter.full_name)}
                    </div>
                  )}
                </div>
                <span className="absolute -bottom-1.5 -right-1 w-8 h-8 rounded-full bg-gradient-to-br from-yellow-300 via-orange-500 to-red-600 border-2 border-[#1E070D] flex items-center justify-center shadow-lg">
                  <Flame className="w-4.5 h-4.5 fill-white text-white" />
                </span>
              </div>

              <div className="mt-4 w-full px-2 flex flex-col items-center">
                <h2
                  className="text-2xl sm:text-[30px] font-black uppercase tracking-wide leading-tight text-transparent bg-clip-text bg-gradient-to-r from-yellow-200 via-amber-300 to-orange-400 drop-shadow-[0_2px_12px_rgba(249,115,22,0.55)] text-balance"
                  style={{ fontFamily: "'Barlow Condensed', sans-serif" }}
                >
                  {inv.inviter.full_name}
                </h2>
                <p className="mt-1 text-base sm:text-lg font-extrabold text-amber-100/95 tracking-normal whitespace-nowrap">
                  đang rủ bạn chiến cầu!
                </p>
              </div>
              <p className="text-xs text-orange-100/80 font-medium mt-1.5">
                Sân đang nóng rực — đồng đội đang chờ bạn nhập cuộc!
              </p>
            </div>

            {/* Lời nhắn cá nhân: CHỈ HIỂN THỊ KHI NGƯỜI GỬI CÓ NHẬP LỜI NHẮN */}
            {hasMessage && (
              <div className="rounded-2xl bg-gradient-to-r from-orange-500/20 via-amber-500/15 to-red-500/20 border border-amber-300/40 px-4 py-3 text-sm font-bold text-amber-100 italic shadow-inner">
                &ldquo;{inv.message}&rdquo;
              </div>
            )}

            {/* Khung thông tin buổi đánh */}
            <div className="rounded-2xl bg-black/40 border border-orange-400/35 p-4 text-left space-y-2 backdrop-blur-xs">
              <div className="flex items-center gap-2">
                <Swords className="w-4.5 h-4.5 text-amber-400 shrink-0" />
                <span className="font-black text-base text-white leading-snug">
                  {inv.session.title}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-orange-100/90 pt-1">
                <div className="flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-orange-400 shrink-0" />
                  <span className="font-semibold">
                    {formatSessionDateTimeShort(inv.session.session_start)}
                  </span>
                </div>
                {inv.session.location && (
                  <div className="flex items-center gap-1.5 min-w-0">
                    <MapPin className="w-3.5 h-3.5 text-orange-400 shrink-0" />
                    <span className="font-semibold truncate">{inv.session.location}</span>
                  </div>
                )}
              </div>
            </div>

            {feedbackError && (
              <div className="rounded-xl bg-rose-950/90 border border-rose-500/60 px-3.5 py-2 text-xs font-bold text-rose-200">
                {feedbackError}
              </div>
            )}
          </div>

          {/* ================= FOOTER HÀNH ĐỘNG RỰC LỬA ================= */}
          <div className="relative z-10 p-4 sm:px-6 sm:py-4 border-t border-orange-500/30 bg-black/50 space-y-2.5">
            <button
              type="button"
              disabled={Boolean(submittingAction)}
              onClick={() => executeAction("ACCEPT")}
              className="w-full py-3.5 px-5 rounded-2xl bg-gradient-to-r from-amber-400 via-orange-500 to-red-600 hover:from-amber-300 hover:via-orange-400 hover:to-red-500 disabled:opacity-45 text-slate-950 font-black text-sm uppercase tracking-wider shadow-[0_0_30px_rgba(249,115,22,0.65)] transition-all flex items-center justify-center gap-2 cursor-pointer active:scale-[0.98]"
            >
              {submittingAction === "ACCEPT" ? (
                <>
                  <Loader2 className="w-4.5 h-4.5 animate-spin" />
                  <span>Đang mở màn hình đăng ký...</span>
                </>
              ) : (
                <>
                  <Flame className="w-4.5 h-4.5 fill-slate-950" />
                  <span>CHỐT KÈO — ĐẾN ĐĂNG KÝ NGAY!</span>
                </>
              )}
            </button>

            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                disabled={Boolean(submittingAction)}
                onClick={handleOpenSessionPage}
                className="py-2 px-2.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-orange-100 text-xs font-bold inline-flex items-center justify-center gap-1 cursor-pointer transition-colors"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>Chi tiết</span>
              </button>

              <button
                type="button"
                disabled={Boolean(submittingAction)}
                onClick={handleMarkViewedAndClose}
                className="py-2 px-2.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-orange-100 text-xs font-bold inline-flex items-center justify-center gap-1 cursor-pointer transition-colors"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Để sau</span>
              </button>

              <button
                type="button"
                disabled={Boolean(submittingAction)}
                onClick={() => executeAction("DECLINE")}
                className="py-2 px-2.5 rounded-xl bg-rose-950/60 hover:bg-rose-900/70 border border-rose-500/30 text-rose-200 text-xs font-bold inline-flex items-center justify-center gap-1 cursor-pointer transition-colors"
              >
                <X className="w-3.5 h-3.5" />
                <span>Bỏ qua</span>
              </button>
            </div>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}
