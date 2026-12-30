-- Migration 44: Thêm cờ ẩn/hiện mùa giải công khai (is_visible)
-- Cho phép Ban Quản Trị ẩn tạm mùa giải nháp hoặc mùa cũ khỏi trang công khai mà không làm mất dữ liệu

ALTER TABLE seasons
  ADD COLUMN IF NOT EXISTS is_visible BOOLEAN NOT NULL DEFAULT TRUE;

CREATE INDEX IF NOT EXISTS idx_seasons_visible
  ON seasons (is_visible, id DESC);
