"use client";

import React, { useEffect, useState, useCallback, useMemo } from "react";
import Link from "next/link";
import {
  Flag, Plus, Play, Lock, Unlock, RotateCcw, CheckSquare, Sparkles, RefreshCw, Download, Eye, EyeOff, Star,
  Gift, Award, ShieldAlert, CheckCircle2, AlertTriangle, Trash2,
  Pin, PinOff, Search, Loader2, History, ExternalLink, Edit3, X, ImagePlus, QrCode, Info
} from "lucide-react";
import { API_URL } from "@/app/config";
import {
  SeasonItem,
  SeasonRewardItem,
  SeasonRewardClaimItem,
  SeasonAchievementItem,
  RANK_ORDER,
  getRankMeta,
  formatVnDate,
  getAuthHeaders,
  getSeasonStatusBadge,
} from "@/app/components/seasons/seasonTypes";
import RankMaterialBadge from "@/app/components/seasons/RankMaterialBadge";
import AdminSeasonRewardsBoard from "./components/AdminSeasonRewardsBoard";

type AdminTab = "workflow" | "rewards" | "reset" | "hof" | "audit";

function add3MonthsIso(startDateStr: string): string {
  if (!startDateStr) return "";
  const d = new Date(`${startDateStr}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return "";
  d.setUTCMonth(d.getUTCMonth() + 3);
  return d.toISOString().slice(0, 10);
}

export default function AdminSeasonsPage() {
  const [seasons, setSeasons] = useState<SeasonItem[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [activeTab, setActiveTab] = useState<AdminTab>("workflow");
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Create/Edit Season modal
  const [seasonModal, setSeasonModal] = useState<{
    open: boolean;
    mode: "create" | "edit";
    id?: number;
    name: string;
    description: string;
    start_date: string;
    end_date: string;
    status: string;
  }>({
    open: false,
    mode: "create",
    name: "",
    description: "",
    start_date: new Date().toISOString().slice(0, 10),
    end_date: add3MonthsIso(new Date().toISOString().slice(0, 10)),
    status: "DRAFT",
  });

  // Processing & Recaps
  const [processingStatus, setProcessingStatus] = useState<any>(null);
  const [recaps, setRecaps] = useState<any[]>([]);
  const [recapSearch, setRecapSearch] = useState("");
  const [onlyEligible, setOnlyEligible] = useState(false);

  // Rewards & Claims
  const [rewards, setRewards] = useState<SeasonRewardItem[]>([]);
  const [claims, setClaims] = useState<SeasonRewardClaimItem[]>([]);
  const [editingRewardId, setEditingRewardId] = useState<string | null>(null);
  const [rewardImageFile, setRewardImageFile] = useState<File | null>(null);
  const [rewardImagePreview, setRewardImagePreview] = useState<string | null>(null);
  const [rewardForm, setRewardForm] = useState({
    rank_tier: "Challenger",
    reward_name: "",
    reward_type: "coin" as "coin" | "physical" | "shop_item" | "other",
    reward_value: 200,
    reward_description: "",
    reward_image: "",
  });

  // Reset Preview & Confirm Modal
  const [resetPreview, setResetPreview] = useState<any>(null);
  const [resetSearch, setResetSearch] = useState("");
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [confirmResetInput, setConfirmResetInput] = useState("");

  // Hall of Fame
  const [hof, setHof] = useState<{ competitive: SeasonAchievementItem[]; community: SeasonAchievementItem[] }>({
    competitive: [],
    community: [],
  });
  const [membersList, setMembersList] = useState<any[]>([]);
  const [awardForm, setAwardForm] = useState({
    user_id: "",
    category: "community" as "community" | "competitive",
    award_title: "",
    award_description: "",
    metric_label: "",
    metric_value: "",
  });

  // Audit logs
  const [auditLogs, setAuditLogs] = useState<any[]>([]);

  const showToast = (type: "success" | "error", text: string) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 5000);
  };

  const fetchSeasons = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API_URL}/api/admin/seasons`, {
        headers: getAuthHeaders(),
        cache: "no-store",
      });
      if (res.ok) {
        const d = await res.json();
        const list: SeasonItem[] = d.seasons || [];
        setSeasons(list);
        setSelectedId((prev) => {
          if (prev && list.some((s) => s.id === prev)) return prev;
          return (list.find((s) => s.status === "ACTIVE") || list[0])?.id ?? null;
        });
      }
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchSeasons();
  }, [fetchSeasons]);

  const selectedSeason = useMemo(
    () => seasons.find((s) => s.id === selectedId) || null,
    [seasons, selectedId]
  );

  const fetchProcessingStatus = useCallback(async (seasonId: number) => {
    try {
      const res = await fetch(`${API_URL}/api/admin/seasons/${seasonId}/processing-status`, {
        headers: getAuthHeaders(),
        cache: "no-store",
      });
      if (res.ok) {
        setProcessingStatus(await res.json());
      }
    } catch (_) {}
  }, []);

  const fetchRecaps = useCallback(async (seasonId: number) => {
    try {
      const qs = new URLSearchParams({
        ...(recapSearch.trim() ? { search: recapSearch.trim() } : {}),
        ...(onlyEligible ? { onlyEligible: "true" } : {}),
      });
      const res = await fetch(`${API_URL}/api/admin/seasons/${seasonId}/recaps?${qs.toString()}`, {
        headers: getAuthHeaders(),
        cache: "no-store",
      });
      if (res.ok) {
        const d = await res.json();
        setRecaps(d.recaps || []);
      }
    } catch (_) {}
  }, [recapSearch, onlyEligible]);

  const fetchRewardsAndClaims = useCallback(async (seasonId: number) => {
    try {
      const [rRes, cRes] = await Promise.all([
        fetch(`${API_URL}/api/admin/seasons/${seasonId}/rewards`, { headers: getAuthHeaders(), cache: "no-store" }),
        fetch(`${API_URL}/api/admin/seasons/${seasonId}/claims`, { headers: getAuthHeaders(), cache: "no-store" }),
      ]);
      if (rRes.ok) setRewards((await rRes.json()).rewards || []);
      if (cRes.ok) setClaims((await cRes.json()).claims || []);
    } catch (_) {}
  }, []);

  const fetchHof = useCallback(async (seasonId: number) => {
    try {
      const res = await fetch(`${API_URL}/api/admin/seasons/${seasonId}/achievements`, {
        headers: getAuthHeaders(),
        cache: "no-store",
      });
      if (res.ok) {
        const d = await res.json();
        setHof({ competitive: d.competitive || [], community: d.community || [] });
      }
    } catch (_) {}
  }, []);

  const fetchAudit = useCallback(async (seasonId: number) => {
    try {
      const res = await fetch(`${API_URL}/api/admin/seasons/${seasonId}/audit-logs`, {
        headers: getAuthHeaders(),
        cache: "no-store",
      });
      if (res.ok) setAuditLogs((await res.json()).logs || []);
    } catch (_) {}
  }, []);

  // Load members once for manual award selector
  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`${API_URL}/api/users?role=member`, { headers: getAuthHeaders() });
        if (res.ok) {
          const d = await res.json();
          const list = Array.isArray(d) ? d : d.users || [];
          setMembersList(list);
        }
      } catch (_) {}
    })();
  }, []);

  // Load tab data whenever season or tab changes
  useEffect(() => {
    if (!selectedId) return;
    if (activeTab === "workflow") {
      fetchProcessingStatus(selectedId);
      fetchRecaps(selectedId);
    } else if (activeTab === "rewards") {
      fetchRewardsAndClaims(selectedId);
    } else if (activeTab === "hof") {
      fetchHof(selectedId);
    } else if (activeTab === "audit") {
      fetchAudit(selectedId);
    }
  }, [selectedId, activeTab, fetchProcessingStatus, fetchRecaps, fetchRewardsAndClaims, fetchHof, fetchAudit]);

  // Auto-poll every 2 seconds while background recap job is PROCESSING
  useEffect(() => {
    if (!selectedId) return;
    const jobStatus = processingStatus?.latestJob?.status;
    if (jobStatus !== "PROCESSING" && jobStatus !== "PENDING") return;

    const timer = setInterval(async () => {
      await fetchProcessingStatus(selectedId);
      await fetchRecaps(selectedId);
    }, 2000);
    return () => clearInterval(timer);
  }, [selectedId, processingStatus?.latestJob?.status, fetchProcessingStatus, fetchRecaps]);

  // ================= ACTIONS =================

  const handleSaveSeason = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction("save_season");
    try {
      const isCreate = seasonModal.mode === "create";
      const url = isCreate
        ? `${API_URL}/api/admin/seasons`
        : `${API_URL}/api/admin/seasons/${seasonModal.id}`;
      const res = await fetch(url, {
        method: isCreate ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify({
          name: seasonModal.name,
          description: seasonModal.description,
          start_date: seasonModal.start_date,
          end_date: seasonModal.end_date,
          status: seasonModal.status,
          adminOverride: true,
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        showToast("error", d.error || "Không thể lưu mùa giải.");
      } else {
        showToast("success", isCreate ? "Đã tạo mùa giải mới!" : "Đã cập nhật mùa giải!");
        setSeasonModal((prev) => ({ ...prev, open: false }));
        await fetchSeasons();
        if (d.season?.id) setSelectedId(d.season.id);
      }
    } catch (_) {
      showToast("error", "Lỗi kết nối máy chủ.");
    } finally {
      setBusyAction(null);
    }
  };

  const runSeasonPostAction = async (actionKey: string, endpoint: string, body?: any, successMsg?: string) => {
    if (!selectedId) return;
    setBusyAction(actionKey);
    try {
      const res = await fetch(`${API_URL}/api/admin/seasons/${selectedId}/${endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: body ? JSON.stringify(body) : undefined,
      });
      const d = await res.json();
      if (!res.ok) {
        showToast("error", d.error || "Thao tác không thành công.");
      } else {
        showToast("success", successMsg || d.message || "Thực hiện thành công!");
        await fetchSeasons();
        await fetchProcessingStatus(selectedId);
        await fetchRecaps(selectedId);
      }
      return d;
    } catch (_) {
      showToast("error", "Lỗi kết nối máy chủ.");
    } finally {
      setBusyAction(null);
    }
  };

  const handleLoadPreviewReset = async () => {
    if (!selectedId) return;
    setBusyAction("preview_reset");
    try {
      const res = await fetch(`${API_URL}/api/admin/seasons/${selectedId}/preview-reset`, {
        method: "POST",
        headers: getAuthHeaders(),
      });
      const d = await res.json();
      if (!res.ok) {
        showToast("error", d.error || "Không thể tạo bản xem trước Reset ELO.");
      } else {
        setResetPreview(d);
        showToast("success", `Đã tải bản xem trước Reset cho ${d.totalPlayers || d.players?.length || 0} vận động viên.`);
      }
    } catch (_) {
      showToast("error", "Lỗi kết nối máy chủ.");
    } finally {
      setBusyAction(null);
    }
  };

  const handleExecuteReset = async () => {
    if (!selectedSeason) return;
    const d = await runSeasonPostAction(
      "execute_reset",
      "execute-reset",
      { confirm_season_name: confirmResetInput },
      "Đã thực thi Soft Reset ELO & chốt sổ mùa giải thành công!"
    );
    if (d && !d.error) {
      setConfirmResetOpen(false);
      setConfirmResetInput("");
    }
  };

  const handleDownloadCsv = async () => {
    if (!selectedSeason) return;
    try {
      const res = await fetch(`${API_URL}/api/admin/seasons/${selectedSeason.id}/export`, {
        headers: getAuthHeaders(),
      });
      if (!res.ok) {
        showToast("error", "Không thể xuất file CSV.");
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `SmashTeam_Season_${selectedSeason.id}_Recap.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (_) {
      showToast("error", "Lỗi khi tải file CSV.");
    }
  };

  const handleToggleFeatured = async (userId: string, currentVal: boolean) => {
    if (!selectedId) return;
    try {
      const res = await fetch(`${API_URL}/api/admin/seasons/${selectedId}/recaps/${userId}/featured`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify({ is_featured: !currentVal }),
      });
      if (res.ok) {
        showToast("success", !currentVal ? "Đã ghim lên đầu Recap Gallery!" : "Đã bỏ ghim khỏi Gallery.");
        await fetchRecaps(selectedId);
      }
    } catch (_) {}
  };

  const resetRewardFormState = () => {
    setEditingRewardId(null);
    setRewardImageFile(null);
    setRewardImagePreview(null);
    setRewardForm({
      rank_tier: "Challenger",
      reward_name: "",
      reward_type: "coin",
      reward_value: 200,
      reward_description: "",
      reward_image: "",
    });
  };

  const handleRewardImageSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      showToast("error", "Vui lòng chọn tệp hình ảnh hợp lệ (JPG, PNG, WEBP).");
      return;
    }
    setRewardImageFile(file);
    setRewardImagePreview(URL.createObjectURL(file));
  };

  const handleCreateReward = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedId || !rewardForm.reward_name.trim()) return;
    setBusyAction("create_reward");
    try {
      const formData = new FormData();
      formData.append("rank_tier", rewardForm.rank_tier);
      formData.append("reward_name", rewardForm.reward_name.trim());
      formData.append("reward_type", rewardForm.reward_type);
      formData.append("reward_value", String(rewardForm.reward_value || 0));
      formData.append("reward_description", rewardForm.reward_description || "");
      if (rewardImageFile) {
        formData.append("image", rewardImageFile);
      } else if (rewardForm.reward_image) {
        formData.append("reward_image", rewardForm.reward_image);
      } else {
        formData.append("reward_image", "");
      }

      const isEdit = Boolean(editingRewardId);
      const url = isEdit
        ? `${API_URL}/api/admin/seasons/${selectedId}/rewards/${editingRewardId}`
        : `${API_URL}/api/admin/seasons/${selectedId}/rewards`;

      const res = await fetch(url, {
        method: isEdit ? "PATCH" : "POST",
        headers: { ...getAuthHeaders() },
        body: formData,
      });
      const d = await res.json();
      if (!res.ok) {
        showToast("error", d.error || "Không thể lưu phần thưởng.");
      } else {
        showToast("success", isEdit ? "Đã cập nhật phần thưởng mùa giải!" : "Đã thêm phần thưởng mùa giải!");
        resetRewardFormState();
        await fetchRewardsAndClaims(selectedId);
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteReward = async (rewardId: string) => {
    if (!selectedId || !confirm("Xác nhận xóa cấu hình phần thưởng này?")) return;
    const res = await fetch(`${API_URL}/api/admin/seasons/${selectedId}/rewards/${rewardId}`, {
      method: "DELETE",
      headers: getAuthHeaders(),
    });
    if (res.ok) {
      showToast("success", "Đã xóa phần thưởng.");
      await fetchRewardsAndClaims(selectedId);
    }
  };

  const handleMarkDelivered = async (claimId: string) => {
    if (!selectedId) return;
    const res = await fetch(`${API_URL}/api/admin/seasons/${selectedId}/claims/${claimId}/deliver`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...getAuthHeaders() },
      body: JSON.stringify({ notes: "Đã trao tại sân CLB" }),
    });
    if (res.ok) {
      showToast("success", "Đã xác nhận trao quà thành công!");
      await fetchRewardsAndClaims(selectedId);
    }
  };

  const handleAddAward = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedId || !awardForm.user_id || !awardForm.award_title.trim()) return;
    setBusyAction("add_award");
    try {
      const res = await fetch(`${API_URL}/api/admin/seasons/${selectedId}/achievements`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify(awardForm),
      });
      const d = await res.json();
      if (!res.ok) showToast("error", d.error || "Không thể thêm danh hiệu.");
      else {
        showToast("success", "Đã trao danh hiệu vinh danh!");
        setAwardForm((p) => ({ ...p, award_title: "", award_description: "", metric_label: "", metric_value: "" }));
        await fetchHof(selectedId);
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteAward = async (awardId: string) => {
    if (!selectedId || !confirm("Gỡ danh hiệu này khỏi bảng vinh danh?")) return;
    const res = await fetch(`${API_URL}/api/admin/seasons/${selectedId}/achievements/${awardId}`, {
      method: "DELETE",
      headers: getAuthHeaders(),
    });
    if (res.ok) {
      showToast("success", "Đã gỡ danh hiệu.");
      await fetchHof(selectedId);
    }
  };

  const filteredResetPlayers = useMemo(() => {
    const list = resetPreview?.players || [];
    if (!resetSearch.trim()) return list;
    const q = resetSearch.trim().toLowerCase();
    return list.filter((p: any) => (p.full_name || "").toLowerCase().includes(q));
  }, [resetPreview, resetSearch]);

  const job = processingStatus?.latestJob || null;
  const failedItems = processingStatus?.failedItems || [];

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto space-y-6">
      {/* Toast */}
      {toast && (
        <div
          className={`fixed top-5 right-5 z-50 px-5 py-3.5 rounded-2xl shadow-xl border flex items-center gap-2.5 text-sm font-bold ${
            toast.type === "success"
              ? "bg-emerald-50 border-emerald-300 text-emerald-800"
              : "bg-red-50 border-red-300 text-red-800"
          }`}
        >
          {toast.type === "success" ? <CheckCircle2 className="w-5 h-5" /> : <AlertTriangle className="w-5 h-5" />}
          <span>{toast.text}</span>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 text-xs font-black uppercase tracking-wider text-purple-600 mb-1">
            <Flag className="w-4 h-4" /> Trung tâm Quản trị Mùa giải
          </div>
          <h1 className="text-2xl sm:text-3xl font-black text-slate-900">
            Quản lý Mùa giải, Recap &amp; Soft Reset ELO
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            Thiết lập mùa giải, cấu hình phần thưởng theo hạng cao hơn (Đơn/Đôi), chạy background tạo Season Recap và thực thi Soft Reset an toàn.
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <Link
            href="/?tab=seasons"
            target="_blank"
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs sm:text-sm font-bold transition-colors"
          >
            <ExternalLink className="w-4 h-4" /> Xem Tab Mùa giải
          </Link>
          <button
            onClick={() =>
              setSeasonModal({
                open: true,
                mode: "create",
                name: "",
                description: "",
                start_date: new Date().toISOString().slice(0, 10),
                end_date: add3MonthsIso(new Date().toISOString().slice(0, 10)),
                status: "DRAFT",
              })
            }
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-primary hover:bg-purple-700 text-white text-xs sm:text-sm font-bold shadow-md cursor-pointer"
          >
            <Plus className="w-4 h-4" /> Tạo mùa giải mới
          </button>
        </div>
      </div>

      {/* Season Selector Strip */}
      {loading ? (
        <div className="flex justify-center py-12">
          <Loader2 className="w-8 h-8 animate-spin text-primary" />
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {seasons.map((s) => {
              const badge = getSeasonStatusBadge(s.status);
              const isSelected = s.id === selectedId;
              return (
                <div
                  key={s.id}
                  onClick={() => {
                    setSelectedId(s.id);
                    setResetPreview(null);
                  }}
                  className={`rounded-2xl p-4 border-2 transition-all cursor-pointer bg-white ${
                    isSelected
                      ? "border-primary shadow-md shadow-purple-500/15"
                      : "border-slate-200 hover:border-purple-300"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className={`px-2.5 py-0.5 rounded-full border text-[11px] font-bold ${badge.className}`}>
                        {badge.label}
                      </span>
                      {s.is_default_display && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 border border-amber-300 text-amber-800 text-[10px] font-black">
                          <Star className="w-2.5 h-2.5 fill-amber-500 text-amber-600" /> Mặc định
                        </span>
                      )}
                      {s.is_visible === false && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-200 text-slate-700 text-[10px] font-extrabold">
                          <EyeOff className="w-3 h-3" /> Đang ẩn
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={Boolean(s.is_default_display) || busyAction === `def_${s.id}`}
                        onClick={async (e) => {
                          e.stopPropagation();
                          setBusyAction(`def_${s.id}`);
                          try {
                            const res = await fetch(`${API_URL}/api/admin/seasons/${s.id}/set-default`, {
                              method: "POST",
                              headers: { "Content-Type": "application/json", ...getAuthHeaders() },
                            });
                            const d = await res.json();
                            if (!res.ok) {
                              showToast("error", d.error || "Không thể đặt mùa giải mặc định.");
                            } else {
                              showToast("success", `Đã đặt "${s.name}" làm mùa giải hiển thị mặc định ở trang chính!`);
                              await fetchSeasons();
                            }
                          } catch (_) {
                            showToast("error", "Lỗi kết nối khi đặt mùa mặc định.");
                          } finally {
                            setBusyAction(null);
                          }
                        }}
                        className={`p-1.5 rounded-lg transition-colors ${
                          s.is_default_display
                            ? "text-amber-500 bg-amber-50 cursor-default"
                            : "text-slate-400 hover:text-amber-600 hover:bg-amber-50 cursor-pointer"
                        }`}
                        title={
                          s.is_default_display
                            ? "Đang là mùa hiển thị mặc định"
                            : "Đặt làm mùa hiển thị mặc định ở trang chính"
                        }
                      >
                        <Star className={`w-3.5 h-3.5 ${s.is_default_display ? "fill-amber-400" : ""}`} />
                      </button>
                      <button
                        type="button"
                        disabled={busyAction === `vis_${s.id}`}
                        onClick={async (e) => {
                          e.stopPropagation();
                          const nextVisible = s.is_visible === false;
                          setBusyAction(`vis_${s.id}`);
                          try {
                            const res = await fetch(`${API_URL}/api/admin/seasons/${s.id}/visibility`, {
                              method: "POST",
                              headers: { "Content-Type": "application/json", ...getAuthHeaders() },
                              body: JSON.stringify({ is_visible: nextVisible }),
                            });
                            const d = await res.json();
                            if (!res.ok) {
                              showToast("error", d.error || "Không thể cập nhật hiển thị mùa giải.");
                            } else {
                              showToast(
                                "success",
                                nextVisible
                                  ? `Đã HIỆN "${s.name}" lên trang công khai!`
                                  : `Đã ẨN "${s.name}" khỏi trang công khai!`
                              );
                              await fetchSeasons();
                            }
                          } catch (_) {
                            showToast("error", "Lỗi kết nối khi cập nhật hiển thị mùa giải.");
                          } finally {
                            setBusyAction(null);
                          }
                        }}
                        className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                          s.is_visible === false
                            ? "text-amber-600 bg-amber-50 hover:bg-amber-100"
                            : "text-emerald-600 hover:bg-emerald-50"
                        }`}
                        title={s.is_visible === false ? "Hiện mùa giải lên trang công khai" : "Ẩn mùa giải khỏi trang công khai"}
                      >
                        {s.is_visible === false ? (
                          <EyeOff className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSeasonModal({
                            open: true,
                            mode: "edit",
                            id: s.id,
                            name: s.name,
                            description: s.description || "",
                            start_date: String(s.start_date || "").slice(0, 10),
                            end_date: String(s.end_date || "").slice(0, 10),
                            status: s.status,
                          });
                        }}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                        title="Chỉnh sửa mùa giải"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="font-black text-slate-900 text-base truncate">{s.name}</div>
                  <div className="text-xs text-slate-500 mt-1">
                    {formatVnDate(s.start_date)} → {formatVnDate(s.end_date)}
                  </div>
                  <div className="mt-2.5 flex items-center gap-2 text-[11px] text-slate-500 font-semibold">
                    <span>{s.recap_count || 0} Recap</span>
                    <span>•</span>
                    <span>{s.rewards_count || 0} Phần thưởng</span>
                  </div>
                </div>
              );
            })}
          </div>

          {selectedSeason && (
            <>
              {/* Sub-tabs */}
              <div className="flex items-center gap-2 overflow-x-auto pb-2 border-b border-slate-200">
                {[
                  { key: "workflow" as AdminTab, label: "Chốt Mùa & Season Recap", icon: Sparkles },
                  { key: "rewards" as AdminTab, label: "Phần thưởng & Trao quà", icon: Gift },
                  { key: "reset" as AdminTab, label: "Preview & Soft Reset ELO", icon: ShieldAlert },
                  { key: "hof" as AdminTab, label: "Vinh danh (Hall of Fame)", icon: Award },
                  { key: "audit" as AdminTab, label: "Nhật ký (Audit Logs)", icon: History },
                ].map((t) => {
                  const Icon = t.icon;
                  return (
                    <button
                      key={t.key}
                      onClick={() => setActiveTab(t.key)}
                      className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold whitespace-nowrap cursor-pointer transition-all ${
                        activeTab === t.key
                          ? "bg-slate-900 text-white shadow-sm"
                          : "bg-white border border-slate-200 text-slate-600 hover:bg-slate-50"
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                      {t.label}
                    </button>
                  );
                })}
              </div>

              {/* ================= TAB 1: WORKFLOW & RECAP PROCESSING ================= */}
              {activeTab === "workflow" && (
                <div className="space-y-6">
                  {/* SƠ ĐỒ GIẢI THÍCH RÕ 4 TRẠNG THÁI MÙA GIẢI CHO ADMIN */}
                  <div className="rounded-2xl bg-gradient-to-r from-purple-50 via-white to-slate-50 border border-purple-200/80 p-5 space-y-3 shadow-xs">
                    <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-primary">
                      <Info className="w-4 h-4" />
                      Hướng dẫn 4 Trạng thái Mùa giải &amp; Thao tác Đóng / Mở khóa
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                      <div className={`rounded-xl p-3 border ${selectedSeason.status === "DRAFT" || selectedSeason.status === "SCHEDULED" ? "bg-white border-primary ring-2 ring-primary/20" : "bg-white/70 border-slate-200"}`}>
                        <div className="font-black text-slate-800">1. NHÁP (DRAFT)</div>
                        <p className="text-slate-500 mt-1 leading-relaxed">
                          Chuẩn bị mùa mới (cài ngày, thêm quà theo Rank). Khi mùa cũ đã chuyển sang <strong>Đã kết thúc (CLOSED)</strong>, bấm <strong>Kích hoạt mùa giải</strong> để mở mùa mới.
                        </p>
                      </div>
                      <div className={`rounded-xl p-3 border ${selectedSeason.status === "ACTIVE" ? "bg-emerald-50/70 border-emerald-400 ring-2 ring-emerald-500/20" : "bg-white/70 border-slate-200"}`}>
                        <div className="font-black text-emerald-800">2. ĐANG DIỄN RA (ACTIVE)</div>
                        <p className="text-slate-600 mt-1 leading-relaxed">
                          Chỉ có tối đa <strong>1 mùa ACTIVE</strong> cùng lúc. BXH &amp; Vinh danh cập nhật <strong>Realtime</strong>. VĐV chỉ xem trước quà theo Rank, chưa có nút nhận quà hay Recap.
                        </p>
                      </div>
                      <div className={`rounded-xl p-3 border ${selectedSeason.status === "CLOSING" ? "bg-amber-50/80 border-amber-400 ring-2 ring-amber-500/20" : "bg-white/70 border-slate-200"}`}>
                        <div className="font-black text-amber-800">3. ĐANG TỔNG KẾT (CLOSING)</div>
                        <p className="text-slate-600 mt-1 leading-relaxed">
                          Giai đoạn cuối mùa: bấm <strong>Tạo Recap</strong> → <strong>Kết thúc &amp; Công bố Recap</strong> (khóa dữ liệu &amp; mở nút nhận thưởng vào Kho đồ). Có thể <strong>Hoàn tác về ACTIVE</strong> bất kỳ lúc nào!
                        </p>
                      </div>
                      <div className={`rounded-xl p-3 border ${selectedSeason.status === "CLOSED" ? "bg-slate-100 border-slate-400 ring-2 ring-slate-400/20" : "bg-white/70 border-slate-200"}`}>
                        <div className="font-black text-slate-800">4. ĐÃ KẾT THÚC (CLOSED)</div>
                        <p className="text-slate-600 mt-1 leading-relaxed">
                          Mùa cũ đã đóng sổ hoàn tất (qua <strong>Soft Reset ELO</strong> hoặc <strong>Đóng giữ nguyên ELO</strong>). Lúc này bạn có thể <strong>Kích hoạt mùa giải mới</strong> ngay!
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Lifecycle Action Bar */}
                  <div className="rounded-2xl bg-white border border-slate-200 p-5 space-y-4 shadow-sm">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h2 className="text-lg font-black text-slate-900">{selectedSeason.name}</h2>
                          {selectedSeason.is_data_locked ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[11px] font-black">
                              <Lock className="w-3 h-3" /> Đã khóa dữ liệu
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-bold">
                              <Unlock className="w-3 h-3" /> Dữ liệu đang mở
                            </span>
                          )}
                          {selectedSeason.recap_published_at && (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-purple-100 text-primary text-[11px] font-black">
                              <Eye className="w-3 h-3" /> Đã công bố Recap &amp; Mở nhận quà
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500">
                          {selectedSeason.status === "CLOSING"
                            ? "Lưu ý: Mùa này đang ở trạng thái Đang tổng kết (CLOSING) nên sẽ chặn kích hoạt mùa khác. Hãy Hoàn tác về ACTIVE (nếu chưa muốn đóng) hoặc Đóng hoàn tất mùa (CLOSED) để kích hoạt mùa mới."
                            : "Sử dụng các nút thao tác theo từng bước bên dưới để điều khiển mùa giải."}
                        </p>
                      </div>
                      <button
                        onClick={handleDownloadCsv}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer self-start shrink-0"
                      >
                        <Download className="w-4 h-4" /> Xuất CSV Tổng kết
                      </button>
                    </div>

                    {/* NHÓM NÚT THAO TÁC CHÍNH */}
                    <div className="flex flex-wrap gap-2.5 pt-3 border-t border-slate-100">
                      {/* 0A. Nút Đặt làm mùa giải hiển thị mặc định ở trang chính */}
                      {!selectedSeason.is_default_display ? (
                        <button
                          disabled={Boolean(busyAction)}
                          onClick={() =>
                            runSeasonPostAction(
                              "set_default",
                              "set-default",
                              undefined,
                              `Đã đặt "${selectedSeason.name}" làm mùa giải hiển thị mặc định ở trang chính!`
                            )
                          }
                          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 text-xs font-black cursor-pointer disabled:opacity-50"
                        >
                          <Star className="w-3.5 h-3.5 text-amber-600" /> Đặt làm mùa hiển thị mặc định
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-amber-100/80 border border-amber-300 text-amber-900 text-xs font-black">
                          <Star className="w-3.5 h-3.5 fill-amber-500 text-amber-600" /> Đang hiển thị mặc định
                        </span>
                      )}

                      {/* 0. Nút Ẩn / Hiện mùa giải trên trang công khai */}
                      <button
                        disabled={Boolean(busyAction)}
                        onClick={() =>
                          runSeasonPostAction(
                            "visibility",
                            "visibility",
                            { is_visible: selectedSeason.is_visible === false },
                            selectedSeason.is_visible === false
                              ? `Đã HIỆN "${selectedSeason.name}" lên trang công khai!`
                              : `Đã ẨN "${selectedSeason.name}" khỏi trang công khai!`
                          )
                        }
                        className={`inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold cursor-pointer disabled:opacity-50 border ${
                          selectedSeason.is_visible === false
                            ? "bg-emerald-50 hover:bg-emerald-100 border-emerald-300 text-emerald-800"
                            : "bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-700"
                        }`}
                      >
                        {selectedSeason.is_visible === false ? (
                          <>
                            <Eye className="w-3.5 h-3.5" /> Hiện mùa giải công khai
                          </>
                        ) : (
                          <>
                            <EyeOff className="w-3.5 h-3.5" /> Ẩn mùa giải khỏi web
                          </>
                        )}
                      </button>

                      {/* 1. Khi mùa đang là DRAFT / SCHEDULED -> Cho phép Kích hoạt */}
                      {(selectedSeason.status === "DRAFT" || selectedSeason.status === "SCHEDULED") && (
                        <button
                          disabled={Boolean(busyAction)}
                          onClick={() =>
                            runSeasonPostAction("activate", "activate", undefined, "Đã kích hoạt mùa giải sang Đang diễn ra (ACTIVE)!")
                          }
                          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                        >
                          <Play className="w-3.5 h-3.5" /> Kích hoạt mùa giải (ACTIVE)
                        </button>
                      )}

                      {/* 2. Khi mùa đang ACTIVE -> Bắt đầu kết thúc thi đấu chuyển sang CLOSING */}
                      {selectedSeason.status === "ACTIVE" && (
                        <button
                          disabled={Boolean(busyAction)}
                          onClick={() =>
                            runSeasonPostAction(
                              "close",
                              "close",
                              undefined,
                              "Đã chuyển mùa giải sang Đang tổng kết (CLOSING)!"
                            )
                          }
                          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-black cursor-pointer disabled:opacity-50"
                        >
                          <Lock className="w-3.5 h-3.5" /> Bước 1: Kết thúc thi đấu &amp; Tổng kết (CLOSING)
                        </button>
                      )}

                      {/* 3. Tạo / Tính lại Season Recap (khi dữ liệu chưa khóa) */}
                      <button
                        disabled={Boolean(busyAction) || job?.status === "PROCESSING" || Boolean(selectedSeason.is_data_locked)}
                        onClick={() =>
                          runSeasonPostAction(
                            "gen_recap",
                            "generate-recap",
                            undefined,
                            "Đã khởi chạy tiến trình nền tạo Season Recap!"
                          )
                        }
                        title={selectedSeason.is_data_locked ? "Bấm Mở khóa dữ liệu trước khi tính lại Recap" : ""}
                        className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-primary hover:bg-purple-700 text-white text-xs font-bold cursor-pointer disabled:opacity-45"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        {job?.status === "PROCESSING"
                          ? "Đang tạo Recap nền..."
                          : "Bước 2: Tạo / Tính lại Season Recap"}
                      </button>

                      {/* 4. Khóa dữ liệu, Công bố Recap & Mở nhận thưởng */}
                      {!selectedSeason.recap_published_at ? (
                        <button
                          disabled={Boolean(busyAction)}
                          onClick={() =>
                            runSeasonPostAction(
                              "publish",
                              "publish-recap",
                              { publish: true },
                              "Đã khóa dữ liệu, công bố Season Recap và mở nhận thưởng cho VĐV!"
                            )
                          }
                          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black cursor-pointer disabled:opacity-50"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Bước 3: Khóa dữ liệu, Công bố Recap &amp; Mở nhận thưởng
                        </button>
                      ) : (
                        <button
                          disabled={Boolean(busyAction)}
                          onClick={() =>
                            runSeasonPostAction(
                              "unpublish",
                              "publish-recap",
                              { publish: false },
                              "Đã tạm ẩn Recap & khóa nút nhận thưởng."
                            )
                          }
                          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-800 text-xs font-bold cursor-pointer disabled:opacity-50"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Tạm ẩn Recap &amp; Đóng nhận thưởng
                        </button>
                      )}

                      {/* 5. Đóng hoàn tất mùa sang CLOSED (Giữ nguyên ELO - không Reset) để có thể Kích hoạt mùa mới ngay */}
                      {selectedSeason.status === "CLOSING" && (
                        <button
                          disabled={Boolean(busyAction)}
                          onClick={() => {
                            if (
                              confirm(
                                `Đóng hoàn tất "${selectedSeason.name}" sang trạng thái ĐÃ KẾT THÚC (CLOSED) mà KHÔNG Reset ELO? (Sau khi đóng, bạn có thể kích hoạt mùa giải mới ngay. Nếu muốn Soft Reset ELO, hãy qua tab "Preview & Soft Reset ELO").`
                              )
                            ) {
                              runSeasonPostAction(
                                "close_no_reset",
                                "close-without-reset",
                                undefined,
                                "Đã đóng hoàn tất mùa giải (CLOSED)! Bạn đã có thể kích hoạt mùa giải mới."
                              );
                            }
                          }}
                          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                        >
                          <CheckSquare className="w-3.5 h-3.5" />
                          Bước 4: Đóng hoàn tất mùa (Giữ nguyên ELO)
                        </button>
                      )}
                    </div>

                    {/* NHÓM NÚT MỞ KHÓA & HOÀN TÁC AN TOÀN (PHÒNG KHI BẤM NHẦM HOẶC NHẬP SAI KẾT QUẢ TRẬN ĐẤU) */}
                    {(selectedSeason.status === "CLOSING" ||
                      selectedSeason.status === "CLOSED" ||
                      selectedSeason.is_data_locked) && (
                      <div className="pt-3 border-t border-dashed border-slate-200 flex flex-wrap items-center gap-2.5">
                        <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 mr-1">
                          Mở khóa / Hoàn tác:
                        </span>

                        {selectedSeason.is_data_locked && (
                          <button
                            disabled={Boolean(busyAction)}
                            onClick={() =>
                              runSeasonPostAction(
                                "unlock_data",
                                "unlock",
                                { mode: "UNLOCK_DATA" },
                                "Đã mở khóa dữ liệu! Bạn có thể sửa trận đấu rồi bấm 'Tạo / Tính lại Season Recap'."
                              )
                            }
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 text-xs font-bold cursor-pointer disabled:opacity-50"
                          >
                            <Unlock className="w-3.5 h-3.5" />
                            Mở khóa dữ liệu (Sửa sai &amp; Tính lại Recap)
                          </button>
                        )}

                        {!selectedSeason.reset_executed_at &&
                          (selectedSeason.status === "CLOSING" || selectedSeason.status === "CLOSED") && (
                            <button
                              disabled={Boolean(busyAction)}
                              onClick={() => {
                                if (
                                  confirm(
                                    `Hoàn tác đưa "${selectedSeason.name}" quay trở lại trạng thái ĐANG DIỄN RA (ACTIVE)? (Vinh danh sẽ quay lại chế độ Realtime và tạm ẩn nút nhận thưởng cuối mùa).`
                                  )
                                ) {
                                  runSeasonPostAction(
                                    "reopen_active",
                                    "unlock",
                                    { mode: "REOPEN_ACTIVE" },
                                    `Đã hoàn tác "${selectedSeason.name}" quay về Đang diễn ra (ACTIVE)!`
                                  );
                                }
                              }}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-sky-50 hover:bg-sky-100 border border-sky-300 text-sky-900 text-xs font-bold cursor-pointer disabled:opacity-50"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              Hoàn tác về Đang diễn ra (ACTIVE)
                            </button>
                          )}
                      </div>
                    )}
                  </div>

                  {/* Background Processing Dashboard */}
                  {job && (
                    <div className="rounded-2xl bg-slate-900 text-white p-5 space-y-3 shadow-lg">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5">
                          {job.status === "PROCESSING" ? (
                            <Loader2 className="w-5 h-5 animate-spin text-amber-400" />
                          ) : job.status === "COMPLETED" ? (
                            <CheckCircle2 className="w-5 h-5 text-emerald-400" />
                          ) : (
                            <AlertTriangle className="w-5 h-5 text-rose-400" />
                          )}
                          <div>
                            <div className="text-xs uppercase tracking-wider text-slate-400 font-bold">
                              Tiến trình nền tạo Season Recap
                            </div>
                            <div className="text-sm font-black">
                              Trạng thái: <span className="text-amber-300">{job.status}</span>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-4">
                          <div className="text-right">
                            <div className="text-2xl font-black tabular-nums">
                              {(job.completed_accounts || 0) + (job.failed_accounts || 0)} / {job.total_accounts || 0}
                            </div>
                            <div className="text-[11px] text-slate-400">
                              Thành công: {job.completed_accounts || 0} · Lỗi: {job.failed_accounts || 0}
                            </div>
                          </div>

                          {(job.failed_accounts > 0 || job.status === "COMPLETED_WITH_ERRORS") && (
                            <button
                              onClick={() =>
                                runSeasonPostAction(
                                  "retry_recap",
                                  "retry-recap",
                                  undefined,
                                  "Đã chạy lại các tài khoản bị lỗi!"
                                )
                              }
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-black cursor-pointer"
                            >
                              <RefreshCw className="w-3.5 h-3.5" /> Chạy lại tài khoản lỗi
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="h-2.5 rounded-full bg-white/10 overflow-hidden">
                        <div
                          className="h-full bg-gradient-to-r from-purple-500 via-rose-500 to-amber-400 transition-all duration-500"
                          style={{
                            width: `${
                              job.total_accounts > 0
                                ? Math.min(
                                    100,
                                    Math.round(
                                      (((job.completed_accounts || 0) + (job.failed_accounts || 0)) /
                                        job.total_accounts) *
                                        100
                                    )
                                  )
                                : 0
                            }%`,
                          }}
                        />
                      </div>

                      {failedItems.length > 0 && (
                        <div className="mt-3 rounded-xl bg-rose-950/60 border border-rose-500/30 p-3 space-y-1 text-xs">
                          <div className="font-bold text-rose-300">Danh sách tài khoản gặp lỗi:</div>
                          {failedItems.map((fi: any) => (
                            <div key={fi.id} className="text-rose-200/90">
                              • {fi.full_name || fi.user_id}: {fi.error_message}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Generated Recaps Review Table */}
                  <div className="rounded-2xl bg-white border border-slate-200 overflow-hidden shadow-sm">
                    <div className="p-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <h3 className="font-black text-slate-900 text-base">
                        Danh sách Season Recap đã tạo ({recaps.length})
                      </h3>
                      <div className="flex items-center gap-3 flex-wrap">
                        <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={onlyEligible}
                            onChange={(e) => setOnlyEligible(e.target.checked)}
                            className="rounded"
                          />
                          Chỉ hiện người đủ ĐK thưởng
                        </label>
                        <div className="relative">
                          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            value={recapSearch}
                            onChange={(e) => setRecapSearch(e.target.value)}
                            placeholder="Tìm tên / SĐT..."
                            className="pl-9 pr-3 py-1.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-primary"
                          />
                        </div>
                      </div>
                    </div>

                    {recaps.length === 0 ? (
                      <div className="p-10 text-center text-sm text-slate-500">
                        Chưa có bản ghi Recap nào. Nhấn &ldquo;Tạo / Tính lại Season Recap&rdquo; để khởi chạy.
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-50 text-slate-500 uppercase font-bold border-b border-slate-200">
                            <tr>
                              <th className="py-3 px-4">Thành viên</th>
                              <th className="py-3 px-3">Rank xét thưởng</th>
                              <th className="py-3 px-3 text-right">Đôi / Đơn</th>
                              <th className="py-3 px-3 text-right">Buổi / Trận</th>
                              <th className="py-3 px-3 text-center">ĐK Thưởng</th>
                              <th className="py-3 px-3">Đồng đội #1</th>
                              <th className="py-3 px-4 text-right">Thao tác</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {recaps.map((r) => {
                              const meta = getRankMeta(r.reward_rank, r.reward_elo);
                              const top1 = Array.isArray(r.top_teammates) && r.top_teammates[0] ? r.top_teammates[0] : null;
                              return (
                                <tr key={r.id} className="hover:bg-slate-50">
                                  <td className="py-3 px-4">
                                    <div className="font-bold text-slate-900">{r.full_name}</div>
                                    <div className="text-[11px] text-slate-400">{r.role}</div>
                                  </td>
                                  <td className="py-3 px-3">
                                    <RankMaterialBadge
                                      rank={meta.key}
                                      elo={r.reward_elo}
                                      showElo
                                      size="xs"
                                    />
                                    <div className="text-[10px] text-slate-400 mt-1">
                                      Theo {r.reward_mode === "singles" ? "Đơn" : "Đôi"}
                                    </div>
                                  </td>
                                  <td className="py-3 px-3 text-right font-mono text-slate-700">
                                    {r.doubles_end_elo} / {r.singles_end_elo}
                                  </td>
                                  <td className="py-3 px-3 text-right font-semibold text-slate-700">
                                    {r.valid_attendance_sessions} buổi · {r.total_matches} trận
                                  </td>
                                  <td className="py-3 px-3 text-center">
                                    {r.reward_eligible ? (
                                      <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 font-bold">
                                        Đủ ĐK
                                      </span>
                                    ) : (
                                      <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-500">
                                        Chưa đủ
                                      </span>
                                    )}
                                  </td>
                                  <td className="py-3 px-3 text-slate-600">
                                    {top1 ? `${top1.full_name} (${top1.matches_together})` : "—"}
                                  </td>
                                  <td className="py-3 px-4 text-right">
                                    <div className="inline-flex items-center gap-1.5">
                                      <Link
                                        href={`/seasons/${selectedSeason.id}/recap?userId=${r.user_id}`}
                                        target="_blank"
                                        className="px-2.5 py-1.5 rounded-lg bg-purple-50 hover:bg-purple-100 text-purple-700 font-bold"
                                      >
                                        Xem Recap
                                      </Link>
                                      <button
                                        onClick={() => handleToggleFeatured(r.user_id, Boolean(r.is_featured_in_gallery))}
                                        title={r.is_featured_in_gallery ? "Bỏ ghim Gallery" : "Ghim lên đầu Gallery"}
                                        className={`p-1.5 rounded-lg cursor-pointer ${
                                          r.is_featured_in_gallery
                                            ? "bg-amber-100 text-amber-700"
                                            : "bg-slate-100 text-slate-500 hover:bg-slate-200"
                                        }`}
                                      >
                                        {r.is_featured_in_gallery ? (
                                          <PinOff className="w-3.5 h-3.5" />
                                        ) : (
                                          <Pin className="w-3.5 h-3.5" />
                                        )}
                                      </button>
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* ================= TAB 2: REWARDS & CLAIMS (KHO MẪU QUÀ + 6 CỘT RANK KÉO THẢ) ================= */}
              {activeTab === "rewards" && (
                <AdminSeasonRewardsBoard
                  season={selectedSeason}
                  rewards={rewards}
                  claims={claims}
                  authHeaders={getAuthHeaders}
                  showToast={showToast}
                  onRefreshSeasonData={async () => {
                    if (selectedId) await fetchRewardsAndClaims(selectedId);
                  }}
                  onMarkDelivered={handleMarkDelivered}
                />
              )}

              {/* ================= TAB 3: PREVIEW & EXECUTE SOFT RESET ELO ================= */}
              {activeTab === "reset" && (
                <div className="space-y-5">
                  <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-sm space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <h3 className="text-lg font-black text-slate-900">
                          Xem trước &amp; Thực thi Soft Reset ELO
                        </h3>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Quy tắc: &lt;950 giữ nguyên · 950–1199 → 950 · 1200–1599 → 1050 · ≥1600 → 1150 (áp dụng cho cả Đơn và Đôi). Mỗi mùa chỉ được phép Reset duy nhất 1 lần!
                        </p>
                      </div>
                      <div className="flex items-center gap-2.5">
                        <button
                          onClick={handleLoadPreviewReset}
                          disabled={busyAction === "preview_reset"}
                          className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                        >
                          {busyAction === "preview_reset" ? "Đang tính..." : "Xem trước (Preview Reset)"}
                        </button>
                        {selectedSeason.reset_executed_at ? (
                          <span className="px-3.5 py-2 rounded-xl bg-emerald-100 text-emerald-800 text-xs font-black">
                            Đã thực thi Reset lúc {formatVnDate(selectedSeason.reset_executed_at)}
                          </span>
                        ) : (
                          <button
                            onClick={() => {
                              setConfirmResetInput("");
                              setConfirmResetOpen(true);
                            }}
                            className="px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black cursor-pointer"
                          >
                            Thực thi Soft Reset ELO
                          </button>
                        )}
                      </div>
                    </div>

                    {resetPreview && (
                      <div className="pt-3 border-t border-slate-100 space-y-3">
                        {Array.isArray(resetPreview.blockers) && resetPreview.blockers.length > 0 && (
                          <div className="rounded-xl bg-amber-50 border border-amber-200 p-3.5 text-xs text-amber-900 space-y-1">
                            <div className="font-black flex items-center gap-1.5">
                              <AlertTriangle className="w-4 h-4 text-amber-600" />
                              Điều kiện chưa sẵn sàng để thực thi Reset:
                            </div>
                            {resetPreview.blockers.map((b: string, i: number) => (
                              <div key={i}>• {b}</div>
                            ))}
                          </div>
                        )}

                        <div className="flex items-center justify-between gap-3 flex-wrap">
                          <div className="text-xs font-bold text-slate-700">
                            Tổng vận động viên bị ảnh hưởng: {resetPreview.players?.length || 0}
                          </div>
                          <input
                            type="text"
                            value={resetSearch}
                            onChange={(e) => setResetSearch(e.target.value)}
                            placeholder="Lọc theo tên VĐV..."
                            className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs"
                          />
                        </div>

                        <div className="overflow-x-auto max-h-[420px] overflow-y-auto border border-slate-200 rounded-xl">
                          <table className="w-full text-left text-xs">
                            <thead className="bg-slate-50 sticky top-0 text-slate-500 uppercase font-bold border-b">
                              <tr>
                                <th className="py-2.5 px-3">Vận động viên</th>
                                <th className="py-2.5 px-3 text-right">ELO Đôi hiện tại</th>
                                <th className="py-2.5 px-3 text-right">ELO Đôi sau Reset</th>
                                <th className="py-2.5 px-3 text-right">ELO Đơn hiện tại</th>
                                <th className="py-2.5 px-3 text-right">ELO Đơn sau Reset</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {filteredResetPlayers.map((p: any) => (
                                <tr key={p.user_id} className="hover:bg-slate-50">
                                  <td className="py-2.5 px-3 font-bold text-slate-900">{p.full_name}</td>
                                  <td className="py-2.5 px-3 text-right font-mono">{p.doubles?.current_elo ?? "—"}</td>
                                  <td className="py-2.5 px-3 text-right font-mono font-black text-purple-700">
                                    → {p.doubles?.new_elo ?? "—"}
                                  </td>
                                  <td className="py-2.5 px-3 text-right font-mono">{p.singles?.current_elo ?? "—"}</td>
                                  <td className="py-2.5 px-3 text-right font-mono font-black text-rose-600">
                                    → {p.singles?.new_elo ?? "—"}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* ================= TAB 4: HALL OF FAME ================= */}
              {activeTab === "hof" && (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  <div className="lg:col-span-5 rounded-2xl bg-white border border-slate-200 p-5 shadow-sm h-fit">
                    <h3 className="font-black text-slate-900 mb-3">Trao Danh hiệu Cộng đồng / Vinh danh</h3>
                    <form onSubmit={handleAddAward} className="space-y-3 text-sm">
                      <div>
                        <label className="block text-xs font-bold text-slate-600 mb-1">Chọn thành viên</label>
                        <select
                          required
                          value={awardForm.user_id}
                          onChange={(e) => setAwardForm((p) => ({ ...p, user_id: e.target.value }))}
                          className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                        >
                          <option value="">-- Chọn thành viên --</option>
                          {membersList.map((u) => (
                            <option key={u.id} value={u.id}>
                              {u.full_name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-slate-600 mb-1">Nhóm danh hiệu</label>
                        <select
                          value={awardForm.category}
                          onChange={(e) => setAwardForm((p) => ({ ...p, category: e.target.value as any }))}
                          className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                        >
                          <option value="community">Danh hiệu Cộng đồng (Community)</option>
                          <option value="competitive">Danh hiệu Thi đấu (Competitive)</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-slate-600 mb-1">Tên danh hiệu</label>
                        <input
                          required
                          type="text"
                          value={awardForm.award_title}
                          onChange={(e) => setAwardForm((p) => ({ ...p, award_title: e.target.value }))}
                          placeholder="VD: Best Club Spirit / Tân Binh Ấn Tượng"
                          className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="text"
                          value={awardForm.metric_label}
                          onChange={(e) => setAwardForm((p) => ({ ...p, metric_label: e.target.value }))}
                          placeholder="Nhãn chỉ số (VD: Đóng góp)"
                          className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                        />
                        <input
                          type="text"
                          value={awardForm.metric_value}
                          onChange={(e) => setAwardForm((p) => ({ ...p, metric_value: e.target.value }))}
                          placeholder="Giá trị (VD: 100% nhiệt huyết)"
                          className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                        />
                      </div>
                      <textarea
                        rows={2}
                        value={awardForm.award_description}
                        onChange={(e) => setAwardForm((p) => ({ ...p, award_description: e.target.value }))}
                        placeholder="Lời vinh danh..."
                        className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                      />
                      <button
                        type="submit"
                        disabled={busyAction === "add_award"}
                        className="w-full py-2.5 rounded-xl bg-primary hover:bg-purple-700 text-white font-bold text-xs uppercase cursor-pointer"
                      >
                        Lưu danh hiệu
                      </button>
                    </form>
                  </div>

                  <div className="lg:col-span-7 rounded-2xl bg-white border border-slate-200 p-5 shadow-sm space-y-3">
                    <h3 className="font-black text-slate-900">
                      Danh sách Vinh danh ({hof.competitive.length + hof.community.length})
                    </h3>
                    {[...hof.competitive, ...hof.community].length === 0 ? (
                      <p className="text-xs text-slate-500">Chưa có danh hiệu nào. Chạy tạo Season Recap sẽ tự sinh các giải Thi đấu.</p>
                    ) : (
                      <div className="space-y-2">
                        {[...hof.competitive, ...hof.community].map((a) => (
                          <div
                            key={a.id}
                            className="rounded-xl border border-slate-200 p-3 flex items-center justify-between gap-3 text-xs"
                          >
                            <div>
                              <div className="font-black text-slate-900">
                                {a.award_title}{" "}
                                <span className="font-normal text-slate-500">
                                  ({a.is_auto ? "Tự động" : "Thủ công"})
                                </span>
                              </div>
                              <div className="text-slate-700 font-semibold mt-0.5">
                                {a.full_name}
                                {a.partner_full_name ? ` & ${a.partner_full_name}` : ""}
                                {a.metric_value ? ` — ${a.metric_value}` : ""}
                              </div>
                            </div>
                            <button
                              onClick={() => handleDeleteAward(a.id)}
                              className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* ================= TAB 5: AUDIT LOGS ================= */}
              {activeTab === "audit" && (
                <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-sm">
                  <h3 className="font-black text-slate-900 mb-3">Nhật ký thao tác Quản trị ({auditLogs.length})</h3>
                  {auditLogs.length === 0 ? (
                    <p className="text-xs text-slate-500">Chưa có nhật ký nào cho mùa giải này.</p>
                  ) : (
                    <div className="space-y-2">
                      {auditLogs.map((log) => (
                        <div key={log.id} className="rounded-xl bg-slate-50 border border-slate-100 p-3 text-xs flex justify-between gap-3">
                          <div>
                            <span className="font-black text-purple-700">{log.action}</span>
                            <span className="text-slate-500"> · {log.admin_name || "Admin"}</span>
                            {log.details && <div className="text-slate-700 mt-0.5">{log.details}</div>}
                          </div>
                          <div className="text-slate-400 shrink-0 font-mono">
                            {new Date(log.created_at).toLocaleString("vi-VN")}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </>
      )}

      {/* ================= MODAL CREATE / EDIT SEASON ================= */}
      {seasonModal.open && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-black text-slate-900">
                {seasonModal.mode === "create" ? "Tạo Mùa giải Mới" : "Chỉnh sửa Mùa giải"}
              </h3>
              <button
                onClick={() => setSeasonModal((p) => ({ ...p, open: false }))}
                className="p-1.5 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveSeason} className="space-y-3 text-sm">
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">Tên mùa giải</label>
                <input
                  required
                  type="text"
                  value={seasonModal.name}
                  onChange={(e) => setSeasonModal((p) => ({ ...p, name: e.target.value }))}
                  placeholder="VD: Mùa 02 - Bứt Phá Mùa Thu 2026"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">Ngày bắt đầu</label>
                  <input
                    required
                    type="date"
                    value={seasonModal.start_date}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSeasonModal((p) => ({
                        ...p,
                        start_date: val,
                        end_date: p.mode === "create" ? add3MonthsIso(val) : p.end_date,
                      }));
                    }}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">Ngày kết thúc (Gợi ý +3 tháng)</label>
                  <input
                    required
                    type="date"
                    value={seasonModal.end_date}
                    onChange={(e) => setSeasonModal((p) => ({ ...p, end_date: e.target.value }))}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">Mô tả mùa giải</label>
                <textarea
                  rows={2}
                  value={seasonModal.description}
                  onChange={(e) => setSeasonModal((p) => ({ ...p, description: e.target.value }))}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSeasonModal((p) => ({ ...p, open: false }))}
                  className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 font-bold text-xs cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={busyAction === "save_season"}
                  className="px-5 py-2 rounded-xl bg-primary text-white font-bold text-xs cursor-pointer"
                >
                  {busyAction === "save_season" ? "Đang lưu..." : "Lưu mùa giải"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================= DOUBLE-CONFIRM MODAL FOR EXECUTE RESET ================= */}
      {confirmResetOpen && selectedSeason && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4 border-2 border-rose-500">
            <div className="flex items-center gap-3 text-rose-600">
              <ShieldAlert className="w-8 h-8 shrink-0" />
              <h3 className="text-lg font-black">Xác nhận Thực thi Soft Reset ELO</h3>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Hành động này sẽ cập nhật ELO (Đơn &amp; Đôi) của toàn bộ vận động viên theo công thức Soft Reset và chuyển mùa{" "}
              <strong>{selectedSeason.name}</strong> sang trạng thái <strong>CLOSED</strong>. Thao tác chỉ thực hiện 1 lần duy nhất và không thể hoàn tác!
            </p>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Nhập chính xác tên mùa giải <span className="text-rose-600">&ldquo;{selectedSeason.name}&rdquo;</span> để xác nhận:
              </label>
              <input
                type="text"
                value={confirmResetInput}
                onChange={(e) => setConfirmResetInput(e.target.value)}
                placeholder={selectedSeason.name}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setConfirmResetOpen(false)}
                className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 font-bold text-xs cursor-pointer"
              >
                Hủy bỏ
              </button>
              <button
                disabled={confirmResetInput.trim() !== selectedSeason.name.trim() || busyAction === "execute_reset"}
                onClick={handleExecuteReset}
                className="px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-40 text-white font-black text-xs cursor-pointer"
              >
                {busyAction === "execute_reset" ? "Đang Reset..." : "Xác nhận Reset ELO"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
