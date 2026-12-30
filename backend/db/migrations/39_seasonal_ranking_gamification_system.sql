-- Migration 39: Smash Team Seasonal Ranking & Gamification System
-- Non-destructive, 100% backward-compatible upgrade on top of existing tables

BEGIN;

-- 1. Mở rộng bảng seasons hiện tại (giữ nguyên toàn bộ cột cũ và dữ liệu hiện có)
ALTER TABLE seasons
  ADD COLUMN IF NOT EXISTS status VARCHAR(30) NOT NULL DEFAULT 'DRAFT',
  ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS activated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reset_executed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS recap_published_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP;

-- Ràng buộc trạng thái hợp lệ cho seasons
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'seasons_status_check'
  ) THEN
    ALTER TABLE seasons
      ADD CONSTRAINT seasons_status_check
      CHECK (status IN ('DRAFT', 'SCHEDULED', 'ACTIVE', 'CLOSING', 'CLOSED'));
  END IF;
END $$;

-- Đồng bộ trạng thái mùa giải hiện có với cột is_active cũ
UPDATE seasons
SET status = 'ACTIVE',
    activated_at = COALESCE(activated_at, created_at, CURRENT_TIMESTAMP)
WHERE is_active = true AND status = 'DRAFT';

-- Đảm bảo chỉ có tối đa 1 mùa ACTIVE tại một thời điểm (DB-level guard)
CREATE UNIQUE INDEX IF NOT EXISTS uq_seasons_single_active
  ON seasons (status)
  WHERE status = 'ACTIVE';

-- 2. Mở rộng nhẹ bảng quests hiện tại để hỗ trợ gắn nhiệm vụ theo mùa giải và khoảng thời gian
ALTER TABLE quests
  ADD COLUMN IF NOT EXISTS season_id INT REFERENCES seasons(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS start_date TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS end_date TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_quests_season_id ON quests(season_id);

-- 3. Bảng season_elo_snapshots: Lưu bất biến ELO đầu mùa, cuối mùa (trước reset) và sau reset theo từng nội dung (Đôi/Đơn)
CREATE TABLE IF NOT EXISTS season_elo_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id INT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mode VARCHAR(20) NOT NULL CHECK (mode IN ('doubles', 'singles')),
  start_elo INT NOT NULL DEFAULT 1000,
  start_rank VARCHAR(30) NOT NULL DEFAULT 'Silver',
  end_elo INT,
  end_rank VARCHAR(30),
  elo_change INT DEFAULT 0,
  final_position INT,
  matches_count INT DEFAULT 0,
  wins_count INT DEFAULT 0,
  losses_count INT DEFAULT 0,
  win_rate NUMERIC(5, 2) DEFAULT 0,
  peak_elo INT,
  longest_win_streak INT DEFAULT 0,
  post_reset_elo INT,
  post_reset_rank VARCHAR(30),
  reset_at TIMESTAMPTZ,
  is_locked BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_season_elo_snapshot UNIQUE (season_id, user_id, mode)
);

CREATE INDEX IF NOT EXISTS idx_season_elo_snapshots_season_mode
  ON season_elo_snapshots (season_id, mode, end_elo DESC NULLS LAST);
CREATE INDEX IF NOT EXISTS idx_season_elo_snapshots_user
  ON season_elo_snapshots (user_id, season_id);

