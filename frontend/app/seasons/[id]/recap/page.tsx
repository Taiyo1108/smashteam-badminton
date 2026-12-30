"use client";

import React, { useEffect, useState, Suspense } from "react";
import { useParams, useSearchParams } from "next/navigation";
import Link from "next/link";
import { Loader2, Lock, ArrowLeft, Sparkles } from "lucide-react";
import { API_URL } from "@/app/config";
import {
  SeasonRecapApiResponse,
  getAuthHeaders,
} from "@/app/components/seasons/seasonTypes";
import SeasonRecapExperience from "@/app/components/recap/SeasonRecapExperience";

function RecapPageContent() {
  const params = useParams();
  const searchParams = useSearchParams();
  const seasonId = params?.id as string;
  const targetUserId = searchParams?.get("userId");

  const [data, setData] = useState<SeasonRecapApiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ status: number; message: string } | null>(null);

  useEffect(() => {
    if (!seasonId) return;
    let active = true;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const qs = targetUserId ? `?userId=${encodeURIComponent(targetUserId)}` : "";
        const res = await fetch(`${API_URL}/api/seasons/${seasonId}/recap${qs}`, {
          headers: getAuthHeaders(),
          cache: "no-store",
        });
        const body = await res.json();
        if (!active) return;
        if (!res.ok) {
          setError({
            status: res.status,
            message: body.error || "Không thể tải dữ liệu Season Recap.",
          });
        } else {
          setData(body);
        }
      } catch (e) {
        if (active) {
          setError({ status: 500, message: "Lỗi kết nối tới máy chủ SmashTeam." });
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [seasonId, targetUserId]);

  if (loading) {
    return (
      <div className="min-h-screen bg-[#0B0D12] text-white flex flex-col items-center justify-center gap-4 px-4">
        <Loader2 className="w-10 h-10 animate-spin text-[#E53935]" />
        <p className="text-sm font-semibold text-slate-300">Đang mở SmashTeam Season Wrapped...</p>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="min-h-screen bg-[#0B0D12] text-white flex flex-col items-center justify-center px-4 text-center">
        <div className="max-w-md w-full rounded-3xl bg-[#171B23] border border-white/10 p-8 space-y-5 shadow-2xl">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-[#E53935]/15 border border-[#E53935]/40 flex items-center justify-center">
            {error?.status === 401 || error?.status === 403 ? (
              <Lock className="w-7 h-7 text-[#FF7A7A]" />
            ) : (
              <Sparkles className="w-7 h-7 text-[#E8C46A]" />
            )}
          </div>
          <h1
            className="text-3xl font-black uppercase text-white"
            style={{ fontFamily: "'Barlow Condensed', sans-serif" }}
          >
            {error?.status === 401
              ? "Vui lòng đăng nhập"
              : error?.status === 403
              ? "Không thể truy cập Recap"
              : "Chưa có dữ liệu Season Recap"}
          </h1>
          <p className="text-sm text-slate-400 leading-relaxed">
            {error?.message || "Season Recap cho tài khoản này hiện chưa sẵn sàng."}
          </p>
          <div className="flex flex-col sm:flex-row gap-2.5 justify-center pt-2">
            {error?.status === 401 && (
              <Link
                href="/login"
                className="px-5 py-2.5 rounded-xl bg-[#E53935] hover:bg-[#F44336] text-white text-sm font-bold"
              >
                Đăng nhập ngay
              </Link>
            )}
            <Link
              href="/?tab=seasons"
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-sm font-bold"
            >
              <ArrowLeft className="w-4 h-4" />
              Quay lại Trung tâm Mùa giải
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return <SeasonRecapExperience initialData={data} />;
}

export default function SeasonRecapPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#0B0D12] text-white flex items-center justify-center">
          <Loader2 className="w-9 h-9 animate-spin text-[#E53935]" />
        </div>
      }
    >
      <RecapPageContent />
    </Suspense>
  );
}
