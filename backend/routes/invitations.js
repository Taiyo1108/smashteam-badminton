const express = require('express');
const router = express.Router();
const { authenticateToken, isAdmin } = require('../middleware/auth');
const {
  getMyReceivedInvitations,
  markInvitationsViewed,
  respondToInvitation,
  getInvitationAnalytics
} = require('../services/sessionInvitationService');

// GET /api/me/invitations
router.get('/me/invitations', authenticateToken, async (req, res) => {
  try {
    const data = await getMyReceivedInvitations(req.user.id, {
      filter: req.query.filter,
      page: req.query.page,
      limit: req.query.limit
    });
    res.json(data);
  } catch (error) {
    console.error('Error in GET /api/me/invitations:', error);
    res.status(error.statusCode || 500).json({ error: error.message || 'Không thể tải danh sách lời mời.' });
  }
});

// POST /api/me/invitations/mark-viewed
router.post('/me/invitations/mark-viewed', authenticateToken, async (req, res) => {
  try {
    const data = await markInvitationsViewed(req.user.id, {
      invitationIds: req.body?.invitation_ids || req.body?.invitationIds || null
    });
    res.json({ success: true, ...data });
  } catch (error) {
    console.error('Error in POST /api/me/invitations/mark-viewed:', error);
    res.status(error.statusCode || 500).json({ error: error.message || 'Không thể cập nhật trạng thái đã xem.' });
  }
});

// PATCH /api/invitations/:id/respond
router.patch('/invitations/:id/respond', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const { action } = req.body || {};
    const result = await respondToInvitation(id, req.user.id, { action });
    res.json(result);
  } catch (error) {
    if (error.code === 'SESSION_FULL') {
      return res.status(409).json({
        error: error.message,
        isFull: true,
        canJoinWaitlist: true
      });
    }
    console.error('Error in PATCH /api/invitations/:id/respond:', error);
    res.status(error.statusCode || 400).json({ error: error.message || 'Không thể phản hồi lời mời.' });
  }
});

// GET /api/admin/invitations/analytics
router.get('/admin/invitations/analytics', authenticateToken, isAdmin, async (req, res) => {
  try {
    const data = await getInvitationAnalytics({ sessionId: req.query.session_id || null });
    res.json(data);
  } catch (error) {
    console.error('Error in GET /api/admin/invitations/analytics:', error);
    res.status(error.statusCode || 400).json({ error: error.message || 'Không thể tải thống kê lời mời.' });
  }
});

module.exports = router;
