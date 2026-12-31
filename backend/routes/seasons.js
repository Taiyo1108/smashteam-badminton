const express = require('express');
const jwt = require('jsonwebtoken');
const db = require('../db');
const { authenticateToken, isAdmin } = require('../middleware/auth');
const { upload } = require('../utils/cloudinary');
const seasonService = require('../services/seasonService');

const publicRouter = express.Router();
const adminRouter = express.Router();

// Luôn tắt cache trình duyệt cho dữ liệu mùa giải động
const noStore = (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  next();
};

publicRouter.use(noStore);
adminRouter.use(noStore);

// Middleware giải mã JWT tùy chọn (không bắt buộc đăng nhập cho các route công khai)
const optionalAuth = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (token) {
    try {
      req.user = jwt.verify(token, process.env.JWT_SECRET);
    } catch (_) {
      req.user = null;
    }
  }
  next();
};

const handleRouteError = (res, err, fallbackMsg = 'Đã xảy ra lỗi hệ thống.') => {
  const status = err.status || err.statusCode || (
    /không tìm thấy/i.test(err.message || '') ? 404 :
    /không có quyền|quyền xem|riêng tư/i.test(err.message || '') ? 403 :
    /đã tồn tại|đã được thực hiện|đang xử lý|trùng|đã nhận|chưa được chốt|không hợp lệ|không khớp|vui lòng|chưa đủ điều kiện/i.test(err.message || '') ? 400 :
    500
  );
  if (status >= 500) {
    console.error('[SeasonAPI Error]', err);
  }
  return res.status(status).json({
    error: err.message || fallbackMsg,
    code: err.code || undefined
  });
};

const parseSeasonId = (raw) => {
  const id = parseInt(raw, 10);
  if (Number.isNaN(id) || id <= 0) {
    const e = new Error('Mã mùa giải không hợp lệ.');
    e.status = 400;
    throw e;
  }
  return id;
};

// =========================================================================
// PUBLIC & MEMBER ROUTES: /api/seasons
// =========================================================================

// GET /api/seasons - Danh sách các mùa giải đang được HIỂN THỊ công khai
publicRouter.get('/', async (req, res) => {
  try {
    const seasons = await seasonService.listSeasons({ onlyVisible: true });
    res.json({ seasons });
  } catch (err) {
    handleRouteError(res, err, 'Không thể tải danh sách mùa giải.');
  }
});

// GET /api/seasons/current - Mùa giải hiện tại (ACTIVE hoặc mới nhất)
publicRouter.get('/current', async (req, res) => {
  try {
    const data = await seasonService.getCurrentSeasonOverview();
    res.json(data);
  } catch (err) {
    handleRouteError(res, err, 'Không thể tải thông tin mùa giải hiện tại.');
  }
});

// GET /api/seasons/comment-notifications/me - Thông báo bình luận & phản hồi Recap Gallery cho chuông thông báo
publicRouter.get('/comment-notifications/me', authenticateToken, async (req, res) => {
  try {
    const limit = parseInt(req.query.limit, 10) || 30;
    const data = await seasonService.listMyCommentNotifications(req.user.id, { limit });
    res.setHeader('Cache-Control', 'no-store, private');
    res.json(data);
  } catch (err) {
    handleRouteError(res, err, 'Không thể tải thông báo bình luận.');
  }
});

// POST /api/seasons/comment-notifications/mark-read - Đánh dấu đã đọc thông báo bình luận Recap
publicRouter.post('/comment-notifications/mark-read', authenticateToken, async (req, res) => {
  try {
    const ids = req.body?.notification_ids || req.body?.notificationIds || null;
    const data = await seasonService.markCommentNotificationsRead(req.user.id, ids);
    res.json(data);
  } catch (err) {
    handleRouteError(res, err, 'Không thể cập nhật trạng thái đã đọc.');
  }
});

