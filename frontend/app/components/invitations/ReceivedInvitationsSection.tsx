"use client";

import React, { useState, useEffect, useCallback } from "react";
import {
  Mail,
  Calendar,
  MapPin,
  Check,
  X,
  Loader2,
  CheckCircle2,
  Hourglass,
  Eye,
  AlertTriangle,
} from "lucide-react";
import { API_URL } from "@/app/config";
import {
  ReceivedInvitationItem,
  getInviteAuthHeaders,
  getInviteAuthToken,
  getMemberInitials,
  formatSessionDateTimeShort,
} from "./invitationTypes";
import { useNotifications } from "@/app/components/notifications/NotificationContext";

interface ReceivedInvitationsSectionProps {
  onSelectSessionDetail?: (sessionId: string) => void;
  onActionCompleted?: () => void;
  compact?: boolean;
}

type ReceivedFilter = "all" | "unread" | "viewed" | "responded";

function InviterAvatar({ url, name }: { url?: string | null; name: string }) {
  const [failed, setFailed] = useState(false);
  if (url && !failed) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={url}
        alt={name}
        onError={() => setFailed(true)}
        className="w-10 h-10 rounded-full object-cover shrink-0 border border-purple-200 bg-purple-50"
      />
    );
  }
  return (
    <div className="w-10 h-10 rounded-full bg-gradient-to-br from-primary to-purple-800 text-white text-xs font-black flex items-center justify-center shrink-0">
      {getMemberInitials(name)}
    </div>
  );
}

