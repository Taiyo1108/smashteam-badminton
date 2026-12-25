import { formatVietnamDate } from "@/app/utils/date";

export interface InviteCandidateItem {
  id: string;
  full_name: string;
  nickname: string | null;
  avatar_url: string | null;
  selected_avatar_frame?: string | null;
  sets_played_together?: number;
  last_played_together_at?: string | null;
  already_invited_by_me: boolean;
}

export interface SentInvitationItem {
  id: string;
  invitee_id: string;
  full_name: string;
  nickname: string | null;
  avatar_url: string | null;
  selected_avatar_frame?: string | null;
  message: string | null;
  // PRIVACY-FIRST: Chỉ có 4 trạng thái lời mời được phép hiển thị cho người gửi
  status: "PENDING" | "VIEWED" | "RESPONDED" | "EXPIRED";
  created_at: string;
}

export interface SentInvitationsSummary {
  total_sent: number;
  pending_count: number;
  viewed_count: number;
  responded_count: number;
  expired_count: number;
}

export interface ReceivedInvitationItem {
  id: string;
  session_id: string;
  priority?: number;
  is_popup?: boolean;
  inviter: {
    id: string;
    full_name: string;
    nickname: string | null;
    avatar_url: string | null;
    selected_avatar_frame?: string | null;
  };
  session: {
    id: string;
    title: string;
    location: string;
    session_start: string;
    session_end?: string | null;
    reservation_deadline?: string | null;
    is_closed: boolean;
    can_reserve_window: boolean;
    is_full: boolean;
  };
  message: string | null;
  status: "PENDING" | "VIEWED" | "ACCEPTED" | "DECLINED" | "EXPIRED" | "CANCELLED";
  display_state:
    | "ALREADY_REGISTERED"
    | "PENDING"
    | "VIEWED"
    | "ACCEPTED"
    | "DECLINED"
    | "EXPIRED"
    | "CANCELLED";
  my_registered: boolean;
  my_waitlist_status: string | null;
  my_waitlist_position: number | null;
  viewed_at: string | null;
  responded_at: string | null;
  created_at: string;
}

export const INVITE_MESSAGE_PLACEHOLDER =
  "Hãy nhập lời nhắn cho bạn bè bạn ở đây";

export function getInviteAuthToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem("admin_token") || localStorage.getItem("token");
}

export function getInviteAuthHeaders(): Record<string, string> {
  const token = getInviteAuthToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export function getMemberInitials(name?: string | null): string {
  if (!name) return "ST";
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "ST";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function formatSessionDateTimeShort(dateStr?: string | null): string {
  if (!dateStr) return "";
  try {
    return `${formatVietnamDate(dateStr, "time")} • ${formatVietnamDate(dateStr, "date")}`;
  } catch {
    return "";
  }
}

export function getSenderInvitationBadge(status: SentInvitationItem["status"]) {
  switch (status) {
    case "RESPONDED":
      return {
        label: "Đã phản hồi",
        lightClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
        darkClass: "bg-emerald-500/15 text-emerald-300 border-emerald-400/30",
      };
    case "VIEWED":
      return {
        label: "Đã xem lời mời",
        lightClass: "bg-sky-50 text-sky-700 border-sky-200",
        darkClass: "bg-sky-500/15 text-sky-300 border-sky-400/30",
      };
    case "EXPIRED":
      return {
        label: "Đã hết hạn",
        lightClass: "bg-slate-100 text-slate-500 border-slate-200",
        darkClass: "bg-slate-800 text-slate-400 border-slate-700",
      };
    case "PENDING":
    default:
      return {
        label: "Đã gửi lời mời",
        lightClass: "bg-purple-50 text-primary border-purple-200",
        darkClass: "bg-primary/20 text-purple-200 border-primary/40",
      };
  }
}