// GET /api/seasons/:id - Chi tiết một mùa giải công khai
publicRouter.get('/:id', async (req, res) => {
  try {
    const seasonId = parseSeasonId(req.params.id);
    const season = await seasonService.getSeasonById(seasonId);
    if (!season || season.is_visible === false) {
      return res.status(404).json({ error: 'Không tìm thấy mùa giải.' });
    }
    res.json({ season });
  } catch (err) {
    handleRouteError(res, err);
  }
});

// GET /api/seasons/:id/summary - Tóm tắt cá nhân & tiến độ điều kiện thưởng trong mùa
publicRouter.get('/:id/summary', optionalAuth, async (req, res) => {
  try {
    const seasonId = parseSeasonId(req.params.id);
    const userId = req.user?.id || null;
    const summary = await seasonService.getSeasonCenterSummary(seasonId, userId);
    res.json(summary);
  } catch (err) {
    handleRouteError(res, err, 'Không thể tải tổng quan mùa giải.');
  }
});

// GET /api/seasons/:id/leaderboard - BXH mùa giải (hỗ trợ live hoặc snapshot lịch sử)
publicRouter.get('/:id/leaderboard', optionalAuth, async (req, res) => {
  try {
    const seasonId = parseSeasonId(req.params.id);
    const mode = req.query.mode === 'singles' ? 'singles' : 'doubles';
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(5, parseInt(req.query.limit, 10) || 30));
    const search = String(req.query.search || '');
    const data = await seasonService.getSeasonLeaderboard(seasonId, {
      mode,
      page,
      limit,
      search,
      currentUserId: req.user?.id || null
    });
    res.json(data);
  } catch (err) {
    handleRouteError(res, err, 'Không thể tải bảng xếp hạng mùa giải.');
  }
});

// GET /api/seasons/:id/recap - Lấy Season Recap đã lưu (bảo mật: chính chủ | admin | công khai)
publicRouter.get('/:id/recap', optionalAuth, async (req, res) => {
  try {
    const seasonId = parseSeasonId(req.params.id);
    const targetUserId = req.query.userId || req.user?.id;
    if (!targetUserId) {
      return res.status(401).json({ error: 'Vui lòng đăng nhập để xem Season Recap của bạn.', code: 'AUTH_REQUIRED' });
    }
    const recap = await seasonService.getSavedUserRecap(seasonId, targetUserId, req.user || null);
    res.json(recap);
  } catch (err) {
    handleRouteError(res, err, 'Không thể tải Season Recap.');
  }
});

// PATCH /api/seasons/:id/recap/privacy - Bật/tắt chia sẻ Recap ra Gallery công khai
publicRouter.patch('/:id/recap/privacy', authenticateToken, async (req, res) => {
  try {
    const seasonId = parseSeasonId(req.params.id);
    const isPublic = Boolean(req.body?.is_public);
    const updated = await seasonService.toggleRecapPrivacy(seasonId, req.user.id, isPublic);
    res.json({ success: true, recap: updated });
  } catch (err) {
    handleRouteError(res, err, 'Không thể cập nhật quyền riêng tư Recap.');
  }
});

// GET /api/seasons/:id/gallery - Bộ sưu tập Recap công khai của mùa giải
publicRouter.get('/:id/gallery', async (req, res) => {
  try {
    const seasonId = parseSeasonId(req.params.id);
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(60, Math.max(4, parseInt(req.query.limit, 10) || 24));
    const data = await seasonService.getSeasonGallery(seasonId, { page, limit });
    res.json(data);
  } catch (err) {
    handleRouteError(res, err, 'Không thể tải bộ sưu tập Recap.');
  }
});

// POST /api/seasons/:id/gallery/:targetUserId/heart - Thả tim bài đăng Recap (cho phép thả tim nhiều lần)
publicRouter.post('/:id/gallery/:targetUserId/heart', optionalAuth, async (req, res) => {
  try {
    const seasonId = parseSeasonId(req.params.id);
    const count = req.body?.count ?? 1;
    const result = await seasonService.addGalleryHearts(seasonId, req.params.targetUserId, count);
    res.json({ success: true, ...result });
  } catch (err) {
    handleRouteError(res, err, 'Không thể thả tim bài đăng.');
  }
});