export default function ReceivedInvitationsSection({
  onSelectSessionDetail,
  onActionCompleted,
  compact = false,
}: ReceivedInvitationsSectionProps) {
  const { refreshNotifications } = useNotifications();
  const [filter, setFilter] = useState<ReceivedFilter>("all");
  const [items, setItems] = useState<ReceivedInvitationItem[]>([]);
  const [counts, setCounts] = useState({ all: 0, unread: 0, viewed: 0, responded: 0 });
  const [loading, setLoading] = useState(true);
  const [actingId, setActingId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Hỗ trợ khách vãng lai (guest) xác nhận cam kết khi bấm Tham gia từ lời mời
  const [userRole, setUserRole] = useState("");
  const [guestPendingInvite, setGuestPendingInvite] = useState<ReceivedInvitationItem | null>(
    null
  );
  const [agreedGuestRule, setAgreedGuestRule] = useState(false);

  useEffect(() => {
    if (typeof window !== "undefined") {
      setUserRole(localStorage.getItem("user_role") || "");
    }
  }, []);

  const showToast = (type: "success" | "error", text: string) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 4000);
  };

  const fetchReceived = useCallback(async () => {
    const token = getInviteAuthToken();
    if (!token) {
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const res = await fetch(
        `${API_URL}/api/sessions/invitations/me?filter=${filter}&limit=30`,
        {
          headers: getInviteAuthHeaders(),
          cache: "no-store",
        }
      );
      if (res.ok) {
        const data = await res.json();
        const list: ReceivedInvitationItem[] = data.invitations || [];
        setItems(list);
        if (data.counts) setCounts(data.counts);

        // Nếu đang xem danh sách và có lời mời PENDING đang hiển thị, đánh dấu đã xem nhẹ nhàng sau 1.2s
        const unreadVisibleIds = list
          .filter((i) => i.status === "PENDING")
          .map((i) => i.id);
        if (unreadVisibleIds.length > 0 && filter !== "unread") {
          setTimeout(async () => {
            try {
              await fetch(`${API_URL}/api/sessions/invitations/mark-viewed`, {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  ...getInviteAuthHeaders(),
                },
                body: JSON.stringify({ invitation_ids: unreadVisibleIds }),
              });
              refreshNotifications();
            } catch {}
          }, 1200);
        }
      }
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, [filter, refreshNotifications]);

  useEffect(() => {
    fetchReceived();
  }, [fetchReceived]);

  const handleAcceptClick = (inv: ReceivedInvitationItem) => {
    executeRespond(inv, "ACCEPT");
  };

  const executeRespond = async (
    inv: ReceivedInvitationItem,
    action: "ACCEPT" | "DECLINE"
  ) => {
    if (actingId) return;
    setActingId(inv.id);
    try {
      const res = await fetch(`${API_URL}/api/invitations/${inv.id}/respond`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...getInviteAuthHeaders(),
        },
        body: JSON.stringify({ action }),
      });
      const data = await res.json();

      if (!res.ok) {
        showToast("error", data.error || "Không thể xử lý lời mời.");
        return;
      }

      await refreshNotifications();
      if (action === "ACCEPT") {
        if (typeof window !== "undefined") {
          try {
            sessionStorage.setItem(`smashteam_accepted_invite_${inv.session_id}`, inv.id);
          } catch {}
        }
        if (onSelectSessionDetail) {
          onSelectSessionDetail(inv.session_id);
        }
        return;
      }

      showToast("success", data.message || "Đã bỏ qua lời mời.");
      await fetchReceived();
      if (onActionCompleted) onActionCompleted();
    } catch {
      showToast("error", "Lỗi kết nối máy chủ.");
    } finally {
      setActingId(null);
    }
  };

  // Nếu chưa từng nhận bất kỳ lời mời nào ở chế độ compact (trên đầu tab Lịch đánh) thì ẩn gọn để không chiếm diện tích
  if (!loading && counts.all === 0 && compact) {
    return null;
  }

  return (
    <div className="rounded-3xl bg-white border border-purple-100 shadow-sm p-5 sm:p-6 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-2xl bg-purple-100 text-primary flex items-center justify-center shrink-0">
            <Mail className="w-4.5 h-4.5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-base sm:text-lg font-black text-secondary">
                Lời mời tham gia
              </h3>
              {counts.unread > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-600 text-[11px] font-black">
                  {counts.unread} mới
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500">
              Lời mời rủ đánh cầu từ đồng đội trong CLB dành cho bạn
            </p>
          </div>
        </div>

        {/* Bộ lọc 4 trạng thái: Tất cả / Chưa xem / Đã xem / Đã phản hồi */}
        <div className="flex items-center gap-1.5 flex-wrap">
          {(
            [
              { id: "all", label: `Tất cả (${counts.all})` },
              { id: "unread", label: `Chưa xem (${counts.unread})` },
              { id: "viewed", label: `Đã xem (${counts.viewed})` },
              { id: "responded", label: `Đã phản hồi (${counts.responded})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-3 py-1.5 rounded-full text-xs font-bold transition-all cursor-pointer ${
                filter === tab.id
                  ? "bg-primary text-white shadow-xs"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200/80"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {toast && (
        <div
          className={`px-4 py-2.5 rounded-2xl text-xs font-bold border ${
            toast.type === "success"
              ? "bg-emerald-50 border-emerald-200 text-emerald-800"
              : "bg-rose-50 border-rose-200 text-rose-800"
          }`}
        >
          {toast.text}
        </div>
      )}

      {loading ? (
        <div className="py-8 flex justify-center">
          <Loader2 className="w-6 h-6 animate-spin text-primary" />
        </div>
      ) : items.length === 0 ? (
        <div className="py-8 px-4 rounded-2xl bg-slate-50 border border-dashed border-slate-200 text-center text-xs text-slate-500">
          Không có lời mời nào trong mục này.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {items.map((inv) => {
            const isUnread = inv.status === "PENDING";
            const isExpiredOrClosed =
              inv.status === "EXPIRED" ||
              inv.status === "CANCELLED" ||
              inv.session.is_closed;
            const isDeclined = inv.status === "DECLINED" && !inv.my_registered;

            return (
              <div
                key={inv.id}
                className={`rounded-2xl border p-4 flex flex-col justify-between gap-3 transition-all ${
                  isUnread
                    ? "bg-purple-50/40 border-primary/35 shadow-xs"
                    : "bg-slate-50/60 border-slate-200/80"
                }`}
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <InviterAvatar
                        url={inv.inviter.avatar_url}
                        name={inv.inviter.full_name}
                      />
                      <div className="min-w-0">
                        <div className="text-xs sm:text-sm font-extrabold text-secondary truncate">
                          {inv.inviter.full_name}{" "}
                          <span className="font-medium text-slate-500">đã rủ bạn</span>
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {formatSessionDateTimeShort(inv.created_at)}
                        </div>
                      </div>
                    </div>

                    {inv.my_registered ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-700 text-[10px] font-black shrink-0">
                        <CheckCircle2 className="w-3 h-3" /> Đã đăng ký
                      </span>
                    ) : isDeclined ? (
                      <span className="px-2.5 py-0.5 rounded-full bg-slate-200 text-slate-600 text-[10px] font-bold shrink-0">
                        Đã bỏ qua
                      </span>
                    ) : isExpiredOrClosed ? (
                      <span className="px-2.5 py-0.5 rounded-full bg-slate-200 text-slate-500 text-[10px] font-bold shrink-0">
                        Đã hết hạn
                      </span>
                    ) : isUnread ? (
                      <span className="px-2.5 py-0.5 rounded-full bg-primary text-white text-[10px] font-black shrink-0">
                        Mới
                      </span>
                    ) : null}
                  </div>

                  {/* Lời nhắn cá nhân: Chỉ hiển thị nếu người gửi có nhập lời nhắn */}
                  {inv.message && inv.message.trim().length > 0 && (
                    <div className="px-3 py-2 rounded-xl bg-white border border-purple-100/80 text-xs text-slate-700 italic leading-relaxed">
                      &ldquo;{inv.message}&rdquo;
                    </div>
                  )}

                  {/* Thông tin buổi sinh hoạt (PRIVACY-FIRST: Không hiển thị số lượng hoặc tên người khác đã đăng ký) */}
                  <div className="px-3 py-2 rounded-xl bg-white/80 border border-slate-200/70 space-y-1">
                    <div className="text-xs font-black text-secondary truncate">
                      {inv.session.title}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="w-3 h-3 text-primary" />
                        {formatSessionDateTimeShort(inv.session.session_start)}
                      </span>
                      {inv.session.location && (
                        <span className="inline-flex items-center gap-1 truncate">
                          <MapPin className="w-3 h-3 text-primary shrink-0" />
                          <span className="truncate">{inv.session.location}</span>
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Thanh hành động cho người nhận */}
                <div className="flex items-center gap-2 pt-1">
                  {!inv.my_registered && !isDeclined && !isExpiredOrClosed && (
                    <>
                      <button
                        type="button"
                        disabled={actingId === inv.id}
                        onClick={() => handleAcceptClick(inv)}
                        className="flex-1 py-2 px-3 rounded-xl bg-primary hover:bg-primary-hover text-white text-xs font-black inline-flex items-center justify-center gap-1.5 shadow-xs transition-all cursor-pointer active:scale-95"
                      >
                        {actingId === inv.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <>
                            <Check className="w-3.5 h-3.5" />{" "}
                            {inv.status === "ACCEPTED"
                              ? "Đến đăng ký buổi đánh"
                              : "Chốt kèo"}
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        disabled={actingId === inv.id}
                        onClick={() => executeRespond(inv, "DECLINE")}
                        className="py-2 px-3 rounded-xl bg-slate-200/80 hover:bg-slate-200 text-slate-600 text-xs font-bold inline-flex items-center gap-1 transition-colors cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" /> Bỏ qua
                      </button>
                    </>
                  )}

                  {onSelectSessionDetail && (
                    <button
                      type="button"
                      onClick={() => onSelectSessionDetail(inv.session_id)}
                      className="py-2 px-3 rounded-xl bg-white hover:bg-purple-50 border border-slate-200 text-secondary text-xs font-bold inline-flex items-center gap-1 transition-colors cursor-pointer ml-auto"
                    >
                      <Eye className="w-3.5 h-3.5 text-primary" /> Xem chi tiết
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal cam kết dành cho tài khoản vãng lai khi bấm Tham gia từ lời mời */}
      {guestPendingInvite && (
        <div className="fixed inset-0 z-[9998] bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl border border-purple-100">
            <div className="flex items-center gap-2.5 text-amber-600">
              <AlertTriangle className="w-6 h-6 shrink-0" />
              <h4 className="font-black text-base text-secondary">
                Cam kết Giữ chỗ Thành viên Vãng lai
              </h4>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed bg-amber-50 border border-amber-200 rounded-2xl p-3.5">
              Khi xác nhận tham gia buổi tập <strong>{guestPendingInvite.session.title}</strong>, vui lòng đến sân đúng giờ hoặc hủy trước hạn chót để tránh bị phạt Thẻ vàng No-show theo quy chế CLB.
            </p>
            <label className="flex items-start gap-2.5 text-xs text-slate-700 font-semibold cursor-pointer">
              <input
                type="checkbox"
                checked={agreedGuestRule}
                onChange={(e) => setAgreedGuestRule(e.target.checked)}
                className="mt-0.5 rounded accent-primary"
              />
              <span>Tôi đã hiểu và cam kết tham gia buổi sinh hoạt đúng quy định.</span>
            </label>
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => setGuestPendingInvite(null)}
                className="flex-1 py-2.5 rounded-xl bg-slate-100 text-slate-600 text-xs font-bold cursor-pointer"
              >
                Đóng
              </button>
              <button
                type="button"
                disabled={!agreedGuestRule || Boolean(actingId)}
                onClick={() => executeRespond(guestPendingInvite, "ACCEPT")}
                className="flex-1 py-2.5 rounded-xl bg-primary disabled:opacity-40 text-white text-xs font-black cursor-pointer"
              >
                Xác nhận Tham gia
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
