"use client";

import React, { useEffect, useState, useCallback, useMemo, useRef } from "react";
import Link from "next/link";
import { motion, AnimatePresence } from "framer-motion";
import confetti from "canvas-confetti";
import {
  Trophy, Calendar, Clock, Sparkles, Award, Gift,
  Users, CheckCircle2, Lock, Crown, Shield,
  Loader2, Play, Info, Heart,
  MessageCircle, Send, X, CornerDownRight
} from "lucide-react";
import { API_URL } from "@/app/config";
import {
  SeasonItem,
  SeasonRewardItem,
  SeasonAchievementItem,
  SeasonRecapCommentItem,
  getRankMeta,
  formatVnDate,
  getAuthHeaders,
  getSeasonStatusBadge,
  getInitials,
} from "@/app/components/seasons/seasonTypes";
import RankMaterialBadge from "@/app/components/seasons/RankMaterialBadge";
import RankRewardColumnsShowcase from "@/app/components/seasons/RankRewardColumnsShowcase";

type SubTabKey = "hall-of-fame" | "rewards" | "gallery";

interface CountdownState {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  ended: boolean;
}

function computeCountdown(
  dateStr?: string | null,
  boundary: "start" | "end" = "end"
): CountdownState {
  if (!dateStr) return { days: 0, hours: 0, minutes: 0, seconds: 0, ended: true };
  const datePart = String(dateStr).slice(0, 10);
  const timePart = boundary === "start" ? "00:00:00+07:00" : "23:59:59+07:00";
  const target = new Date(`${datePart}T${timePart}`).getTime();
  const diff = target - Date.now();
  if (diff <= 0 || Number.isNaN(diff)) {
    return { days: 0, hours: 0, minutes: 0, seconds: 0, ended: true };
  }
  return {
    days: Math.floor(diff / (1000 * 60 * 60 * 24)),
    hours: Math.floor((diff / (1000 * 60 * 60)) % 24),
    minutes: Math.floor((diff / (1000 * 60)) % 60),
    seconds: Math.floor((diff / 1000) % 60),
    ended: false,
  };
}

function PlayerAvatar({
  url,
  name,
  className = "w-10 h-10",
  textClass = "text-xs",
}: {
  url?: string | null;
  name?: string | null;
  className?: string;
  textClass?: string;
}) {
  const [failed, setFailed] = useState(false);
  if (url && !failed) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={url}
        alt={name || "VĐV"}
        onError={() => setFailed(true)}
        className={`${className} rounded-full object-cover shrink-0 bg-purple-50`}
      />
    );
  }
  return (
    <div
      className={`${className} rounded-full bg-gradient-to-br from-primary to-purple-800 flex items-center justify-center ${textClass} font-black text-white shrink-0`}
    >
      {getInitials(name)}
    </div>
  );
}

