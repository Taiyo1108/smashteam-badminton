"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import { createPortal } from "react-dom";
import {
  Search,
  X,
  Check,
  Send,
  Loader2,
  Calendar,
  MapPin,
  Users,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
} from "lucide-react";
import { API_URL } from "@/app/config";
import {
  InviteCandidateItem,
  INVITE_MESSAGE_PLACEHOLDER,
  getInviteAuthHeaders,
  getMemberInitials,
  formatSessionDateTimeShort,
} from "./invitationTypes";

interface InviteFriendsModalProps {
  isOpen: boolean;
  onClose: () => void;
  session: {
    id: string;
    title: string;
    location?: string;
    date_time?: string;
    session_start?: string;
  };
  autoOpenedAfterRegister?: boolean;
  onSentSuccess?: (sentCount: number) => void;
}

function CandidateAvatar({
  url,
  name,
  sizeClass = "w-11 h-11",
  textClass = "text-xs",
}: {
  url?: string | null;
  name: string;
  sizeClass?: string;
  textClass?: string;
}) {
  const [failed, setFailed] = useState(false);
  if (url && !failed) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={url}
        alt={name}
        onError={() => setFailed(true)}
        className={`${sizeClass} rounded-full object-cover shrink-0 bg-purple-50 border border-slate-200/80`}
      />
    );
  }
  return (
    <div
      className={`${sizeClass} rounded-full bg-gradient-to-br from-primary to-purple-800 text-white font-black ${textClass} flex items-center justify-center shrink-0`}
    >
      {getMemberInitials(name)}
    </div>
  );
}