// GET /api/seasons/:id/gallery/:targetUserId/comments - Xem toàn bộ bình luận của bài đăng Recap
publicRouter.get('/:id/gallery/:targetUserId/comments', async (req, res) => {
  try {
    const seasonId = parseSeasonId(req.params.id);
    const data = await seasonService.listGalleryComments(seasonId, req.params.targetUserId);
    res.json(data);
  } catch (err) {
    handleRouteError(res, err, 'Không thể tải bình luận.');
  }
});

// POST /api/seasons/:id/gallery/:targetUserId/comments - Gửi bình luận hoặc trả lời bình luận vào bài đăng Recap
publicRouter.post('/:id/gallery/:targetUserId/comments', authenticateToken, async (req, res) => {
  try {
    const seasonId = parseSeasonId(req.params.id);
    const data = await seasonService.addGalleryComment(
      seasonId,
      req.params.targetUserId,
      req.user.id,
      req.body?.content,
      {
        parentCommentId: req.body?.parent_comment_id || req.body?.parentCommentId || null,
        replyToUserId: req.body?.reply_to_user_id || req.body?.replyToUserId || null,
      }
    );
    res.status(201).json(data);
  } catch (err) {
    handleRouteError(res, err, 'Không thể gửi bình luận.');
  }
});

// DELETE /api/seasons/:id/gallery/comments/:commentId - Xóa bình luận
publicRouter.delete('/:id/gallery/comments/:commentId', authenticateToken, async (req, res) => {
  try {
    const seasonId = parseSeasonId(req.params.id);
    const data = await seasonService.deleteGalleryComment(seasonId, req.params.commentId, req.user);
    res.json(data);
  } catch (err) {
    handleRouteError(res, err, 'Không thể xóa bình luận.');
  }
});

// GET /api/seasons/:id/rewards - Danh sách phần thưởng theo bậc rank (kèm trạng thái nhận của user nếu đăng nhập)
publicRouter.get('/:id/rewards', optionalAuth, async (req, res) => {
  try {
    const seasonId = parseSeasonId(req.params.id);
    const rewards = await seasonService.listSeasonRewards(seasonId);
    let myClaims = [];
    if (req.user?.id) {
      const cRes = await db.query(
        `SELECT * FROM season_reward_claims WHERE season_id = $1 AND user_id = $2::uuid`,
        [seasonId, req.user.id]
      );
      myClaims = cRes.rows;
    }
    res.json({ rewards, my_claims: myClaims });
  } catch (err) {
    handleRouteError(res, err, 'Không thể tải danh sách phần thưởng mùa giải.');
  }
});

// POST /api/seasons/:id/rewards/:rewardId/claim - Nhận thưởng mùa giải (idempotent + advisory lock)
publicRouter.post('/:id/rewards/:rewardId/claim', authenticateToken, async (req, res) => {
  try {
    const seasonId = parseSeasonId(req.params.id);
    const rewardId = req.params.rewardId;
    const result = await seasonService.claimSeasonReward(seasonId, rewardId, req.user.id);
    res.json(result);
  } catch (err) {
    handleRouteError(res, err, 'Không thể nhận phần thưởng mùa giải.');
  }
});

