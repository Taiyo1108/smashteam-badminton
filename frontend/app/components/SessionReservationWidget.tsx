"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Calendar, Clock, MapPin, Users, Check, X, AlertCircle,
  Loader2, QrCode, ArrowRight, ShieldCheck, Hourglass, CheckCircle2,
  AlertTriangle, Send, LogOut, Mail, UserPlus, Sparkles
} from "lucide-react";
import { API_URL } from "@/app/config";
import { formatVietnamDate } from "@/app/utils/date";
import { getAuthToken } from "@/app/utils/auth";
import InviteFriendsModal from "@/app/components/invitations/InviteFriendsModal";
import SentInvitationsPanel from "@/app/components/invitations/SentInvitationsPanel";

interface SessionReservationWidgetProps {
  session: {
    id: string;
    title: string;
    location: string;
    date_time: string;
    session_start?: string;
    session_end?: string;
    capacity?: number;
    reservation_deadline?: string;
    checkin_open_at?: string;
    checkin_close_at?: string;
    checkout_open_at?: string;
    checkout_close_at?: string;
    available_slots?: number;
    raw_available_slots?: number;
    waitlist_count?: number;
    offered_count?: number;
    active_reservations_count?: number;
    is_full?: boolean;
    // user specific
    user_attendance?: {
      status?: string;
      cancellation_request_pending?: boolean;
      cancellation_request_reason?: string;
      checked_in_at?: string;
      checked_out_at?: string;
      checkout_status?: string;
      duration_minutes?: number;
    } | null;
    user_waitlist?: {
      id?: string;
      position?: number;
      status?: string;
      offer_expires_at?: string;
    } | null;
    // Flat fields from /api/profile/me
    rsvp_status?: string;
    cancellation_request_pending?: boolean;
    cancellation_request_reason?: string;
    checked_in_at?: string;
    checked_out_at?: string;
    checkout_status?: string;
    duration_minutes?: number;
    waitlist_id?: string;
    waitlist_position?: number;
    waitlist_status?: string;
    waitlist_offer_expires_at?: string;
  };
  isLoggedIn: boolean;
  onActionSuccess?: () => void;
  compact?: boolean;
}

