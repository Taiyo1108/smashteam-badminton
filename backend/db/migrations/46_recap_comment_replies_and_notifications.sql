-- Migration 46: Trả lời bình luận Recap Gallery dạng Facebook (Threaded Replies) + Thông báo chuông cá nhân

ALTER TABLE season_recap_comments
  ADD COLUMN IF NOT EXISTS parent_comment_id UUID REFERENCES season_recap_comments(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS reply_to_user_id UUID REFERENCES users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_season_recap_comments_thread
  ON season_recap_comments (season_id, target_user_id, parent_comment_id, created_at ASC);

CREATE TABLE IF NOT EXISTS recap_comment_notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  actor_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  season_id INT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  target_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  comment_id UUID NOT NULL REFERENCES season_recap_comments(id) ON DELETE CASCADE,
  notification_type VARCHAR(20) NOT NULL CHECK (notification_type IN ('COMMENT', 'REPLY')),
  preview_text TEXT NOT NULL DEFAULT '',
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_recap_comment_notifs_recipient
  ON recap_comment_notifications (recipient_user_id, is_read, created_at DESC);