// GET /api/seasons/:id/missions - Danh sách nhiệm vụ mùa giải (và tiến độ của thành viên)
publicRouter.get('/:id/missions', optionalAuth, async (req, res) => {
  try {
    const seasonId = parseSeasonId(req.params.id);
    const qRes = await db.query(
      `SELECT q.*,
              COALESCE(uq.current_count, 0) AS current_count,
              COALESCE(uq.is_completed, FALSE) AS is_completed,
              COALESCE(uq.is_claimed, FALSE) AS is_claimed,
              uq.updated_at AS progress_updated_at
       FROM quests q
       LEFT JOIN user_quests uq
         ON uq.quest_id = q.id AND uq.user_id = $2::uuid
       WHERE q.is_active = TRUE
         AND (q.season_id = $1 OR (q.season_id IS NULL AND LOWER(COALESCE(q.quest_type, '')) = 'seasonal'))
       ORDER BY q.coin_reward DESC, q.id DESC`,
      [seasonId, req.user?.id || null]
    );
    res.json({ missions: qRes.rows });
  } catch (err) {
    handleRouteError(res, err, 'Không thể tải danh sách nhiệm vụ mùa giải.');
  }
});

// GET /api/seasons/:id/achievements - Bảng Vinh Danh (Hall of Fame) của mùa giải
publicRouter.get('/:id/achievements', async (req, res) => {
  try {
    const seasonId = parseSeasonId(req.params.id);
    const data = await seasonService.getSeasonHallOfFame(seasonId);
    res.json(data);
  } catch (err) {
    handleRouteError(res, err, 'Không thể tải bảng vinh danh mùa giải.');
  }
});

// =========================================================================
// ADMIN ROUTES: /api/admin/seasons
// =========================================================================
adminRouter.use(authenticateToken, isAdmin);

// GET /api/admin/seasons - Danh sách toàn bộ mùa giải kèm thống kê quản trị
adminRouter.get('/', async (req, res) => {
  try {
    const seasons = await seasonService.listSeasons();
    res.json({ seasons });
  } catch (err) {
    handleRouteError(res, err);
  }
});

// =========================================================================
// REUSABLE REWARD TEMPLATES (KHO MẪU QUÀ TÁI SỬ DỤNG CHO MỌI RANK & MÙA)
// Đặt TRƯỚC các route /:id để không bị trùng pattern
// =========================================================================
adminRouter.get('/reward-templates', async (req, res) => {
  try {
    const templates = await seasonService.listRewardTemplates();
    res.json({ templates });
  } catch (err) {
    handleRouteError(res, err, 'Không thể tải kho mẫu phần quà.');
  }
});

adminRouter.post('/reward-templates', upload.single('image'), async (req, res) => {
  try {
    const payload = { ...(req.body || {}) };
    if (req.file && req.file.path) {
      payload.image_url = req.file.path;
    }
    const template = await seasonService.createRewardTemplate(payload, req.user.id);
    res.status(201).json({ template });
  } catch (err) {
    handleRouteError(res, err, 'Không thể tạo mẫu phần quà.');
  }
});

adminRouter.patch('/reward-templates/:templateId', upload.single('image'), async (req, res) => {
  try {
    const payload = { ...(req.body || {}) };
    if (req.file && req.file.path) {
      payload.image_url = req.file.path;
    }
    const template = await seasonService.updateRewardTemplate(req.params.templateId, payload, req.user.id);
    res.json({ template });
  } catch (err) {
    handleRouteError(res, err, 'Không thể cập nhật mẫu phần quà.');
  }
});

adminRouter.delete('/reward-templates/:templateId', async (req, res) => {
  try {
    const result = await seasonService.deleteRewardTemplate(req.params.templateId);
    res.json(result);
  } catch (err) {
    handleRouteError(res, err, 'Không thể xóa mẫu phần quà.');
  }
});

// POST /api/admin/seasons - Tạo mùa giải mới
adminRouter.post('/', async (req, res) => {
  try {
    const { name, description, start_date, end_date, status } = req.body || {};
    const season = await seasonService.createSeason({
      name,
      description,
      start_date,
      end_date,
      status,
      adminId: req.user.id
    });
    res.status(201).json({ season });
  } catch (err) {
    handleRouteError(res, err);
  }
});

