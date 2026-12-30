"use client";

import React, { forwardRef } from "react";
import { Crown, Flame, Trophy, Users, Calendar } from "lucide-react";
import {
  SeasonItem,
  SeasonRecapData,
  getRankMeta,
  getInitials,
  formatVnDate,
} from "@/app/components/seasons/seasonTypes";
import RankMaterialBadge from "@/app/components/seasons/RankMaterialBadge";

interface FinalSharePosterProps {
  season: SeasonItem;
  recap: SeasonRecapData;
}

/**
 * Poster 9:16 (360 x 640px — khi export với pixelRatio 3 sẽ đạt 1080 x 1920px sắc nét)
 * Thiết kế tối ưu để xuất PNG bằng html-to-image mà không vỡ layout hay cắt chữ tiếng Việt.
 */
const FinalSharePoster = forwardRef<HTMLDivElement, FinalSharePosterProps>(
  function FinalSharePoster({ season, recap }, ref) {
    const rankMeta = getRankMeta(recap.reward_rank, recap.reward_elo);
    const identity = recap.season_identity || {};
    const top1 = Array.isArray(recap.top_teammates) && recap.top_teammates[0] ? recap.top_teammates[0] : null;
    const topRival = Array.isArray(recap.top_rivals) && recap.top_rivals[0] ? recap.top_rivals[0] : null;
    const modeLabel = recap.reward_mode === "singles" ? "Nội dung Đơn" : "Nội dung Đôi";

    return (
      <div
        ref={ref}
        style={{
          width: 360,
          height: 640,
          background:
            "radial-gradient(circle at 80% 10%, rgba(229,57,53,0.28) 0%, rgba(11,13,18,0) 55%), radial-gradient(circle at 18% 85%, rgba(232,196,106,0.20) 0%, rgba(11,13,18,0) 50%), linear-gradient(180deg, #0D1017 0%, #090B10 100%)",
          fontFamily: "'Be Vietnam Pro', 'Inter', sans-serif",
        }}
        className="relative overflow-hidden rounded-[26px] border border-white/15 text-white flex flex-col justify-between p-6 select-none shadow-2xl"
      >
        {/* Top Diagonal Accent Streak */}
        <div
          style={{
            position: "absolute",
            top: -40,
            right: -60,
            width: 240,
            height: 8,
            transform: "rotate(-28deg)",
            background: "linear-gradient(90deg, transparent, #E53935, #E8C46A)",
            opacity: 0.8,
          }}
        />
        <div
          style={{
            position: "absolute",
            inset: 10,
            borderRadius: 20,
            border: "1px solid rgba(255,255,255,0.08)",
            pointerEvents: "none",
          }}
        />

        {/* HEADER: BRAND + SEASON */}
        <div className="relative z-10 flex items-center justify-between">
          <div className="flex items-center gap-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/logo.png"
              alt="SmashTeam"
              width={28}
              height={28}
              className="w-7 h-7 rounded-lg object-cover"
            />
            <div>
              <div
                className="text-sm font-black uppercase tracking-wider leading-none"
                style={{ fontFamily: "'Barlow Condensed', sans-serif" }}
              >
                SMASH<span style={{ color: "#E53935" }}>TEAM</span>
              </div>
              <div className="text-[9px] uppercase tracking-[0.2em] text-slate-400 font-bold">
                SEASON WRAPPED
              </div>
            </div>
          </div>
          <div className="text-right">
            <div className="text-[10px] font-extrabold text-[#E8C46A] uppercase tracking-wider truncate max-w-[160px]">
              {season.name}
            </div>
            <div className="text-[9px] text-slate-400">
              {formatVnDate(season.start_date)} — {formatVnDate(season.end_date)}
            </div>
          </div>
        </div>

        {/* CENTER HERO: AVATAR + NAME + HIGHER RANK BADGE */}
        <div className="relative z-10 flex flex-col items-center text-center my-2">
          <div
            className="p-[3px] rounded-full mb-3"
            style={{
              background: `linear-gradient(135deg, ${rankMeta.color}, #E53935, #E8C46A)`,
              boxShadow: `0 0 28px ${rankMeta.bgGlow}`,
            }}
          >
            {recap.avatar_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={recap.avatar_url}
                alt={recap.full_name}
                crossOrigin="anonymous"
                className="w-20 h-20 rounded-full object-cover bg-[#0B0D12]"
              />
            ) : (
              <div className="w-20 h-20 rounded-full bg-[#171B23] flex items-center justify-center text-2xl font-black text-white">
                {getInitials(recap.full_name)}
              </div>
            )}
          </div>

          <div className="text-xl font-black tracking-tight text-white leading-snug max-w-[290px] truncate">
            {recap.full_name}
          </div>

          {/* Luxury Material Rank Badge */}
          <div className="mt-2.5">
            <RankMaterialBadge
              rank={rankMeta.key}
              elo={recap.reward_elo}
              showElo
              size="sm"
            />
          </div>
          <div className="text-[10px] text-slate-400 mt-1.5 font-medium">
            Hạng cao nhất ({modeLabel})
          </div>
        </div>

        {/* IDENTITY BANNER */}
        <div
          className="relative z-10 rounded-2xl px-4 py-3 text-center border"
          style={{
            background: "linear-gradient(135deg, rgba(229,57,53,0.16), rgba(232,196,106,0.10))",
            borderColor: "rgba(232,196,106,0.35)",
          }}
        >
          <div className="text-[9px] uppercase tracking-[0.22em] text-[#E8C46A] font-bold">
            DANH HIỆU MÙA GIẢI
          </div>
          <div
            className="text-2xl font-black uppercase tracking-wide text-white leading-tight mt-0.5"
            style={{ fontFamily: "'Barlow Condensed', sans-serif" }}
          >
            {identity.title || "SMASH COMPETITOR"}
          </div>
          {identity.subtitle && (
            <div className="text-[11px] text-slate-300 font-semibold mt-0.5">{identity.subtitle}</div>
          )}
        </div>

        {/* 4 KEY METRICS GRID */}
        <div className="relative z-10 grid grid-cols-2 gap-2.5 my-2">
          <div className="rounded-xl bg-[#151922]/90 border border-white/10 p-3">
            <div className="flex items-center gap-1.5 text-[10px] text-slate-400 font-semibold uppercase">
              <Trophy className="w-3 h-3 text-[#E53935]" /> Tổng trận đấu
            </div>
            <div
              className="text-2xl font-black text-white leading-none mt-1"
              style={{ fontFamily: "'Barlow Condensed', sans-serif" }}
            >
              {recap.total_matches}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">{recap.total_wins} trận thắng</div>
          </div>

          <div className="rounded-xl bg-[#151922]/90 border border-white/10 p-3">
            <div className="flex items-center gap-1.5 text-[10px] text-slate-400 font-semibold uppercase">
              <Flame className="w-3 h-3 text-[#E8C46A]" /> Tỷ lệ thắng
            </div>
            <div
              className="text-2xl font-black text-[#E8C46A] leading-none mt-1"
              style={{ fontFamily: "'Barlow Condensed', sans-serif" }}
            >
              {Math.round(Number(recap.overall_win_rate || 0))}%
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">
              Chuỗi thắng: {recap.longest_win_streak}
            </div>
          </div>

          <div className="rounded-xl bg-[#151922]/90 border border-white/10 p-3">
            <div className="flex items-center gap-1.5 text-[10px] text-slate-400 font-semibold uppercase">
              <Calendar className="w-3 h-3 text-emerald-400" /> Chuyên cần
            </div>
            <div
              className="text-2xl font-black text-white leading-none mt-1"
              style={{ fontFamily: "'Barlow Condensed', sans-serif" }}
            >
              {recap.valid_attendance_sessions} <span className="text-xs font-bold text-slate-400">buổi</span>
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">{recap.active_weeks} tuần hoạt động</div>
          </div>

          <div className="rounded-xl bg-[#151922]/90 border border-white/10 p-3">
            <div className="flex items-center gap-1.5 text-[10px] text-slate-400 font-semibold uppercase">
              <Users className="w-3 h-3 text-sky-400" /> {top1 ? "Đồng đội #1" : "Đối thủ #1"}
            </div>
            <div className="text-xs font-black text-white leading-tight mt-1 truncate">
              {top1 ? top1.full_name : topRival ? topRival.full_name : "Đấu Đơn / Tự do"}
            </div>
            <div className="text-[10px] text-slate-400 mt-1">
              {top1
                ? `${top1.matches_together} trận cùng nhau`
                : topRival
                ? `${topRival.matches_against} trận đối đầu`
                : `${recap.total_wins} chiến thắng`}
            </div>
          </div>
        </div>

        {/* FOOTER TAGLINE */}
        <div className="relative z-10 text-center pt-2 border-t border-white/10">
          <div className="text-[11px] font-bold italic text-slate-300 tracking-wide">
            &ldquo;The season ends. The journey continues.&rdquo;
          </div>
          <div className="text-[9px] uppercase tracking-[0.25em] text-slate-500 mt-1 font-bold">
            SMASHTEAM BADMINTON CLUB
          </div>
        </div>
      </div>
    );
  }
);

export default FinalSharePoster;
