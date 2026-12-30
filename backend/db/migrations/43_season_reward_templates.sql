-- Migration 43: Reusable Season Reward Templates (Kho mẫu phần quà dùng chung cho mọi Rank & Mùa giải)
-- Giúp Admin tạo phần quà & tải ảnh 1 lần duy nhất, sau đó kéo thả / gán vào nhiều cột Rank với số lượng tùy chỉnh

CREATE TABLE IF NOT EXISTS season_reward_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(255) NOT NULL,
  description TEXT DEFAULT '',
  reward_type VARCHAR(30) NOT NULL CHECK (reward_type IN ('coin', 'physical', 'shop_item', 'other')),
  default_value INT NOT NULL DEFAULT 0,
  default_quantity INT NOT NULL DEFAULT 1,
  unit_label VARCHAR(40) DEFAULT '',
  image_url TEXT,
  shop_item_id INT REFERENCES shop_items(id) ON DELETE SET NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_season_reward_templates_active
  ON season_reward_templates (is_active, created_at DESC);

-- Liên kết season_rewards với template gốc (ON DELETE SET NULL để không mất dữ liệu mùa giải cũ khi xóa mẫu)
ALTER TABLE season_rewards
  ADD COLUMN IF NOT EXISTS template_id UUID REFERENCES season_reward_templates(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_season_rewards_template_id
  ON season_rewards (template_id);

-- Khởi tạo sẵn 1 mẫu Smash Coins mặc định nếu kho mẫu chưa có quà loại coin nào
INSERT INTO season_reward_templates (name, description, reward_type, default_value, default_quantity, unit_label)
SELECT
  'Smash Coins',
  'Cộng trực tiếp vào ví Smash Coins của VĐV',
  'coin',
  100,
  1,
  'Xu'
WHERE NOT EXISTS (
  SELECT 1 FROM season_reward_templates WHERE reward_type = 'coin'
);