// PATCH /api/admin/seasons/:id - Cập nhật thông tin mùa giải
adminRouter.patch('/:id', async (req, res) => {
  try {
    const seasonId = parseSeasonId(req.params.id);
    const { name, description, start_date, end_date, status, adminOverride } = req.body || {};
    const season = await seasonService.updateSeason(
      seasonId,
      { name, description, start_date, end_date, status, adminOverride: Boolean(adminOverride) },
      req.user.id
    );
    res.json({ season });
  } catch (err) {
    handleRouteError(res, err);
  }
});

// POST /api/admin/seasons/:id/visibility - Ẩn / Hiện mùa giải trên trang công khai
adminRouter.post('/:id/visibility', async (req, res) => {
  try {
    const seasonId = parseSeasonId(req.params.id);
    const isVisible = Boolean(req.body?.is_visible);
    const season = await seasonService.toggleSeasonVisibility(seasonId, isVisible, req.user.id);
    res.json({ success: true, season });
  } catch (err) {
    handleRouteError(res, err, 'Không thể cập nhật trạng thái ẩn/hiện mùa giải.');
  }
});

// POST /api/admin/seasons/:id/set-default - Đặt mùa giải làm mặc định hiển thị ở trang chính
adminRouter.post('/:id/set-default', async (req, res) => {
  try {
    const seasonId = parseSeasonId(req.params.id);
    const season = await seasonService.setDefaultDisplaySeason(seasonId, req.user.id);
    res.json({ success: true, season });
  } catch (err) {
    handleRouteError(res, err, 'Không thể đặt mùa giải mặc định.');
  }
});

// POST /api/admin/seasons/:id/activate - Kích hoạt mùa giải (duy nhất 1 mùa ACTIVE)
adminRouter.post('/:id/activate', async (req, res) => {
  try {
    const seasonId = parseSeasonId(req.params.id);
    const result = await seasonService.activateSeason(seasonId, req.user.id);
    res.json(result);
  } catch (err) {
    handleRouteError(res, err);
  }
});

// POST /api/admin/seasons/:id/close - Khởi tạo quy trình kết thúc mùa (chuyển ACTIVE -> CLOSING)
adminRouter.post('/:id/close', async (req, res) => {
  try {
    const seasonId = parseSeasonId(req.params.id);
    const result = await seasonService.initiateCloseSeason(seasonId, req.user.id);
    res.json(result);
  } catch (err) {
    handleRouteError(res, err);
  }
});

// POST /api/admin/seasons/:id/generate-recap - Khởi chạy background job tạo Season Recap
adminRouter.post('/:id/generate-recap', async (req, res) => {
  try {
    const seasonId = parseSeasonId(req.params.id);
    const result = await seasonService.startGenerateRecapJob(seasonId, req.user.id, { retryOnly: false });
    res.status(202).json(result);
  } catch (err) {
    handleRouteError(res, err);
  }
});

// POST /api/admin/seasons/:id/retry-recap - Chạy lại riêng các tài khoản lỗi trong job trước
adminRouter.post('/:id/retry-recap', async (req, res) => {
  try {
    const seasonId = parseSeasonId(req.params.id);
    const result = await seasonService.startGenerateRecapJob(seasonId, req.user.id, { retryOnly: true });
    res.status(202).json(result);
  } catch (err) {
    handleRouteError(res, err);
  }
});

// GET /api/admin/seasons/:id/processing-status - Polling trạng thái background job
adminRouter.get('/:id/processing-status', async (req, res) => {
  try {
    const seasonId = parseSeasonId(req.params.id);
    const data = await seasonService.getProcessingStatus(seasonId);
    res.json(data);
  } catch (err) {
    handleRouteError(res, err);
  }
});

// POST /api/admin/seasons/:id/publish-recap - Công bố (hoặc ẩn) Season Recap & Khóa dữ liệu mùa giải
adminRouter.post('/:id/publish-recap', async (req, res) => {
  try {
    const seasonId = parseSeasonId(req.params.id);
    const publish = req.body?.publish !== undefined ? Boolean(req.body.publish) : true;
    const result = await seasonService.togglePublishRecap(seasonId, req.user.id, publish);
    res.json({
      season: result,
      message: publish
        ? 'Đã khóa dữ liệu mùa giải, công bố Season Recap và mở nhận thưởng!'
        : 'Đã tạm ẩn Recap và mở khóa dữ liệu mùa giải.'
    });
  } catch (err) {
    handleRouteError(res, err);
  }
});