export default function InviteFriendsModal({
  isOpen,
  onClose,
  session,
  autoOpenedAfterRegister = false,
  onSentSuccess,
}: InviteFriendsModalProps) {
  const [mounted, setMounted] = useState(false);
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [candidates, setCandidates] = useState<InviteCandidateItem[]>([]);
  const [totalMembers, setTotalMembers] = useState(0);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Danh sách đã chọn: lưu Map để giữ avatar + tên kể cả khi người dùng đổi từ khóa tìm kiếm
  const [selectedMap, setSelectedMap] = useState<Record<string, InviteCandidateItem>>({});
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [sendFeedback, setSendFeedback] = useState<{
    type: "success" | "partial" | "error";
    text: string;
    failedIds?: string[];
  } | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const fetchRequestIdRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Debounce thanh tìm kiếm 220ms
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 220);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const fetchCandidates = useCallback(
    async (pageNum: number, append: boolean) => {
      if (!session?.id) return;

      // Hủy yêu cầu cũ để phản hồi chậm không ghi đè hoặc trộn vào kết quả mới hơn
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;
      const requestId = ++fetchRequestIdRef.current;

      if (append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
        setLoadingMore(false);
        setLoadError(null);
      }

      try {
        const qs = new URLSearchParams({
          filter: "all",
          page: String(pageNum),
          limit: "25",
          ...(debouncedSearch ? { search: debouncedSearch } : {}),
        });

        const res = await fetch(
          `${API_URL}/api/sessions/${session.id}/invite-candidates?${qs.toString()}`,
          {
            headers: getInviteAuthHeaders(),
            cache: "no-store",
            signal: controller.signal,
          }
        );
        const data = await res.json();
        if (requestId !== fetchRequestIdRef.current || controller.signal.aborted) return;
        if (!res.ok) {
          setLoadError(data.error || "Không thể tải danh sách thành viên.");
          return;
        }

        const list: InviteCandidateItem[] = Array.isArray(data.candidates)
          ? data.candidates
          : [];

        setCandidates((prev) => {
          if (!append) return list;
          const existingIds = new Set(prev.map((x) => x.id));
          return [...prev, ...list.filter((x) => !existingIds.has(x.id))];
        });

        setTotalMembers(Number(data.pagination?.total || data.counts?.all || list.length));
        setPage(pageNum);
        setHasMore(Boolean(data.pagination?.has_more));
      } catch (err) {
        if (
          requestId !== fetchRequestIdRef.current ||
          controller.signal.aborted ||
          (err instanceof DOMException && err.name === "AbortError")
        ) {
          return;
        }
        setLoadError("Lỗi kết nối máy chủ khi tải danh sách đồng đội.");
      } finally {
        if (requestId === fetchRequestIdRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [session?.id, debouncedSearch]
  );

  // Khi mở modal hoặc đổi từ khóa -> tải trang 1
  useEffect(() => {
    if (!isOpen) return;
    fetchCandidates(1, false);
    return () => {
      abortControllerRef.current?.abort();
      fetchRequestIdRef.current += 1;
    };
  }, [isOpen, debouncedSearch, fetchCandidates]);

  // Reset form nhẹ khi mở modal mới
  useEffect(() => {
    if (isOpen) {
      setSelectedMap({});
      setSearchInput("");
      setDebouncedSearch("");
      setMessage("");
      setSendFeedback(null);
    }
  }, [isOpen, session?.id]);

  // Đóng bằng phím Escape
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !sending) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, sending, onClose]);

  if (!mounted || !isOpen || typeof document === "undefined") return null;

  const selectedList = Object.values(selectedMap);
  const selectedCount = selectedList.length;

  const selectableVisible = candidates.filter((c) => !c.already_invited_by_me);
  const allVisibleSelected =
    selectableVisible.length > 0 &&
    selectableVisible.every((c) => Boolean(selectedMap[c.id]));

  const toggleCandidate = (c: InviteCandidateItem) => {
    if (c.already_invited_by_me || sending) return;
    setSendFeedback(null);
    setSelectedMap((prev) => {
      const next = { ...prev };
      if (next[c.id]) {
        delete next[c.id];
      } else {
        if (Object.keys(next).length >= 30) {
          setSendFeedback({
            type: "error",
            text: "Mỗi lượt gửi tối đa 30 đồng đội. Bạn có thể gửi trước rồi mời tiếp!",
          });
          return prev;
        }
        next[c.id] = c;
      }
      return next;
    });
  };

  const handleToggleSelectAllVisible = () => {
    if (selectableVisible.length === 0 || sending) return;
    setSendFeedback(null);

    if (allVisibleSelected) {
      setSelectedMap((prev) => {
        const next = { ...prev };
        for (const c of selectableVisible) {
          delete next[c.id];
        }
        return next;
      });
    } else {
      setSelectedMap((prev) => {
        const next = { ...prev };
        for (const c of selectableVisible) {
          if (Object.keys(next).length >= 30) break;
          next[c.id] = c;
        }
        return next;
      });
    }
  };

  const removeSelected = (id: string) => {
    if (sending) return;
    setSelectedMap((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  const executeSendInvites = async (targetIds: string[]) => {
    if (!targetIds.length || sending) return;
    setSending(true);
    setSendFeedback(null);

    try {
      // Nếu người gửi không nhập gì thì gửi chuỗi rỗng (người nhận sẽ không nhận lời nhắn nào)
      const trimmedMessage = message.trim();
      const res = await fetch(`${API_URL}/api/sessions/${session.id}/invitations`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...getInviteAuthHeaders(),
        },
        body: JSON.stringify({
          invitee_ids: targetIds,
          message: trimmedMessage,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setSendFeedback({
          type: "error",
          text: data.error || "Không thể gửi lời mời. Vui lòng thử lại.",
        });
        return;
      }

      const sentIds = new Set<string>(
        (data.sent || []).map((x: any) => String(x.invitee_id))
      );
      const dupIds = new Set<string>(
        (data.skipped_duplicates || []).map((x: any) => String(x.invitee_id))
      );
      const failedItems: any[] = data.failed || [];

      setCandidates((prev) =>
        prev.map((c) =>
          sentIds.has(c.id) || dupIds.has(c.id)
            ? { ...c, already_invited_by_me: true }
            : c
        )
      );

      if (failedItems.length > 0) {
        const failedIdList = failedItems.map((f) => String(f.invitee_id));
        const failedSet = new Set(failedIdList);
        setSelectedMap((prev) => {
          const next: Record<string, InviteCandidateItem> = {};
          for (const [k, v] of Object.entries(prev)) {
            if (failedSet.has(k)) next[k] = v;
          }
          return next;
        });
        setSendFeedback({
          type: "partial",
          text: `Đã gửi thành công ${sentIds.size} lời mời. Có ${failedItems.length} người chưa gửi được (${failedItems[0]?.message || "lỗi"}).`,
          failedIds: failedIdList,
        });
      } else {
        setSelectedMap({});
        setMessage("");
        setSendFeedback({
          type: "success",
          text:
            data.message ||
            `Đã gửi lời mời thành công tới ${sentIds.size} đồng đội!`,
        });
      }

      if (sentIds.size > 0 && onSentSuccess) {
        onSentSuccess(sentIds.size);
      }
    } catch {
      setSendFeedback({
        type: "error",
        text: "Lỗi kết nối mạng khi gửi lời mời. Vui lòng thử lại.",
        failedIds: targetIds,
      });
    } finally {
      setSending(false);
    }
  };

  const sessionTimeText = formatSessionDateTimeShort(
    session.session_start || session.date_time
  );

  return createPortal(
    <div
      className="fixed inset-0 z-[9995] bg-black/65 backdrop-blur-xs flex items-end sm:items-center justify-center sm:p-4 animate-in fade-in duration-150"
      onClick={() => {
        if (!sending) onClose();
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-[460px] bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl border border-purple-100 flex flex-col max-h-[92vh] sm:max-h-[86vh] overflow-hidden animate-in slide-in-from-bottom-4 sm:zoom-in-95 duration-200"
      >
        {/* ================= HEADER (MESSENGER STYLE) ================= */}
        <div className="px-4 pt-4 pb-3 border-b border-slate-100 shrink-0">
          {autoOpenedAfterRegister && (
            <div className="mb-2.5 px-3 py-2 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center gap-2 text-emerald-800 text-xs font-bold">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>Đăng ký thành công! Bạn có muốn rủ bạn bè đi đánh cùng không?</span>
            </div>
          )}

          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-full bg-purple-100 text-primary flex items-center justify-center">
                <Users className="w-4 h-4" />
              </div>
              <h3 className="text-lg font-black text-secondary tracking-tight">
                Rủ bạn bè tham gia
              </h3>
            </div>

            <button
              type="button"
              onClick={onClose}
              disabled={sending}
              aria-label="Đóng cửa sổ rủ bạn bè"
              className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Tóm tắt gọn thông tin buổi sinh hoạt đang mời */}
          <div className="mt-2.5 px-3 py-2 rounded-2xl bg-purple-50/70 border border-purple-100 flex flex-col gap-0.5">
            <div className="text-xs font-extrabold text-secondary truncate">
              🏸 {session.title}
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500 font-medium">
              {sessionTimeText && (
                <span className="inline-flex items-center gap-1">
                  <Calendar className="w-3 h-3 text-primary" />
                  {sessionTimeText}
                </span>
              )}
              {session.location && (
                <span className="inline-flex items-center gap-1 truncate max-w-[210px]">
                  <MapPin className="w-3 h-3 text-primary shrink-0" />
                  <span className="truncate">{session.location}</span>
                </span>
              )}
            </div>
          </div>

          {/* Thanh tìm kiếm dạng pill chuẩn Messenger */}
          <div className="mt-3 relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Tìm kiếm theo tên hoặc biệt danh..."
              className="w-full pl-9 pr-8 py-2.5 rounded-full bg-slate-100/90 hover:bg-slate-100 focus:bg-white border border-transparent focus:border-primary text-sm text-secondary placeholder:text-slate-400 focus:outline-none transition-all"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => setSearchInput("")}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                aria-label="Xóa tìm kiếm"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Dòng điều khiển gọn: Gợi ý đồng đội + Nút Chọn tất cả kết quả */}
          <div className="mt-2.5 flex items-center justify-between gap-2 px-1">
            <span className="text-[11px] font-bold text-slate-500">
              Danh sách thành viên ({totalMembers})
            </span>

            {selectableVisible.length > 0 && (
              <button
                type="button"
                onClick={handleToggleSelectAllVisible}
                className="text-[11px] font-extrabold text-primary hover:underline cursor-pointer shrink-0"
              >
                {allVisibleSelected ? "Bỏ chọn kết quả" : "Chọn tất cả"}
              </button>
            )}
          </div>
        </div>

        {/* ================= DẢI AVATAR ĐÃ CHỌN (CÓ THỂ BỎ TỪNG NGƯỜI) ================= */}
        {selectedCount > 0 && (
          <div className="px-4 py-2.5 bg-purple-50/40 border-b border-purple-100/80 shrink-0">
            <div className="flex items-center justify-between text-[11px] font-bold text-slate-500 mb-1.5">
              <span>
                Đã chọn <strong className="text-primary">{selectedCount}</strong> đồng đội
              </span>
              <button
                type="button"
                onClick={() => setSelectedMap({})}
                className="text-slate-400 hover:text-rose-600 cursor-pointer"
              >
                Xóa chọn
              </button>
            </div>
            <div className="flex items-center gap-2.5 overflow-x-auto pb-1">
              {selectedList.map((person) => (
                <div
                  key={person.id}
                  className="flex flex-col items-center shrink-0 w-13 relative group"
                >
                  <div className="relative">
                    <CandidateAvatar
                      url={person.avatar_url}
                      name={person.full_name}
                      sizeClass="w-10 h-10"
                    />
                    <button
                      type="button"
                      onClick={() => removeSelected(person.id)}
                      aria-label={`Bỏ chọn ${person.full_name}`}
                      className="absolute -top-1 -right-1 w-4.5 h-4.5 rounded-full bg-slate-800 hover:bg-rose-600 text-white flex items-center justify-center shadow cursor-pointer"
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  </div>
                  <span className="text-[10px] font-semibold text-slate-700 truncate w-full text-center mt-1">
                    {person.nickname || person.full_name.split(" ").slice(-2).join(" ")}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ================= DANH SÁCH THÀNH VIÊN (SCROLLABLE - ẨN SỐ TRẬN ĐÁNH CÙNG & ẨN TRẠNG THÁI ĐĂNG KÝ) ================= */}
        <div className="flex-1 overflow-y-auto px-2 py-1.5 min-h-[210px]">
          {loading ? (
            <div className="py-14 flex flex-col items-center justify-center gap-2 text-slate-400">
              <Loader2 className="w-6 h-6 animate-spin text-primary" />
              <span className="text-xs font-medium">Đang tải danh sách thành viên...</span>
            </div>
          ) : loadError ? (
            <div className="p-6 text-center space-y-2.5">
              <AlertCircle className="w-8 h-8 text-rose-500 mx-auto" />
              <p className="text-xs font-bold text-rose-600">{loadError}</p>
              <button
                type="button"
                onClick={() => fetchCandidates(1, false)}
                className="px-4 py-1.5 rounded-full bg-slate-100 hover:bg-slate-200 text-xs font-bold text-secondary cursor-pointer"
              >
                Thử lại
              </button>
            </div>
          ) : candidates.length === 0 ? (
            <div className="py-12 px-4 text-center space-y-1.5">
              <Users className="w-9 h-9 text-slate-300 mx-auto" />
              <p className="text-sm font-bold text-slate-600">
                Không tìm thấy thành viên phù hợp
              </p>
              <p className="text-xs text-slate-400">
                Hãy thử tìm kiếm bằng tên khác hoặc biệt danh.
              </p>
            </div>
          ) : (
            <div className="space-y-0.5">
              {candidates.map((member) => {
                const isSelected = Boolean(selectedMap[member.id]);
                const isAlreadyInvited = Boolean(member.already_invited_by_me);

                return (
                  <div
                    key={member.id}
                    role="button"
                    tabIndex={isAlreadyInvited ? -1 : 0}
                    onClick={() => toggleCandidate(member)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        toggleCandidate(member);
                      }
                    }}
                    className={`flex items-center justify-between gap-3 px-3 py-2.5 rounded-2xl transition-colors select-none ${
                      isAlreadyInvited
                        ? "opacity-65 cursor-default"
                        : isSelected
                        ? "bg-purple-50/80 hover:bg-purple-50 cursor-pointer"
                        : "hover:bg-slate-50 active:bg-slate-100 cursor-pointer"
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <CandidateAvatar
                        url={member.avatar_url}
                        name={member.full_name}
                        sizeClass="w-11 h-11"
                      />
                      <div className="min-w-0">
                        <div className="font-bold text-sm text-secondary truncate">
                          {member.full_name}
                        </div>
                        {member.nickname && (
                          <div className="text-[11px] text-slate-400 font-medium truncate">
                            {member.nickname}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Checkbox chuẩn Messenger / Trạng thái Đã mời */}
                    <div className="shrink-0">
                      {isAlreadyInvited ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-100 text-slate-500 text-[11px] font-bold border border-slate-200">
                          <Check className="w-3 h-3" /> Đã mời
                        </span>
                      ) : (
                        <div
                          className={`w-6 h-6 rounded-lg border-2 flex items-center justify-center transition-all ${
                            isSelected
                              ? "bg-primary border-primary text-white shadow-xs scale-105"
                              : "border-slate-300 bg-white"
                          }`}
                        >
                          {isSelected && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}

              {hasMore && (
                <div className="pt-2 pb-3 text-center">
                  <button
                    type="button"
                    disabled={loadingMore}
                    onClick={() => fetchCandidates(page + 1, true)}
                    className="px-4 py-2 rounded-full bg-slate-100 hover:bg-slate-200 text-xs font-bold text-secondary inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {loadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>Tải thêm thành viên</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* ================= THÔNG BÁO KẾT QUẢ GỬI / THỬ LẠI ================= */}
        {sendFeedback && (
          <div
            className={`mx-4 mb-2 px-3.5 py-2.5 rounded-2xl text-xs font-semibold border flex items-center justify-between gap-2 shrink-0 ${
              sendFeedback.type === "success"
                ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                : sendFeedback.type === "partial"
                ? "bg-amber-50 border-amber-200 text-amber-900"
                : "bg-rose-50 border-rose-200 text-rose-800"
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {sendFeedback.type === "success" ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
              )}
              <span className="leading-snug">{sendFeedback.text}</span>
            </div>

            {sendFeedback.failedIds && sendFeedback.failedIds.length > 0 && (
              <button
                type="button"
                disabled={sending}
                onClick={() => executeSendInvites(sendFeedback.failedIds!)}
                className="px-2.5 py-1 rounded-xl bg-white border border-slate-200 text-secondary font-bold inline-flex items-center gap-1 shrink-0 hover:bg-slate-50 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" /> Thử lại
              </button>
            )}
          </div>
        )}

        {/* ================= STICKY BOTTOM BAR (Ô LỜI NHẮN + NÚT BỎ QUA & GỬI LỜI MỜI) ================= */}
        <div className="p-3.5 border-t border-slate-100 bg-white space-y-2.5 shrink-0">
          <input
            type="text"
            maxLength={240}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder={INVITE_MESSAGE_PLACEHOLDER}
            className="w-full px-4 py-2.5 rounded-full bg-slate-100/90 focus:bg-white border border-transparent focus:border-primary text-xs sm:text-sm text-secondary placeholder:text-slate-400 focus:outline-none transition-all"
          />

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              disabled={sending}
              onClick={onClose}
              className="px-5 py-3 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-600 hover:text-secondary font-extrabold text-xs sm:text-sm transition-colors cursor-pointer shrink-0"
            >
              Bỏ qua
            </button>

            <button
              type="button"
              disabled={selectedCount === 0 || sending}
              onClick={() => executeSendInvites(Object.keys(selectedMap))}
              className="flex-1 py-3 px-5 rounded-2xl bg-gradient-to-r from-primary to-fuchsia-600 hover:from-primary-hover hover:to-fuchsia-500 disabled:from-slate-200 disabled:to-slate-200 disabled:text-slate-400 text-white font-black text-xs sm:text-sm shadow-md shadow-primary/25 disabled:shadow-none transition-all flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed active:scale-[0.99]"
            >
              {sending ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Đang gửi...</span>
                </>
              ) : (
                <>
                  <Send className="w-4 h-4" />
                  <span>
                    {selectedCount > 0
                      ? `Gửi lời mời (${selectedCount})`
                      : "Chọn bạn bè để mời"}
                  </span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
