"use client";

import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useRef,
} from "react";
import { usePathname } from "next/navigation";
import { API_URL } from "@/app/config";
import type { ReceivedInvitationItem } from "@/app/components/invitations/invitationTypes";

export interface Announcement {
  id: number;
  title: string;
  content: string;
  category: "urgent" | "activity" | "shop" | "system" | "general";
  image_url: string | null;
  attachment_url: string | null;
  attachment_name: string | null;
  attachment_size: number | null;
  attachment_mime_type: string | null;
  is_popup: boolean;
  priority: number;
  publish_at: string | null;
  expires_at: string | null;
  created_at: string;
  updated_at: string;
  is_read?: boolean;
}

export interface RecapCommentNotification {
  id: string;
  season_id: number;
  target_user_id: string;
  comment_id: string;
  notification_type: "COMMENT" | "REPLY";
  preview_text: string;
  is_read: boolean;
  read_at: string | null;
  created_at: string;
  actor_user_id: string;
  actor_name: string;
  actor_avatar: string | null;
  target_owner_name: string;
  season_name: string;
}

interface NotificationContextType {
  announcements: Announcement[];
  invitations: ReceivedInvitationItem[];
  commentNotifications: RecapCommentNotification[];
  announcementUnreadCount: number;
  invitationUnreadCount: number;
  commentUnreadCount: number;
  unreadCount: number;
  isLoading: boolean;
  activePopup: Announcement | null;
  isPopupOpen: boolean;
  activeInvitationPopup: ReceivedInvitationItem | null;
  isInvitationPopupOpen: boolean;
  isDrawerOpen: boolean;
  selectedAnnouncement: Announcement | null;
  openDrawer: () => void;
  closeDrawer: () => void;
  openDetail: (announcement: Announcement) => void;
  closeDetail: () => void;
  closePopupTemporarily: () => void;
  confirmPopupRead: (id: number) => Promise<void>;
  closeInvitationPopupTemporarily: () => void;
  confirmInvitationPopupViewed: (invitationId: string, skipApiMark?: boolean) => Promise<void>;
  markAsRead: (id: number) => Promise<void>;
  markAllAsRead: () => Promise<void>;
  markInvitationsViewed: (invitationIds?: string[]) => Promise<void>;
  markCommentNotificationsRead: (notificationIds?: string[]) => Promise<void>;
  respondToInvitation: (
    invitationId: string,
    action: "ACCEPT" | "DECLINE"
  ) => Promise<{
    ok: boolean;
    message: string;
    canJoinWaitlist?: boolean;
    sessionId?: string;
  }>;
  refreshNotifications: () => Promise<void>;
}

const GUEST_STORAGE_KEY = "smashteam_read_announcements";
const INVITATION_POPUP_PRIORITY = 1; // Mức độ ưu tiên của thông báo lời mời = 1 theo yêu cầu

const NotificationContext = createContext<NotificationContextType | undefined>(undefined);

function getGuestReadIds(): number[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(GUEST_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed
        .map((v) => parseInt(v, 10))
        .filter((v) => Number.isInteger(v) && v > 0);
    }
  } catch {
    localStorage.removeItem(GUEST_STORAGE_KEY);
  }
  return [];
}

function saveGuestReadId(id: number) {
  if (typeof window === "undefined") return;
  try {
    const ids = getGuestReadIds();
    if (!ids.includes(id)) {
      const updated = [id, ...ids].slice(0, 300);
      localStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify(updated));
    }
  } catch {}
}

function saveAllGuestReadIds(newIds: number[]) {
  if (typeof window === "undefined") return;
  try {
    const current = getGuestReadIds();
    const set = new Set([...newIds, ...current]);
    const updated = Array.from(set).slice(0, 500);
    localStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify(updated));
  } catch {}
}

function getAuthToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem("admin_token") || localStorage.getItem("token");
}

function isAdminOrAuthRoute(pathname: string | null): boolean {
  if (!pathname) return false;
  return (
    pathname.startsWith("/admin") ||
    pathname.startsWith("/login") ||
    pathname.startsWith("/register") ||
    pathname.startsWith("/onboarding")
  );
}

