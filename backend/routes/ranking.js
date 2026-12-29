const express = require('express');
const router = express.Router();
const db = require('../db');
const { authenticateToken, optionalAuth, isAdmin } = require('../middleware/auth');
const { getRankingHubData } = require('../services/rankingHubService');
const { takeWeeklyRankingSnapshot } = require('../services/rankingSnapshotJob');

/**
 * GET /api/ranking/hub
 * Comprehensive Ranking Hub data (Read-only, strictly never creates snapshots)
 * Query: ?mode=singles|doubles&filter=all|official|provisional
 * Security: Chỉ xác định myPosition từ JWT đã xác thực (req.user?.id), chặn IDOR qua query.userId
 */
router.get('/hub', optionalAuth, async (req, res) => {
  try {
    const mode = req.query.mode || 'doubles';
    const filter = req.query.filter || 'official';
    const currentUserId = req.user?.id || null;

    const hubData = await getRankingHubData({
      mode,
      filter,
      currentUserId
    });

    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.json(hubData);
  } catch (error) {
    console.error('Error fetching ranking hub data:', error);
    res.status(500).json({ error: 'Failed to fetch ranking hub data' });
  }
});

/**
 * POST /api/ranking/snapshot
 * Admin endpoint / Scheduled worker trigger to take point-in-time weekly snapshot.
 * Idempotent: UPSERT based on (season_id, mode, user_id, snapshot_week)
 */
router.post('/snapshot', authenticateToken, isAdmin, async (req, res) => {
  try {
    const { mode = 'all', forceDate, forceSeasonId } = req.body;
    const result = await takeWeeklyRankingSnapshot({
      mode,
      forceDate: forceDate ? new Date(forceDate) : undefined,
      forceSeasonId
    });

    res.json({
      message: 'Weekly ranking snapshot recorded successfully',
      ...result
    });
  } catch (error) {
    console.error('Error taking ranking snapshot:', error);
    res.status(500).json({ error: 'Failed to take ranking snapshot' });
  }
});

/**
 * GET /api/ranking/seasons
 * List seasons
 */
router.get('/seasons', async (req, res) => {
  try {
    const result = await db.query(
      'SELECT * FROM seasons ORDER BY id DESC'
    );
    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching seasons:', error);
    res.status(500).json({ error: 'Failed to fetch seasons' });
  }
});

module.exports = router;
