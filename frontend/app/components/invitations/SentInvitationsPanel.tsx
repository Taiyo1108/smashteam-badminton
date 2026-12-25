"use client";

import React, { useState, useEffect, useCallback } from "react";
import { Users, ChevronDown, ChevronUp, UserPlus, Loader2 } from "lucide-react";
import { API_URL } from "@/app/config";
import {
  SentInvitationItem,
  SentInvitationsSummary,
  getInviteAuthHeaders,
  getInviteAuthToken,
  getMemberInitials,
  getSenderInvitationBadge,
} from "./invitationTypes";

interface SentInvitationsPanelProps {
  sessionId: string;
  refreshTrigger?: number;
  canInviteMore?: boolean;
  onOpenInviteModal?: () => void;
  variant?: "dark" | "light";
}

function SmallAvatar({ url, name }: { url?: string | null; name: string }) {
  const [failed, setFailed] = useState(false);
  if (url && !failed) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={url}
        alt={name}
        onError={() => setFailed(true)}
        className="w-7 h-7 rounded-full object-cover shrink-0 border border-white/20"
      />
    );
  }
  return (
    <div className="w-7 h-7 rounded-full bg-gradient-to-br from-primary to-purple-800 text-white text-[10px] font-black flex items-center justify-center shrink-0">
      {getMemberInitials(name)}
    </div>
  );
}

export default function SentInvitationsPanel({
  sessionId,
  refreshTrigger = 0,
  canInviteMore = false,
  onOpenInviteModal,
  variant = "dark",
}: SentInvitationsPanelProps) {
  const [invitations, setInvitations] = useState<SentInvitationItem[]>([]);
  const [summary, setSummary] = useState<SentInvitationsSummary | null>(null);
  const [serverCanInviteMore, setServerCanInviteMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [expanded, setExpanded] = useState(false);

  const fetchSent = useCallback(async () => {
    const token = getInviteAuthToken();
    if (!token || !sessionId) return;

    setLoading(true);
    try {
      const res = await fetch(`${API_URL}/api/sessions/${sessionId}/invitations/sent`, {
        headers: getInviteAuthHeaders(),
        cache: "no-store",
      });
      if (res.ok) {
        const data = await res.json();
        setInvitations(data.invitations || []);
        setSummary(data.summary || null);
        setServerCanInviteMore(Boolean(data.can_invite_more));
      }
    } catch {
      // ignore silent load errors if user hasn't registered
    } finally {
      setLoading(false);
    }
  }, [sessionId]);

  useEffect(() => {
    fetchSent();
  }, [fetchSent, refreshTrigger]);

  if (!summary || summary.total_sent === 0) {
    return null;
  }

  const isDark = variant === "dark";
  const unrespondedCount = (summary.pending_count || 0) + (summary.viewed_count || 0);
  const allowMore = canInviteMore || serverCanInviteMore;

  return (
    <div
      className={`mt-3.5 rounded-2xl border p-3.5 transition-all ${
        isDark
          ? "bg-white/[0.06] border-white/15 text-white"
          : "bg-purple-50/50 border-purple-100 text-secondary"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex items-center gap-2 text-left cursor-pointer"
        >
          <span
            className={`w-7 h-7 rounded-xl flex items-center justify-center ${
              isDark ? "bg-primary/30 text-purple-200" : "bg-purple-100 text-primary"
            }`}
          >
            {loading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Users className="w-3.5 h-3.5" />
            )}
          </span>
          <div>
            <div className="text-xs font-black flex items-center gap-1.5">
              <span>Lời mời của bạn ({summary.total_sent})</span>
              {expanded ? (
                <ChevronUp className="w-3.5 h-3.5 opacity-70" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 opacity-70" />
              )}
            </div>
            {/* PRIVACY-FIRST: Chỉ thống kê trạng thái lời mời (Đã phản hồi / Chưa phản hồi), không lộ ai đã đăng ký */}
            <div
              className={`text-[11px] font-medium ${
                isDark ? "text-slate-300" : "text-slate-500"
              }`}
            >
              {summary.responded_count} đã phản hồi • {unrespondedCount} chưa phản hồi
            </div>
          </div>
        </button>

        <div className="flex items-center gap-2">
          {/* Cụm avatar thu nhỏ khi chưa mở rộng */}
          {!expanded && (
            <div className="hidden sm:flex -space-x-2">
              {invitations.slice(0, 4).map((inv) => (
                <SmallAvatar key={inv.id} url={inv.avatar_url} name={inv.full_name} />
              ))}
              {invitations.length > 4 && (
                <span
                  className={`w-7 h-7 rounded-full text-[10px] font-bold flex items-center justify-center border ${
                    isDark
                      ? "bg-slate-800 border-slate-700 text-slate-200"
                      : "bg-white border-purple-200 text-primary"
                  }`}
                >
                  +{invitations.length - 4}
                </span>
              )}
            </div>
          )}

          {allowMore && onOpenInviteModal && (
            <button
              type="button"
              onClick={onOpenInviteModal}
              className={`px-3 py-1.5 rounded-xl text-[11px] font-extrabold inline-flex items-center gap-1 transition-all cursor-pointer ${
                isDark
                  ? "bg-primary/85 hover:bg-primary text-white"
                  : "bg-primary hover:bg-primary-hover text-white"
              }`}
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Rủ thêm</span>
            </button>
          )}
        </div>
      </div>

      {expanded && (
        <div
          className={`mt-3 pt-3 border-t space-y-2 max-h-56 overflow-y-auto ${
            isDark ? "border-white/10" : "border-purple-100"
          }`}
        >
          {invitations.map((inv) => {
            const badge = getSenderInvitationBadge(inv.status);
            return (
              <div
                key={inv.id}
                className="flex items-center justify-between gap-2 text-xs py-1"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <SmallAvatar url={inv.avatar_url} name={inv.full_name} />
                  <div className="min-w-0">
                    <div className="font-bold truncate">
                      {inv.full_name}
                      {inv.nickname ? ` (${inv.nickname})` : ""}
                    </div>
                  </div>
                </div>

                <span
                  className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border shrink-0 ${
                    isDark ? badge.darkClass : badge.lightClass
                  }`}
                >
                  {badge.label}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
