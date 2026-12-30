"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Check,
  CheckCircle2,
  Coins,
  Crown,
  Edit3,
  Gift,
  GripVertical,
  ImagePlus,
  Layers,
  Loader2,
  Minus,
  Plus,
  QrCode,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { API_URL } from "@/app/config";
import {
  SeasonItem,
  SeasonRewardItem,
  getRankMeta,
} from "@/app/components/seasons/seasonTypes";
import { ASCENDING_RANKS } from "@/app/components/seasons/RankRewardColumnsShowcase";

export interface RewardTemplateItem {
  id: string;
  name: string;
  description?: string | null;
  reward_type: "coin" | "physical" | "shop_item" | "other";
  default_value: number;
  default_quantity: number;
  unit_label?: string | null;
  image_url?: string | null;
  shop_item_id?: number | null;
  usage_count?: number;
}

const RANK_COLUMN_STYLES: Record<
  (typeof ASCENDING_RANKS)[number],
  {
    label: string;
    eloLabel: string;
    bannerBg: string;
    frameBorder: string;
    accentHex: string;
    titleColor: string;
  }
> = {
  Bronze: {
    label: "Hạng Đồng",
    eloLabel: "< 1000 ELO",
    bannerBg: "linear-gradient(180deg, #271714 0%, #1B1214 60%, #120D12 100%)",
    frameBorder: "linear-gradient(180deg, #FDBA74 0%, #9A3412 55%, #5C1D0C 100%)",
    accentHex: "#EA580C",
    titleColor: "text-orange-300",
  },
  Silver: {
    label: "Hạng Bạc",
    eloLabel: "1000+ ELO",
    bannerBg: "linear-gradient(180deg, #1E2636 0%, #151B28 60%, #0F131D 100%)",
    frameBorder: "linear-gradient(180deg, #FFFFFF 0%, #94A3B8 55%, #475569 100%)",
    accentHex: "#CBD5E1",
    titleColor: "text-slate-200",
  },
  Gold: {
    label: "Hạng Vàng",
    eloLabel: "1200+ ELO",
    bannerBg: "linear-gradient(180deg, #2D200E 0%, #1E1610 60%, #130F0C 100%)",
    frameBorder: "linear-gradient(180deg, #FEF08A 0%, #F59E0B 50%, #92400E 100%)",
    accentHex: "#F59E0B",
    titleColor: "text-amber-300",
  },
  Platinum: {
    label: "Bạch Kim",
    eloLabel: "1400+ ELO",
    bannerBg: "linear-gradient(180deg, #102B2B 0%, #0F2027 60%, #0B151C 100%)",
    frameBorder: "linear-gradient(180deg, #CCFBF1 0%, #2DD4BF 50%, #0F766E 100%)",
    accentHex: "#2DD4BF",
    titleColor: "text-teal-200",
  },
  Diamond: {
    label: "Kim Cương",
    eloLabel: "1600+ ELO",
    bannerBg: "linear-gradient(180deg, #132242 0%, #131832 60%, #0C1022 100%)",
    frameBorder: "linear-gradient(180deg, #E0F2FE 0%, #38BDF8 50%, #1E3A8A 100%)",
    accentHex: "#38BDF8",
    titleColor: "text-sky-200",
  },
  Challenger: {
    label: "Thách Đấu",
    eloLabel: "1800+ ELO",
    bannerBg: "linear-gradient(180deg, #351020 0%, #220E1D 60%, #140914 100%)",
    frameBorder: "linear-gradient(180deg, #FEF08A 0%, #F59E0B 35%, #E11D48 75%, #FACC15 100%)",
    accentHex: "#F43F5E",
    titleColor: "text-rose-200",
  },
};

function getRewardTypeLabel(type: string) {
  if (type === "coin") return "Smash Coins";
  if (type === "physical") return "Hiện vật";
  if (type === "shop_item") return "Vật phẩm Shop";
  return "Voucher / Danh hiệu";
}

interface AdminSeasonRewardsBoardProps {
  season: SeasonItem;
  rewards: (SeasonRewardItem & { template_id?: string | null; template_unit_label?: string | null })[];
  claims: any[];
  authHeaders: () => Record<string, string>;
  showToast: (type: "success" | "error", text: string) => void;
  onRefreshSeasonData: () => Promise<void>;
  onMarkDelivered: (claimId: string) => Promise<void>;
}

