-- Migration 40: Tương tác Thả tim nhiều lần (Multi-Heart) & Bình luận trên Season Recap Gallery
BEGIN;

-- 1. Thêm cột đếm lượt thả tim trên mỗi bài Recap trong season_statistics
ALTER TABLE season_statistics
  ADD COLUMN IF NOT EXISTS hearts_count INT NOT NULL DEFAULT 0;

-- 2. Bảng bình luận cho từng bài đăng Recap trong Gallery
CREATE TABLE IF NOT EXISTS season_recap_comments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id INT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  target_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  author_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_season_recap_comments_post
  ON season_recap_comments (season_id, target_user_id, created_at ASC);

COMMIT;