// POST /api/admin/seasons/:id/unlock - Mở khóa dữ liệu hoặc Hoàn tác mùa giải về Đang diễn ra (ACTIVE)
adminRouter.post('/:id/unlock', async (req, res) => {
  try {
    const seasonId = parseSeasonId(req.params.id);
    const mode = req.body?.mode === 'REOPEN_ACTIVE' ? 'REOPEN_ACTIVE' : 'UNLOCK_DATA';
    const season = await seasonService.unlockOrReopenSeason(seasonId, req.user.id, { mode });
    res.json({
      season,
      message:
        mode === 'REOPEN_ACTIVE'
          ? `Đã hoàn tác "${season.name}" quay lại trạng thái Đang diễn ra (ACTIVE)!`
          : `Đã mở khóa dữ liệu "${season.name}" để bạn chỉnh sửa trận đấu và tính lại Recap!`
    });
  } catch (err) {
    handleRouteError(res, err);
  }
});

// POST /api/admin/seasons/:id/close-without-reset - Đóng hoàn tất mùa giải (CLOSED) mà không Reset ELO
adminRouter.post('/:id/close-without-reset', async (req, res) => {
  try {
    const seasonId = parseSeasonId(req.params.id);
    const season = await seasonService.finalizeCloseWithoutReset(seasonId, req.user.id);
    res.json({
      season,
      message: `Đã đóng hoàn tất "${season.name}" (CLOSED) mà không Reset ELO. Bạn đã có thể kích hoạt mùa giải mới!`
    });
  } catch (err) {
    handleRouteError(res, err);
  }
});

// POST /api/admin/seasons/:id/preview-reset - Xem trước bảng Soft Reset ELO (KHÔNG sửa DB)
adminRouter.post('/:id/preview-reset', async (req, res) => {
  try {
    const seasonId = parseSeasonId(req.params.id);
    const preview = await seasonService.previewSeasonReset(seasonId);
    res.json(preview);
  } catch (err) {
    handleRouteError(res, err);
  }
});

// POST /api/admin/seasons/:id/execute-reset - Thực thi Soft Reset ELO (1 lần duy nhất, advisory lock)
adminRouter.post('/:id/execute-reset', async (req, res) => {
  try {
    const seasonId = parseSeasonId(req.params.id);
    const confirmSeasonName = req.body?.confirm_season_name || req.body?.confirmSeasonName || '';
    const result = await seasonService.executeSeasonReset(seasonId, req.user.id, { confirmSeasonName });
    res.json(result);
  } catch (err) {
    handleRouteError(res, err);
  }
});

// GET /api/admin/seasons/:id/recaps - Danh sách các Recap đã tạo để Admin rà soát
adminRouter.get('/:id/recaps', async (req, res) => {
  try {
    const seasonId = parseSeasonId(req.params.id);
    const search = String(req.query.search || '');
    const onlyEligible = req.query.onlyEligible === 'true';
    const recaps = await seasonService.listSeasonRecapsForAdmin(seasonId, { search, onlyEligible });
    res.json({ recaps });
  } catch (err) {
    handleRouteError(res, err);
  }
});

// PATCH /api/admin/seasons/:id/recaps/:userId/featured - Ghim/bỏ ghim Recap nổi bật trong Gallery
adminRouter.patch('/:id/recaps/:userId/featured', async (req, res) => {
  try {
    const seasonId = parseSeasonId(req.params.id);
    const isFeatured = Boolean(req.body?.is_featured);
    const updated = await seasonService.toggleGalleryFeatured(seasonId, req.params.userId, isFeatured, req.user.id);
    res.json({ success: true, recap: updated });
  } catch (err) {
    handleRouteError(res, err);
  }
});

