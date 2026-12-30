-- Migration 41: Kỳ Phùng Địch Thủ (top_rivals), Khóa/Mở khóa dữ liệu mùa giải, và Liên kết Quà mùa giải vào Kho đồ kèm mã QR
BEGIN;

-- 1. Thêm top_rivals (Top 3 đối thủ đối đầu nhiều nhất) vào season_statistics
ALTER TABLE season_statistics
  ADD COLUMN IF NOT EXISTS top_rivals JSONB NOT NULL DEFAULT '[]'::jsonb;

-- 2. Cờ khóa dữ liệu mùa giải khi Admin bấm Kết thúc mùa giải & Công bố Recap (hỗ trợ Mở khóa / Hoàn tác)
ALTER TABLE seasons
  ADD COLUMN IF NOT EXISTS is_data_locked BOOLEAN NOT NULL DEFAULT FALSE;

-- 3. Thêm image_url & season_claim_id vào user_inventory để quà mùa giải hiện đúng hình ảnh và đồng bộ trạng thái QR với Admin
ALTER TABLE user_inventory
  ADD COLUMN IF NOT EXISTS image_url TEXT,
  ADD COLUMN IF NOT EXISTS season_claim_id UUID REFERENCES season_reward_claims(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_user_inventory_season_claim
  ON user_inventory (season_claim_id);

-- 4. Lưu mã QR coupon_code trực tiếp trên season_reward_claims để tiện tra cứu
ALTER TABLE season_reward_claims
  ADD COLUMN IF NOT EXISTS coupon_code VARCHAR(60);

COMMIT;