export function NotificationProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();

  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [invitations, setInvitations] = useState<ReceivedInvitationItem[]>([]);
  const [commentNotifications, setCommentNotifications] = useState<RecapCommentNotification[]>([]);
  const [announcementUnreadCount, setAnnouncementUnreadCount] = useState<number>(0);
  const [invitationUnreadCount, setInvitationUnreadCount] = useState<number>(0);
  const [commentUnreadCount, setCommentUnreadCount] = useState<number>(0);
  const [isLoading, setIsLoading] = useState<boolean>(false);

  // Candidate từ server cho 2 loại popup
  const [candidateAnnouncementPopup, setCandidateAnnouncementPopup] =
    useState<Announcement | null>(null);

  // State hiển thị thực tế (điều phối theo priority để không bao giờ đè 2 popup lên nhau)
  const [activePopup, setActivePopup] = useState<Announcement | null>(null);
  const [isPopupOpen, setIsPopupOpen] = useState<boolean>(false);
  const [activeInvitationPopup, setActiveInvitationPopup] =
    useState<ReceivedInvitationItem | null>(null);
  const [isInvitationPopupOpen, setIsInvitationPopupOpen] = useState<boolean>(false);

  const [isDrawerOpen, setIsDrawerOpen] = useState<boolean>(false);
  const [selectedAnnouncement, setSelectedAnnouncement] = useState<Announcement | null>(null);

  const temporarilyClosedIdsRef = useRef<Set<number>>(new Set());
  const temporarilyClosedInviteIdsRef = useRef<Set<string>>(new Set());
  const lastTokenRef = useRef<string | null>(null);

  const unreadCount = announcementUnreadCount + invitationUnreadCount + commentUnreadCount;

  // Tải đồng thời thông báo CLB + lời mời rủ đồng đội + thông báo bình luận Recap vào Chuông thông báo hệ thống
  const fetchAllNotifications = useCallback(async () => {
    try {
      setIsLoading(true);
      const token = getAuthToken();
      const guestIds = token ? [] : getGuestReadIds();
      const guestQuery = guestIds.length > 0 ? `?guest_read_ids=${guestIds.join(",")}` : "";

      const headers: Record<string, string> = {};
      if (token) {
        headers["Authorization"] = `Bearer ${token}`;
      }

      const [annRes, popupRes, invRes, cmtRes] = await Promise.all([
        fetch(`${API_URL}/api/announcements${guestQuery}`, { headers }),
        fetch(`${API_URL}/api/announcements/popup${guestQuery}`, { headers }),
        token
          ? fetch(`${API_URL}/api/sessions/invitations/me?limit=30`, {
              headers,
              cache: "no-store",
            })
          : Promise.resolve(null),
        token
          ? fetch(`${API_URL}/api/seasons/comment-notifications/me?limit=30`, {
              headers,
              cache: "no-store",
            })
          : Promise.resolve(null),
      ]);

      if (annRes.ok) {
        const data = await annRes.json();
        setAnnouncements(data.announcements || []);
        setAnnouncementUnreadCount(data.unread_count ?? 0);
      }

      if (popupRes.ok) {
        const pData = await popupRes.json();
        if (pData.has_popup && pData.announcement) {
          setCandidateAnnouncementPopup(pData.announcement as Announcement);
        } else {
          setCandidateAnnouncementPopup(null);
        }
      }

      if (token && invRes && invRes.ok) {
        const invData = await invRes.json();
        setInvitations(invData.invitations || []);
        setInvitationUnreadCount(Number(invData.unread_count || 0));
      } else if (!token) {
        setInvitations([]);
        setInvitationUnreadCount(0);
      }

      if (token && cmtRes && cmtRes.ok) {
        const cmtData = await cmtRes.json();
        setCommentNotifications(cmtData.notifications || []);
        setCommentUnreadCount(Number(cmtData.unread_count || 0));
      } else if (!token) {
        setCommentNotifications([]);
        setCommentUnreadCount(0);
      }
    } catch (err) {
      console.error("[Notifications] Fetch error:", err);
    } finally {
      setIsLoading(false);
    }
  }, []);

  // Bộ điều phối Popup trung tâm màn hình theo mức độ ưu tiên (Lời mời có priority = 1)
  useEffect(() => {
    if (isAdminOrAuthRoute(pathname)) {
      setIsPopupOpen(false);
      setIsInvitationPopupOpen(false);
      return;
    }

    const validAnn =
      candidateAnnouncementPopup &&
      !temporarilyClosedIdsRef.current.has(candidateAnnouncementPopup.id)
        ? candidateAnnouncementPopup
        : null;

    // Lời mời chưa xem, còn hiệu lực, chưa đăng ký và chưa bị đóng tạm trong phiên
    const validInv =
      invitations.find(
        (inv) =>
          inv.status === "PENDING" &&
          !inv.my_registered &&
          !inv.session.is_closed &&
          !temporarilyClosedInviteIdsRef.current.has(inv.id)
      ) || null;

    if (!validAnn && !validInv) {
      setActivePopup(null);
      setIsPopupOpen(false);
      setActiveInvitationPopup(null);
      setIsInvitationPopupOpen(false);
      return;
    }

    if (validInv && !validAnn) {
      setIsPopupOpen(false);
      setActivePopup(null);
      setActiveInvitationPopup(validInv);
      setIsInvitationPopupOpen(true);
      return;
    }

    if (validAnn && !validInv) {
      setIsInvitationPopupOpen(false);
      setActiveInvitationPopup(null);
      setActivePopup(validAnn);
      setIsPopupOpen(true);
      return;
    }

    // Cả hai cùng tồn tại -> So sánh mức độ ưu tiên (Lời mời priority = 1)
    if (validInv && validAnn) {
      const annPriority = Number(validAnn.priority ?? 0);
      const invPriority = Number(validInv.priority ?? INVITATION_POPUP_PRIORITY);

      const pickInvitation =
        invPriority > annPriority ||
        (invPriority === annPriority &&
          new Date(validInv.created_at).getTime() >=
            new Date(validAnn.created_at).getTime());

      if (pickInvitation) {
        setIsPopupOpen(false);
        setActivePopup(null);
        setActiveInvitationPopup(validInv);
        setIsInvitationPopupOpen(true);
      } else {
        setIsInvitationPopupOpen(false);
        setActiveInvitationPopup(null);
        setActivePopup(validAnn);
        setIsPopupOpen(true);
      }
    }
  }, [candidateAnnouncementPopup, invitations, pathname]);

  const refreshNotifications = useCallback(async () => {
    await fetchAllNotifications();
  }, [fetchAllNotifications]);

  // Theo dõi khi đổi trang (ví dụ vừa đăng nhập xong chuyển về /), khi focus tab, và tự động cập nhật chuông mỗi 20s
  useEffect(() => {
    const currentToken = getAuthToken();
    if (currentToken !== lastTokenRef.current) {
      lastTokenRef.current = currentToken;
      temporarilyClosedIdsRef.current.clear();
      temporarilyClosedInviteIdsRef.current.clear();
    }
    fetchAllNotifications();
  }, [pathname, fetchAllNotifications]);

  useEffect(() => {
    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === "token" || e.key === "admin_token" || e.key === "user_role") {
        const newToken = getAuthToken();
        if (newToken !== lastTokenRef.current) {
          lastTokenRef.current = newToken;
          temporarilyClosedIdsRef.current.clear();
          temporarilyClosedInviteIdsRef.current.clear();
          fetchAllNotifications();
        }
      }
    };

    const handleFocus = () => {
      fetchAllNotifications();
    };

    const pollInterval = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        if (getAuthToken()) {
          fetchAllNotifications();
        }
      }
    }, 20000);

    window.addEventListener("storage", handleStorageChange);
    window.addEventListener("focus", handleFocus);
    return () => {
      clearInterval(pollInterval);
      window.removeEventListener("storage", handleStorageChange);
      window.removeEventListener("focus", handleFocus);
    };
  }, [fetchAllNotifications]);

  // Đóng Pop-up thông báo hệ thống tạm thời
  const closePopupTemporarily = useCallback(() => {
    if (activePopup) {
      temporarilyClosedIdsRef.current.add(activePopup.id);
    }
    setIsPopupOpen(false);
    setActivePopup(null);
    // Kích hoạt re-evaluate để hiện popup tiếp theo trong hàng đợi (nếu có)
    setTimeout(() => fetchAllNotifications(), 200);
  }, [activePopup, fetchAllNotifications]);

  const confirmPopupRead = useCallback(
    async (id: number) => {
      const token = getAuthToken();
      setAnnouncements((prev) =>
        prev.map((item) => (item.id === id ? { ...item, is_read: true } : item))
      );
      setAnnouncementUnreadCount((prev) => Math.max(0, prev - 1));
      setCandidateAnnouncementPopup((prev) => (prev?.id === id ? null : prev));

      if (!token) {
        saveGuestReadId(id);
      }

      try {
        const headers: Record<string, string> = { "Content-Type": "application/json" };
        if (token) headers["Authorization"] = `Bearer ${token}`;
        await fetch(`${API_URL}/api/announcements/${id}/read`, {
          method: "POST",
          headers,
        });
      } catch (err) {
        console.error("[Notifications] Confirm popup read error:", err);
      }

      setIsPopupOpen(false);
      setActivePopup(null);
      setTimeout(() => fetchAllNotifications(), 250);
    },
    [fetchAllNotifications]
  );

  // Đóng Pop-up lời mời tạm thời (bấm X hoặc Esc)
  const closeInvitationPopupTemporarily = useCallback(() => {
    if (activeInvitationPopup) {
      temporarilyClosedInviteIdsRef.current.add(activeInvitationPopup.id);
    }
    setIsInvitationPopupOpen(false);
    setActiveInvitationPopup(null);
    setInvitations((prev) => [...prev]);
  }, [activeInvitationPopup]);

  // Đánh dấu lời mời trên Pop-up đã xem (hoặc sau khi phản hồi xong) để chuyển sang popup kế tiếp
  const confirmInvitationPopupViewed = useCallback(
    async (invitationId: string, skipApiMark = false) => {
      temporarilyClosedInviteIdsRef.current.add(invitationId);
      setIsInvitationPopupOpen(false);
      setActiveInvitationPopup(null);

      setInvitations((prev) =>
        prev.map((inv) =>
          inv.id === invitationId && inv.status === "PENDING"
            ? { ...inv, status: "VIEWED" }
            : inv
        )
      );
      setInvitationUnreadCount((prev) => Math.max(0, prev - 1));

      if (!skipApiMark) {
        const token = getAuthToken();
        if (token) {
          try {
            await fetch(`${API_URL}/api/sessions/invitations/mark-viewed`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({ invitation_ids: [invitationId] }),
            });
          } catch {}
        }
      }

      setTimeout(() => fetchAllNotifications(), 250);
    },
    [fetchAllNotifications]
  );

  const markAsRead = useCallback(
    async (id: number) => {
      const target = announcements.find((a) => a.id === id);
      if (target?.is_read) return;

      const token = getAuthToken();
      setAnnouncements((prev) =>
        prev.map((item) => (item.id === id ? { ...item, is_read: true } : item))
      );
      setAnnouncementUnreadCount((prev) => Math.max(0, prev - 1));

      if (!token) {
        saveGuestReadId(id);
      }

      try {
        const headers: Record<string, string> = { "Content-Type": "application/json" };
        if (token) headers["Authorization"] = `Bearer ${token}`;
        await fetch(`${API_URL}/api/announcements/${id}/read`, {
          method: "POST",
          headers,
        });
      } catch (err) {
        console.error("[Notifications] Mark as read error:", err);
      }
    },
    [announcements]
  );

  const markInvitationsViewed = useCallback(async (invitationIds?: string[]) => {
    const token = getAuthToken();
    if (!token) return;

    if (invitationIds && invitationIds.length > 0) {
      const idSet = new Set(invitationIds);
      setInvitations((prev) =>
        prev.map((inv) =>
          idSet.has(inv.id) && inv.status === "PENDING"
            ? { ...inv, status: "VIEWED" }
            : inv
        )
      );
      setInvitationUnreadCount((prev) => Math.max(0, prev - invitationIds.length));
    } else {
      setInvitations((prev) =>
        prev.map((inv) => (inv.status === "PENDING" ? { ...inv, status: "VIEWED" } : inv))
      );
      setInvitationUnreadCount(0);
    }

    try {
      await fetch(`${API_URL}/api/sessions/invitations/mark-viewed`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(
          invitationIds && invitationIds.length > 0 ? { invitation_ids: invitationIds } : {}
        ),
      });
    } catch (err) {
      console.error("[Notifications] Mark invitations viewed error:", err);
    }
  }, []);

  const respondToInvitation = useCallback(
    async (invitationId: string, action: "ACCEPT" | "DECLINE") => {
      const token = getAuthToken();
      if (!token) {
        return { ok: false, message: "Vui lòng đăng nhập để thực hiện." };
      }

      const targetInv = invitations.find((i) => i.id === invitationId);
      try {
        const res = await fetch(`${API_URL}/api/invitations/${invitationId}/respond`, {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ action }),
        });
        const data = await res.json();
        if (res.status === 409 && data.canJoinWaitlist) {
          return {
            ok: false,
            canJoinWaitlist: true,
            sessionId: targetInv?.session_id,
            message:
              data.error ||
              "Buổi đánh đã đủ chỗ. Bạn có thể bấm Chi tiết để tham gia Hàng chờ!",
          };
        }
        if (!res.ok) {
          return {
            ok: false,
            message: data.error || "Không thể phản hồi lời mời.",
          };
        }

        await fetchAllNotifications();
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("smashteam:sessions-refresh"));
        }
        return {
          ok: true,
          sessionId: targetInv?.session_id,
          message:
            data.message ||
            (action === "ACCEPT"
              ? "Đăng ký buổi đánh thành công!"
              : "Đã bỏ qua lời mời."),
        };
      } catch {
        return { ok: false, message: "Lỗi kết nối máy chủ." };
      }
    },
    [invitations, fetchAllNotifications]
  );

  const markCommentNotificationsRead = useCallback(async (notificationIds?: string[]) => {
    const token = getAuthToken();
    if (!token) return;

    setCommentNotifications((prev) =>
      prev.map((item) => {
        if (!notificationIds || notificationIds.includes(item.id)) {
          return { ...item, is_read: true };
        }
        return item;
      })
    );
    if (!notificationIds) {
      setCommentUnreadCount(0);
    } else {
      setCommentUnreadCount((prev) => Math.max(0, prev - notificationIds.length));
    }

    try {
      const res = await fetch(`${API_URL}/api/seasons/comment-notifications/mark-read`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(notificationIds ? { notification_ids: notificationIds } : {}),
      });
      if (res.ok) {
        const d = await res.json();
        if (typeof d.unread_count === "number") {
          setCommentUnreadCount(d.unread_count);
        }
      }
    } catch {}
  }, []);

  const markAllAsRead = useCallback(async () => {
    const token = getAuthToken();
    setAnnouncements((prev) => prev.map((item) => ({ ...item, is_read: true })));
    setAnnouncementUnreadCount(0);

    if (token && invitationUnreadCount > 0) {
      markInvitationsViewed();
    }
    if (token && commentUnreadCount > 0) {
      markCommentNotificationsRead();
    }

    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (token) headers["Authorization"] = `Bearer ${token}`;
      const res = await fetch(`${API_URL}/api/announcements/read-all`, {
        method: "POST",
        headers,
      });
      if (res.ok) {
        const data = await res.json();
        if (!token && data.read_ids && Array.isArray(data.read_ids)) {
          saveAllGuestReadIds(data.read_ids);
        }
      }
    } catch {
      fetchAllNotifications();
    }
  }, [fetchAllNotifications, invitationUnreadCount, markInvitationsViewed, commentUnreadCount, markCommentNotificationsRead]);

  const openDrawer = () => setIsDrawerOpen(true);
  const closeDrawer = () => setIsDrawerOpen(false);

  const openDetail = (announcement: Announcement) => {
    setSelectedAnnouncement(announcement);
    if (!announcement.is_read) {
      markAsRead(announcement.id);
    }
  };

  const closeDetail = () => setSelectedAnnouncement(null);

  return (
    <NotificationContext.Provider
      value={{
        announcements,
        invitations,
        commentNotifications,
        announcementUnreadCount,
        invitationUnreadCount,
        commentUnreadCount,
        unreadCount,
        isLoading,
        activePopup,
        isPopupOpen,
        activeInvitationPopup,
        isInvitationPopupOpen,
        isDrawerOpen,
        selectedAnnouncement,
        openDrawer,
        closeDrawer,
        openDetail,
        closeDetail,
        closePopupTemporarily,
        confirmPopupRead,
        closeInvitationPopupTemporarily,
        confirmInvitationPopupViewed,
        markAsRead,
        markAllAsRead,
        markInvitationsViewed,
        markCommentNotificationsRead,
        respondToInvitation,
        refreshNotifications,
      }}
    >
      {children}
    </NotificationContext.Provider>
  );
}

export function useNotifications() {
  const context = useContext(NotificationContext);
  if (!context) {
    throw new Error("useNotifications must be used within a NotificationProvider");
  }
  return context;
}