export default function SeasonTabSection() {
  const [seasons, setSeasons] = useState<SeasonItem[]>([]);
  const [selectedSeasonId, setSelectedSeasonId] = useState<number | null>(null);
  // Vinh danh (Hall of Fame) là tab đầu tiên theo yêu cầu
  const [activeTab, setActiveTab] = useState<SubTabKey>("hall-of-fame");

  const [loadingSeasons, setLoadingSeasons] = useState(true);
  const [summaryData, setSummaryData] = useState<any>(null);
  const [loadingSummary, setLoadingSummary] = useState(false);

  // Hall of Fame state & Celebration Modal
  const [hofData, setHofData] = useState<{
    competitive: SeasonAchievementItem[];
    community: SeasonAchievementItem[];
    isRealtime?: boolean;
    isLocked?: boolean;
  }>({ competitive: [], community: [] });
  const [loadingHof, setLoadingHof] = useState(false);
  const [selectedAward, setSelectedAward] = useState<SeasonAchievementItem | null>(null);

  // Gallery state & Post Comments Modal
  const [galleryData, setGalleryData] = useState<any>(null);
  const [galleryPage, setGalleryPage] = useState(1);
  const [loadingGallery, setLoadingGallery] = useState(false);
  const [selectedGalleryPost, setSelectedGalleryPost] = useState<any | null>(null);
  const [postComments, setPostComments] = useState<SeasonRecapCommentItem[]>([]);
  const [loadingComments, setLoadingComments] = useState(false);
  const [commentInput, setCommentInput] = useState("");
  const [submittingComment, setSubmittingComment] = useState(false);
  const [replyTarget, setReplyTarget] = useState<{
    rootCommentId: string;
    replyToUserId: string;
    replyToName: string;
  } | null>(null);
  const [pendingOpenPost, setPendingOpenPost] = useState<{
    seasonId: number;
    targetUserId: string;
  } | null>(null);
  const commentInputRef = useRef<HTMLInputElement | null>(null);

  // Heart burst animation + batched multi-heart queue
  const [heartBursts, setHeartBursts] = useState<Record<string, number>>({});
  const pendingHeartsRef = useRef<Record<string, number>>({});
  const heartTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  // Current viewer auth check
  const [viewerInfo, setViewerInfo] = useState<{ loggedIn: boolean; userId: string | null; role: string }>({
    loggedIn: false,
    userId: null,
    role: "",
  });

  // Claim feedback
  const [claimingId, setClaimingId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [countdown, setCountdown] = useState<CountdownState>({
    days: 0,
    hours: 0,
    minutes: 0,
    seconds: 0,
    ended: false,
  });

  const showToast = (type: "success" | "error", text: string) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 4500);
  };

  useEffect(() => {
    if (typeof window === "undefined") return;
    const token = localStorage.getItem("admin_token") || localStorage.getItem("token");
    const role = localStorage.getItem("user_role") || "";
    let uid: string | null = null;
    try {
      const rawUser = localStorage.getItem("user");
      if (rawUser) uid = JSON.parse(rawUser)?.id || null;
    } catch {}
    setViewerInfo({ loggedIn: Boolean(token), userId: uid, role });
  }, []);

  // Load seasons list
  useEffect(() => {
    let active = true;
    (async () => {
      setLoadingSeasons(true);
      try {
        const res = await fetch(`${API_URL}/api/seasons`, { cache: "no-store" });
        if (res.ok) {
          const data = await res.json();
          const list: SeasonItem[] = data.seasons || [];
          if (!active) return;
          setSeasons(list);
          const defaultSeason =
            list.find((s) => s.is_default_display) ||
            list.find((s) => s.status === "ACTIVE") ||
            list[0];
          if (defaultSeason) setSelectedSeasonId(defaultSeason.id);
        }
      } catch (e) {
        console.error("Failed to fetch seasons:", e);
      } finally {
        if (active) setLoadingSeasons(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const currentSeason = useMemo(
    () => seasons.find((s) => s.id === selectedSeasonId) || summaryData?.season || null,
    [seasons, selectedSeasonId, summaryData]
  );

  const isUnactivatedSeason =
    currentSeason?.status === "DRAFT" || currentSeason?.status === "SCHEDULED";

  // Update countdown every second:
  // - Mùa chưa kích hoạt (DRAFT/SCHEDULED): đếm ngược tới thời điểm BẮT ĐẦU KHỞI TRANH (start_date)
  // - Mùa đang diễn ra (ACTIVE/CLOSING): đếm ngược tới thời điểm KẾT THÚC MÙA GIẢI (end_date)
  useEffect(() => {
    const targetDate = isUnactivatedSeason
      ? currentSeason?.start_date
      : currentSeason?.end_date;
    const boundary: "start" | "end" = isUnactivatedSeason ? "start" : "end";
    if (!targetDate) {
      setCountdown({ days: 0, hours: 0, minutes: 0, seconds: 0, ended: true });
      return;
    }
    setCountdown(computeCountdown(targetDate, boundary));
    const t = setInterval(() => {
      setCountdown(computeCountdown(targetDate, boundary));
    }, 1000);
    return () => clearInterval(t);
  }, [currentSeason?.start_date, currentSeason?.end_date, isUnactivatedSeason]);

  // Fetch season summary
  const fetchSummary = useCallback(async (seasonId: number) => {
    setLoadingSummary(true);
    try {
      const res = await fetch(`${API_URL}/api/seasons/${seasonId}/summary`, {
        headers: getAuthHeaders(),
        cache: "no-store",
      });
      if (res.ok) {
        setSummaryData(await res.json());
      }
    } catch (e) {
      console.error("Failed to fetch summary:", e);
    } finally {
      setLoadingSummary(false);
    }
  }, []);

  useEffect(() => {
    if (selectedSeasonId) {
      fetchSummary(selectedSeasonId);
      setGalleryPage(1);
    }
  }, [selectedSeasonId, fetchSummary]);

  // Fetch Hall of Fame
  useEffect(() => {
    if (!selectedSeasonId || activeTab !== "hall-of-fame") return;
    let cancelled = false;
    (async () => {
      setLoadingHof(true);
      try {
        const res = await fetch(`${API_URL}/api/seasons/${selectedSeasonId}/achievements`, {
          cache: "no-store",
        });
        if (res.ok && !cancelled) {
          const d = await res.json();
          setHofData({
            competitive: d.competitive || [],
            community: d.community || [],
            isRealtime: Boolean(d.isRealtime),
            isLocked: Boolean(d.isLocked),
          });
        }
      } catch (e) {
        console.error(e);
      } finally {
        if (!cancelled) setLoadingHof(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedSeasonId, activeTab]);

  // Fetch Gallery
  const fetchGallery = useCallback(
    async (seasonId: number, pageNum: number) => {
      setLoadingGallery(true);
      try {
        const res = await fetch(
          `${API_URL}/api/seasons/${seasonId}/gallery?page=${pageNum}&limit=24`,
          { cache: "no-store" }
        );
        if (res.ok) {
          setGalleryData(await res.json());
        }
      } catch (e) {
        console.error(e);
      } finally {
        setLoadingGallery(false);
      }
    },
    []
  );

  useEffect(() => {
    if (!selectedSeasonId || activeTab !== "gallery") return;
    fetchGallery(selectedSeasonId, galleryPage);
  }, [selectedSeasonId, activeTab, galleryPage, fetchGallery]);

  // Mở popup vinh danh kèm hiệu ứng pháo giấy chúc mừng
  const handleOpenAwardModal = (award: SeasonAchievementItem) => {
    setSelectedAward(award);
    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (!prefersReduced) {
      confetti({
        particleCount: 55,
        spread: 75,
        origin: { y: 0.62 },
        colors: ["#7A22E0", "#FFD700", "#9D4EDD", "#F59E0B"],
      });
    }
  };

  // Thả tim nhiều lần (Multi-Heart) với optimistic UI + gom batch gửi lên server mượt mà
  const handleTapHeart = (targetUserId: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (!selectedSeasonId) return;

    // 1. Optimistic +1 trên cả danh sách Gallery lẫn Modal nếu đang mở
    setGalleryData((prev: any) => {
      if (!prev?.items) return prev;
      return {
        ...prev,
        items: prev.items.map((it: any) =>
          it.user_id === targetUserId
            ? { ...it, hearts_count: Number(it.hearts_count || 0) + 1 }
            : it
        ),
      };
    });
    setSelectedGalleryPost((prev: any) =>
      prev && prev.user_id === targetUserId
        ? { ...prev, hearts_count: Number(prev.hearts_count || 0) + 1 }
        : prev
    );

    // Hiệu ứng nảy tim
    setHeartBursts((prev) => ({ ...prev, [targetUserId]: (prev[targetUserId] || 0) + 1 }));

    // 2. Gom số lượt bấm liên tiếp trong 350ms để gửi 1 request gọn nhẹ
    pendingHeartsRef.current[targetUserId] = (pendingHeartsRef.current[targetUserId] || 0) + 1;
    if (heartTimersRef.current[targetUserId]) {
      clearTimeout(heartTimersRef.current[targetUserId]);
    }
    const seasonIdSnap = selectedSeasonId;
    heartTimersRef.current[targetUserId] = setTimeout(async () => {
      const batchCount = pendingHeartsRef.current[targetUserId] || 1;
      delete pendingHeartsRef.current[targetUserId];
      try {
        const res = await fetch(
          `${API_URL}/api/seasons/${seasonIdSnap}/gallery/${targetUserId}/heart`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json", ...getAuthHeaders() },
            body: JSON.stringify({ count: batchCount }),
          }
        );
        if (res.ok) {
          const d = await res.json();
          if (typeof d.hearts_count === "number") {
            setGalleryData((prev: any) => {
              if (!prev?.items) return prev;
              return {
                ...prev,
                items: prev.items.map((it: any) =>
                  it.user_id === targetUserId
                    ? { ...it, hearts_count: Math.max(Number(it.hearts_count || 0), d.hearts_count) }
                    : it
                ),
              };
            });
            setSelectedGalleryPost((prev: any) =>
              prev && prev.user_id === targetUserId
                ? { ...prev, hearts_count: Math.max(Number(prev.hearts_count || 0), d.hearts_count) }
                : prev
            );
          }
        }
      } catch (err) {
        console.error("Failed to send heart:", err);
      }
    }, 350);
  };

  // Mở popup chi tiết bài đăng Recap Gallery để đọc & viết bình luận (hỗ trợ trả lời dạng Facebook)
  const handleOpenGalleryPost = useCallback(async (item: any, overrideSeasonId?: number) => {
    const sid = overrideSeasonId ?? selectedSeasonId;
    setSelectedGalleryPost(item);
    setPostComments([]);
    setCommentInput("");
    setReplyTarget(null);
    if (!sid) return;
    setLoadingComments(true);
    try {
      const res = await fetch(
        `${API_URL}/api/seasons/${sid}/gallery/${item.user_id}/comments`,
        { cache: "no-store" }
      );
      if (res.ok) {
        const d = await res.json();
        setPostComments(d.comments || []);
      }
    } catch (err) {
      console.error("Failed to fetch comments:", err);
    } finally {
      setLoadingComments(false);
    }
  }, [selectedSeasonId]);

  // Đọc URL params hoặc custom event từ Chuông thông báo để mở thẳng bài đăng Recap được bình luận/trả lời
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const subtab = params.get("subtab");
    const qSeasonId = Number(params.get("seasonId") || 0);
    const qPostUserId = params.get("postUserId");
    if (subtab === "gallery") {
      setActiveTab("gallery");
    }
    if (qSeasonId > 0 && qPostUserId) {
      setSelectedSeasonId(qSeasonId);
      setActiveTab("gallery");
      setPendingOpenPost({ seasonId: qSeasonId, targetUserId: qPostUserId });
    } else {
      try {
        const stored = sessionStorage.getItem("smashteam_pending_recap_post");
        if (stored) {
          sessionStorage.removeItem("smashteam_pending_recap_post");
          const parsed = JSON.parse(stored);
          if (parsed?.seasonId && parsed?.targetUserId) {
            setSelectedSeasonId(Number(parsed.seasonId));
            setActiveTab("gallery");
            setPendingOpenPost({
              seasonId: Number(parsed.seasonId),
              targetUserId: String(parsed.targetUserId),
            });
          }
        }
      } catch {}
    }

    const handleOpenRecapPostEvent = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (detail?.seasonId && detail?.targetUserId) {
        setSelectedSeasonId(Number(detail.seasonId));
        setActiveTab("gallery");
        setPendingOpenPost({
          seasonId: Number(detail.seasonId),
          targetUserId: String(detail.targetUserId),
        });
      }
    };
    window.addEventListener("smashteam:open-recap-post", handleOpenRecapPostEvent);
    return () => {
      window.removeEventListener("smashteam:open-recap-post", handleOpenRecapPostEvent);
    };
  }, []);

  useEffect(() => {
    if (!pendingOpenPost || !galleryData?.items?.length) return;
    if (selectedSeasonId !== pendingOpenPost.seasonId) return;
    const match = galleryData.items.find(
      (it: any) => String(it.user_id) === String(pendingOpenPost.targetUserId)
    );
    if (match) {
      handleOpenGalleryPost(match, pendingOpenPost.seasonId);
      setPendingOpenPost(null);
    }
  }, [pendingOpenPost, galleryData, selectedSeasonId, handleOpenGalleryPost]);

  const handleSubmitComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSeasonId || !selectedGalleryPost || !commentInput.trim() || submittingComment) return;
    setSubmittingComment(true);
    try {
      const res = await fetch(
        `${API_URL}/api/seasons/${selectedSeasonId}/gallery/${selectedGalleryPost.user_id}/comments`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...getAuthHeaders(),
          },
          body: JSON.stringify({
            content: commentInput.trim(),
            parent_comment_id: replyTarget?.rootCommentId || null,
            reply_to_user_id: replyTarget?.replyToUserId || null,
          }),
        }
      );
      const d = await res.json();
      if (!res.ok) {
        showToast("error", d.error || "Không thể gửi bình luận.");
      } else {
        setPostComments((prev) => [...prev, d.comment]);
        setCommentInput("");
        setReplyTarget(null);
        const nextCount = d.comments_count ?? postComments.length + 1;
        setSelectedGalleryPost((prev: any) =>
          prev ? { ...prev, comments_count: nextCount } : prev
        );
        setGalleryData((prev: any) => {
          if (!prev?.items) return prev;
          return {
            ...prev,
            items: prev.items.map((it: any) =>
              it.user_id === selectedGalleryPost.user_id
                ? { ...it, comments_count: nextCount }
                : it
            ),
          };
        });
      }
    } catch (_) {
      showToast("error", "Lỗi kết nối khi gửi bình luận.");
    } finally {
      setSubmittingComment(false);
    }
  };

  // Nhóm bình luận thành cây 2 cấp giống Facebook (bình luận gốc + danh sách trả lời)
  const threadedComments = useMemo(() => {
    const roots: SeasonRecapCommentItem[] = [];
    const repliesMap: Record<string, SeasonRecapCommentItem[]> = {};
    for (const c of postComments) {
      if (!c.parent_comment_id) {
        roots.push(c);
      } else {
        if (!repliesMap[c.parent_comment_id]) repliesMap[c.parent_comment_id] = [];
        repliesMap[c.parent_comment_id].push(c);
      }
    }
    return { roots, repliesMap };
  }, [postComments]);

  const handleStartReply = (rootCommentId: string, replyToUserId: string, replyToName: string) => {
    if (!viewerInfo.loggedIn) {
      showToast("error", "Vui lòng đăng nhập để trả lời bình luận.");
      return;
    }
    setReplyTarget({ rootCommentId, replyToUserId, replyToName });
    setTimeout(() => {
      commentInputRef.current?.focus();
    }, 30);
  };

  const handleClaimReward = async (rewardId: string) => {
    if (!selectedSeasonId || claimingId) return;
    setClaimingId(rewardId);
    try {
      const res = await fetch(
        `${API_URL}/api/seasons/${selectedSeasonId}/rewards/${rewardId}/claim`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...getAuthHeaders(),
          },
        }
      );
      const data = await res.json();
      if (!res.ok) {
        showToast("error", data.error || "Không thể nhận phần thưởng.");
      } else {
        showToast("success", data.message || "Nhận thưởng mùa giải thành công!");
        await fetchSummary(selectedSeasonId);
      }
    } catch (_) {
      showToast("error", "Lỗi kết nối khi nhận phần thưởng.");
    } finally {
      setClaimingId(null);
    }
  };

  const my = summaryData?.mySummary || null;
  const seasonRewards: SeasonRewardItem[] = summaryData?.rewards || [];
  const statusInfo = currentSeason ? getSeasonStatusBadge(currentSeason.status) : null;

  // QUY TẮC NGHIÊM NGẶT: Chỉ hiển thị nút Mở Season Recap khi mùa giải đã kết thúc (CLOSING/CLOSED) VÀ Admin đã xác nhận công bố
  const canShowPersonalRecapButton = Boolean(
    currentSeason &&
      (currentSeason.status === "CLOSED" || currentSeason.status === "CLOSING") &&
      Boolean(currentSeason.recap_published_at) &&
      (!viewerInfo.loggedIn || my?.hasRecap)
  );

  return (
    <div className="space-y-4 sm:space-y-7 animate-fade-in pb-16">
      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed top-20 right-5 z-50 px-5 py-3.5 rounded-2xl shadow-xl border flex items-center gap-3 max-w-md animate-fade-in ${
            toast.type === "success"
              ? "bg-emerald-50 border-emerald-300 text-emerald-900"
              : "bg-rose-50 border-rose-300 text-rose-900"
          }`}
        >
          {toast.type === "success" ? (
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
          ) : (
            <Info className="w-5 h-5 text-rose-600 shrink-0" />
          )}
          <span className="text-sm font-bold">{toast.text}</span>
        </div>
      )}

      {/* ================= HEADER & SEASON SELECTOR (TỐI ƯU GỌN ĐẸP, CHUYỂN MÙA MƯỢT MÀ) ================= */}
      <div className="rounded-2xl sm:rounded-3xl bg-white border border-purple-100/90 shadow-sm p-4 sm:p-7 relative overflow-hidden">
        <div
          className="pointer-events-none absolute -top-24 -right-24 w-72 h-72 rounded-full blur-3xl opacity-20"
          style={{ background: "radial-gradient(circle, #7A22E0 0%, transparent 70%)" }}
        />

        {loadingSeasons ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="w-8 h-8 animate-spin text-primary" />
          </div>
        ) : !currentSeason ? (
          <div className="text-center py-12 text-slate-500 font-medium">
            Chưa có mùa giải nào được khởi tạo.
          </div>
        ) : (
          <div className="relative z-10 space-y-4">
            {/* Thanh chọn mùa giải dạng Pill hiện đại khi có từ 2 mùa trở lên */}
            {seasons.length > 1 && (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 border-b border-slate-100">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400 mr-1 shrink-0">
                  Chọn mùa:
                </span>
                {seasons.map((s) => {
                  const isSelected = s.id === selectedSeasonId;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setSelectedSeasonId(s.id)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-extrabold whitespace-nowrap transition-all cursor-pointer shrink-0 ${
                        isSelected
                          ? "bg-primary text-white shadow-sm shadow-primary/30"
                          : "bg-slate-100 hover:bg-purple-50 text-slate-600 hover:text-primary"
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          s.status === "ACTIVE"
                            ? isSelected
                              ? "bg-emerald-300 animate-pulse"
                              : "bg-emerald-500"
                            : s.status === "DRAFT" || s.status === "SCHEDULED"
                            ? isSelected
                              ? "bg-amber-300"
                              : "bg-amber-500"
                            : isSelected
                            ? "bg-purple-200"
                            : "bg-slate-400"
                        }`}
                      />
                      <span>{s.name}</span>
                    </button>
                  );
                })}
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-6 items-center">
              <div className="lg:col-span-7 space-y-2.5 sm:space-y-3.5">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-0.5 sm:py-1 rounded-full bg-purple-50 border border-purple-200 text-primary text-[11px] sm:text-xs font-black uppercase tracking-wider">
                    <Trophy className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                    Mùa Giải SmashTeam
                  </span>

                  {statusInfo && (
                    <span
                      className={`px-2.5 sm:px-3 py-0.5 sm:py-1 rounded-full border text-[11px] sm:text-xs font-bold ${statusInfo.className}`}
                    >
                      {statusInfo.label}
                    </span>
                  )}
                </div>

                <h2 className="text-xl sm:text-4xl font-black text-secondary tracking-tight leading-tight">
                  {currentSeason.name}
                </h2>

                {currentSeason.description && (
                  <p className="text-slate-500 text-xs sm:text-sm max-w-xl leading-relaxed">
                    {currentSeason.description}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11.5px] sm:text-xs text-slate-500 font-medium">
                  <span className="inline-flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-primary shrink-0" />
                    <span>
                      {formatVnDate(currentSeason.start_date)} — {formatVnDate(currentSeason.end_date)}
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Gift className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-amber-500 shrink-0" />
                    <span>Nhận thưởng theo nội dung có Rank cao hơn (Đơn / Đôi)</span>
                  </span>
                </div>

                {/* CHỈ HIỂN THỊ NÚT MỞ SEASON RECAP KHI MÙA ĐÃ KẾT THÚC VÀ ADMIN ĐÃ XÁC NHẬN HIỂN THỊ */}
                {canShowPersonalRecapButton && (
                  <div className="pt-1">
                    <Link
                      href={viewerInfo.loggedIn ? `/seasons/${currentSeason.id}/recap` : "/login"}
                      className="inline-flex items-center gap-2 px-5 py-2.5 sm:px-6 sm:py-3 rounded-2xl bg-gradient-to-r from-primary to-smash-violet hover:opacity-95 text-white font-black text-xs sm:text-sm uppercase tracking-wider shadow-md shadow-primary/30 transition-all hover:scale-[1.01]"
                    >
                      <Play className="w-4 h-4 fill-current" />
                      Mở Season Recap của bạn
                    </Link>
                  </div>
                )}
              </div>

              {/* Countdown / Season Status Card — Nền Tím Hoàng Gia & Viền Vàng Nổi Bật */}
              <div className="lg:col-span-5">
              <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#230B4A] via-[#4C1D95] to-[#7A22E0] border border-purple-400/40 p-4 sm:p-5 text-white shadow-xl shadow-purple-900/20">
                {/* Ánh sáng trang trí nổi bật */}
                <div
                  className="pointer-events-none absolute -top-12 -right-12 w-40 h-40 rounded-full blur-2xl opacity-35"
                  style={{ background: "radial-gradient(circle, #FBBF24 0%, transparent 70%)" }}
                />
                <div
                  className="pointer-events-none absolute -bottom-14 -left-10 w-44 h-44 rounded-full blur-2xl opacity-30"
                  style={{ background: "radial-gradient(circle, #C084FC 0%, transparent 70%)" }}
                />

                <div className="relative z-10">
                  <div className="flex items-center justify-between gap-2 mb-3.5">
                    <span className="text-[11px] font-black uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-amber-300" />
                      {currentSeason.status === "CLOSED"
                        ? "Mùa giải đã hoàn tất"
                        : isUnactivatedSeason
                        ? !currentSeason.start_date || countdown.ended
                          ? "Sắp khởi tranh mùa giải"
                          : "Đếm ngược khởi tranh mùa giải"
                        : !currentSeason.end_date
                        ? "Tiến trình mùa giải hiện tại"
                        : countdown.ended
                        ? "Đã đến thời điểm chốt mùa"
                        : "Thời gian còn lại của mùa giải"}
                    </span>

                    {currentSeason.status !== "CLOSED" &&
                      ((isUnactivatedSeason && currentSeason.start_date && !countdown.ended) ||
                        (!isUnactivatedSeason && currentSeason.end_date && !countdown.ended)) && (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-400/20 border border-amber-300/40 text-amber-200 text-[10px] font-black uppercase tracking-wider">
                          <span className="w-1.5 h-1.5 rounded-full bg-amber-300 animate-pulse" />
                          {isUnactivatedSeason ? "Sắp khởi tranh" : "Đếm ngược"}
                        </span>
                      )}
                  </div>

                  {currentSeason.status === "CLOSED" ? (
                    <div className="py-3.5 text-center space-y-1 bg-white/12 backdrop-blur-xs rounded-xl border border-white/20 px-3">
                      <div className="text-xl font-black text-amber-300 uppercase tracking-wide">
                        Mùa giải đã kết thúc
                      </div>
                      <p className="text-xs text-purple-100/85">
                        Danh hiệu Vinh danh và phần thưởng mùa giải đã được lưu trữ chính thức.
                      </p>
                    </div>
                  ) : isUnactivatedSeason && (!currentSeason.start_date || countdown.ended) ? (
                    <div className="py-3.5 text-center space-y-1 rounded-xl bg-white/12 backdrop-blur-xs border border-white/20 px-3">
                      <div className="text-lg sm:text-xl font-black text-amber-300 uppercase tracking-wide">
                        Sắp Khởi Tranh
                      </div>
                      <p className="text-xs text-purple-100/85">
                        {currentSeason.start_date
                          ? `Dự kiến khởi tranh từ ${formatVnDate(currentSeason.start_date)} — Chờ Ban Quản Trị kích hoạt`
                          : "Đang chờ Ban Quản Trị công bố lịch khởi tranh"}
                      </p>
                    </div>
                  ) : !isUnactivatedSeason && !currentSeason.end_date ? (
                    <div className="py-3.5 text-center space-y-1 rounded-xl bg-white/12 backdrop-blur-xs border border-white/20 px-3">
                      <div className="text-lg sm:text-xl font-black text-amber-300 uppercase tracking-wide">
                        Đang Tranh Hạng Trực Tuyến
                      </div>
                      <p className="text-xs text-purple-100/85">
                        Khởi tranh từ {formatVnDate(currentSeason.start_date)}
                      </p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-4 gap-2 sm:gap-2.5">
                      {[
                        { label: "Ngày", value: countdown.days, accent: false },
                        { label: "Giờ", value: countdown.hours, accent: false },
                        { label: "Phút", value: countdown.minutes, accent: false },
                        { label: "Giây", value: countdown.seconds, accent: true },
                      ].map((item) => (
                        <div
                          key={item.label}
                          className={`rounded-xl py-2.5 px-2 text-center backdrop-blur-xs border shadow-inner ${
                            item.accent
                              ? "bg-amber-400/20 border-amber-300/45"
                              : "bg-white/14 border-white/25"
                          }`}
                        >
                          <div
                            className={`text-2xl sm:text-3xl font-black tabular-nums leading-none ${
                              item.accent ? "text-amber-300" : "text-white"
                            }`}
                            style={{ fontFamily: "'Barlow Condensed', sans-serif" }}
                          >
                            {String(item.value).padStart(2, "0")}
                          </div>
                          <div
                            className={`text-[10px] font-extrabold uppercase tracking-wider mt-1 ${
                              item.accent ? "text-amber-200/90" : "text-purple-200/90"
                            }`}
                          >
                            {item.label}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="mt-3.5 pt-3 border-t border-white/15 grid grid-cols-2 gap-2.5 text-xs">
                    <div className="bg-black/20 rounded-xl p-2.5 border border-white/12">
                      <div className="text-purple-200/80 text-[11px] font-medium">
                        Điều kiện nhận thưởng
                      </div>
                      <div className="text-white font-black mt-0.5">≥ 5 buổi &amp; ≥ 25 trận</div>
                    </div>
                    <div className="bg-black/20 rounded-xl p-2.5 border border-white/12">
                      <div className="text-purple-200/80 text-[11px] font-medium">
                        Quy tắc xét thưởng
                      </div>
                      <div className="text-amber-300 font-black mt-0.5">Rank cao hơn (Đơn/Đôi)</div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
          </div>
        )}
      </div>

      {/* ================= PERSONAL PROGRESS CARD (IF LOGGED IN) ================= */}
      {my && (
        <div className="rounded-2xl sm:rounded-3xl bg-white border border-purple-100/90 p-3.5 sm:p-6 shadow-sm">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 sm:gap-4 pb-3 sm:pb-4 border-b border-slate-100">
            <div className="flex items-center gap-3">
              <PlayerAvatar
                url={my.user.avatar_url}
                name={my.user.full_name}
                className="w-11 h-11 sm:w-13 sm:h-13 border-2 border-purple-200"
                textClass="text-sm sm:text-base"
              />
              <div>
                <div className="text-[10px] sm:text-[11px] text-primary font-black uppercase tracking-wider">
                  Tiến độ mùa giải của bạn
                </div>
                <h3 className="text-base sm:text-lg font-black text-secondary leading-tight">
                  {my.user.full_name}
                </h3>
              </div>
            </div>

            {(() => {
              return (
                <div className="flex items-center justify-between sm:justify-start gap-3 px-3.5 py-2 sm:px-4 sm:py-2.5 rounded-xl sm:rounded-2xl bg-purple-50/70 border border-purple-200/80">
                  <div>
                    <div className="text-[10.5px] sm:text-[11px] text-slate-500 font-semibold mb-0.5 sm:mb-1">
                      Bậc xét thưởng (
                      {my.higherReward?.rewardMode === "singles" ? "Nội dung Đơn" : "Nội dung Đôi"})
                    </div>
                    <RankMaterialBadge
                      rank={my.higherReward?.rewardRank}
                      elo={my.higherReward?.rewardElo}
                      showElo
                      size="sm"
                    />
                  </div>
                </div>
              );
            })()}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 sm:gap-4 pt-3 sm:pt-4">
            <div className="lg:col-span-6 grid grid-cols-2 gap-2.5 sm:gap-3">
              {[
                { key: "doubles", label: "Nội dung Đôi", data: my.doubles },
                { key: "singles", label: "Nội dung Đơn", data: my.singles },
              ].map((m) => {
                const meta = getRankMeta(m.data.rank, m.data.elo);
                const isHigher = my.higherReward?.rewardMode === m.key;
                return (
                  <div
                    key={m.key}
                    className={`rounded-xl sm:rounded-2xl p-3 sm:p-4 border transition-all ${
                      isHigher
                        ? "bg-purple-50/40 border-primary/40 shadow-xs"
                        : "bg-slate-50/70 border-slate-200/80"
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-[11px] sm:text-xs font-bold text-slate-500">{m.label}</span>
                      {isHigher && (
                        <span className="text-[9px] sm:text-[10px] font-black uppercase px-1.5 sm:px-2 py-0.5 rounded-full bg-primary text-white">
                          Cao hơn
                        </span>
                      )}
                    </div>
                    <div
                      className="text-2xl sm:text-3xl font-black text-secondary tabular-nums leading-tight"
                      style={{ fontFamily: "'Barlow Condensed', sans-serif" }}
                    >
                      {m.data.elo}{" "}
                      <span className="text-[11px] sm:text-xs font-semibold text-slate-400">ELO</span>
                    </div>
                    <div className="flex items-center justify-between mt-1.5 sm:mt-2 text-[11px] sm:text-xs gap-1">
                      <RankMaterialBadge rank={meta.key} size="xs" />
                      <span className="text-slate-500 font-semibold">
                        {m.data.position ? `#${m.data.position}` : `${m.data.matches} trận`}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="lg:col-span-6 rounded-2xl p-4 bg-slate-50/80 border border-slate-200/80 flex flex-col justify-between space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black uppercase tracking-wider text-secondary">
                  Điều kiện nhận thưởng mùa giải
                </span>
                {my.rewardEligible ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-700 text-xs font-bold">
                    <CheckCircle2 className="w-3.5 h-3.5" /> Đủ điều kiện
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-700 text-xs font-bold">
                    Đang tích lũy
                  </span>
                )}
              </div>

              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-slate-500 font-medium">Buổi điểm danh hợp lệ</span>
                  <span className="font-black text-secondary">
                    {my.validAttendance} / {my.eligibilityThresholds?.minAttendance || 5} buổi
                  </span>
                </div>
                <div className="h-2 rounded-full bg-slate-200 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${
                      my.validAttendance >= (my.eligibilityThresholds?.minAttendance || 5)
                        ? "bg-emerald-500"
                        : "bg-amber-500"
                    }`}
                    style={{
                      width: `${Math.min(
                        100,
                        Math.round(
                          (my.validAttendance / (my.eligibilityThresholds?.minAttendance || 5)) *
                            100
                        )
                      )}%`,
                    }}
                  />
                </div>
              </div>

              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-slate-500 font-medium">Tổng số trận thi đấu (Đơn + Đôi)</span>
                  <span className="font-black text-secondary">
                    {my.totalMatches} / {my.eligibilityThresholds?.minMatches || 25} trận
                  </span>
                </div>
                <div className="h-2 rounded-full bg-slate-200 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${
                      my.totalMatches >= (my.eligibilityThresholds?.minMatches || 25)
                        ? "bg-emerald-500"
                        : "bg-primary"
                    }`}
                    style={{
                      width: `${Math.min(
                        100,
                        Math.round(
                          (my.totalMatches / (my.eligibilityThresholds?.minMatches || 25)) * 100
                        )
                      )}%`,
                    }}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================= SUB-TAB NAVIGATION (VINH DANH -> PHẦN THƯỞNG -> RECAP GALLERY) ================= */}
      <div className="flex items-center gap-1 sm:gap-2 p-1 sm:p-1.5 rounded-2xl bg-slate-100 border border-slate-200/80 w-full sm:w-fit overflow-x-auto">
        {[
          { key: "hall-of-fame" as SubTabKey, label: "Vinh danh (Hall of Fame)", shortLabel: "Vinh danh", icon: Award },
          { key: "rewards" as SubTabKey, label: "Phần thưởng Mùa giải", shortLabel: "Phần thưởng", icon: Gift },
          { key: "gallery" as SubTabKey, label: "Recap Gallery", shortLabel: "Recap", icon: Sparkles },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              onClick={() => setActiveTab(tab.key)}
              className={`flex-1 sm:flex-none flex items-center justify-center gap-1.5 sm:gap-2 px-2.5 py-2 sm:px-4 sm:py-2.5 rounded-xl text-[11px] sm:text-sm font-bold whitespace-nowrap transition-all cursor-pointer ${
                active
                  ? "bg-primary text-white shadow-md shadow-primary/30"
                  : "text-slate-600 hover:text-secondary hover:bg-white/70"
              }`}
            >
              <Icon className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
              <span className="sm:hidden">{tab.shortLabel}</span>
              <span className="hidden sm:inline">{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* ================= TAB 1: HALL OF FAME (VINH DANH) ================= */}
      {activeTab === "hall-of-fame" && (
        <div className="space-y-5 sm:space-y-8">
          <div className="flex items-center justify-between flex-wrap gap-2">
            {hofData.isRealtime ? (
              <span className="inline-flex items-center gap-1.5 sm:gap-2 px-2.5 py-1 sm:px-3.5 sm:py-1.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10.5px] sm:text-xs font-extrabold">
                <span className="w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full bg-emerald-500 animate-pulse shrink-0" />
                Đang cập nhật Realtime theo từng trận đấu &amp; buổi điểm danh trong mùa
              </span>
            ) : hofData.isLocked ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 sm:px-3.5 sm:py-1.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[10.5px] sm:text-xs font-extrabold">
                <Lock className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-amber-600 shrink-0" />
                Đã chốt &amp; khóa sổ danh hiệu cuối mùa giải
              </span>
            ) : null}
          </div>
          {loadingHof ? (
            <div className="flex justify-center py-14">
              <Loader2 className="w-8 h-8 animate-spin text-primary" />
            </div>
          ) : hofData.competitive.length === 0 && hofData.community.length === 0 ? (
            <div className="rounded-3xl bg-white border border-purple-100 p-10 sm:p-12 text-center space-y-2 shadow-sm">
              <Award className="w-12 h-12 text-primary/50 mx-auto" />
              <div className="text-secondary font-black text-lg">
                Bảng Vinh Danh đang chờ xướng tên
              </div>
              <p className="text-xs sm:text-sm text-slate-500 max-w-md mx-auto">
                Các danh hiệu Thi đấu và Cộng đồng xuất sắc nhất của mùa giải sẽ được vinh danh tại đây.
              </p>
            </div>
          ) : (
            <>
              {[
                {
                  title: "Danh hiệu Thi đấu Xuất sắc",
                  icon: Trophy,
                  accent: "amber",
                  items: hofData.competitive,
                },
                {
                  title: "Danh hiệu Ấn tượng Cộng đồng",
                  icon: Users,
                  accent: "purple",
                  items: hofData.community,
                },
              ]
                .filter((sec) => sec.items.length > 0)
                .map((sec) => {
                  const SecIcon = sec.icon;
                  return (
                    <div key={sec.title} className="space-y-2.5 sm:space-y-4">
                      <h3 className="text-base sm:text-2xl font-black text-secondary flex items-center gap-2 sm:gap-2.5">
                        <span
                          className={`w-7 h-7 sm:w-9 sm:h-9 rounded-lg sm:rounded-xl flex items-center justify-center shrink-0 ${
                            sec.accent === "amber"
                              ? "bg-amber-100 text-amber-600"
                              : "bg-purple-100 text-primary"
                          }`}
                        >
                          <SecIcon className="w-4 h-4 sm:w-5 sm:h-5" />
                        </span>
                        {sec.title}
                      </h3>

                      <div className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-5">
                        {sec.items.map((a) => {
                          const badgeText = a.card_badge || (sec.accent === "amber" ? "VINH DANH THI ĐẤU" : "VINH DANH CỘNG ĐỒNG");
                          const isTop1 = badgeText === "TOP 1";
                          const isTop2 = badgeText === "TOP 2";
                          const isTop3 = badgeText === "TOP 3";

                          const badgeStyle = isTop1
                            ? {
                                background: "linear-gradient(135deg, #92400E 0%, #F59E0B 35%, #FEF08A 55%, #D97706 100%)",
                                color: "#451A03",
                                boxShadow: "0 3px 12px rgba(245,158,11,0.38)",
                              }
                            : isTop2
                            ? {
                                background: "linear-gradient(135deg, #475569 0%, #CBD5E1 40%, #F8FAFC 60%, #64748B 100%)",
                                color: "#0F172A",
                                boxShadow: "0 3px 10px rgba(100,116,139,0.28)",
                              }
                            : isTop3
                            ? {
                                background: "linear-gradient(135deg, #7C2D12 0%, #EA580C 42%, #FDBA74 62%, #9A3412 100%)",
                                color: "#FFF7ED",
                                boxShadow: "0 3px 10px rgba(194,65,12,0.3)",
                              }
                            : undefined;

                          const ringClass = isTop1
                            ? "from-amber-300 via-yellow-500 to-amber-600"
                            : isTop2
                            ? "from-slate-300 via-slate-100 to-slate-500"
                            : isTop3
                            ? "from-orange-300 via-amber-600 to-orange-800"
                            : "from-primary via-smash-violet to-amber-400";

                          const primaryMetric = a.card_value || a.metric_value || "";
                          const subLabel = a.card_sub_label || a.metric_label || "";

                          return (
                            <button
                              key={a.id}
                              type="button"
                              onClick={() => handleOpenAwardModal(a)}
                              className="group w-full rounded-2xl sm:rounded-3xl bg-white border border-purple-100/90 hover:border-primary/50 px-2.5 py-3 sm:px-6 sm:py-6 shadow-sm hover:shadow-xl transition-all duration-300 hover:-translate-y-1 flex flex-col items-center text-center justify-between cursor-pointer relative overflow-hidden"
                            >
                              {/* Top subtle glow */}
                              <div
                                className="pointer-events-none absolute -top-14 left-1/2 -translate-x-1/2 w-32 sm:w-48 h-20 sm:h-28 rounded-full blur-2xl opacity-25 group-hover:opacity-55 transition-opacity"
                                style={{
                                  background: isTop1
                                    ? "radial-gradient(circle, #F59E0B, transparent)"
                                    : "radial-gradient(circle, #7A22E0, transparent)",
                                }}
                              />

                              {/* HEADER CĂN GIỮA: HUY HIỆU + TÊN DANH HIỆU GỌN GÀNG TRÊN MOBILE */}
                              <div className="w-full flex flex-col items-center text-center space-y-1.5 sm:space-y-2.5">
                                <span
                                  style={badgeStyle}
                                  className={`inline-flex items-center justify-center gap-1 sm:gap-1.5 px-2 py-0.5 sm:px-3.5 sm:py-1 rounded-full text-[9px] sm:text-[11px] font-black uppercase tracking-[0.06em] sm:tracking-[0.12em] max-w-full ${
                                    !badgeStyle
                                      ? sec.accent === "amber"
                                        ? "bg-amber-50 text-amber-700 border border-amber-200"
                                        : "bg-purple-50 text-primary border border-purple-200"
                                      : ""
                                  }`}
                                >
                                  <Crown className="w-2.5 h-2.5 sm:w-3.5 sm:h-3.5 shrink-0" />
                                  <span className="truncate">{badgeText}</span>
                                </span>

                                <h4 className="text-[12px] sm:text-[18px] font-extrabold text-secondary text-center leading-tight sm:leading-snug tracking-normal group-hover:text-primary transition-colors px-0.5 sm:px-1 line-clamp-2 min-h-[2rem] sm:min-h-0 flex items-center justify-center">
                                  {a.display_title || a.award_title}
                                </h4>
                              </div>

                              {/* KHU VỰC AVATAR CĂN GIỮA TUYỆT ĐỐI */}
                              <div className="my-2.5 sm:my-5 flex flex-col items-center justify-center w-full">
                                <div className="flex items-center justify-center gap-1.5 sm:gap-4 mb-1.5 sm:mb-3">
                                  <div className={`p-[2px] sm:p-[3px] rounded-full bg-gradient-to-tr ${ringClass} shadow-sm sm:shadow-md`}>
                                    <PlayerAvatar
                                      url={a.avatar_url}
                                      name={a.full_name}
                                      className={`${a.partner_full_name ? "w-10 h-10" : "w-12 h-12"} sm:w-[74px] sm:h-[74px] border-2 border-white`}
                                      textClass="text-xs sm:text-lg"
                                    />
                                  </div>
                                  {a.partner_full_name && (
                                    <div className={`p-[2px] sm:p-[3px] rounded-full bg-gradient-to-tr ${ringClass} shadow-sm sm:shadow-md`}>
                                      <PlayerAvatar
                                        url={a.partner_avatar_url}
                                        name={a.partner_full_name}
                                        className="w-10 h-10 sm:w-[74px] sm:h-[74px] border-2 border-white"
                                        textClass="text-xs sm:text-lg"
                                      />
                                    </div>
                                  )}
                                </div>

                                <div className="text-[11.5px] sm:text-[15px] font-bold text-slate-800 text-center leading-tight sm:leading-relaxed max-w-full sm:max-w-[250px] mx-auto line-clamp-2">
                                  {a.full_name}
                                  {a.partner_full_name ? ` & ${a.partner_full_name}` : ""}
                                </div>
                              </div>

                              {/* SỐ LIỆU CHÍNH GỌN GÀNG, CĂN GIỮA, KHÔNG PHÔ */}
                              {primaryMetric ? (
                                <div className="w-full rounded-xl sm:rounded-2xl bg-slate-50/90 group-hover:bg-purple-50/60 border border-slate-200/80 group-hover:border-purple-200 py-1.5 px-2 sm:py-3 sm:px-4 flex flex-col items-center justify-center text-center transition-colors">
                                  <div className="text-[13px] sm:text-2xl font-black text-primary leading-tight tracking-normal tabular-nums truncate max-w-full">
                                    {primaryMetric}
                                  </div>
                                  {subLabel && (
                                    <div className="text-[8.5px] sm:text-[10.5px] font-bold uppercase tracking-[0.04em] sm:tracking-[0.1em] text-slate-400 mt-0.5 sm:mt-1 truncate max-w-full">
                                      {subLabel}
                                    </div>
                                  )}
                                </div>
                              ) : (
                                <div className="w-full rounded-xl sm:rounded-2xl bg-purple-50/70 border border-purple-100 py-1.5 px-2 sm:py-2.5 sm:px-4 text-[10px] sm:text-xs font-extrabold uppercase tracking-wider text-primary text-center">
                                  Gương mặt tiêu biểu
                                </div>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
            </>
          )}
        </div>
      )}

      {/* ================= TAB 2: PHẦN THƯỞNG MÙA GIẢI (6 CỘT RANK TỪ THẤP -> CAO, NHẬN 1 LẦN Ở RANK CAO NHẤT) ================= */}
      {activeTab === "rewards" && (
        <div className="space-y-8">
          {loadingSummary ? (
            <div className="flex justify-center py-12">
              <Loader2 className="w-7 h-7 animate-spin text-primary" />
            </div>
          ) : (
            <>
              <RankRewardColumnsShowcase
                season={currentSeason}
                rewards={my?.myRewards || seasonRewards}
                mySummary={my}
                claimingId={claimingId}
                onClaimReward={handleClaimReward}
              />

              {/* Quy tắc Soft Reset ELO */}
              <div className="rounded-2xl sm:rounded-3xl bg-white border border-purple-100 p-3.5 sm:p-6 shadow-sm">
                <div className="flex items-center gap-2 mb-1.5 sm:mb-2.5">
                  <Shield className="w-4 h-4 sm:w-5 sm:h-5 text-primary shrink-0" />
                  <h3 className="text-sm sm:text-xl font-black text-secondary">
                    Quy tắc Soft Reset ELO khi sang Mùa Mới
                  </h3>
                </div>
                <p className="text-[11px] sm:text-sm text-slate-500 mb-3 sm:mb-4 leading-relaxed">
                  Sau khi kết thúc mùa giải, hệ thống áp dụng Soft Reset cho cả nội dung Đơn và Đôi để tạo sân chơi công bằng ở mùa mới. Lịch sử ELO và thứ hạng mùa cũ luôn được lưu giữ vĩnh viễn.
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3">
                  {[
                    { from: "ELO < 950", to: "Giữ nguyên", note: "Bảo toàn cho người mới" },
                    { from: "950 — 1199", to: "950 ELO", note: "Khởi động lại nhóm Bạc/Đồng" },
                    { from: "1200 — 1599", to: "1050 ELO", note: "Giữ lợi thế nhóm Vàng/Bạch Kim" },
                    { from: "ELO ≥ 1600", to: "1150 ELO", note: "Đặc quyền Kim Cương/Thách Đấu" },
                  ].map((r) => (
                    <div
                      key={r.from}
                      className="rounded-xl sm:rounded-2xl bg-purple-50/50 border border-purple-100 p-2.5 sm:p-3.5"
                    >
                      <div className="text-[10.5px] sm:text-xs text-slate-500 font-bold">{r.from}</div>
                      <div
                        className="text-lg sm:text-2xl font-black text-primary mt-0.5 leading-tight"
                        style={{ fontFamily: "'Barlow Condensed', sans-serif" }}
                      >
                        → {r.to}
                      </div>
                      <div className="text-[10px] sm:text-[11px] text-slate-500 mt-0.5 sm:mt-1 leading-tight">{r.note}</div>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* ================= TAB 4: RECAP GALLERY (MULTI-HEART + BÌNH LUẬN TRONG POPUP) ================= */}
      {activeTab === "gallery" && (
        <div className="space-y-5">
          <div>
            <h3 className="text-xl sm:text-2xl font-black text-secondary">
              SmashTeam Season Recap Gallery
            </h3>
            <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
              Thả tim cổ vũ không giới hạn và bấm vào từng bài đăng để đọc hoặc để lại bình luận chúc mừng đồng đội!
            </p>
          </div>

          {loadingGallery ? (
            <div className="flex justify-center py-12">
              <Loader2 className="w-7 h-7 animate-spin text-primary" />
            </div>
          ) : !galleryData?.items?.length ? (
            <div className="rounded-3xl bg-white border border-purple-100 p-12 text-center space-y-2 shadow-sm">
              <Sparkles className="w-10 h-10 text-primary/40 mx-auto" />
              <div className="text-secondary font-black">
                Chưa có bài đăng Recap công khai nào trong Gallery
              </div>
              <p className="text-xs text-slate-500">
                Khi mùa giải kết thúc, thành viên bật tùy chọn &ldquo;Chia sẻ lên Recap Gallery&rdquo; sẽ xuất hiện tại đây!
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {galleryData.items.map((item: any) => {
                const meta = getRankMeta(item.reward_rank, item.reward_elo);
                const identityTitle = item.season_identity?.title || "SMASH COMPETITOR";
                const burstTick = heartBursts[item.user_id] || 0;
                return (
                  <div
                    key={item.user_id}
                    onClick={() => handleOpenGalleryPost(item)}
                    className="group relative rounded-3xl bg-white border-2 border-purple-100 hover:border-primary/60 p-5 transition-all hover:-translate-y-1 shadow-sm hover:shadow-lg cursor-pointer flex flex-col justify-between"
                  >
                    {item.is_featured_in_gallery && (
                      <span className="absolute top-3.5 right-3.5 px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-black uppercase">
                        Nổi bật
                      </span>
                    )}

                    <div>
                      <div className="flex items-center gap-3.5 mb-3.5">
                        <PlayerAvatar
                          url={item.avatar_url}
                          name={item.full_name}
                          className="w-12 h-12 border-2 border-purple-200"
                          textClass="text-sm"
                        />
                        <div className="min-w-0">
                          <div className="font-black text-secondary truncate mb-1">
                            {item.full_name}
                          </div>
                          <RankMaterialBadge
                            rank={meta.key}
                            elo={item.reward_elo}
                            showElo
                            size="xs"
                          />
                        </div>
                      </div>

                      <div
                        className="text-xl font-black uppercase tracking-wide text-primary mb-3"
                        style={{ fontFamily: "'Barlow Condensed', sans-serif" }}
                      >
                        {identityTitle}
                      </div>

                      <div className="grid grid-cols-3 gap-2 text-center bg-slate-50 border border-slate-100 rounded-2xl p-2.5 text-xs">
                        <div>
                          <div className="text-secondary font-black text-sm">
                            {item.total_matches}
                          </div>
                          <div className="text-[10px] text-slate-400 font-semibold">Trận</div>
                        </div>
                        <div>
                          <div className="text-secondary font-black text-sm">
                            {Math.round(Number(item.overall_win_rate || 0))}%
                          </div>
                          <div className="text-[10px] text-slate-400 font-semibold">Thắng</div>
                        </div>
                        <div>
                          <div className="text-secondary font-black text-sm">
                            {item.valid_attendance_sessions}
                          </div>
                          <div className="text-[10px] text-slate-400 font-semibold">Buổi</div>
                        </div>
                      </div>
                    </div>

                    {/* FOOTER THẺ GALLERY: CHỈ HIỂN THỊ SỐ TIM (NÚT THẢ TIM NHIỀU LẦN) & SỐ BÌNH LUẬN */}
                    <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={(e) => handleTapHeart(item.user_id, e)}
                          className="relative inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-rose-50 hover:bg-rose-100 active:scale-110 border border-rose-200 text-rose-600 text-xs font-black transition-all cursor-pointer"
                          title="Thả tim (có thể bấm nhiều lần!)"
                        >
                          <Heart className="w-3.5 h-3.5 fill-rose-500 text-rose-500" />
                          <span className="tabular-nums">{item.hearts_count || 0}</span>
                          {burstTick > 0 && (
                            <span
                              key={burstTick}
                              className="pointer-events-none absolute -top-5 left-1/2 -translate-x-1/2 text-[11px] font-black text-rose-500 animate-bounce"
                            >
                              +1 ❤️
                            </span>
                          )}
                        </button>

                        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-slate-100 text-slate-600 text-xs font-bold">
                          <MessageCircle className="w-3.5 h-3.5 text-primary" />
                          <span className="tabular-nums">{item.comments_count || 0} bình luận</span>
                        </span>
                      </div>

                      <span className="text-[11px] font-bold text-primary group-hover:underline">
                        Chi tiết →
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ================= POPUP 1: HIỆU ỨNG VINH DANH HALL OF FAME ================= */}
      <AnimatePresence>
        {selectedAward && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setSelectedAward(null)}
            className="fixed inset-0 z-50 bg-secondary/75 backdrop-blur-md flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.86, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 15 }}
              transition={{ type: "spring", stiffness: 320, damping: 24 }}
              onClick={(e) => e.stopPropagation()}
              className="relative max-w-lg w-full rounded-[32px] bg-gradient-to-b from-[#171130] via-[#120E24] to-[#0c0a1a] border-2 border-amber-400/70 text-white p-7 sm:p-9 shadow-[0_0_80px_rgba(122,34,224,0.55)] text-center overflow-hidden"
            >
              {/* Hiệu ứng ánh sáng vinh danh xoay & tỏa hào quang */}
              <div
                className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-96 h-96 rounded-full blur-3xl opacity-40"
                style={{
                  background:
                    "radial-gradient(circle, rgba(255,215,0,0.65) 0%, rgba(122,34,224,0.4) 45%, transparent 75%)",
                }}
              />

              <button
                type="button"
                onClick={() => setSelectedAward(null)}
                className="absolute top-4 right-4 p-2 rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer z-20"
                aria-label="Đóng vinh danh"
              >
                <X className="w-5 h-5" />
              </button>

              <div className="relative z-10 space-y-5">
                {/* Huy hiệu Cúp Vinh Danh */}
                <motion.div
                  initial={{ scale: 0.5, rotate: -12 }}
                  animate={{ scale: 1, rotate: 0 }}
                  transition={{ type: "spring", stiffness: 260, damping: 16 }}
                  className="w-16 h-16 mx-auto rounded-2xl bg-gradient-to-br from-amber-300 via-amber-500 to-yellow-600 flex items-center justify-center shadow-[0_0_35px_rgba(255,215,0,0.6)]"
                >
                  <Trophy className="w-9 h-9 text-slate-950" />
                </motion.div>

                  <div className="space-y-1.5">
                    <div className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-amber-400/20 border border-amber-300/50 text-amber-300 text-xs font-black uppercase tracking-widest">
                      <Sparkles className="w-3.5 h-3.5" />
                      {currentSeason?.name || "Bảng Vinh Danh Mùa Giải"}
                    </div>

                    <h3 className="text-2xl sm:text-3xl font-black uppercase tracking-wide text-transparent bg-clip-text bg-gradient-to-r from-amber-200 via-yellow-400 to-amber-200 pt-1 leading-snug">
                      {selectedAward.display_title || selectedAward.award_title}
                    </h3>
                  </div>

                  {/* AVATAR LỚN RỰC RỠ + HUY HIỆU RANK CHẤT LIỆU KIM LOẠI/ĐÁ QUÝ */}
                  <div className="py-1 flex flex-col items-center">
                    <div className="flex items-center justify-center gap-5">
                      <motion.div
                        animate={{ y: [0, -5, 0] }}
                        transition={{ duration: 3, repeat: Infinity, ease: "easeInOut" }}
                        className="p-1.5 rounded-full bg-gradient-to-tr from-amber-400 via-yellow-200 to-smash-violet shadow-[0_0_35px_rgba(255,215,0,0.45)]"
                      >
                        <PlayerAvatar
                          url={selectedAward.avatar_url}
                          name={selectedAward.full_name}
                          className="w-24 h-24 sm:w-28 sm:h-28 border-4 border-[#120E24]"
                          textClass="text-2xl"
                        />
                      </motion.div>

                      {selectedAward.partner_full_name && (
                        <motion.div
                          animate={{ y: [0, -5, 0] }}
                          transition={{ duration: 3, repeat: Infinity, ease: "easeInOut", delay: 0.3 }}
                          className="p-1.5 rounded-full bg-gradient-to-tr from-amber-400 via-yellow-200 to-smash-violet shadow-[0_0_35px_rgba(255,215,0,0.45)]"
                        >
                          <PlayerAvatar
                            url={selectedAward.partner_avatar_url}
                            name={selectedAward.partner_full_name}
                            className="w-24 h-24 sm:w-28 sm:h-28 border-4 border-[#120E24]"
                            textClass="text-2xl"
                          />
                        </motion.div>
                      )}
                    </div>

                    <div className="text-xl sm:text-2xl font-black text-white mt-3.5 leading-snug">
                      {selectedAward.full_name}
                      {selectedAward.partner_full_name ? ` & ${selectedAward.partner_full_name}` : ""}
                    </div>

                    {/* Hiển thị Mức Rank chất liệu kim loại (Vàng / Bạch Kim / Kim Cương...) cho cá nhân */}
                    {selectedAward.detail_rank_key && (
                      <div className="mt-3">
                        <RankMaterialBadge
                          rank={selectedAward.detail_rank_key}
                          elo={selectedAward.detail_elo}
                          showElo
                          size="md"
                        />
                      </div>
                    )}
                  </div>

                  {/* BẢNG THÔNG SỐ CHI TIẾT (TRẬN, THẮNG, THUA, TỶ LỆ THẮNG, ELO...) */}
                  {Array.isArray(selectedAward.detail_stats) && selectedAward.detail_stats.length > 0 ? (
                    <div className="grid grid-cols-2 gap-2.5 text-center">
                      {selectedAward.detail_stats.map((st, idx) => (
                        <div
                          key={idx}
                          className="rounded-2xl bg-white/[0.08] border border-amber-300/25 py-3 px-3 backdrop-blur-xs"
                        >
                          <div className="text-[10.5px] font-bold uppercase tracking-wider text-amber-200/80">
                            {st.label}
                          </div>
                          <div className="text-base sm:text-lg font-black text-white mt-1 tabular-nums">
                            {st.value}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : selectedAward.metric_value ? (
                    <div className="rounded-2xl bg-white/10 border border-amber-300/40 py-4 px-6 backdrop-blur-xs">
                      {selectedAward.metric_label && (
                        <div className="text-xs font-bold uppercase tracking-widest text-amber-200/90 mb-1">
                          {selectedAward.metric_label}
                        </div>
                      )}
                      <div className="text-3xl sm:text-4xl font-black text-amber-300 leading-tight">
                        {selectedAward.metric_value}
                      </div>
                    </div>
                  ) : null}

                  {/* MÔ TẢ CHI TIẾT TRONG POPUP */}
                  {(selectedAward.detail_description || selectedAward.award_description) && (
                    <p className="text-xs sm:text-sm text-slate-300/95 leading-relaxed bg-white/[0.05] border border-white/10 rounded-2xl px-4 py-3">
                      {selectedAward.detail_description || selectedAward.award_description}
                    </p>
                  )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ================= POPUP 2: CHI TIẾT BÀI ĐĂNG RECAP GALLERY & BÌNH LUẬN ================= */}
      <AnimatePresence>
        {selectedGalleryPost && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setSelectedGalleryPost(null)}
            className="fixed inset-0 z-50 bg-secondary/70 backdrop-blur-sm flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 16 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 12 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-3xl max-w-xl w-full max-h-[88vh] flex flex-col overflow-hidden shadow-2xl border border-purple-100"
            >
              {/* Modal Header */}
              <div className="p-5 border-b border-slate-100 flex items-center justify-between gap-3 bg-gradient-to-r from-purple-50/80 via-white to-purple-50/40">
                <div className="flex items-center gap-3 min-w-0">
                  <PlayerAvatar
                    url={selectedGalleryPost.avatar_url}
                    name={selectedGalleryPost.full_name}
                    className="w-12 h-12 border-2 border-purple-200"
                    textClass="text-sm"
                  />
                  <div className="min-w-0">
                    <h4 className="font-black text-secondary text-base truncate mb-1">
                      {selectedGalleryPost.full_name}
                    </h4>
                    <RankMaterialBadge
                      rank={selectedGalleryPost.reward_rank}
                      elo={selectedGalleryPost.reward_elo}
                      showElo
                      size="xs"
                    />
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <Link
                    href={`/seasons/${selectedSeasonId}/recap?userId=${selectedGalleryPost.user_id}`}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-primary hover:bg-purple-700 text-white text-xs font-bold transition-colors"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    Mở 10 chương Recap
                  </Link>
                  <button
                    type="button"
                    onClick={() => setSelectedGalleryPost(null)}
                    className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Scrollable Body: Post Highlights + Comments */}
              <div className="flex-1 overflow-y-auto p-5 space-y-5">
                {/* Summary Banner */}
                <div className="rounded-2xl bg-gradient-to-br from-secondary via-[#1A1333] to-purple-950 text-white p-5 space-y-3">
                  <div className="text-[10px] font-black uppercase tracking-widest text-amber-300">
                    DANH HIỆU MÙA GIẢI
                  </div>
                  <div
                    className="text-3xl font-black uppercase tracking-wide leading-none"
                    style={{ fontFamily: "'Barlow Condensed', sans-serif" }}
                  >
                    {selectedGalleryPost.season_identity?.title || "SMASH COMPETITOR"}
                  </div>
                  <div className="grid grid-cols-4 gap-2 pt-2 text-center">
                    <div className="rounded-xl bg-white/10 p-2">
                      <div className="text-lg font-black">{selectedGalleryPost.total_matches}</div>
                      <div className="text-[10px] text-slate-300">Trận</div>
                    </div>
                    <div className="rounded-xl bg-white/10 p-2">
                      <div className="text-lg font-black text-amber-300">
                        {Math.round(Number(selectedGalleryPost.overall_win_rate || 0))}%
                      </div>
                      <div className="text-[10px] text-slate-300">Tỷ lệ thắng</div>
                    </div>
                    <div className="rounded-xl bg-white/10 p-2">
                      <div className="text-lg font-black">
                        {selectedGalleryPost.valid_attendance_sessions}
                      </div>
                      <div className="text-[10px] text-slate-300">Buổi sân</div>
                    </div>
                    <div className="rounded-xl bg-white/10 p-2">
                      <div className="text-lg font-black text-emerald-300">
                        {selectedGalleryPost.longest_win_streak || 0}
                      </div>
                      <div className="text-[10px] text-slate-300">Chuỗi thắng</div>
                    </div>
                  </div>
                </div>

                {/* Multi-Heart Action Bar inside Modal */}
                <div className="flex items-center justify-between py-2 border-b border-slate-100">
                  <button
                    type="button"
                    onClick={(e) => handleTapHeart(selectedGalleryPost.user_id, e)}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-rose-50 hover:bg-rose-100 active:scale-105 border border-rose-200 text-rose-600 text-xs font-black transition-all cursor-pointer"
                  >
                    <Heart className="w-4 h-4 fill-rose-500 text-rose-500" />
                    <span>Thả tim cổ vũ · {selectedGalleryPost.hearts_count || 0} lượt tim</span>
                  </button>

                  <span className="text-xs font-bold text-slate-500">
                    {selectedGalleryPost.comments_count || postComments.length} bình luận
                  </span>
                </div>

                {/* Comments List (All visitors can read!) */}
                <div className="space-y-3">
                  <h5 className="text-xs font-black uppercase tracking-wider text-slate-500">
                    Bình luận từ mọi người
                  </h5>

                  {loadingComments ? (
                    <div className="flex justify-center py-6">
                      <Loader2 className="w-6 h-6 animate-spin text-primary" />
                    </div>
                  ) : postComments.length === 0 ? (
                    <div className="rounded-2xl bg-slate-50 border border-slate-100 p-6 text-center text-xs text-slate-500">
                      Chưa có bình luận nào. Hãy là người đầu tiên gửi lời chúc mừng!
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {threadedComments.roots.map((c) => {
                        const replies = threadedComments.repliesMap[c.id] || [];
                        return (
                          <div key={c.id} className="space-y-2">
                            {/* Bình luận gốc (không thể gỡ sau khi đăng) */}
                            <div className="flex items-start gap-2.5">
                              <PlayerAvatar
                                url={c.author_avatar}
                                name={c.author_name}
                                className="w-8 h-8 mt-0.5"
                                textClass="text-[11px]"
                              />
                              <div className="flex-1 min-w-0">
                                <div className="rounded-2xl bg-slate-100/90 px-3.5 py-2.5 inline-block max-w-full">
                                  <div className="text-xs font-black text-secondary leading-tight">
                                    {c.author_name}
                                  </div>
                                  <p className="text-xs sm:text-sm text-slate-700 mt-0.5 break-words leading-relaxed">
                                    {c.content}
                                  </p>
                                </div>
                                <div className="flex items-center gap-3 mt-1 pl-2 text-[11px] text-slate-400">
                                  <span>
                                    {new Date(c.created_at).toLocaleString("vi-VN", {
                                      day: "2-digit",
                                      month: "2-digit",
                                      hour: "2-digit",
                                      minute: "2-digit",
                                    })}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => handleStartReply(c.id, c.author_user_id, c.author_name)}
                                    className="font-extrabold text-slate-500 hover:text-primary transition-colors cursor-pointer"
                                  >
                                    Trả lời
                                  </button>
                                </div>
                              </div>
                            </div>

                            {/* Các phản hồi (Replies) lồng dưới bình luận gốc dạng Facebook */}
                            {replies.length > 0 && (
                              <div className="ml-8 pl-3 border-l-2 border-purple-100 space-y-2">
                                {replies.map((rep) => (
                                  <div key={rep.id} className="flex items-start gap-2">
                                    <PlayerAvatar
                                      url={rep.author_avatar}
                                      name={rep.author_name}
                                      className="w-6 h-6 mt-0.5"
                                      textClass="text-[9px]"
                                    />
                                    <div className="flex-1 min-w-0">
                                      <div className="rounded-2xl bg-purple-50/70 border border-purple-100/80 px-3 py-2 inline-block max-w-full">
                                        <div className="text-[11.5px] font-black text-secondary leading-tight">
                                          {rep.author_name}
                                        </div>
                                        <p className="text-xs text-slate-700 mt-0.5 break-words leading-relaxed">
                                          {rep.reply_to_name && (
                                            <span className="font-extrabold text-primary mr-1">
                                              @{rep.reply_to_name}
                                            </span>
                                          )}
                                          {rep.content}
                                        </p>
                                      </div>
                                      <div className="flex items-center gap-3 mt-0.5 pl-2 text-[10.5px] text-slate-400">
                                        <span>
                                          {new Date(rep.created_at).toLocaleString("vi-VN", {
                                            day: "2-digit",
                                            month: "2-digit",
                                            hour: "2-digit",
                                            minute: "2-digit",
                                          })}
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            handleStartReply(c.id, rep.author_user_id, rep.author_name)
                                          }
                                          className="font-extrabold text-slate-500 hover:text-primary transition-colors cursor-pointer"
                                        >
                                          Trả lời
                                        </button>
                                      </div>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Comment Input Footer */}
              <div className="p-4 border-t border-slate-100 bg-slate-50/70 space-y-2">
                {viewerInfo.loggedIn ? (
                  <>
                    {replyTarget && (
                      <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-purple-50 border border-purple-200 text-xs text-primary">
                        <span className="inline-flex items-center gap-1.5 font-bold truncate">
                          <CornerDownRight className="w-3.5 h-3.5 shrink-0" />
                          Đang trả lời <strong className="font-black">@{replyTarget.replyToName}</strong>
                        </span>
                        <button
                          type="button"
                          onClick={() => setReplyTarget(null)}
                          className="p-0.5 rounded-full hover:bg-purple-200/70 text-primary cursor-pointer"
                          title="Hủy trả lời"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                    <form onSubmit={handleSubmitComment} className="flex items-center gap-2">
                      <input
                        ref={commentInputRef}
                        type="text"
                        maxLength={600}
                        value={commentInput}
                        onChange={(e) => setCommentInput(e.target.value)}
                        placeholder={
                          replyTarget
                            ? `Viết phản hồi cho @${replyTarget.replyToName}...`
                            : `Viết bình luận cho ${selectedGalleryPost.full_name}...`
                        }
                        className="flex-1 px-4 py-2.5 rounded-xl bg-white border border-slate-200 text-sm text-secondary placeholder:text-slate-400 focus:outline-none focus:border-primary"
                      />
                      <button
                        type="submit"
                        disabled={!commentInput.trim() || submittingComment}
                        className="px-4 py-2.5 rounded-xl bg-primary hover:bg-purple-700 disabled:opacity-40 text-white font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                      >
                        {submittingComment ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Send className="w-4 h-4" />
                        )}
                        Gửi
                      </button>
                    </form>
                  </>
                ) : (
                  <div className="flex items-center justify-between gap-3 text-xs text-slate-500">
                    <span>Đăng nhập để gửi bình luận chúc mừng đồng đội.</span>
                    <Link
                      href="/login"
                      className="px-3.5 py-2 rounded-xl bg-primary text-white font-bold shrink-0"
                    >
                      Đăng nhập
                    </Link>
                  </div>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