// Upload ảnh minh họa phần thưởng mùa giải (Cloudinary hoặc /uploads/)
adminRouter.post('/upload-reward-image', upload.single('image'), async (req, res) => {
  try {
    if (!req.file || !req.file.path) {
      return res.status(400).json({ error: 'Vui lòng chọn một tệp hình ảnh hợp lệ.' });
    }
    res.json({ success: true, url: req.file.path });
  } catch (err) {
    handleRouteError(res, err, 'Không thể tải ảnh minh họa phần thưởng.');
  }
});

// CRUD Phần thưởng mùa giải (hỗ trợ cả JSON hoặc multipart/form-data có trường 'image')
adminRouter.get('/:id/rewards', async (req, res) => {
  try {
    const seasonId = parseSeasonId(req.params.id);
    const rewards = await seasonService.listSeasonRewards(seasonId);
    res.json({ rewards });
  } catch (err) {
    handleRouteError(res, err);
  }
});

adminRouter.post('/:id/rewards', upload.single('image'), async (req, res) => {
  try {
    const seasonId = parseSeasonId(req.params.id);
    const payload = { ...(req.body || {}) };
    if (req.file && req.file.path) {
      payload.reward_image = req.file.path;
    }
    const reward = await seasonService.createSeasonReward(seasonId, payload, req.user.id);
    res.status(201).json({ reward });
  } catch (err) {
    handleRouteError(res, err);
  }
});

adminRouter.patch('/:id/rewards/:rewardId', upload.single('image'), async (req, res) => {
  try {
    const seasonId = parseSeasonId(req.params.id);
    const payload = { ...(req.body || {}) };
    if (req.file && req.file.path) {
      payload.reward_image = req.file.path;
    }
    const reward = await seasonService.updateSeasonReward(seasonId, req.params.rewardId, payload, req.user.id);
    res.json({ reward });
  } catch (err) {
    handleRouteError(res, err);
  }
});

adminRouter.delete('/:id/rewards/:rewardId', async (req, res) => {
  try {
    const seasonId = parseSeasonId(req.params.id);
    const result = await seasonService.deleteSeasonReward(seasonId, req.params.rewardId, req.user.id);
    res.json(result);
  } catch (err) {
    handleRouteError(res, err);
  }
});

// Danh sách & xác nhận trao thưởng mùa giải
adminRouter.get('/:id/claims', async (req, res) => {
  try {
    const seasonId = parseSeasonId(req.params.id);
    const claims = await seasonService.listSeasonClaims(seasonId);
    res.json({ claims });
  } catch (err) {
    handleRouteError(res, err);
  }
});

adminRouter.post('/:id/claims/:claimId/deliver', async (req, res) => {
  try {
    const claim = await seasonService.markClaimDelivered(req.params.claimId, req.user.id, req.body?.notes || '');
    res.json({ success: true, claim });
  } catch (err) {
    handleRouteError(res, err);
  }
});

// Quản lý Hall of Fame / Danh hiệu cộng đồng thủ công (Admin xem được đầy đủ kể cả trước khi công bố Recap)
adminRouter.get('/:id/achievements', async (req, res) => {
  try {
    const seasonId = parseSeasonId(req.params.id);
    const data = await seasonService.getSeasonHallOfFame(seasonId, { includeAllForAdmin: true });
    res.json(data);
  } catch (err) {
    handleRouteError(res, err, 'Không thể tải bảng vinh danh quản trị.');
  }
});

adminRouter.post('/:id/achievements', async (req, res) => {
  try {
    const seasonId = parseSeasonId(req.params.id);
    const achievement = await seasonService.upsertManualAchievement(seasonId, req.body || {}, req.user.id);
    res.status(201).json({ achievement });
  } catch (err) {
    handleRouteError(res, err);
  }
});