-- 4. Bảng season_statistics: Dữ liệu Recap cá nhân đã tính sẵn (lưu trữ bất biến, mở recap chỉ đọc)
CREATE TABLE IF NOT EXISTS season_statistics (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id INT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recap_eligible BOOLEAN NOT NULL DEFAULT TRUE,
  reward_eligible BOOLEAN NOT NULL DEFAULT FALSE,

  -- Xét thưởng theo nội dung có rank cao hơn giữa Đơn và Đôi
  reward_mode VARCHAR(20) CHECK (reward_mode IN ('doubles', 'singles')),
  reward_rank VARCHAR(30),
  reward_elo INT,

  -- Tổng quan thi đấu kết hợp
  total_matches INT NOT NULL DEFAULT 0,
  total_wins INT NOT NULL DEFAULT 0,
  total_losses INT NOT NULL DEFAULT 0,
  overall_win_rate NUMERIC(5, 2) NOT NULL DEFAULT 0,

  -- Chi tiết Đôi (Doubles)
  doubles_start_elo INT,
  doubles_end_elo INT,
  doubles_elo_change INT DEFAULT 0,
  doubles_final_rank VARCHAR(30),
  doubles_position INT,
  doubles_matches INT DEFAULT 0,
  doubles_wins INT DEFAULT 0,
  doubles_losses INT DEFAULT 0,
  doubles_win_rate NUMERIC(5, 2) DEFAULT 0,
  doubles_longest_streak INT DEFAULT 0,

  -- Chi tiết Đơn (Singles)
  singles_start_elo INT,
  singles_end_elo INT,
  singles_elo_change INT DEFAULT 0,
  singles_final_rank VARCHAR(30),
  singles_position INT,
  singles_matches INT DEFAULT 0,
  singles_wins INT DEFAULT 0,
  singles_losses INT DEFAULT 0,
  singles_win_rate NUMERIC(5, 2) DEFAULT 0,
  singles_longest_streak INT DEFAULT 0,

  -- Hoạt động CLB
  valid_attendance_sessions INT NOT NULL DEFAULT 0,
  active_weeks INT NOT NULL DEFAULT 0,
  most_active_week JSONB,
  weekly_activity JSONB NOT NULL DEFAULT '[]'::jsonb,

  -- Thành tích & Đồng đội (Top 3 đồng đội chơi cùng nhiều nhất)
  longest_win_streak INT NOT NULL DEFAULT 0,
  top_teammates JSONB NOT NULL DEFAULT '[]'::jsonb,
  season_identity JSONB,
  signature_moment JSONB,

  -- Kinh tế Smash Coins & Nhiệm vụ
  coins_earned INT NOT NULL DEFAULT 0,
  coins_spent INT NOT NULL DEFAULT 0,
  coins_balance_end INT,
  coins_ledger_source VARCHAR(30) DEFAULT 'ledger',
  missions_completed INT NOT NULL DEFAULT 0,
  mission_coins_earned INT NOT NULL DEFAULT 0,

  -- Quyền riêng tư & Gallery
  is_public BOOLEAN NOT NULL DEFAULT FALSE,
  is_featured_in_gallery BOOLEAN NOT NULL DEFAULT FALSE,

  generated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_season_statistics_user UNIQUE (season_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_season_statistics_season
  ON season_statistics (season_id, reward_elo DESC NULLS LAST);
CREATE INDEX IF NOT EXISTS idx_season_statistics_gallery
  ON season_statistics (season_id, is_public, is_featured_in_gallery DESC);

-- 5. Bảng season_rewards: Cấu hình phần thưởng linh hoạt theo mùa & từng bậc Rank
CREATE TABLE IF NOT EXISTS season_rewards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id INT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  rank_tier VARCHAR(30) NOT NULL CHECK (rank_tier IN ('Challenger', 'Diamond', 'Platinum', 'Gold', 'Silver', 'Bronze')),
  reward_name VARCHAR(255) NOT NULL,
  reward_description TEXT,
  reward_type VARCHAR(30) NOT NULL CHECK (reward_type IN ('coin', 'physical', 'shop_item', 'other')),
  reward_value INT DEFAULT 0,
  shop_item_id INT REFERENCES shop_items(id) ON DELETE SET NULL,
  reward_image TEXT,
  quantity INT DEFAULT 1,
  min_attendance INT NOT NULL DEFAULT 5,
  min_matches INT NOT NULL DEFAULT 25,
  claim_deadline TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_season_rewards_season_rank
  ON season_rewards (season_id, rank_tier, is_active);

-- 6. Bảng season_reward_claims: Lịch sử nhận thưởng (chống nhận trùng tuyệt đối bằng UNIQUE constraint)
CREATE TABLE IF NOT EXISTS season_reward_claims (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id INT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  reward_id UUID NOT NULL REFERENCES season_rewards(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reward_mode VARCHAR(20) CHECK (reward_mode IN ('doubles', 'singles')),
  reward_rank VARCHAR(30),
  status VARCHAR(30) NOT NULL DEFAULT 'ELIGIBLE' CHECK (status IN ('ELIGIBLE', 'PENDING', 'CLAIMED', 'DELIVERED', 'EXPIRED')),
  claimed_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  delivered_by UUID REFERENCES users(id) ON DELETE SET NULL,
  notes TEXT,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_season_reward_claim UNIQUE (season_id, reward_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_season_reward_claims_user
  ON season_reward_claims (user_id, season_id);
CREATE INDEX IF NOT EXISTS idx_season_reward_claims_season_status
  ON season_reward_claims (season_id, status);

-- 7. Bảng season_achievements: Vinh danh mùa giải (Hall of Fame - cả tự động & Admin trao)
CREATE TABLE IF NOT EXISTS season_achievements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id INT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  partner_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  category VARCHAR(30) NOT NULL CHECK (category IN ('competitive', 'community')),
  award_code VARCHAR(60) NOT NULL,
  award_title VARCHAR(255) NOT NULL,
  award_description TEXT,
  metric_label VARCHAR(120),
  metric_value VARCHAR(120),
  is_auto BOOLEAN NOT NULL DEFAULT TRUE,
  assigned_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_season_achievement UNIQUE (season_id, award_code, user_id)
);

CREATE INDEX IF NOT EXISTS idx_season_achievements_season
  ON season_achievements (season_id, category);

-- 8. Bảng season_processing_jobs & season_processing_job_items: Theo dõi job chạy nền tạo recap & retry lỗi
CREATE TABLE IF NOT EXISTS season_processing_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id INT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  job_type VARCHAR(40) NOT NULL CHECK (job_type IN ('GENERATE_RECAP', 'RETRY_RECAP', 'EXECUTE_RESET', 'CLOSE_SEASON')),
  status VARCHAR(30) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PROCESSING', 'COMPLETED', 'COMPLETED_WITH_ERRORS', 'FAILED')),
  total_accounts INT NOT NULL DEFAULT 0,
  completed_accounts INT NOT NULL DEFAULT 0,
  failed_accounts INT NOT NULL DEFAULT 0,
  batch_size INT NOT NULL DEFAULT 25,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  triggered_by UUID REFERENCES users(id) ON DELETE SET NULL,
  error_summary JSONB DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_season_processing_jobs_season
  ON season_processing_jobs (season_id, created_at DESC);

CREATE TABLE IF NOT EXISTS season_processing_job_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id UUID NOT NULL REFERENCES season_processing_jobs(id) ON DELETE CASCADE,
  season_id INT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status VARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'COMPLETED', 'FAILED')),
  error_message TEXT,
  processed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_season_job_item UNIQUE (job_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_season_job_items_job_status
  ON season_processing_job_items (job_id, status);

-- 9. Bảng season_audit_logs: Nhật ký kiểm toán mọi thao tác quản trị mùa giải
CREATE TABLE IF NOT EXISTS season_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id INT REFERENCES seasons(id) ON DELETE SET NULL,
  admin_id UUID REFERENCES users(id) ON DELETE SET NULL,
  action VARCHAR(80) NOT NULL,
  before_state JSONB,
  after_state JSONB,
  details TEXT,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_season_audit_logs_season
  ON season_audit_logs (season_id, created_at DESC);

-- 10. Đảm bảo coin_transactions có index tốt để thống kê coin theo mùa nhanh chóng
CREATE INDEX IF NOT EXISTS idx_coin_transactions_user_created
  ON coin_transactions (user_id, created_at DESC);

-- 11. Đồng bộ sequence id của bảng seasons tránh lỗi trùng khóa khi tạo mùa mới
SELECT setval(
  pg_get_serial_sequence('seasons', 'id'),
  COALESCE((SELECT MAX(id) FROM seasons), 1),
  true
);

COMMIT;