export default function SessionReservationWidget({
  session,
  isLoggedIn,
  onActionSuccess,
  compact = false
}: SessionReservationWidgetProps) {
  const router = useRouter();
  const [loadingAction, setLoadingAction] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<{ text: string; type: "success" | "error" | "info" } | null>(null);
  
  // Late Cancel Modal
  const [isLateCancelModalOpen, setIsLateCancelModalOpen] = useState(false);
  const [lateCancelReason, setLateCancelReason] = useState("");
  const [isSubmittingLateCancel, setIsSubmittingLateCancel] = useState(false);

  // Early Checkout Modal (Rời buổi tập sớm)
  const [isEarlyCheckoutModalOpen, setIsEarlyCheckoutModalOpen] = useState(false);
  const [isSubmittingEarlyCheckout, setIsSubmittingEarlyCheckout] = useState(false);

  // Guest Commitment & Penalty Warning Modal
  const [currentUserRole, setCurrentUserRole] = useState<string>("");
  const [isGuestCommitmentModalOpen, setIsGuestCommitmentModalOpen] = useState(false);
  const [hasAgreedGuestRule, setHasAgreedGuestRule] = useState(false);
  const [pendingAction, setPendingAction] = useState<"reserve" | "claim_offer" | null>(null);

  // Waitlist Email Modal (Nhắc nhở cập nhật email nếu tài khoản chưa có email)
  const [isWaitlistEmailModalOpen, setIsWaitlistEmailModalOpen] = useState(false);
  const [waitlistEmailInput, setWaitlistEmailInput] = useState("");

  // Rủ đồng đội (Invite Friends) states
  const [isInviteModalOpen, setIsInviteModalOpen] = useState(false);
  const [autoOpenedInvite, setAutoOpenedInvite] = useState(false);
  const [inviteRefreshTick, setInviteRefreshTick] = useState(0);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const role = localStorage.getItem("user_role");
      if (role) {
        setCurrentUserRole(role);
      } else {
        try {
          const userStr = localStorage.getItem("user");
          if (userStr) {
            const u = JSON.parse(userStr);
            if (u.role) setCurrentUserRole(u.role);
          }
        } catch {}
      }
    }
  }, []);

  // Waitlist offer countdown timer
  const [offerTimeRemaining, setOfferTimeRemaining] = useState<string | null>(null);

  const showToast = (text: string, type: "success" | "error" | "info" = "success") => {
    setToastMessage({ text, type });
    setTimeout(() => setToastMessage(null), 4000);
  };

  // Resolve attendance and waitlist status from props (compatible with both shapes)
  const attStatus = session.user_attendance?.status || session.rsvp_status || null;
  const isLateCancelPending = !!(session.user_attendance?.cancellation_request_pending ?? session.cancellation_request_pending);
  const lateCancelReasonText = session.user_attendance?.cancellation_request_reason || session.cancellation_request_reason || "";
  const checkedInAt = session.user_attendance?.checked_in_at || session.checked_in_at || null;
  const checkedOutAt = session.user_attendance?.checked_out_at || session.checked_out_at || null;
  const checkoutStatus = session.user_attendance?.checkout_status || session.checkout_status || null;
  const durationMinutes = session.user_attendance?.duration_minutes ?? session.duration_minutes ?? null;

  const wlStatus = session.user_waitlist?.status || session.waitlist_status || null;
  const wlPosition = session.user_waitlist?.position ?? session.waitlist_position ?? null;
  const wlOfferExpiresAt = session.user_waitlist?.offer_expires_at || session.waitlist_offer_expires_at || null;

  const capacity = session.capacity || 40;
  const activeCount = session.active_reservations_count ?? 0;
  const rawAvailable = typeof session.raw_available_slots === "number" ? session.raw_available_slots : Math.max(0, capacity - activeCount);
  const availableSlots = typeof session.available_slots === "number" ? session.available_slots : Math.max(0, capacity - activeCount);
  const isSessionFull = session.is_full ?? (availableSlots <= 0);

  // Check deadline
  const now = new Date();
  const deadline = session.reservation_deadline ? new Date(session.reservation_deadline) : null;
  const isDeadlinePassed = deadline ? now > deadline : false;

  // Check checkin window
  const checkinOpen = session.checkin_open_at ? new Date(session.checkin_open_at) : null;
  const checkinClose = session.checkin_close_at ? new Date(session.checkin_close_at) : null;
  const isCheckinOpen = (checkinOpen && checkinClose)
    ? (now >= checkinOpen && now <= checkinClose)
    : true; // Default fallback to open if not configured

  // Timer for OFFERED countdown
  useEffect(() => {
    if (wlStatus !== "OFFERED" || !wlOfferExpiresAt) {
      setOfferTimeRemaining(null);
      return;
    }

    const updateTimer = () => {
      const exp = new Date(wlOfferExpiresAt).getTime();
      const curr = Date.now();
      const diff = exp - curr;

      if (diff <= 0) {
        setOfferTimeRemaining("Đã hết hạn");
        if (onActionSuccess) onActionSuccess();
      } else {
        const m = Math.floor(diff / 60000);
        const s = Math.floor((diff % 60000) / 1000);
        setOfferTimeRemaining(`${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`);
      }
    };

    updateTimer();
    const interval = setInterval(updateTimer, 1000);
    return () => clearInterval(interval);
  }, [wlStatus, wlOfferExpiresAt]);

  // Handler: Reserve
  const handleReserve = async () => {
    if (!isLoggedIn) {
      router.push(`/login?redirect=${encodeURIComponent(window.location.pathname)}`);
      return;
    }

    // Nếu là thành viên vãng lai -> Bắt buộc mở modal cảnh báo quy định & cam kết tham gia
    if (currentUserRole === "guest") {
      setPendingAction("reserve");
      setHasAgreedGuestRule(false);
      setIsGuestCommitmentModalOpen(true);
      return;
    }

    await executeReserve();
  };

  const executeReserve = async () => {
    setLoadingAction("reserve");
    try {
      const token = localStorage.getItem("admin_token") || localStorage.getItem("token");
      let acceptedInviteId: string | null = null;
      try {
        acceptedInviteId = sessionStorage.getItem(`smashteam_accepted_invite_${session.id}`);
      } catch {}

      const res = await fetch(`${API_URL}/api/sessions/${session.id}/reserve`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(
          acceptedInviteId ? { invitation_id: acceptedInviteId } : {}
        )
      });
      const data = await res.json();
      if (res.ok) {
        try {
          sessionStorage.removeItem(`smashteam_accepted_invite_${session.id}`);
        } catch {}
        showToast("Đã đăng ký buổi đánh thành công! Hẹn gặp bạn ở sân.");
        setAutoOpenedInvite(true);
        setIsInviteModalOpen(true);
        if (onActionSuccess) onActionSuccess();
      } else {
        showToast(data.error || "Không thể đăng ký buổi đánh.", "error");
      }
    } catch (e) {
      showToast("Lỗi kết nối máy chủ.", "error");
    } finally {
      setLoadingAction(null);
    }
  };

  // Handler: Cancel Reservation
  const handleCancelReservation = async () => {
    if (!confirm("Bạn có chắc chắn muốn hủy giữ chỗ cho buổi tập này không?")) return;
    setLoadingAction("cancel");
    try {
      const token = localStorage.getItem("admin_token") || localStorage.getItem("token");
      const res = await fetch(`${API_URL}/api/sessions/${session.id}/reserve/cancel`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        }
      });
      const data = await res.json();
      if (res.ok) {
        showToast("Đã hủy giữ chỗ thành công. Slot đã được nhường lại cho người khác.");
        if (onActionSuccess) onActionSuccess();
      } else {
        showToast(data.error || "Không thể hủy giữ chỗ.", "error");
      }
    } catch (e) {
      showToast("Lỗi kết nối máy chủ.", "error");
    } finally {
      setLoadingAction(null);
    }
  };

  // Handler: Request Late Cancel
  const handleRequestLateCancel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lateCancelReason.trim()) {
      showToast("Vui lòng nhập lý do hủy muộn.", "error");
      return;
    }
    setIsSubmittingLateCancel(true);
    try {
      const token = localStorage.getItem("admin_token") || localStorage.getItem("token");
      const res = await fetch(`${API_URL}/api/sessions/${session.id}/reserve/request-late-cancel`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ reason: lateCancelReason.trim() })
      });
      const data = await res.json();
      if (res.ok) {
        showToast("Yêu cầu hủy muộn đã được gửi tới Ban Quản trị. Vui lòng chờ xét duyệt.");
        setIsLateCancelModalOpen(false);
        setLateCancelReason("");
        if (onActionSuccess) onActionSuccess();
      } else {
        showToast(data.error || "Không thể gửi yêu cầu hủy muộn.", "error");
      }
    } catch (e) {
      showToast("Lỗi kết nối máy chủ.", "error");
    } finally {
      setIsSubmittingLateCancel(false);
    }
  };

  // Handler: Join Waitlist Click
  const handleJoinWaitlist = () => {
    if (!isLoggedIn) {
      router.push(`/login?redirect=${encodeURIComponent(typeof window !== "undefined" ? window.location.pathname : "/")}`);
      return;
    }

    let existingEmail = "";
    try {
      const uStr = localStorage.getItem("user");
      if (uStr) {
        const u = JSON.parse(uStr);
        existingEmail = (u.email || "").trim();
      }
    } catch {}

    if (!existingEmail) {
      // User chưa cập nhật Email -> Mở popup nhập email để đảm bảo nhận được thư cấp slot!
      setWaitlistEmailInput("");
      setIsWaitlistEmailModalOpen(true);
      return;
    }

    // Tài khoản đã có email -> không gửi lại email từ localStorage (có thể cũ), server giữ nguyên email hiện tại
    executeJoinWaitlist();
  };

  const executeJoinWaitlist = async (emailToSubmit?: string) => {
    setLoadingAction("join_waitlist");
    try {
      const token = getAuthToken();
      const res = await fetch(`${API_URL}/api/sessions/${session.id}/waitlist/join`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ email: emailToSubmit || undefined })
      });
      const data = await res.json();
      if (res.ok) {
        // Chỉ cập nhật cache khi server xác nhận đã lưu email
        if (data.email) {
          try {
            const uStr = localStorage.getItem("user");
            if (uStr) {
              const u = JSON.parse(uStr);
              u.email = data.email;
              localStorage.setItem("user", JSON.stringify(u));
            }
          } catch {}
        }
        setIsWaitlistEmailModalOpen(false);
        showToast(data.message || `Bạn đã đăng ký hàng chờ ở vị trí #${data.waitlist?.position || 1}!`);
        setAutoOpenedInvite(true);
        setIsInviteModalOpen(true);
        if (onActionSuccess) onActionSuccess();
      } else {
        showToast(data.error || "Không thể tham gia hàng chờ.", "error");
      }
    } catch (e) {
      showToast("Lỗi kết nối máy chủ.", "error");
    } finally {
      setLoadingAction(null);
    }
  };

  // Handler: Leave Waitlist
  const handleLeaveWaitlist = async () => {
    if (!confirm("Bạn có chắc muốn rút khỏi danh sách chờ buổi tập này không?")) return;
    setLoadingAction("leave_waitlist");
    try {
      const token = localStorage.getItem("admin_token") || localStorage.getItem("token");
      const res = await fetch(`${API_URL}/api/sessions/${session.id}/waitlist/leave`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        }
      });
      const data = await res.json();
      if (res.ok) {
        showToast("Bạn đã rời khỏi danh sách chờ.");
        if (onActionSuccess) onActionSuccess();
      } else {
        showToast(data.error || "Lỗi rút khỏi danh sách chờ.", "error");
      }
    } catch (e) {
      showToast("Lỗi kết nối máy chủ.", "error");
    } finally {
      setLoadingAction(null);
    }
  };

  // Handler: Claim Waitlist Offer
  const handleClaimOffer = async () => {
    if (currentUserRole === "guest") {
      setPendingAction("claim_offer");
      setHasAgreedGuestRule(false);
      setIsGuestCommitmentModalOpen(true);
      return;
    }
    await executeClaimOffer();
  };

  const executeClaimOffer = async () => {
    setLoadingAction("claim_offer");
    try {
      const token = localStorage.getItem("admin_token") || localStorage.getItem("token");
      const res = await fetch(`${API_URL}/api/sessions/${session.id}/waitlist/claim`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        }
      });
      const data = await res.json();
      if (res.ok) {
        showToast("Chúc mừng! Bạn đã nhận slot thành công. Đã ghi nhận đăng ký buổi đánh!");
        setAutoOpenedInvite(true);
        setIsInviteModalOpen(true);
        if (onActionSuccess) onActionSuccess();
      } else {
        showToast(data.error || "Không thể nhận slot (có thể đã hết thời gian).", "error");
      }
    } catch (e) {
      showToast("Lỗi kết nối máy chủ.", "error");
    } finally {
      setLoadingAction(null);
    }
  };

  // Handler: Early Checkout (Check-out rời sân sớm từ trang cá nhân)
  const handleEarlyCheckout = async () => {
    setIsSubmittingEarlyCheckout(true);
    try {
      const token = localStorage.getItem("admin_token") || localStorage.getItem("token");
      const res = await fetch(`${API_URL}/api/sessions/${session.id}/checkout`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({})
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showToast(data.message || "Bạn đã check-out và rời buổi tập thành công!");
        setIsEarlyCheckoutModalOpen(false);
        if (onActionSuccess) onActionSuccess();
      } else {
        showToast(data.error || "Không thể thực hiện Check-out lúc này.", "error");
      }
    } catch (e) {
      showToast("Lỗi kết nối máy chủ.", "error");
    } finally {
      setIsSubmittingEarlyCheckout(false);
    }
  };

  const isReserved = attStatus === "RESERVED" || attStatus === "CONFIRMED";
  const isCheckedIn = attStatus === "CHECKED_IN";
  const isCheckedOut = attStatus === "CHECKED_OUT";
  const isMissingCheckout = attStatus === "MISSING_CHECKOUT";
  const isWaitlistWaiting = wlStatus === "WAITING";
  const isWaitlistOffered = wlStatus === "OFFERED";

  return (
    <div className={`rounded-2xl border transition-all ${
      isCheckedOut
        ? "bg-teal-950/40 border-teal-500/40 shadow-teal-950/30"
        : isMissingCheckout
        ? "bg-amber-950/30 border-amber-600/40 shadow-amber-950/30"
        : isCheckedIn 
        ? "bg-emerald-950/40 border-emerald-500/40 shadow-emerald-950/30" 
        : isWaitlistOffered
        ? "bg-amber-950/40 border-amber-500/50 shadow-amber-950/30 animate-pulse"
        : isReserved
        ? "bg-purple-950/40 border-primary/40 shadow-primary/20"
        : "bg-slate-900/60 border-slate-800"
    } p-5 text-white relative overflow-hidden shadow-lg`}>

      {/* Header Info */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        {/* Capacity / Slots badge */}
        <div className="flex items-center gap-2">
          {availableSlots > 0 ? (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-black bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
              Còn {availableSlots}/{capacity} slot
            </span>
          ) : rawAvailable > 0 ? (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-black bg-amber-500/20 text-amber-300 border border-amber-500/30">
              <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
              Ưu tiên Hàng chờ ({session.waitlist_count || session.offered_count ? `${(session.waitlist_count || 0) + (session.offered_count || 0)} người` : "Waitlist"})
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-black bg-rose-500/20 text-rose-300 border border-rose-500/30">
              <span className="w-2 h-2 rounded-full bg-rose-400" />
              Đã đủ {capacity}/{capacity} slot
            </span>
          )}

          {session.reservation_deadline && (
            <span className="text-[11px] text-slate-400 flex items-center gap-1 font-medium">
              <Clock className="w-3 h-3 text-purple-400" />
              Hạn hủy: {formatVietnamDate(session.reservation_deadline, "time")} {formatVietnamDate(session.reservation_deadline, "date")}
            </span>
          )}
        </div>

        {/* User Status Tag */}
        <div>
          {isCheckedOut && (
            <span className="px-3 py-1 rounded-full text-xs font-extrabold bg-teal-500 text-slate-950 flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5" /> Đã Check-out (Hoàn thành)
            </span>
          )}
          {isMissingCheckout && (
            <span className="px-3 py-1 rounded-full text-xs font-extrabold bg-amber-500/30 text-amber-300 border border-amber-400/50 flex items-center gap-1">
              <AlertTriangle className="w-3.5 h-3.5" /> Quên Check-out
            </span>
          )}
          {isCheckedIn && (
            <span className="px-3 py-1 rounded-full text-xs font-extrabold bg-emerald-500 text-slate-950 flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5" /> Đã Check-in tại sân
            </span>
          )}
          {attStatus === "CONFIRMED" && !isCheckedIn && !isCheckedOut && !isMissingCheckout && (
            <span className="px-3 py-1 rounded-full text-xs font-extrabold bg-blue-500/30 text-blue-300 border border-blue-400/40 flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5" /> Đã Chốt Slot (CONFIRMED)
            </span>
          )}
          {(attStatus === "RESERVED") && !isCheckedIn && !isCheckedOut && !isMissingCheckout && (
            <span className="px-3 py-1 rounded-full text-xs font-extrabold bg-primary/30 text-primary-hover border border-primary/40 flex items-center gap-1">
              <Hourglass className="w-3.5 h-3.5" /> Đã Giữ Chỗ (RESERVED)
            </span>
          )}
          {isWaitlistWaiting && (
            <span className="px-3 py-1 rounded-full text-xs font-extrabold bg-amber-500/20 text-amber-300 border border-amber-500/40 flex items-center gap-1">
              <Hourglass className="w-3.5 h-3.5" /> Hàng chờ #{wlPosition ?? "..."}
            </span>
          )}
          {isWaitlistOffered && (
            <span className="px-3 py-1 rounded-full text-xs font-extrabold bg-amber-500 text-slate-950 flex items-center gap-1">
              ⚡ ĐƯỢC CẤP SLOT ({offerTimeRemaining})
            </span>
          )}
        </div>
      </div>

      {/* Late Cancellation Pending Warning */}
      {isLateCancelPending && (
        <div className="mb-4 p-3 rounded-xl bg-amber-950/60 border border-amber-500/40 text-xs text-amber-200 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold text-amber-300">Đang chờ Ban Quản trị duyệt Yêu cầu Hủy muộn</p>
            <p className="text-[11px] text-amber-200/80 mt-0.5">Lý do: &ldquo;{lateCancelReasonText}&rdquo;</p>
          </div>
        </div>
      )}

      {/* WAITLIST OFFERED SPECIAL BANNER */}
      {isWaitlistOffered && (
        <div className="mb-4 p-4 rounded-xl bg-gradient-to-r from-amber-900/60 to-yellow-900/40 border border-amber-400 text-white space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="text-xl">🎉</span>
              <div>
                <p className="font-black text-sm text-amber-300">ĐÃ CÓ SLOT TRỐNG CHO BẠN!</p>
                <p className="text-xs text-slate-300">Vui lòng xác nhận nhận slot trước khi bộ đếm kết thúc:</p>
              </div>
            </div>
            <div className="text-right">
              <div className="text-xl font-mono font-black text-amber-400 tabular-nums">
                {offerTimeRemaining || "00:00"}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 pt-1">
            <button
              onClick={handleClaimOffer}
              disabled={loadingAction === "claim_offer"}
              className="flex-1 py-2.5 px-4 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs transition-all shadow-md active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {loadingAction === "claim_offer" ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <>
                  <Check className="w-4 h-4" /> Xác nhận nhận chỗ ngay
                </>
              )}
            </button>
            <button
              onClick={handleLeaveWaitlist}
              disabled={loadingAction === "leave_waitlist"}
              className="py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold transition-all cursor-pointer"
            >
              Nhường slot
            </button>
          </div>
        </div>
      )}

      {/* WAITLIST WAITING BANNER */}
      {isWaitlistWaiting && (
        <div className="mb-4 p-3.5 rounded-xl bg-purple-950/50 border border-purple-800/60 text-xs text-purple-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Hourglass className="w-4 h-4 text-purple-400 shrink-0" />
            <div>
              <p className="font-bold text-white">Bạn đang ở vị trí #{wlPosition} trong Danh sách chờ FIFO.</p>
              <p className="text-[11px] text-purple-300/80">Hệ thống sẽ giữ slot riêng cho bạn khi có thành viên khác hủy chỗ.</p>
            </div>
          </div>
          <button
            onClick={handleLeaveWaitlist}
            disabled={loadingAction === "leave_waitlist"}
            className="shrink-0 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-bold border border-slate-700 transition-all cursor-pointer"
          >
            Rút khỏi chờ
          </button>
        </div>
      )}

      {/* ACTION BUTTONS ROW */}
      <div className="flex flex-wrap items-center gap-2.5">
        {!isLoggedIn ? (
          <Link href={`/login?redirect=${encodeURIComponent(typeof window !== "undefined" ? window.location.pathname : "/")}`} className="w-full sm:w-auto">
            <button className="w-full sm:w-auto px-6 py-2.5 rounded-xl font-black text-xs bg-primary hover:bg-primary-hover text-white shadow-lg shadow-primary/30 transition-all cursor-pointer flex items-center justify-center gap-2">
              Đăng nhập để Đăng ký buổi đánh
            </button>
          </Link>
        ) : isCheckedIn ? (
          <div className="w-full flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 p-3.5 rounded-xl bg-emerald-950/60 border border-emerald-500/30 text-emerald-300 text-xs font-medium">
            <span className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              Check-in lúc {checkedInAt ? formatVietnamDate(checkedInAt, "time") : "hôm nay"}. Sẵn sàng ra sân ghép trận!
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={() => setIsEarlyCheckoutModalOpen(true)}
                className="px-3.5 py-1.5 rounded-lg bg-amber-400 text-slate-950 text-xs font-black hover:bg-amber-300 transition-all flex items-center gap-1.5 cursor-pointer shadow active:scale-95"
                title="Bấm để rời buổi tập sớm và loại khỏi danh sách xếp trận"
              >
                <LogOut className="w-3.5 h-3.5" />
                Rời buổi tập sớm
              </button>
              <Link href="/admin/matches">
                <button className="px-3 py-1.5 rounded-lg bg-white/10 text-white text-xs font-bold hover:bg-white/20 transition-all">
                  Xem Bàn Đấu
                </button>
              </Link>
            </div>
          </div>
        ) : isCheckedOut ? (
          <div className="w-full p-4 rounded-xl bg-teal-950/60 border border-teal-500/30 text-teal-200 text-xs flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <CheckCircle2 className="w-5 h-5 text-teal-400 shrink-0" />
              <div>
                <p className="font-bold text-white text-sm">
                  Buổi tập hoàn thành {checkoutStatus === "early" ? "(Rời sân sớm)" : "(Check-out đúng giờ)"}
                </p>
                <p className="text-[11px] text-teal-300/80 mt-0.5">
                  {checkedInAt ? `Vào: ${formatVietnamDate(checkedInAt, "time")}` : ""} 
                  {checkedOutAt ? ` • Ra: ${formatVietnamDate(checkedOutAt, "time")}` : ""} 
                  {typeof durationMinutes === "number" && durationMinutes > 0 ? ` • Thời lượng: ${durationMinutes} phút` : ""}
                </p>
              </div>
            </div>
            <Link href="/profile">
              <button className="px-4 py-2 rounded-xl bg-teal-500 hover:bg-teal-400 text-slate-950 text-xs font-black transition-all cursor-pointer shadow">
                Xem Lịch Sử
              </button>
            </Link>
          </div>
        ) : isMissingCheckout ? (
          <div className="w-full p-4 rounded-xl bg-teal-950/60 border border-teal-500/30 text-teal-200 text-xs flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <CheckCircle2 className="w-5 h-5 text-teal-400 shrink-0" />
              <div>
                <p className="font-bold text-white text-sm">Buổi tập hoàn thành (Check-out đúng giờ)</p>
                <p className="text-[11px] text-teal-300/80 mt-0.5">
                  Hệ thống tự động ghi nhận bạn hoàn thành buổi tập{typeof durationMinutes === "number" && durationMinutes > 0 ? ` (~${durationMinutes} phút)` : ""}.
                </p>
              </div>
            </div>
            <Link href="/profile">
              <button className="px-4 py-2 rounded-xl bg-teal-500 hover:bg-teal-400 text-slate-950 text-xs font-black transition-all cursor-pointer shadow">
                Xem Lịch Sử
              </button>
            </Link>
          </div>
        ) : isReserved ? (
          <>
            {/* Self-cancel button if BEFORE deadline */}
            {!isDeadlinePassed && !isLateCancelPending && (
              <button
                onClick={handleCancelReservation}
                disabled={loadingAction === "cancel"}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-slate-800 hover:bg-rose-950 hover:text-rose-300 hover:border-rose-700 text-slate-300 border border-slate-700 transition-all cursor-pointer flex items-center gap-1.5 active:scale-95"
              >
                {loadingAction === "cancel" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <X className="w-3.5 h-3.5" />}
                Hủy giữ chỗ
              </button>
            )}

            {/* Late cancellation request button if AFTER deadline */}
            {isDeadlinePassed && !isLateCancelPending && (
              <button
                onClick={() => setIsLateCancelModalOpen(true)}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-amber-950/50 hover:bg-amber-900/60 text-amber-300 border border-amber-600/50 transition-all cursor-pointer flex items-center gap-1.5 active:scale-95"
              >
                <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                Yêu cầu Hủy muộn (Cần duyệt)
              </button>
            )}

            {/* QR Check-in Button */}
            <Link href={`/check-in?session_id=${session.id}`} className="flex-1 sm:flex-none">
              <button className="w-full sm:w-auto px-5 py-2 rounded-xl text-xs font-black bg-white hover:bg-slate-100 text-slate-900 flex items-center justify-center gap-1.5 shadow-md active:scale-95 transition-all cursor-pointer">
                <QrCode className="w-4 h-4 text-primary" />
                Mở QR Quét Điểm Danh Sân
              </button>
            </Link>

            {/* Nút Rủ bạn bè tham gia khi đã đăng ký và chưa hết hạn */}
            {!isDeadlinePassed && (
              <button
                type="button"
                onClick={() => {
                  setAutoOpenedInvite(false);
                  setIsInviteModalOpen(true);
                }}
                className="flex-1 sm:flex-none px-4 py-2 rounded-xl text-xs font-black bg-gradient-to-r from-primary to-fuchsia-600 hover:from-primary-hover hover:to-fuchsia-500 text-white shadow-md shadow-primary/30 flex items-center justify-center gap-1.5 active:scale-95 transition-all cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5" />
                Rủ bạn bè tham gia
              </button>
            )}
          </>
        ) : isWaitlistWaiting || isWaitlistOffered ? (
          !isDeadlinePassed ? (
            <button
              type="button"
              onClick={() => {
                setAutoOpenedInvite(false);
                setIsInviteModalOpen(true);
              }}
              className="px-4 py-2 rounded-xl text-xs font-black bg-gradient-to-r from-primary to-fuchsia-600 hover:from-primary-hover hover:to-fuchsia-500 text-white shadow-md shadow-primary/30 flex items-center justify-center gap-1.5 active:scale-95 transition-all cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              Rủ bạn bè tham gia
            </button>
          ) : null
        ) : (
          <>
            {/* If slots available -> Đăng ký buổi đánh Button */}
            {availableSlots > 0 ? (
              <button
                onClick={handleReserve}
                disabled={loadingAction === "reserve"}
                className="flex-1 sm:flex-none px-6 py-2.5 rounded-xl font-black text-xs bg-gradient-to-r from-primary to-fuchsia-600 hover:from-primary-hover hover:to-fuchsia-500 text-white shadow-lg shadow-primary/30 transition-all cursor-pointer flex items-center justify-center gap-2 active:scale-95"
              >
                {loadingAction === "reserve" ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <>
                    <Calendar className="w-4 h-4" /> Đăng ký buổi đánh ({availableSlots} slot)
                  </>
                )}
              </button>
            ) : (
              /* If session full -> Join Waitlist Button */
              <button
                onClick={handleJoinWaitlist}
                disabled={loadingAction === "join_waitlist"}
                className="flex-1 sm:flex-none px-6 py-2.5 rounded-xl font-black text-xs bg-amber-500 hover:bg-amber-400 text-slate-950 shadow-lg shadow-amber-500/20 transition-all cursor-pointer flex items-center justify-center gap-2 active:scale-95"
              >
                {loadingAction === "join_waitlist" ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <>
                    <Hourglass className="w-4 h-4" /> Đăng ký Hàng chờ Waitlist
                  </>
                )}
              </button>
            )}
          </>
        )}
      </div>

      {/* THEO DÕI LỜI MỜI ĐÃ GỬI ("LỜI MỜI CỦA BẠN" - PRIVACY FIRST) */}
      {isLoggedIn && (
        <SentInvitationsPanel
          sessionId={session.id}
          refreshTrigger={inviteRefreshTick}
          canInviteMore={
            (isReserved || isCheckedIn || isWaitlistWaiting || isWaitlistOffered) &&
            !isDeadlinePassed
          }
          onOpenInviteModal={() => {
            setAutoOpenedInvite(false);
            setIsInviteModalOpen(true);
          }}
          variant="dark"
        />
      )}

      {/* Feedback Toast */}
      {toastMessage && (
        <div className={`mt-3 p-2.5 rounded-xl text-xs font-medium border flex items-center gap-2 animate-fade-in ${
          toastMessage.type === "error"
            ? "bg-rose-950/80 border-rose-600 text-rose-200"
            : toastMessage.type === "info"
            ? "bg-blue-950/80 border-blue-600 text-blue-200"
            : "bg-emerald-950/80 border-emerald-600 text-emerald-200"
        }`}>
          {toastMessage.type === "error" ? <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" /> : <Check className="w-4 h-4 shrink-0 text-emerald-400" />}
          <span>{toastMessage.text}</span>
        </div>
      )}

      {/* LATE CANCELLATION REQUEST MODAL */}
      {isLateCancelModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4 animate-fade-in">
          <div className="w-full max-w-md bg-slate-900 border border-slate-700 rounded-3xl p-6 shadow-2xl relative text-white">
            <button
              onClick={() => setIsLateCancelModalOpen(false)}
              className="absolute top-4 right-4 p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition-all cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-2.5 mb-4">
              <div className="w-10 h-10 rounded-2xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-400">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-black text-white">Gửi Yêu Cầu Hủy Muộn</h3>
                <p className="text-xs text-slate-400">Buổi tập đã qua hạn chót tự hủy</p>
              </div>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed mb-4 bg-slate-800/80 p-3 rounded-xl border border-slate-700">
              ⚠️ Vì bạn hủy sau hạn chót ({session.reservation_deadline ? formatVietnamDate(session.reservation_deadline) : "hạn quy định"}), slot của bạn sẽ chỉ được nhượng lại sau khi Ban Quản trị phê duyệt lý do chính đáng.
            </p>

            <form onSubmit={handleRequestLateCancel} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-300 uppercase tracking-wider">Lý do xin hủy muộn</label>
                <textarea
                  required
                  rows={3}
                  value={lateCancelReason}
                  onChange={(e) => setLateCancelReason(e.target.value)}
                  placeholder="Ví dụ: Bị ốm đột xuất, công việc khẩn cấp tại công ty..."
                  className="w-full p-3 rounded-xl border border-slate-700 bg-slate-800/90 text-sm text-white focus:outline-none focus:border-amber-400 font-medium placeholder:text-slate-500"
                />
              </div>

              <div className="flex items-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsLateCancelModalOpen(false)}
                  className="flex-1 py-2.5 rounded-xl border border-slate-700 text-slate-300 text-xs font-bold hover:bg-slate-800 transition-all cursor-pointer"
                >
                  Quay lại
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingLateCancel}
                  className="flex-1 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black transition-all cursor-pointer shadow-md active:scale-95 flex items-center justify-center gap-1.5"
                >
                  {isSubmittingLateCancel ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <>
                      <Send className="w-3.5 h-3.5" /> Gửi yêu cầu
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* EARLY CHECKOUT CONFIRMATION MODAL */}
      {isEarlyCheckoutModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-md w-full p-6 text-white space-y-4 shadow-2xl animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-amber-500/20 text-amber-400 flex items-center justify-center">
                  <LogOut className="w-4 h-4" />
                </div>
                <h3 className="font-black text-base text-white">Rời buổi tập sớm (Check-out)</h3>
              </div>
              <button
                onClick={() => setIsEarlyCheckoutModalOpen(false)}
                className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2 text-xs text-slate-300 leading-relaxed bg-slate-800/60 p-4 rounded-xl border border-slate-700/60">
              <p className="font-semibold text-white">
                Bạn đã chơi xong và muốn check-out về sớm?
              </p>
              <p>
                • Hệ thống sẽ ghi nhận thời lượng tham gia buổi tập từ lúc bạn check-in đến thời điểm hiện tại.
              </p>
              <p className="text-amber-300 font-medium">
                • Bạn sẽ được tự động loại khỏi danh sách xếp trận (Match Desk) để ban tổ chức không xếp bạn vào các lượt đấu tiếp theo.
              </p>
              <p className="text-slate-400 text-[11px] pt-1 border-t border-slate-700/50">
                💡 Lưu ý: Nếu bạn ở lại chơi đến hết giờ buổi tập, hệ thống sẽ mặc định tự động hoàn tất check-out đúng giờ cho bạn mà không cần thao tác gì.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setIsEarlyCheckoutModalOpen(false)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold transition-all cursor-pointer"
              >
                Ở lại chơi tiếp
              </button>
              <button
                type="button"
                onClick={handleEarlyCheckout}
                disabled={isSubmittingEarlyCheckout}
                className="px-5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs transition-all shadow-md active:scale-95 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {isSubmittingEarlyCheckout ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Đang xử lý...</span>
                  </>
                ) : (
                  <>
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Xác nhận Rời sân</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    
      {/* GUEST COMMITMENT & PENALTY WARNING MODAL */}
      {isGuestCommitmentModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-fade-in">
          <div className="w-full max-w-lg bg-slate-900 border border-amber-500/30 rounded-3xl p-6 sm:p-7 shadow-2xl relative text-white space-y-4 sm:space-y-5">
            {/* Close button */}
            <button
              onClick={() => {
                setIsGuestCommitmentModalOpen(false);
                setPendingAction(null);
              }}
              className="absolute top-4 right-4 p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition-all cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>

            {/* Header */}
            <div className="flex items-start gap-3 border-b border-slate-800 pb-3 sm:pb-4">
              <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-2xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-400 shrink-0 shadow-[0_0_15px_rgba(245,158,11,0.25)]">
                <AlertTriangle className="w-5 h-5 sm:w-6 sm:h-6" />
              </div>
              <div className="pr-6">
                <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30">
                  Lưu ý dành cho Khách vãng lai
                </span>
                <h3 className="text-base sm:text-lg font-black text-white mt-1">
                  Quy Định & Cam Kết Tham Gia Giữ Chỗ
                </h3>
              </div>
            </div>

            {/* Intro text */}
            <p className="text-xs sm:text-[13px] text-slate-300 leading-relaxed">
              Để tránh việc <strong className="text-white">đăng ký tranh slot của các thành viên rồi không đi</strong> làm lãng phí sân bãi của CLB, SmashTeam áp dụng quy chế nghiêm ngặt đối với thành viên vãng lai:
            </p>

            {/* Penalty Cards */}
            <div className="space-y-2.5">
              {/* Lần 1: Thẻ vàng */}
              <div className="p-3 sm:p-3.5 rounded-2xl bg-slate-800/80 border border-amber-500/30 flex items-start gap-3">
                <div className="w-6 h-8 rounded bg-gradient-to-br from-amber-400 to-yellow-500 border border-yellow-200 shadow-md shrink-0 flex items-center justify-center text-[10px] font-black text-slate-950 mt-0.5">
                  1
                </div>
                <div className="text-xs space-y-0.5">
                  <div className="font-extrabold text-amber-300">
                    Vi phạm lần 1 (Đăng ký giữ chỗ mà không đi):
                  </div>
                  <p className="text-slate-300 text-[11px] leading-relaxed">
                    Phạt <strong className="text-amber-300">1 Thẻ vàng</strong> và <strong className="text-rose-400">trừ 50 điểm uy tín</strong>.
                  </p>
                </div>
              </div>

              {/* Lần 2: Thẻ đỏ */}
              <div className="p-3 sm:p-3.5 rounded-2xl bg-rose-950/40 border border-rose-500/40 flex items-start gap-3">
                <div className="w-6 h-8 rounded bg-gradient-to-br from-rose-500 to-red-600 border border-rose-300 shadow-md shrink-0 flex items-center justify-center text-[10px] font-black text-white mt-0.5">
                  2
                </div>
                <div className="text-xs space-y-0.5">
                  <div className="font-extrabold text-rose-300">
                    Vi phạm lần 2 (Tái phạm không đến sân):
                  </div>
                  <p className="text-slate-300 text-[11px] leading-relaxed">
                    Phạt <strong className="text-rose-400">Thẻ đỏ</strong>, <strong className="text-rose-400">trừ hết điểm uy tín (về 0 điểm)</strong>, <strong className="text-white">khóa tài khoản vĩnh viễn</strong> và <strong className="text-rose-300">cấm vĩnh viễn Số điện thoại / Email</strong> này đăng ký tài khoản trên toàn hệ thống.
                  </p>
                </div>
              </div>

              {/* Gỡ thẻ */}
              <div className="p-3 rounded-2xl bg-emerald-950/30 border border-emerald-500/30 flex items-start gap-2.5">
                <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                <div className="text-[11px] text-slate-300 leading-relaxed">
                  <span className="font-bold text-emerald-300">Cơ chế xóa án phạt:</span> Thẻ phạt sẽ được tự động gỡ bỏ sau khi bạn <strong className="text-emerald-300">tham gia thành công 5 buổi tập tiếp theo</strong>.
                </div>
              </div>
            </div>

            {/* Checkbox */}
            <label className="flex items-start gap-3 p-3 rounded-2xl bg-slate-800/90 border border-slate-700/80 cursor-pointer hover:border-amber-500/50 transition-colors select-none">
              <input
                type="checkbox"
                checked={hasAgreedGuestRule}
                onChange={(e) => setHasAgreedGuestRule(e.target.checked)}
                className="w-4 h-4 mt-0.5 rounded text-amber-500 focus:ring-amber-400 cursor-pointer accent-amber-500 shrink-0"
              />
              <span className="text-xs font-semibold text-slate-200 leading-snug">
                Tôi đã đọc, hiểu rõ và cam kết sẽ có mặt tham gia đúng giờ khi đã đăng ký giữ chỗ.
              </span>
            </label>

            {/* Action Buttons */}
            <div className="flex items-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => {
                  setIsGuestCommitmentModalOpen(false);
                  setPendingAction(null);
                }}
                className="flex-1 py-3 rounded-2xl border border-slate-700 hover:bg-slate-800 text-slate-300 text-xs font-bold transition-all cursor-pointer text-center"
              >
                Hủy bỏ
              </button>
              <button
                type="button"
                disabled={!hasAgreedGuestRule}
                onClick={async () => {
                  setIsGuestCommitmentModalOpen(false);
                  if (pendingAction === "reserve") {
                    await executeReserve();
                  } else if (pendingAction === "claim_offer") {
                    await executeClaimOffer();
                  }
                  setPendingAction(null);
                }}
                className={`flex-1 py-3 rounded-2xl text-xs font-black transition-all cursor-pointer shadow-lg flex items-center justify-center gap-2 ${
                  hasAgreedGuestRule
                    ? "bg-gradient-to-r from-amber-400 via-orange-400 to-amber-500 hover:from-amber-300 hover:to-orange-400 text-slate-950 shadow-amber-500/25 active:scale-95"
                    : "bg-slate-800 text-slate-500 border border-slate-700 cursor-not-allowed opacity-60"
                }`}
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>Tôi Cam Kết & Xác Nhận</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* WAITLIST EMAIL PROMPT MODAL */}
      {isWaitlistEmailModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in">
          <div className="bg-slate-900 border border-purple-500/40 rounded-3xl p-6 max-w-md w-full shadow-2xl space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-purple-500/20 border border-purple-500/40 flex items-center justify-center text-purple-400 shrink-0">
                <Mail className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-base font-black text-white">Email Nhận Thông Báo Slot</h3>
                <p className="text-xs text-slate-400">Đảm bảo bạn nhận được thư khi có người nhường chỗ</p>
              </div>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">
              Tài khoản của bạn hiện chưa có địa chỉ Email. Khi có người hủy slot, hệ thống sẽ gửi email chứa đường link xác nhận giữ chỗ riêng cho bạn.
            </p>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!waitlistEmailInput.trim() || !waitlistEmailInput.includes("@")) {
                  showToast("Vui lòng nhập địa chỉ email hợp lệ.", "error");
                  return;
                }
                executeJoinWaitlist(waitlistEmailInput.trim().toLowerCase());
              }}
              className="space-y-4"
            >
              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1.5">
                  Địa chỉ Email của bạn:
                </label>
                <input
                  type="email"
                  required
                  value={waitlistEmailInput}
                  onChange={(e) => setWaitlistEmailInput(e.target.value)}
                  placeholder="vidu@gmail.com"
                  className="w-full px-4 py-2.5 rounded-xl bg-slate-800 border border-slate-700 text-white text-sm placeholder:text-slate-500 focus:outline-none focus:border-purple-500 transition-colors"
                  autoFocus
                />
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => executeJoinWaitlist()}
                  className="flex-1 py-2.5 rounded-xl border border-slate-700 hover:bg-slate-800 text-slate-400 hover:text-slate-200 text-xs font-bold transition-all cursor-pointer"
                >
                  Bỏ qua & Vào chờ
                </button>
                <button
                  type="submit"
                  disabled={loadingAction === "join_waitlist"}
                  className="flex-1 py-2.5 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white text-xs font-black shadow-lg shadow-purple-600/30 transition-all cursor-pointer flex items-center justify-center gap-1.5 active:scale-95"
                >
                  {loadingAction === "join_waitlist" ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <>
                      <Check className="w-4 h-4" />
                      Lưu & Vào hàng chờ
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL RỦ BẠN BÈ THAM GIA (MẶC ĐỊNH POP UP SAU ĐĂNG KÝ / HÀNG CHỜ + NÚT BỎ QUA) */}
      {isLoggedIn && (
        <InviteFriendsModal
          isOpen={isInviteModalOpen}
          onClose={() => {
            setIsInviteModalOpen(false);
            setAutoOpenedInvite(false);
          }}
          session={session}
          autoOpenedAfterRegister={autoOpenedInvite}
          onSentSuccess={(sentCount) => {
            setInviteRefreshTick((t) => t + 1);
            showToast(`Đã gửi lời mời thành công tới ${sentCount} đồng đội!`);
          }}
        />
      )}

</div>
  );
}