adminRouter.delete('/:id/achievements/:awardId', async (req, res) => {
  try {
    const seasonId = parseSeasonId(req.params.id);
    const result = await seasonService.deleteAchievement(seasonId, req.params.awardId, req.user.id);
    res.json(result);
  } catch (err) {
    handleRouteError(res, err);
  }
});

// Audit logs mùa giải
adminRouter.get('/:id/audit-logs', async (req, res) => {
  try {
    const seasonId = parseSeasonId(req.params.id);
    const logs = await seasonService.getSeasonAuditLogs(seasonId);
    res.json({ logs });
  } catch (err) {
    handleRouteError(res, err);
  }
});

// GET /api/admin/seasons/:id/export - Xuất báo cáo tổng kết mùa giải dạng CSV (UTF-8 BOM cho Excel)
adminRouter.get('/:id/export', async (req, res) => {
  try {
    const seasonId = parseSeasonId(req.params.id);
    const season = await seasonService.getSeasonById(seasonId);
    if (!season) return res.status(404).json({ error: 'Không tìm thấy mùa giải.' });
    const recaps = await seasonService.listSeasonRecapsForAdmin(seasonId);

    const escapeCsv = (v) => {
      const s = v === null || v === undefined ? '' : String(v);
      return `"${s.replace(/"/g, '""')}"`;
    };

    const headers = [
      'Họ tên', 'SĐT', 'Vai trò',
      'ELO Đôi đầu mùa', 'ELO Đôi cuối mùa', 'Thay đổi Đôi', 'Hạng Đôi', 'Trận Đôi', 'Thắng Đôi',
      'ELO Đơn đầu mùa', 'ELO Đơn cuối mùa', 'Thay đổi Đơn', 'Hạng Đơn', 'Trận Đơn', 'Thắng Đơn',
      'Nội dung xét thưởng', 'Rank xét thưởng', 'ELO xét thưởng',
      'Buổi điểm danh hợp lệ', 'Tổng số trận', 'Tổng thắng', 'Tỷ lệ thắng (%)', 'Chuỗi thắng dài nhất',
      'Đủ điều kiện nhận thưởng', 'Xu kiếm được', 'Xu đã tiêu', 'Nhiệm vụ hoàn thành',
      'Danh hiệu mùa giải', 'Đồng đội #1', 'Số trận cùng #1'
    ];

    const lines = [headers.map(escapeCsv).join(',')];
    for (const r of recaps) {
      const top1 = Array.isArray(r.top_teammates) && r.top_teammates[0] ? r.top_teammates[0] : null;
      lines.push([
        r.full_name, r.phone_zalo || '', r.role,
        r.doubles_start_elo, r.doubles_end_elo, r.doubles_elo_change, r.doubles_final_position || '', r.doubles_matches, r.doubles_wins,
        r.singles_start_elo, r.singles_end_elo, r.singles_elo_change, r.singles_final_position || '', r.singles_matches, r.singles_wins,
        r.reward_mode === 'singles' ? 'Đơn' : 'Đôi', r.reward_rank_label, r.reward_elo,
        r.valid_attendance_sessions, r.total_matches, r.total_wins, r.overall_win_rate, r.longest_win_streak,
        r.reward_eligible ? 'Đủ điều kiện' : 'Chưa đủ', r.coins_earned, r.coins_spent, r.missions_completed,
        (r.season_identity && r.season_identity.title) || '', top1 ? top1.full_name : '', top1 ? top1.matches_together : 0
      ].map(escapeCsv).join(','));
    }

    const csvContent = '\uFEFF' + lines.join('\r\n');
    const safeName = (season.name || `season_${seasonId}`).replace(/[^a-zA-Z0-9_-]+/g, '_');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="SmashTeam_${safeName}_Recap.csv"`);
    res.send(csvContent);
  } catch (err) {
    handleRouteError(res, err, 'Không thể xuất file CSV.');
  }
});

module.exports = { publicRouter, adminRouter };
