-- Migration 45: Cho phép Admin chọn mùa giải hiển thị mặc định ở trang chính Mùa giải
ALTER TABLE seasons
  ADD COLUMN IF NOT EXISTS is_default_display BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_seasons_default_display
  ON seasons (is_default_display DESC, id DESC);
