-- ============================================================================
-- Migration 42: SmashTeam "Rủ Đồng Đội / Invite Friends" System
-- Smart Co-Match Ranking + Privacy-First Invitations + Conversion Attribution
-- ============================================================================

BEGIN;

-- 1. Bảng lưu lời mời tham gia buổi sinh hoạt (session_invitations)
CREATE TABLE IF NOT EXISTS session_invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  inviter_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  invitee_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message TEXT,
  status VARCHAR(24) NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'VIEWED', 'DECLINED', 'ACCEPTED', 'EXPIRED', 'CANCELLED')),
  viewed_at TIMESTAMPTZ,
  responded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT session_invitations_no_self_invite CHECK (inviter_id <> invitee_id),
  CONSTRAINT session_invitations_unique_triplet UNIQUE (session_id, inviter_id, invitee_id)
);

-- Indexes phục vụ truy vấn người nhận, người gửi và đồng bộ trạng thái nhanh
CREATE INDEX IF NOT EXISTS idx_session_invitations_invitee_status
  ON session_invitations(invitee_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_session_invitations_session_inviter
  ON session_invitations(session_id, inviter_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_session_invitations_session_invitee
  ON session_invitations(session_id, invitee_id);

-- 2. Bổ sung cột ghi nhận nguồn đăng ký từ lời mời trên bảng attendances (phục vụ Analytics)
ALTER TABLE attendances
  ADD COLUMN IF NOT EXISTS registration_source VARCHAR(32) DEFAULT 'direct',
  ADD COLUMN IF NOT EXISTS invited_by_invitation_id UUID REFERENCES session_invitations(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_attendances_invitation_source
  ON attendances(invited_by_invitation_id)
  WHERE invited_by_invitation_id IS NOT NULL;

-- 3. Partial Indexes trên bảng matches giúp tính tổng số set đánh cùng (Smart Invite List) tức thì, chống N+1
CREATE INDEX IF NOT EXISTS idx_matches_approved_p1
  ON matches(player1_id, created_at DESC)
  WHERE status = 'approved';

CREATE INDEX IF NOT EXISTS idx_matches_approved_p2
  ON matches(player2_id, created_at DESC)
  WHERE status = 'approved';

CREATE INDEX IF NOT EXISTS idx_matches_approved_p1_partner
  ON matches(player1_partner_id, created_at DESC)
  WHERE status = 'approved' AND player1_partner_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_matches_approved_p2_partner
  ON matches(player2_partner_id, created_at DESC)
  WHERE status = 'approved' AND player2_partner_id IS NOT NULL;

COMMIT;