export default function AdminSeasonRewardsBoard({
  season,
  rewards,
  claims,
  authHeaders,
  showToast,
  onRefreshSeasonData,
  onMarkDelivered,
}: AdminSeasonRewardsBoardProps) {
  // ===== 1. REUSABLE REWARD TEMPLATES STATE =====
  const [templates, setTemplates] = useState<RewardTemplateItem[]>([]);
  const [loadingTemplates, setLoadingTemplates] = useState(true);
  const [isTemplateModalOpen, setIsTemplateModalOpen] = useState(false);
  const [editingTemplateId, setEditingTemplateId] = useState<string | null>(null);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [templateImageFile, setTemplateImageFile] = useState<File | null>(null);
  const [templateImagePreview, setTemplateImagePreview] = useState<string | null>(null);
  const [templateForm, setTemplateForm] = useState({
    name: "",
    reward_type: "physical" as "coin" | "physical" | "other",
    default_value: 100,
    default_quantity: 1,
    unit_label: "",
    description: "",
    image_url: "",
  });

  // ===== 2. DRAG & DROP + QUICK ASSIGN STATE =====
  const [dragOverRank, setDragOverRank] = useState<string | null>(null);
  const [busyRankAction, setBusyRankAction] = useState<string | null>(null);

  // Modal gán nhanh 1 mẫu quà vào nhiều cột Rank cùng lúc với số lượng riêng từng cột
  const [assignModalTemplate, setAssignModalTemplate] = useState<RewardTemplateItem | null>(null);
  const [assignSelections, setAssignSelections] = useState<
    Record<string, { checked: boolean; amount: number }>
  >({});
  const [assigningBatch, setAssigningBatch] = useState(false);

  // Modal chọn mẫu quà từ nút "+ Thêm quà" trên 1 cột Rank cụ thể
  const [pickerRank, setPickerRank] = useState<string | null>(null);

  // Chỉnh sửa nhanh số lượng / số Xu trực tiếp trên từng thẻ quà trong cột
  const [inlineAmounts, setInlineAmounts] = useState<Record<string, number>>({});
  const [editingRewardModal, setEditingRewardModal] = useState<
    (SeasonRewardItem & { template_id?: string | null }) | null
  >(null);
  const [editRewardForm, setEditRewardForm] = useState({
    reward_name: "",
    reward_description: "",
    reward_value: 0,
    quantity: 1,
  });

  const fetchTemplates = useCallback(async () => {
    setLoadingTemplates(true);
    try {
      const res = await fetch(`${API_URL}/api/admin/seasons/reward-templates`, {
        headers: authHeaders(),
        cache: "no-store",
      });
      if (res.ok) {
        const d = await res.json();
        setTemplates(d.templates || []);
      }
    } catch (e) {
      console.error("Failed to fetch reward templates:", e);
    } finally {
      setLoadingTemplates(false);
    }
  }, [authHeaders]);

  useEffect(() => {
    fetchTemplates();
  }, [fetchTemplates]);

  // Đồng bộ giá trị inline amount khi rewards thay đổi
  useEffect(() => {
    const next: Record<string, number> = {};
    for (const rw of rewards) {
      next[rw.id] = rw.reward_type === "coin" ? Number(rw.reward_value || 0) : Math.max(1, Number(rw.quantity || 1));
    }
    setInlineAmounts(next);
  }, [rewards]);

  // Nhóm phần thưởng mùa giải theo 6 cột Rank (từ Đồng -> Thách Đấu)
  const rewardsByRank = useMemo(() => {
    const map: Record<string, typeof rewards> = {
      Bronze: [],
      Silver: [],
      Gold: [],
      Platinum: [],
      Diamond: [],
      Challenger: [],
    };
    for (const rw of rewards) {
      if (map[rw.rank_tier]) {
        map[rw.rank_tier].push(rw);
      }
    }
    return map;
  }, [rewards]);

  // ===== TEMPLATE FORM HANDLERS =====
  const openCreateTemplateModal = () => {
    setEditingTemplateId(null);
    setTemplateImageFile(null);
    setTemplateImagePreview(null);
    setTemplateForm({
      name: "",
      reward_type: "physical",
      default_value: 100,
      default_quantity: 1,
      unit_label: "",
      description: "",
      image_url: "",
    });
    setIsTemplateModalOpen(true);
  };

  const openEditTemplateModal = (tpl: RewardTemplateItem) => {
    setEditingTemplateId(tpl.id);
    setTemplateImageFile(null);
    setTemplateImagePreview(tpl.image_url || null);
    setTemplateForm({
      name: tpl.name,
      reward_type: (tpl.reward_type === "shop_item" ? "physical" : tpl.reward_type) as any,
      default_value: tpl.default_value || 0,
      default_quantity: tpl.default_quantity || 1,
      unit_label: tpl.unit_label || "",
      description: tpl.description || "",
      image_url: tpl.image_url || "",
    });
    setIsTemplateModalOpen(true);
  };

  const handleTemplateImageSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    if (!file) return;
    if (!file.type.startsWith("image/") || file.type === "image/svg+xml") {
      showToast("error", "Vui lòng chọn tệp hình ảnh hợp lệ (JPG, PNG, WEBP).");
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      showToast("error", "Ảnh minh họa tối đa 8MB.");
      return;
    }
    setTemplateImageFile(file);
    setTemplateImagePreview(URL.createObjectURL(file));
  };

  const handleSaveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!templateForm.name.trim()) {
      showToast("error", "Vui lòng nhập tên mẫu phần quà.");
      return;
    }
    setSavingTemplate(true);
    try {
      const formData = new FormData();
      formData.append("name", templateForm.name.trim());
      formData.append("reward_type", templateForm.reward_type);
      formData.append(
        "default_value",
        String(templateForm.reward_type === "coin" ? templateForm.default_value : 0)
      );
      formData.append(
        "default_quantity",
        String(templateForm.reward_type === "coin" ? 1 : Math.max(1, templateForm.default_quantity))
      );
      formData.append("unit_label", templateForm.unit_label.trim());
      formData.append("description", templateForm.description.trim());
      if (templateImageFile) {
        formData.append("image", templateImageFile);
      } else {
        formData.append("image_url", templateForm.image_url || "");
      }

      const url = editingTemplateId
        ? `${API_URL}/api/admin/seasons/reward-templates/${editingTemplateId}`
        : `${API_URL}/api/admin/seasons/reward-templates`;
      const res = await fetch(url, {
        method: editingTemplateId ? "PATCH" : "POST",
        headers: authHeaders(),
        body: formData,
      });
      const d = await res.json();
      if (!res.ok) {
        showToast("error", d.error || "Không thể lưu mẫu phần quà.");
      } else {
        showToast(
          "success",
          editingTemplateId
            ? "Đã cập nhật mẫu phần quà (ảnh đã đồng bộ tới các cột Rank)!"
            : `Đã thêm "${d.template.name}" vào Kho mẫu quà!`
        );
        setIsTemplateModalOpen(false);
        await Promise.all([fetchTemplates(), onRefreshSeasonData()]);
      }
    } catch (_) {
      showToast("error", "Lỗi kết nối khi lưu mẫu phần quà.");
    } finally {
      setSavingTemplate(false);
    }
  };

  const handleDeleteTemplate = async (tpl: RewardTemplateItem) => {
    if (
      !confirm(
        `Xóa mẫu "${tpl.name}" khỏi Kho mẫu quà? (Các phần thưởng đã gán vào cột Rank trước đó vẫn được giữ nguyên).`
      )
    ) {
      return;
    }
    try {
      const res = await fetch(`${API_URL}/api/admin/seasons/reward-templates/${tpl.id}`, {
        method: "DELETE",
        headers: authHeaders(),
      });
      if (res.ok) {
        showToast("success", `Đã xóa mẫu "${tpl.name}".`);
        await fetchTemplates();
      } else {
        const d = await res.json();
        showToast("error", d.error || "Không thể xóa mẫu phần quà.");
      }
    } catch (_) {
      showToast("error", "Lỗi kết nối khi xóa mẫu quà.");
    }
  };

  // ===== ASSIGN TEMPLATE TO RANK COLUMN (DRAG & DROP OR PICKER) =====
  const addTemplateToRank = async (
    tpl: RewardTemplateItem,
    rankTier: string,
    customAmount?: number
  ) => {
    setBusyRankAction(`add:${rankTier}`);
    try {
      const isCoin = tpl.reward_type === "coin";
      const val = isCoin
        ? customAmount !== undefined
          ? customAmount
          : tpl.default_value || 100
        : 0;
      const qty = isCoin
        ? 1
        : Math.max(1, customAmount !== undefined ? customAmount : tpl.default_quantity || 1);

      const res = await fetch(`${API_URL}/api/admin/seasons/${season.id}/rewards`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({
          template_id: tpl.id,
          rank_tier: rankTier,
          reward_name: tpl.name,
          reward_type: tpl.reward_type,
          reward_value: val,
          quantity: qty,
          reward_description: tpl.description || "",
          reward_image: tpl.image_url || null,
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        showToast("error", d.error || "Không thể gán phần quà vào cột Rank.");
      } else {
        showToast(
          "success",
          `Đã thêm "${tpl.name}" vào ${getRankMeta(rankTier).label}!`
        );
        await Promise.all([onRefreshSeasonData(), fetchTemplates()]);
      }
    } catch (_) {
      showToast("error", "Lỗi kết nối khi gán phần quà.");
    } finally {
      setBusyRankAction(null);
    }
  };

  // Di chuyển 1 thẻ quà đã có sang cột Rank khác bằng kéo thả
  const moveRewardToRank = async (rewardId: string, targetRank: string) => {
    const existing = rewards.find((r) => r.id === rewardId);
    if (!existing || existing.rank_tier === targetRank) return;
    setBusyRankAction(`move:${targetRank}`);
    try {
      const res = await fetch(`${API_URL}/api/admin/seasons/${season.id}/rewards/${rewardId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ rank_tier: targetRank }),
      });
      if (res.ok) {
        showToast(
          "success",
          `Đã chuyển "${existing.reward_name}" sang ${getRankMeta(targetRank).label}!`
        );
        await onRefreshSeasonData();
      } else {
        const d = await res.json();
        showToast("error", d.error || "Không thể chuyển cột Rank.");
      }
    } catch (_) {
      showToast("error", "Lỗi kết nối khi chuyển cột.");
    } finally {
      setBusyRankAction(null);
    }
  };

  // Cập nhật nhanh số lượng / số Xu inline
  const saveInlineAmount = async (rw: SeasonRewardItem, nextAmount: number) => {
    const isCoin = rw.reward_type === "coin";
    const safeVal = isCoin ? Math.max(0, Math.round(nextAmount)) : Math.max(1, Math.round(nextAmount));
    const curVal = isCoin ? Number(rw.reward_value || 0) : Math.max(1, Number(rw.quantity || 1));
    if (safeVal === curVal) return;

    setInlineAmounts((prev) => ({ ...prev, [rw.id]: safeVal }));
    setBusyRankAction(`amt:${rw.id}`);
    try {
      const res = await fetch(`${API_URL}/api/admin/seasons/${season.id}/rewards/${rw.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify(isCoin ? { reward_value: safeVal } : { quantity: safeVal }),
      });
      if (res.ok) {
        await onRefreshSeasonData();
      } else {
        const d = await res.json();
        showToast("error", d.error || "Không thể cập nhật số lượng.");
      }
    } catch (_) {
      showToast("error", "Lỗi kết nối khi cập nhật số lượng.");
    } finally {
      setBusyRankAction(null);
    }
  };

  const handleDeleteRewardFromColumn = async (rw: SeasonRewardItem) => {
    setBusyRankAction(`del:${rw.id}`);
    try {
      const res = await fetch(`${API_URL}/api/admin/seasons/${season.id}/rewards/${rw.id}`, {
        method: "DELETE",
        headers: authHeaders(),
      });
      if (res.ok) {
        showToast("success", `Đã gỡ "${rw.reward_name}" khỏi ${getRankMeta(rw.rank_tier).label}.`);
        await Promise.all([onRefreshSeasonData(), fetchTemplates()]);
      } else {
        const d = await res.json();
        showToast("error", d.error || "Không thể gỡ phần quà.");
      }
    } catch (_) {
      showToast("error", "Lỗi kết nối khi gỡ phần quà.");
    } finally {
      setBusyRankAction(null);
    }
  };

  // Mở modal gán nhanh vào nhiều cột Rank cùng lúc (VD: Smash Coins cho cả 6 bậc với số xu tăng dần!)
  const openBatchAssignModal = (tpl: RewardTemplateItem) => {
    const isCoin = tpl.reward_type === "coin";
    const base = isCoin ? tpl.default_value || 100 : tpl.default_quantity || 1;
    const multipliers = [1, 2, 3, 5, 8, 12];
    const init: Record<string, { checked: boolean; amount: number }> = {};
    ASCENDING_RANKS.forEach((rk, idx) => {
      init[rk] = {
        checked: false,
        amount: isCoin ? base * multipliers[idx] : base,
      };
    });
    setAssignSelections(init);
    setAssignModalTemplate(tpl);
  };

  const handleConfirmBatchAssign = async () => {
    if (!assignModalTemplate) return;
    const chosen = ASCENDING_RANKS.filter((rk) => assignSelections[rk]?.checked);
    if (chosen.length === 0) {
      showToast("error", "Hãy chọn ít nhất 1 cột Rank để thêm quà.");
      return;
    }
    setAssigningBatch(true);
    try {
      const isCoin = assignModalTemplate.reward_type === "coin";
      for (const rk of chosen) {
        const amt = assignSelections[rk].amount;
        await fetch(`${API_URL}/api/admin/seasons/${season.id}/rewards`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders() },
          body: JSON.stringify({
            template_id: assignModalTemplate.id,
            rank_tier: rk,
            reward_name: assignModalTemplate.name,
            reward_type: assignModalTemplate.reward_type,
            reward_value: isCoin ? Math.max(0, Number(amt) || 0) : 0,
            quantity: isCoin ? 1 : Math.max(1, Number(amt) || 1),
            reward_description: assignModalTemplate.description || "",
            reward_image: assignModalTemplate.image_url || null,
          }),
        });
      }
      showToast(
        "success",
        `Đã thêm "${assignModalTemplate.name}" vào ${chosen.length} cột Rank!`
      );
      setAssignModalTemplate(null);
      await Promise.all([onRefreshSeasonData(), fetchTemplates()]);
    } catch (_) {
      showToast("error", "Lỗi kết nối khi gán hàng loạt.");
    } finally {
      setAssigningBatch(false);
    }
  };

  // Lưu chỉnh sửa chi tiết 1 thẻ quà trong cột
  const handleSaveEditRewardModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRewardModal) return;
    setBusyRankAction(`edit:${editingRewardModal.id}`);
    try {
      const isCoin = editingRewardModal.reward_type === "coin";
      const res = await fetch(
        `${API_URL}/api/admin/seasons/${season.id}/rewards/${editingRewardModal.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json", ...authHeaders() },
          body: JSON.stringify({
            reward_name: editRewardForm.reward_name.trim(),
            reward_description: editRewardForm.reward_description.trim(),
            reward_value: isCoin ? Math.max(0, Number(editRewardForm.reward_value) || 0) : 0,
            quantity: isCoin ? 1 : Math.max(1, Number(editRewardForm.quantity) || 1),
          }),
        }
      );
      if (res.ok) {
        showToast("success", "Đã cập nhật chi tiết phần quà.");
        setEditingRewardModal(null);
        await onRefreshSeasonData();
      } else {
        const d = await res.json();
        showToast("error", d.error || "Không thể cập nhật phần quà.");
      }
    } catch (_) {
      showToast("error", "Lỗi kết nối khi cập nhật phần quà.");
    } finally {
      setBusyRankAction(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* ===================================================================== */}
      {/* KHU VỰC 1: KHO MẪU PHẦN QUÀ TÁI SỬ DỤNG (TẠO 1 LẦN - KÉO THẢ MỌI RANK) */}
      {/* ===================================================================== */}
      <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="w-8 h-8 rounded-xl bg-purple-100 text-primary flex items-center justify-center">
                <Layers className="w-4 h-4" />
              </span>
              <h3 className="font-black text-slate-900 text-base">
                Kho Mẫu Phần Quà Tái Sử Dụng ({templates.length})
              </h3>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              Tạo quà &amp; tải ảnh <strong>1 lần duy nhất</strong> (Smash Coins, Áo CLB, Voucher, Danh hiệu...), sau đó{" "}
              <strong className="text-primary">kéo thả thẳng vào các cột Rank bên dưới</strong> hoặc bấm{" "}
              <strong>+ Gán Rank</strong> để gán nhanh cho nhiều bậc cùng lúc.
            </p>
          </div>

          <button
            type="button"
            onClick={openCreateTemplateModal}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-primary hover:bg-purple-700 text-white text-xs font-black uppercase tracking-wider shadow-sm cursor-pointer shrink-0"
          >
            <Plus className="w-4 h-4" />
            Tạo mẫu quà mới
          </button>
        </div>

        {loadingTemplates ? (
          <div className="py-6 flex justify-center">
            <Loader2 className="w-6 h-6 animate-spin text-primary" />
          </div>
        ) : templates.length === 0 ? (
          <div className="rounded-xl border-2 border-dashed border-slate-200 p-6 text-center text-xs text-slate-500">
            Chưa có mẫu phần quà nào. Bấm &ldquo;Tạo mẫu quà mới&rdquo; để bắt đầu xây dựng kho quà dùng chung!
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
            {templates.map((tpl) => (
              <div
                key={tpl.id}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData(
                    "application/json",
                    JSON.stringify({ kind: "template", templateId: tpl.id })
                  );
                  e.dataTransfer.effectAllowed = "copy";
                }}
                className="group rounded-2xl border border-slate-200 hover:border-primary/60 bg-slate-50/70 hover:bg-purple-50/40 p-3 flex flex-col justify-between gap-2.5 transition-all cursor-grab active:cursor-grabbing shadow-xs hover:shadow-md"
              >
                <div className="flex items-start gap-2.5">
                  <div className="pt-1 text-slate-300 group-hover:text-primary transition-colors shrink-0" title="Kéo thả vào cột Rank">
                    <GripVertical className="w-4 h-4" />
                  </div>

                  {/* Thumbnail dùng chung — full-bleed không khoảng hở lề */}
                  <div className="w-12 h-12 rounded-xl bg-white border border-slate-200 flex items-center justify-center overflow-hidden shrink-0">
                    {tpl.image_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={tpl.image_url}
                        alt={tpl.name}
                        className="w-full h-full object-cover block"
                      />
                    ) : tpl.reward_type === "coin" ? (
                      <div className="w-9 h-9 rounded-lg bg-gradient-to-br from-amber-300 to-amber-600 flex items-center justify-center text-amber-950">
                        <Coins className="w-5 h-5" />
                      </div>
                    ) : (
                      <Gift className="w-5 h-5 text-primary" />
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="font-black text-slate-900 text-xs truncate">{tpl.name}</div>
                    <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                      <span
                        className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md ${
                          tpl.reward_type === "coin"
                            ? "bg-amber-100 text-amber-800"
                            : tpl.reward_type === "physical"
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-purple-100 text-primary"
                        }`}
                      >
                        {getRewardTypeLabel(tpl.reward_type)}
                      </span>
                      <span className="text-[10px] font-bold text-slate-500">
                        {tpl.reward_type === "coin"
                          ? `Mặc định: ${tpl.default_value} Xu`
                          : `SL: ×${tpl.default_quantity}${tpl.unit_label ? ` ${tpl.unit_label}` : ""}`}
                      </span>
                    </div>
                    {tpl.description && (
                      <p className="text-[10.5px] text-slate-500 line-clamp-1 mt-0.5">
                        {tpl.description}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-1.5 pt-2 border-t border-slate-200/70">
                  <button
                    type="button"
                    onClick={() => openBatchAssignModal(tpl)}
                    className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg bg-primary/10 hover:bg-primary text-primary hover:text-white text-[11px] font-extrabold transition-colors cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Gán vào Rank
                  </button>
                  <button
                    type="button"
                    onClick={() => openEditTemplateModal(tpl)}
                    className="p-1.5 rounded-lg text-slate-500 hover:text-primary hover:bg-white border border-transparent hover:border-slate-200 cursor-pointer"
                    title="Sửa mẫu quà"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteTemplate(tpl)}
                    className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 cursor-pointer"
                    title="Xóa mẫu quà"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ===================================================================== */}
      {/* KHU VỰC 2: BẢNG 6 CỘT RANK KÉO THẢ (TRÁI -> PHẢI: ĐỒNG -> THÁCH ĐẤU)  */}
      {/* ===================================================================== */}
      <div className="rounded-[24px] bg-gradient-to-b from-[#130E24] via-[#181331] to-[#0D0A1A] border-2 border-purple-900/60 p-4 sm:p-5 text-white shadow-xl">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 mb-4 border-b border-white/10">
          <div className="flex items-center gap-2">
            <span className="w-7 h-7 rounded-lg bg-gradient-to-br from-amber-300 to-amber-600 text-slate-950 flex items-center justify-center">
              <Crown className="w-4 h-4" />
            </span>
            <div>
              <h3 className="text-sm sm:text-base font-black uppercase tracking-wide">
                Cấu Hình 6 Cột Quà Theo Bậc Rank — {season.name}
              </h3>
              <p className="text-[11px] text-amber-200/80">
                Kéo mẫu quà từ Kho thả vào cột Rank tương ứng, hoặc kéo quà giữa các cột để di chuyển. Số Xu / Số lượng có thể chỉnh trực tiếp ngay trong từng cột!
              </p>
            </div>
          </div>
          <span className="text-xs font-bold text-purple-200 bg-white/10 px-3 py-1 rounded-full shrink-0 w-fit">
            Tổng: {rewards.length} mục quà
          </span>
        </div>

        <div className="flex xl:grid xl:grid-cols-6 gap-2.5 overflow-x-auto pb-2">
          {ASCENDING_RANKS.map((rankKey) => {
            const style = RANK_COLUMN_STYLES[rankKey];
            const colRewards = rewardsByRank[rankKey] || [];
            const isDragOver = dragOverRank === rankKey;

            return (
              <div
                key={rankKey}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "copy";
                  if (dragOverRank !== rankKey) setDragOverRank(rankKey);
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                    setDragOverRank(null);
                  }
                }}
                onDrop={async (e) => {
                  e.preventDefault();
                  setDragOverRank(null);
                  try {
                    const raw = e.dataTransfer.getData("application/json");
                    if (!raw) return;
                    const parsed = JSON.parse(raw);
                    if (parsed.kind === "template" && parsed.templateId) {
                      const tpl = templates.find((t) => t.id === parsed.templateId);
                      if (tpl) await addTemplateToRank(tpl, rankKey);
                    } else if (parsed.kind === "reward" && parsed.rewardId) {
                      await moveRewardToRank(parsed.rewardId, rankKey);
                    }
                  } catch (err) {
                    console.error("Drop error:", err);
                  }
                }}
                style={{
                  background: isDragOver
                    ? "linear-gradient(180deg, #FEF08A 0%, #A855F7 50%, #F59E0B 100%)"
                    : style.frameBorder,
                  boxShadow: isDragOver ? "0 0 28px rgba(250, 204, 21, 0.55)" : undefined,
                }}
                className={`shrink-0 w-[215px] xl:w-auto min-w-0 rounded-2xl p-[1.5px] transition-all duration-200 ${
                  isDragOver ? "scale-[1.02]" : ""
                }`}
              >
                <div
                  style={{ background: style.bannerBg }}
                  className="h-full min-h-[300px] rounded-[14.5px] p-2.5 flex flex-col justify-between gap-2.5 relative"
                >
                  {/* Header cột Rank */}
                  <div className="text-center pb-2 border-b border-white/10">
                    <div className={`text-xs font-black uppercase tracking-wider ${style.titleColor}`}>
                      {style.label}
                    </div>
                    <div className="text-[10px] text-slate-400 font-semibold mt-0.5">
                      {style.eloLabel} · {colRewards.length} quà
                    </div>
                  </div>

                  {/* Danh sách quà trong cột */}
                  <div className="flex-1 space-y-2">
                    {colRewards.length === 0 ? (
                      <div
                        className={`rounded-xl border border-dashed p-4 text-center text-[11px] transition-colors ${
                          isDragOver
                            ? "border-amber-300 bg-amber-400/15 text-amber-200 font-bold"
                            : "border-white/15 bg-black/20 text-slate-400"
                        }`}
                      >
                        {isDragOver ? "Thả quà vào đây!" : "Kéo mẫu quà vào đây"}
                      </div>
                    ) : (
                      colRewards.map((rw) => {
                        const imgSrc = rw.reward_image || rw.shop_item_image || null;
                        const isCoin = rw.reward_type === "coin";
                        const currentAmt =
                          inlineAmounts[rw.id] ?? (isCoin ? rw.reward_value || 0 : rw.quantity || 1);

                        return (
                          <div
                            key={rw.id}
                            draggable
                            onDragStart={(e) => {
                              e.dataTransfer.setData(
                                "application/json",
                                JSON.stringify({ kind: "reward", rewardId: rw.id })
                              );
                              e.dataTransfer.effectAllowed = "move";
                            }}
                            className="rounded-xl bg-black/45 border border-white/12 hover:border-white/30 p-2 space-y-1.5 cursor-grab active:cursor-grabbing group"
                          >
                            {/* Ảnh bên trái + Tên & nút xóa bên phải */}
                            <div className="flex items-start gap-2">
                              <div className="w-9 h-9 rounded-lg bg-black/40 border border-white/15 flex items-center justify-center overflow-hidden shrink-0">
                                {imgSrc ? (
                                  // eslint-disable-next-line @next/next/no-img-element
                                  <img
                                    src={imgSrc}
                                    alt={rw.reward_name}
                                    className="w-full h-full object-cover block"
                                  />
                                ) : isCoin ? (
                                  <Coins className="w-4 h-4 text-amber-300" />
                                ) : (
                                  <Gift className="w-4 h-4 text-amber-200" />
                                )}
                              </div>

                              <div className="min-w-0 flex-1">
                                <div className="text-[11px] font-extrabold text-white leading-[1.2] break-words">
                                  {rw.reward_name}
                                </div>
                                {rw.reward_description && (
                                  <div className="text-[9.5px] text-slate-300/80 line-clamp-1 mt-0.5">
                                    {rw.reward_description}
                                  </div>
                                )}
                              </div>

                              <div className="flex flex-col gap-0.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingRewardModal(rw);
                                    setEditRewardForm({
                                      reward_name: rw.reward_name,
                                      reward_description: rw.reward_description || "",
                                      reward_value: rw.reward_value || 0,
                                      quantity: rw.quantity || 1,
                                    });
                                  }}
                                  className="p-1 rounded hover:bg-white/15 text-slate-300 hover:text-amber-300 cursor-pointer"
                                  title="Sửa tên / mô tả riêng cho cột này"
                                >
                                  <Edit3 className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  disabled={busyRankAction === `del:${rw.id}`}
                                  onClick={() => handleDeleteRewardFromColumn(rw)}
                                  className="p-1 rounded hover:bg-rose-500/30 text-slate-400 hover:text-rose-300 cursor-pointer"
                                  title="Gỡ khỏi cột Rank này"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                            </div>

                            {/* Bộ chỉnh số lượng / số Xu inline trực tiếp */}
                            <div className="flex items-center justify-between gap-1 pt-1.5 border-t border-white/10">
                              <span className="text-[9.5px] font-bold text-amber-200/90 uppercase">
                                {isCoin ? "Số Xu:" : "Số lượng:"}
                              </span>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    saveInlineAmount(rw, currentAmt - (isCoin ? 50 : 1))
                                  }
                                  className="w-5 h-5 rounded bg-white/10 hover:bg-white/20 flex items-center justify-center text-white cursor-pointer"
                                >
                                  <Minus className="w-2.5 h-2.5" />
                                </button>
                                <input
                                  type="number"
                                  min={isCoin ? 0 : 1}
                                  step={isCoin ? 10 : 1}
                                  value={currentAmt}
                                  onChange={(e) =>
                                    setInlineAmounts((prev) => ({
                                      ...prev,
                                      [rw.id]: Number(e.target.value),
                                    }))
                                  }
                                  onBlur={() => saveInlineAmount(rw, currentAmt)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                      (e.target as HTMLInputElement).blur();
                                    }
                                  }}
                                  className="w-14 text-center bg-black/50 border border-white/20 rounded px-1 py-0.5 text-[11px] font-black text-amber-300 tabular-nums focus:outline-none focus:border-amber-400"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    saveInlineAmount(rw, currentAmt + (isCoin ? 50 : 1))
                                  }
                                  className="w-5 h-5 rounded bg-white/10 hover:bg-white/20 flex items-center justify-center text-white cursor-pointer"
                                >
                                  <Plus className="w-2.5 h-2.5" />
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })
                    )}

                    {isDragOver && colRewards.length > 0 && (
                      <div className="rounded-xl border-2 border-dashed border-amber-300 bg-amber-400/15 py-2 text-center text-[10.5px] font-extrabold text-amber-200">
                        + Thả vào đây để thêm
                      </div>
                    )}
                  </div>

                  {/* Nút bấm nhanh "+ Chọn quà" ở đáy cột (tiện cho tablet/mobile) */}
                  <button
                    type="button"
                    onClick={() => setPickerRank(rankKey)}
                    className="w-full py-1.5 px-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-[10.5px] font-extrabold text-white inline-flex items-center justify-center gap-1 transition-colors cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    Thêm quà từ Kho
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* ===================================================================== */}
      {/* KHU VỰC 3: DANH SÁCH THÀNH VIÊN NHẬN THƯỞNG & ĐỐI SOÁT TRAO QUÀ QR    */}
      {/* ===================================================================== */}
      <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-sm">
        <h3 className="font-black text-slate-900 mb-3">
          Danh sách Thành viên Đủ điều kiện / Nhận thưởng ({claims.length})
        </h3>
        {claims.length === 0 ? (
          <p className="text-xs text-slate-500">Chưa có lượt nhận thưởng nào.</p>
        ) : (
          <div className="space-y-2">
            {claims.map((c) => (
              <div
                key={c.id}
                className="rounded-xl border border-slate-100 bg-slate-50 p-3 flex items-center justify-between gap-3 text-xs"
              >
                <div>
                  <div className="font-bold text-slate-900">
                    {c.full_name}{" "}
                    <span className="text-slate-400 font-normal">
                      ({getRankMeta(c.rank_tier).label} · {c.reward_mode === "singles" ? "Đơn" : "Đôi"})
                    </span>
                  </div>
                  <div className="text-slate-500 mt-0.5 flex items-center gap-2 flex-wrap">
                    <span>{c.reward_name}</span>
                    {c.coupon_code && (
                      <Link
                        href={`/admin/shop?coupon_code=${encodeURIComponent(c.coupon_code)}`}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-purple-100 text-primary font-mono font-black text-[11px] hover:bg-purple-200"
                        title="Mở trang đối soát mã QR Gian hàng"
                      >
                        <QrCode className="w-3 h-3" /> {c.coupon_code}
                      </Link>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span
                    className={`px-2 py-0.5 rounded-full font-bold ${
                      c.status === "DELIVERED"
                        ? "bg-emerald-100 text-emerald-700"
                        : c.status === "CLAIMED"
                        ? "bg-sky-100 text-sky-700"
                        : "bg-amber-100 text-amber-700"
                    }`}
                  >
                    {c.status}
                  </span>
                  {c.status !== "DELIVERED" && (
                    <button
                      onClick={() => onMarkDelivered(c.id)}
                      className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer"
                    >
                      Xác nhận đã trao
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ===================================================================== */}
      {/* MODAL 1: TẠO / SỬA MẪU PHẦN QUÀ TRONG KHO                             */}
      {/* ===================================================================== */}
      {isTemplateModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setIsTemplateModalOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <h4 className="font-black text-slate-900">
                {editingTemplateId ? "Chỉnh sửa Mẫu Phần Quà" : "Tạo Mẫu Phần Quà Mới"}
              </h4>
              <button
                type="button"
                onClick={() => setIsTemplateModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveTemplate} className="p-5 space-y-3.5 text-sm">
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">
                  Tên phần quà
                </label>
                <input
                  required
                  type="text"
                  value={templateForm.name}
                  onChange={(e) => setTemplateForm((p) => ({ ...p, name: e.target.value }))}
                  placeholder="VD: Smash Coins, Áo CLB, Voucher sân, Quấn cán..."
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">Loại quà</label>
                  <select
                    value={templateForm.reward_type}
                    onChange={(e) =>
                      setTemplateForm((p) => ({ ...p, reward_type: e.target.value as any }))
                    }
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                  >
                    <option value="coin">Smash Coins (tự cộng ví)</option>
                    <option value="physical">Hiện vật (QR Kho đồ)</option>
                    <option value="other">Voucher / Danh hiệu</option>
                  </select>
                </div>

                {templateForm.reward_type === "coin" ? (
                  <div>
                    <label className="block text-xs font-bold text-slate-600 mb-1">
                      Số Xu mặc định
                    </label>
                    <input
                      type="number"
                      min={0}
                      step={10}
                      value={templateForm.default_value}
                      onChange={(e) =>
                        setTemplateForm((p) => ({ ...p, default_value: Number(e.target.value) }))
                      }
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-bold text-slate-600 mb-1">
                      Số lượng mặc định
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={templateForm.default_quantity}
                      onChange={(e) =>
                        setTemplateForm((p) => ({
                          ...p,
                          default_quantity: Math.max(1, Number(e.target.value)),
                        }))
                      }
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                    />
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">
                  Hình ảnh minh họa dùng chung (Tải 1 lần dùng cho mọi Rank)
                </label>
                {templateImagePreview ? (
                  <div className="relative w-full h-32 rounded-xl border border-purple-200 bg-purple-50/40 overflow-hidden flex items-center justify-center">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={templateImagePreview}
                      alt="Preview"
                      className="max-h-full max-w-full object-contain p-2"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setTemplateImageFile(null);
                        setTemplateImagePreview(null);
                        setTemplateForm((p) => ({ ...p, image_url: "" }));
                      }}
                      className="absolute top-2 right-2 p-1.5 rounded-full bg-slate-900/80 hover:bg-rose-600 text-white cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <label className="flex flex-col items-center justify-center gap-1 w-full h-24 rounded-xl border-2 border-dashed border-purple-200 hover:border-primary bg-purple-50/30 cursor-pointer px-3 text-center">
                    <ImagePlus className="w-5 h-5 text-primary" />
                    <span className="text-xs font-bold text-primary">
                      Nhấn để tải ảnh minh họa (JPG, PNG, WEBP)
                    </span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={handleTemplateImageSelect}
                      className="hidden"
                    />
                  </label>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">
                  Mô tả ngắn gọn mặc định
                </label>
                <input
                  type="text"
                  maxLength={120}
                  value={templateForm.description}
                  onChange={(e) => setTemplateForm((p) => ({ ...p, description: e.target.value }))}
                  placeholder="VD: Áo thi đấu CLB chính hãng, Quấn cán Yonex..."
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsTemplateModalOpen(false)}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={savingTemplate}
                  className="px-5 py-2 rounded-xl bg-primary hover:bg-purple-700 text-white text-xs font-black uppercase tracking-wider cursor-pointer disabled:opacity-50"
                >
                  {savingTemplate
                    ? "Đang lưu..."
                    : editingTemplateId
                    ? "Lưu cập nhật"
                    : "Lưu vào Kho quà"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL 2: GÁN NHANH 1 MẪU QUÀ VÀO NHIỀU CỘT RANK VỚI SỐ LƯỢNG RIÊNG    */}
      {/* ===================================================================== */}
      {assignModalTemplate && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setAssignModalTemplate(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h4 className="font-black text-slate-900 text-sm">
                  Gán &ldquo;{assignModalTemplate.name}&rdquo; vào các cột Rank
                </h4>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Tick các bậc Rank muốn tặng và tùy chỉnh{" "}
                  {assignModalTemplate.reward_type === "coin" ? "số Xu" : "số lượng"} cho từng bậc.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAssignModalTemplate(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-2.5">
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    const allChecked = ASCENDING_RANKS.every((rk) => assignSelections[rk]?.checked);
                    setAssignSelections((prev) => {
                      const next = { ...prev };
                      for (const rk of ASCENDING_RANKS) {
                        next[rk] = { ...next[rk], checked: !allChecked };
                      }
                      return next;
                    });
                  }}
                  className="text-xs font-bold text-primary hover:underline cursor-pointer"
                >
                  Chọn / Bỏ chọn tất cả 6 Rank
                </button>
              </div>

              {ASCENDING_RANKS.map((rk) => {
                const sel = assignSelections[rk] || { checked: false, amount: 1 };
                const isCoin = assignModalTemplate.reward_type === "coin";
                return (
                  <div
                    key={rk}
                    className={`rounded-xl border p-2.5 flex items-center justify-between gap-3 transition-colors ${
                      sel.checked
                        ? "border-primary/50 bg-purple-50/60"
                        : "border-slate-200 bg-white"
                    }`}
                  >
                    <label className="flex items-center gap-2.5 cursor-pointer flex-1">
                      <input
                        type="checkbox"
                        checked={sel.checked}
                        onChange={(e) =>
                          setAssignSelections((prev) => ({
                            ...prev,
                            [rk]: { ...prev[rk], checked: e.target.checked },
                          }))
                        }
                        className="w-4 h-4 rounded accent-primary"
                      />
                      <span className="font-bold text-slate-800 text-xs">
                        {RANK_COLUMN_STYLES[rk].label}
                      </span>
                      <span className="text-[10px] text-slate-400">
                        ({RANK_COLUMN_STYLES[rk].eloLabel})
                      </span>
                    </label>

                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min={isCoin ? 0 : 1}
                        step={isCoin ? 10 : 1}
                        value={sel.amount}
                        onChange={(e) =>
                          setAssignSelections((prev) => ({
                            ...prev,
                            [rk]: {
                              checked: true,
                              amount: Number(e.target.value),
                            },
                          }))
                        }
                        className="w-20 text-right rounded-lg border border-slate-200 px-2 py-1 text-xs font-black text-slate-900"
                      />
                      <span className="text-[11px] font-bold text-slate-500 w-8">
                        {isCoin ? "Xu" : assignModalTemplate.unit_label || "cái"}
                      </span>
                    </div>
                  </div>
                );
              })}

              <div className="flex justify-end gap-2 pt-3">
                <button
                  type="button"
                  onClick={() => setAssignModalTemplate(null)}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  disabled={assigningBatch}
                  onClick={handleConfirmBatchAssign}
                  className="px-5 py-2 rounded-xl bg-primary hover:bg-purple-700 text-white text-xs font-black uppercase tracking-wider cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5"
                >
                  <Check className="w-3.5 h-3.5" />
                  {assigningBatch ? "Đang gán..." : "Áp dụng vào các cột đã chọn"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL 3: CHỌN QUÀ TỪ KHO CHO 1 CỘT RANK CỤ THỂ                        */}
      {/* ===================================================================== */}
      {pickerRank && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setPickerRank(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <h4 className="font-black text-slate-900 text-sm">
                Chọn mẫu quà thêm vào {getRankMeta(pickerRank).label}
              </h4>
              <button
                type="button"
                onClick={() => setPickerRank(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 max-h-[60vh] overflow-y-auto space-y-2">
              {templates.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={async () => {
                    const rk = pickerRank;
                    setPickerRank(null);
                    await addTemplateToRank(tpl, rk);
                  }}
                  className="w-full rounded-xl border border-slate-200 hover:border-primary hover:bg-purple-50/50 p-2.5 flex items-center gap-3 text-left transition-colors cursor-pointer"
                >
                  <div className="w-10 h-10 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-center overflow-hidden shrink-0">
                    {tpl.image_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={tpl.image_url} alt={tpl.name} className="w-full h-full object-contain p-0.5" />
                    ) : tpl.reward_type === "coin" ? (
                      <Coins className="w-5 h-5 text-amber-500" />
                    ) : (
                      <Gift className="w-5 h-5 text-primary" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="font-bold text-slate-900 text-xs truncate">{tpl.name}</div>
                    <div className="text-[11px] text-slate-500">
                      {getRewardTypeLabel(tpl.reward_type)} ·{" "}
                      {tpl.reward_type === "coin"
                        ? `+${tpl.default_value} Xu`
                        : `SL ×${tpl.default_quantity}`}
                    </div>
                  </div>
                  <Plus className="w-4 h-4 text-primary shrink-0" />
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL 4: CHỈNH SỬA CHI TIẾT RIÊNG CHO 1 QUÀ TRONG CỘT RANK            */}
      {/* ===================================================================== */}
      {editingRewardModal && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setEditingRewardModal(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
              <h4 className="font-black text-slate-900 text-sm">
                Tùy chỉnh quà — {getRankMeta(editingRewardModal.rank_tier).label}
              </h4>
              <button
                type="button"
                onClick={() => setEditingRewardModal(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveEditRewardModal} className="p-5 space-y-3 text-sm">
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">Tên hiển thị</label>
                <input
                  required
                  type="text"
                  value={editRewardForm.reward_name}
                  onChange={(e) =>
                    setEditRewardForm((p) => ({ ...p, reward_name: e.target.value }))
                  }
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
              </div>

              {editingRewardModal.reward_type === "coin" ? (
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">Số Smash Coins</label>
                  <input
                    type="number"
                    min={0}
                    step={10}
                    value={editRewardForm.reward_value}
                    onChange={(e) =>
                      setEditRewardForm((p) => ({ ...p, reward_value: Number(e.target.value) }))
                    }
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">Số lượng</label>
                  <input
                    type="number"
                    min={1}
                    value={editRewardForm.quantity}
                    onChange={(e) =>
                      setEditRewardForm((p) => ({
                        ...p,
                        quantity: Math.max(1, Number(e.target.value)),
                      }))
                    }
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">
                  Mô tả ngắn gọn trên cột Rank
                </label>
                <input
                  type="text"
                  maxLength={120}
                  value={editRewardForm.reward_description}
                  onChange={(e) =>
                    setEditRewardForm((p) => ({ ...p, reward_description: e.target.value }))
                  }
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingRewardModal(null)}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-primary hover:bg-purple-700 text-white text-xs font-black cursor-pointer"
                >
                  Lưu thay đổi
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
