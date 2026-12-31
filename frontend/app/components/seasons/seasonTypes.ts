export type SeasonStatus = "DRAFT" | "SCHEDULED" | "ACTIVE" | "CLOSING" | "CLOSED";

export interface SeasonItem {
  id: number;
  name: string;
  description?: string | null;
  start_date: string;
  end_date: string;
  status: SeasonStatus;
  is_active: boolean;
  is_visible?: boolean;
  is_default_display?: boolean;
  activated_at?: string | null;
  closed_at?: string | null;
  reset_executed_at?: string | null;
  recap_published_at?: string | null;
  is_data_locked?: boolean;
  created_at?: string;
  recap_count?: number;
  eligible_reward_count?: number;
  rewards_count?: number;
}

export interface TeammateStat {
  user_id: string;
  full_name: string;
  nickname?: string | null;
  avatar_url?: string | null;
  matches_together: number;
  wins_together: number;
  win_rate_together: number;
}

export interface RivalStat {
  user_id: string;
  full_name: string;
  nickname?: string | null;
  avatar_url?: string | null;
  matches_against: number;
  wins_against: number;
  losses_against: number;
  win_rate_against: number;
}

export interface WeeklyActivityPoint {
  week: string;
  sessions: number;
  matches: number;
  label?: string;
}

export interface SeasonRecapData {
  id?: string;
  season_id: number;
  user_id: string;
  full_name: string;
  nickname?: string | null;
  avatar_url?: string | null;
  role?: string;
  season?: SeasonItem;

  doubles_start_elo: number;
  doubles_end_elo: number;
  doubles_elo_change: number;
  doubles_final_rank?: string;
  doubles_final_rank_label?: string;
  doubles_position?: number | null;
  doubles_final_position?: number | null;
  doubles_matches: number;
  doubles_wins: number;
  doubles_losses: number;
  doubles_win_rate: number;
  doubles_longest_streak?: number;

  singles_start_elo: number;
  singles_end_elo: number;
  singles_elo_change: number;
  singles_final_rank?: string;
  singles_final_rank_label?: string;
  singles_position?: number | null;
  singles_final_position?: number | null;
  singles_matches: number;
  singles_wins: number;
  singles_losses: number;
  singles_win_rate: number;
  singles_longest_streak?: number;

  reward_mode: "doubles" | "singles";
  reward_rank: string;
  reward_rank_label?: string;
  reward_elo: number;

  total_matches: number;
  total_wins: number;
  total_losses: number;
  overall_win_rate: number;
  longest_win_streak: number;
  valid_attendance_sessions: number;
  active_weeks: number;
  weekly_activity: WeeklyActivityPoint[];
  most_active_week?: WeeklyActivityPoint | null;

  top_teammates: TeammateStat[];
  top_rivals?: RivalStat[];

  coins_earned: number;
  coins_spent: number;
  coins_balance_end: number;
  coins_ledger_source?: string;

  missions_completed: number;
  mission_coins_earned: number;

  reward_eligible: boolean;
  eligibility_thresholds?: {
    min_attendance: number;
    min_matches: number;
  };

  season_identity?: {
    code?: string;
    title?: string;
    subtitle?: string;
    description?: string;
    metric?: string;
    accent?: string;
  } | null;
  signature_moment?: {
    type?: string;
    code?: string;
    badge?: string;
    title?: string;
    headline?: string;
    value?: string | number;
    value_text?: string;
    subtitle?: string;
    subtext?: string;
  } | null;

  is_public: boolean;
  is_featured_in_gallery?: boolean;
  generated_at?: string;
}

export interface SeasonRecapApiResponse {
  season: SeasonItem;
  isOwner: boolean;
  recap: SeasonRecapData;
  rewards: (SeasonRewardItem & {
    claim_id?: string | null;
    claim_status?: string | null;
    coupon_code?: string | null;
    claimed_at?: string | null;
    delivered_at?: string | null;
  })[];
  awards: Partial<SeasonAchievementItem>[];
}

export interface SeasonRewardItem {
  id: string;
  season_id: number;
  template_id?: string | null;
  template_unit_label?: string | null;
  rank_tier: string;
  reward_name: string;
  reward_type: "coin" | "physical" | "shop_item" | "other";
  reward_value: number;
  quantity?: number;
  reward_image?: string | null;
  shop_item_id?: string | null;
  shop_item_name?: string | null;
  shop_item_image?: string | null;
  reward_description?: string | null;
  min_attendance: number;
  min_matches: number;
  is_active: boolean;
}

export interface SeasonRecapCommentItem {
  id: string;
  season_id: number;
  target_user_id: string;
  author_user_id: string;
  parent_comment_id?: string | null;
  reply_to_user_id?: string | null;
  reply_to_name?: string | null;
  content: string;
  created_at: string;
  author_name: string;
  author_nickname?: string | null;
  author_avatar?: string | null;
  author_role?: string;
}

export interface SeasonRewardClaimItem {
  id: string;
  season_id: number;
  user_id: string;
  reward_id: string;
  reward_name?: string;
  reward_type?: string;
  rank_tier: string;
  reward_mode: "doubles" | "singles";
  status: "ELIGIBLE" | "CLAIMED" | "DELIVERED";
  coupon_code?: string | null;
  claimed_at?: string | null;
  delivered_at?: string | null;
  notes?: string | null;
  full_name?: string;
  phone_zalo?: string;
  avatar_url?: string | null;
}

export interface SeasonAchievementItem {
  id: string;
  season_id: number;
  user_id: string;
  partner_user_id?: string | null;
  category: "competitive" | "community" | "COMPETITIVE" | "COMMUNITY";
  award_code: string;
  award_title: string;
  display_title?: string;
  award_description?: string | null;
  metric_label?: string | null;
  metric_value?: string | null;
  card_badge?: string | null;
  card_value?: string | null;
  card_sub_label?: string | null;
  detail_rank_key?: string | null;
  detail_elo?: number | null;
  detail_description?: string | null;
  detail_stats?: { label: string; value: string }[];
  is_auto: boolean;
  full_name: string;
  nickname?: string | null;
  avatar_url?: string | null;
  partner_full_name?: string | null;
  partner_avatar_url?: string | null;
}

export const RANK_META: Record<
  string,
  {
    key: string;
    label: string;
    shortLabel: string;
    minElo: number;
    color: string;
    bgGlow: string;
    badgeClass: string;
    borderClass: string;
  }
> = {
  Challenger: {
    key: "Challenger",
    label: "Thách Đấu",
    shortLabel: "Thách Đấu",
    minElo: 1800,
    color: "#FF4D4D",
    bgGlow: "rgba(255, 77, 77, 0.28)",
    badgeClass: "bg-gradient-to-r from-red-600 via-amber-500 to-red-600 text-white",
    borderClass: "border-red-500/60",
  },
  Diamond: {
    key: "Diamond",
    label: "Kim Cương",
    shortLabel: "Kim Cương",
    minElo: 1600,
    color: "#38BDF8",
    bgGlow: "rgba(56, 189, 248, 0.25)",
    badgeClass: "bg-gradient-to-r from-sky-500 to-indigo-600 text-white",
    borderClass: "border-sky-400/60",
  },
  Platinum: {
    key: "Platinum",
    label: "Bạch Kim",
    shortLabel: "Bạch Kim",
    minElo: 1400,
    color: "#2DD4BF",
    bgGlow: "rgba(45, 212, 191, 0.22)",
    badgeClass: "bg-gradient-to-r from-teal-500 to-emerald-600 text-white",
    borderClass: "border-teal-400/50",
  },
  Gold: {
    key: "Gold",
    label: "Vàng",
    shortLabel: "Vàng",
    minElo: 1200,
    color: "#E8C46A",
    bgGlow: "rgba(232, 196, 106, 0.26)",
    badgeClass: "bg-gradient-to-r from-amber-400 to-yellow-600 text-slate-950",
    borderClass: "border-amber-400/60",
  },
  Silver: {
    key: "Silver",
    label: "Bạc",
    shortLabel: "Bạc",
    minElo: 1000,
    color: "#CBD5E1",
    bgGlow: "rgba(203, 213, 225, 0.2)",
    badgeClass: "bg-gradient-to-r from-slate-300 to-slate-400 text-slate-950",
    borderClass: "border-slate-300/50",
  },
  Bronze: {
    key: "Bronze",
    label: "Đồng",
    shortLabel: "Đồng",
    minElo: 0,
    color: "#D97706",
    bgGlow: "rgba(217, 119, 6, 0.22)",
    badgeClass: "bg-gradient-to-r from-amber-700 to-orange-800 text-white",
    borderClass: "border-amber-700/50",
  },
};

export const RANK_ORDER = ["Challenger", "Diamond", "Platinum", "Gold", "Silver", "Bronze"] as const;

export function getRankMeta(rankName?: string | null, elo?: number) {
  if (rankName && RANK_META[rankName]) return RANK_META[rankName];
  const score = Number(elo ?? 1000);
  if (score >= 1800) return RANK_META.Challenger;
  if (score >= 1600) return RANK_META.Diamond;
  if (score >= 1400) return RANK_META.Platinum;
  if (score >= 1200) return RANK_META.Gold;
  if (score >= 1000) return RANK_META.Silver;
  return RANK_META.Bronze;
}

export function formatVnDate(dateStr?: string | null): string {
  if (!dateStr) return "—";
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return String(dateStr).slice(0, 10);
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

export function getAuthHeaders(): Record<string, string> {
  if (typeof window === "undefined") return {};
  const token = localStorage.getItem("admin_token") || localStorage.getItem("token");
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export function getSeasonStatusBadge(status: SeasonStatus) {
  switch (status) {
    case "ACTIVE":
      return { label: "Đang diễn ra", className: "bg-emerald-500/15 text-emerald-600 border-emerald-500/30" };
    case "CLOSING":
      return { label: "Đang chốt mùa", className: "bg-amber-500/15 text-amber-600 border-amber-500/30" };
    case "CLOSED":
      return { label: "Đã kết thúc", className: "bg-slate-500/15 text-slate-600 border-slate-500/30" };
    case "SCHEDULED":
      return { label: "Sắp diễn ra", className: "bg-sky-500/15 text-sky-600 border-sky-500/30" };
    default:
      return { label: "Nháp", className: "bg-slate-200 text-slate-600 border-slate-300" };
  }
}

export function getInitials(name?: string | null): string {
  if (!name) return "ST";
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}
