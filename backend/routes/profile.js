const express = require('express');
const router = express.Router();
const bcrypt = require('bcrypt');
const db = require('../db');
const { authenticateToken, invalidateAuthUserCache } = require('../middleware/auth');
const { sanitizeUserResponse } = require('../utils/security');
const { addXpToUser, updateQuestProgress } = require('../utils/gamification');
const { getPlayerProfileStats } = require('../services/playerStatsService');
const { calculateReliabilityScore } = require('../services/memberManagementService');
const { getGuestPenaltyStatus, checkAndRevokeGuestPenalty } = require('../services/guestDisciplineService');
const { getUnacknowledgedInactivityWarning, acknowledgeInactivityWarning } = require('../services/monthlyInactivityDisciplineService');
const { cloudinary, uploadAvatar } = require('../utils/cloudinary');

// Helper trích xuất public_id của Cloudinary để xóa ảnh cũ
function getPublicIdFromUrl(url) {
  if (!url || !url.includes('res.cloudinary.com')) return null;
  try {
    const parts = url.split('/upload/');
    if (parts.length < 2) return null;
    
    const pathAfterUpload = parts[1];
    const pathParts = pathAfterUpload.split('/');
    
    let startIndex = 0;
    if (pathParts[0].startsWith('v') || !isNaN(pathParts[0])) {
      startIndex = 1;
    }
    
    const fileWithExtension = pathParts.slice(startIndex).join('/');
    const publicId = fileWithExtension.substring(0, fileWithExtension.lastIndexOf('.'));
    return publicId;
  } catch (e) {
    console.error('Error parsing public_id from Cloudinary URL:', e);
    return null;
  }
}

// GET /api/profile/me - Lấy thông tin cá nhân của user đang đăng nhập
router.get('/me', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;

    // 0. Tự động dọn dẹp các vật phẩm đã hết hạn
    await db.query(
      `WITH expired_items AS (
         UPDATE user_inventory 
         SET is_equipped = false 
         WHERE user_id = $1 AND expires_at <= NOW() AND is_equipped = true
         RETURNING item_type
       )
       UPDATE users
       SET 
         selected_avatar_frame = CASE WHEN EXISTS (SELECT 1 FROM expired_items WHERE item_type = 'avatar_frame') THEN NULL ELSE selected_avatar_frame END,
         selected_title = CASE WHEN EXISTS (SELECT 1 FROM expired_items WHERE item_type = 'title') THEN NULL ELSE selected_title END
       WHERE id = $1`,
      [userId]
    );

    // 1. Fetch thông tin cá nhân
    const userRes = await db.query(
      `SELECT id, full_name, nickname, phone_zalo, academic_info, badminton_level, soft_skills, role, avatar_url,
              selected_avatar_frame, selected_title,
              elo_singles, matches_singles, win_rate_singles, win_singles, loss_singles, streak_singles, max_streak_singles,
              elo_doubles, matches_doubles, win_rate_doubles, win_doubles, loss_doubles, streak_doubles, max_streak_doubles,
              COALESCE(grind_matches_count, 0) as grind_matches_count,
              COALESCE(grind_loss_count, 0) as grind_loss_count,
              created_at
       FROM users
       WHERE id = $1`,
      [userId]
    );

    if (userRes.rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }

    const player = userRes.rows[0];

    // 2. Fetch danh sách trận đấu hợp lệ (chỉ approved, loại trừ voided)
    const matchesRes = await db.query(
      `SELECT m.id, m.score_p1, m.score_p2, m.elo_exchanged, m.created_at, m.status,
              m.player1_id, m.player2_id, m.player1_partner_id, m.player2_partner_id, m.winner_id,
              m.p1_elo_before, m.p2_elo_before, m.p1_elo_after, m.p2_elo_after,
              m.p1_partner_elo_before, m.p1_partner_elo_after,
              m.p2_partner_elo_before, m.p2_partner_elo_after,
              u1.full_name as player1_name, u1.nickname as player1_nickname, u1.avatar_url as player1_avatar,
              u2.full_name as player2_name, u2.nickname as player2_nickname, u2.avatar_url as player2_avatar,
              up1.full_name as player1_partner_name, up1.nickname as player1_partner_nickname, up1.avatar_url as player1_partner_avatar,
              up2.full_name as player2_partner_name, up2.nickname as player2_partner_nickname, up2.avatar_url as player2_partner_avatar
       FROM matches m
       JOIN users u1 ON m.player1_id = u1.id
       JOIN users u2 ON m.player2_id = u2.id
       LEFT JOIN users up1 ON m.player1_partner_id = up1.id
       LEFT JOIN users up2 ON m.player2_partner_id = up2.id
       WHERE (m.player1_id = $1 OR m.player2_id = $1 OR m.player1_partner_id = $1 OR m.player2_partner_id = $1)
         AND m.status = 'approved'
       ORDER BY m.created_at DESC
       LIMIT 100`,
      [userId]
    );

    // Tính thống kê toàn bộ các trận approved của người chơi
    const matchStatsRes = await db.query(
      `SELECT
         COUNT(*)::int as total_matches,
         COUNT(CASE WHEN (m.player1_id = $1 OR m.player1_partner_id = $1) AND (m.winner_id = m.player1_id OR m.winner_id = m.player1_partner_id)
                      OR (m.player2_id = $1 OR m.player2_partner_id = $1) AND (m.winner_id = m.player2_id OR m.winner_id = m.player2_partner_id)
               THEN 1 END)::int as won_matches,
         COUNT(CASE WHEN (m.player1_partner_id IS NOT NULL OR m.player2_partner_id IS NOT NULL) THEN 1 END)::int as doubles_matches,
         COUNT(CASE WHEN (m.player1_partner_id IS NULL AND m.player2_partner_id IS NULL) THEN 1 END)::int as singles_matches
       FROM matches m
       WHERE (m.player1_id = $1 OR m.player2_id = $1 OR m.player1_partner_id = $1 OR m.player2_partner_id = $1)
         AND m.status = 'approved'`,
      [userId]
    );
    const dbStats = matchStatsRes.rows[0] || { total_matches: 0, won_matches: 0, doubles_matches: 0, singles_matches: 0 };
    const totalApprovedMatches = dbStats.total_matches;
    const wonApprovedMatches = dbStats.won_matches;
    const lostApprovedMatches = totalApprovedMatches - wonApprovedMatches;
    const lifetimeWinRate = totalApprovedMatches > 0 ? Math.round((wonApprovedMatches / totalApprovedMatches) * 100) : 0;
    const lifetimeMatchStats = {
      total: totalApprovedMatches,
      won: wonApprovedMatches,
      lost: lostApprovedMatches,
      winRate: lifetimeWinRate,
      doubles: dbStats.doubles_matches,
      singles: dbStats.singles_matches
    };

    const formattedMatches = matchesRes.rows.map(m => {
      const isTeam1 = (m.player1_id === userId || m.player1_partner_id === userId);
      const isDoubles = Boolean(m.player1_partner_id || m.player2_partner_id);
      
      const team1Won = (m.winner_id === m.player1_id || m.winner_id === m.player1_partner_id);
      const won = isTeam1 ? team1Won : !team1Won;

      // Tính ELO biến động & ELO trước/sau chính xác theo vị trí của user
      let eloChange = 0;
      let eloBefore = 1000;
      let eloAfter = 1000;

      if (m.player1_id === userId) {
        eloBefore = m.p1_elo_before != null ? Number(m.p1_elo_before) : 1000;
        eloAfter = m.p1_elo_after != null ? Number(m.p1_elo_after) : eloBefore;
        eloChange = eloAfter - eloBefore;
      } else if (m.player1_partner_id === userId) {
        eloBefore = m.p1_partner_elo_before != null ? Number(m.p1_partner_elo_before) : 1000;
        eloAfter = m.p1_partner_elo_after != null ? Number(m.p1_partner_elo_after) : eloBefore;
        eloChange = eloAfter - eloBefore;
      } else if (m.player2_id === userId) {
        eloBefore = m.p2_elo_before != null ? Number(m.p2_elo_before) : 1000;
        eloAfter = m.p2_elo_after != null ? Number(m.p2_elo_after) : eloBefore;
        eloChange = eloAfter - eloBefore;
      } else if (m.player2_partner_id === userId) {
        eloBefore = m.p2_partner_elo_before != null ? Number(m.p2_partner_elo_before) : 1000;
        eloAfter = m.p2_partner_elo_after != null ? Number(m.p2_partner_elo_after) : eloBefore;
        eloChange = eloAfter - eloBefore;
      }

      // Xác định đồng đội (teammate) nếu đánh đôi (ẩn UUID nội bộ)
      let teammate = null;
      if (isDoubles) {
        if (m.player1_id === userId && m.player1_partner_id) {
          teammate = {
            name: m.player1_partner_name,
            nickname: m.player1_partner_nickname,
            avatar: m.player1_partner_avatar
          };
        } else if (m.player1_partner_id === userId && m.player1_id) {
          teammate = {
            name: m.player1_name,
            nickname: m.player1_nickname,
            avatar: m.player1_avatar
          };
        } else if (m.player2_id === userId && m.player2_partner_id) {
          teammate = {
            name: m.player2_partner_name,
            nickname: m.player2_partner_nickname,
            avatar: m.player2_partner_avatar
          };
        } else if (m.player2_partner_id === userId && m.player2_id) {
          teammate = {
            name: m.player2_name,
            nickname: m.player2_nickname,
            avatar: m.player2_avatar
          };
        }
      }

      // Xác định đối thủ (opponents - ẩn UUID nội bộ)
      const opponents = [];
      if (isTeam1) {
        if (m.player2_id) {
          opponents.push({
            name: m.player2_name,
            nickname: m.player2_nickname,
            avatar: m.player2_avatar
          });
        }
        if (isDoubles && m.player2_partner_id) {
          opponents.push({
            name: m.player2_partner_name,
            nickname: m.player2_partner_nickname,
            avatar: m.player2_partner_avatar
          });
        }
      } else {
        if (m.player1_id) {
          opponents.push({
            name: m.player1_name,
            nickname: m.player1_nickname,
            avatar: m.player1_avatar
          });
        }
        if (isDoubles && m.player1_partner_id) {
          opponents.push({
            name: m.player1_partner_name,
            nickname: m.player1_partner_nickname,
            avatar: m.player1_partner_avatar
          });
        }
      }

      // Chuỗi đối thủ dự phòng (backward compatibility)
      const opponentNames = opponents.map(o => o.name || o.nickname).filter(Boolean);
      const opponent = opponentNames.join(' / ');

      // Điểm số theo góc nhìn người chơi
      const myScore = isTeam1 ? m.score_p1 : m.score_p2;
      const opponentScore = isTeam1 ? m.score_p2 : m.score_p1;

      return {
        id: m.id,
        isDoubles,
        mode: isDoubles ? 'doubles' : 'singles',
        teammate,
        opponents,
        opponent,
        myScore,
        opponentScore,
        score: `${myScore} - ${opponentScore}`,
        won,
        eloChange,
        eloBefore,
        eloAfter,
        created_at: m.created_at
      };
    });

    // 3. Fetch buổi tập sắp tới gần nhất (date_time >= NOW() - 2 hours)
    const upcomingSessionRes = await db.query(
      `SELECT s.id, s.title, s.date_time, s.location,
              s.session_start, s.session_end, s.capacity, s.reservation_deadline,
              s.checkin_open_at, s.checkin_close_at,
              s.checkout_open_at, s.checkout_close_at,
              a.status as rsvp_status,
              a.cancellation_request_pending,
              a.cancellation_request_reason,
              a.checked_in_at,
              a.checked_out_at,
              a.checkout_status,
              a.duration_minutes,
              w.id as waitlist_id,
              w.position as waitlist_position,
              w.status as waitlist_status,
              w.offer_expires_at as waitlist_offer_expires_at
       FROM sessions s
       LEFT JOIN attendances a ON s.id = a.session_id AND a.user_id = $1
       LEFT JOIN session_waitlist w ON s.id = w.session_id AND w.user_id = $1 AND w.status IN ('WAITING', 'OFFERED')
       WHERE (s.session_end >= NOW() - INTERVAL '2 hours' OR (s.session_end IS NULL AND s.date_time >= NOW() - INTERVAL '2 hours'))
       ORDER BY COALESCE(s.session_start, s.date_time) ASC LIMIT 1`,
      [userId]
    );
    const rawUpcoming = upcomingSessionRes.rows[0] || null;
    let upcomingSession = null;
    if (rawUpcoming) {
      const { getSessionCapacity } = require('../services/sessionCapacityService');
      const capInfo = await getSessionCapacity(rawUpcoming.id);
      upcomingSession = {
        ...rawUpcoming,
        capacity: capInfo.capacity,
        active_reservations_count: capInfo.occupiedSlots,
        available_slots: capInfo.availableSlots,
        waitlist_count: capInfo.waitlistCount,
        is_full: capInfo.isFull
      };
    }

    // 4. Fetch lịch sử điểm danh của người chơi
    const attendanceHistoryRes = await db.query(
      `SELECT a.status, s.title, s.date_time, s.location, a.created_at as rsvp_date,
              a.checked_in_at, a.checked_out_at, a.duration_minutes
       FROM attendances a
       JOIN sessions s ON a.session_id = s.id
       WHERE a.user_id = $1
       ORDER BY s.date_time DESC`,
      [userId]
    );
    const attendanceHistory = attendanceHistoryRes.rows;

    // 5. Tính điểm hoạt động tích cực / uy tín & lịch sử biến động điểm
    // Tự động kiểm tra và gỡ thẻ phạt nếu đã hoàn thành đủ 5 buổi tập tiếp theo
    if (player.role === 'guest') {
      try {
        await checkAndRevokeGuestPenalty(userId);
      } catch (err) {
        console.error('Error auto-revoking guest penalty on profile fetch:', err);
      }
    }

    const guestPenalty = player.role === 'guest' ? await getGuestPenaltyStatus(userId) : null;
    const reliability = await calculateReliabilityScore(userId);

    // Truy vấn lịch sử kỷ luật
    const disciplineHistoryRes = await db.query(
      `SELECT id, type, reason, status, issued_at, revoked_at, revoked_reason, metadata
       FROM member_discipline_records
       WHERE user_id = $1::uuid
       ORDER BY issued_at DESC`,
      [userId]
    );

    const reputationEvents = [];

    // Từ attendances
    attendanceHistoryRes.rows.forEach(a => {
      const sessionTitle = a.title || 'Buổi tập CLB';
      const eventDate = a.checked_in_at || a.date_time || a.rsvp_date;

      if (a.status === 'NO_SHOW') {
        reputationEvents.push({
          id: `att_noshow_${a.rsvp_date}`,
          delta: -20,
          type: 'NO_SHOW',
          title: 'Vắng mặt không báo trước',
          sessionTitle,
          reason: 'Đặt chỗ nhưng không đến sân',
          date: eventDate
        });
      } else if (a.is_late_cancellation || (a.status === 'CANCELLED' && a.is_late_cancellation)) {
        reputationEvents.push({
          id: `att_late_${a.rsvp_date}`,
          delta: -10,
          type: 'LATE_CANCEL',
          title: 'Hủy lịch tập sát giờ',
          sessionTitle,
          reason: 'Hủy giữ chỗ quá hạn cho phép',
          date: eventDate
        });
      } else if (a.status === 'MISSING_CHECKOUT') {
        reputationEvents.push({
          id: `att_missout_${a.rsvp_date}`,
          delta: -5,
          type: 'MISSING_CHECKOUT',
          title: 'Quên check-out khi ra về',
          sessionTitle,
          reason: 'Không quét mã check-out kết thúc',
          date: eventDate
        });
      } else if (['CHECKED_OUT', 'CHECKED_IN', 'going'].includes(a.status)) {
        reputationEvents.push({
          id: `att_ok_${a.rsvp_date}`,
          delta: 2,
          type: 'ATTENDANCE_SUCCESS',
          title: 'Tham gia buổi tập đầy đủ',
          sessionTitle,
          reason: 'Có mặt tại sân và hoàn thành buổi tập',
          date: eventDate
        });
      }
    });

    // Từ discipline
    disciplineHistoryRes.rows.forEach(d => {
      const isGuestNoShow = d.metadata && (d.metadata.reason_type === 'GUEST_NO_SHOW' || d.metadata.penalty_reputation === -50);
      const isGuestPermanentRed = d.metadata && (d.metadata.reason_type === 'GUEST_NO_SHOW' || d.metadata.penalty_reputation === 'RESET_ZERO' || d.metadata.permanent_ban);

      if (d.type === 'YELLOW') {
        reputationEvents.push({
          id: `disc_${d.id}`,
          delta: isGuestNoShow ? -50 : -15,
          type: 'YELLOW_CARD',
          title: isGuestNoShow ? 'Thẻ vàng kỷ luật (Khách vãng lai)' : 'Thẻ vàng kỷ luật',
          sessionTitle: null,
          reason: d.reason || 'Vi phạm nội quy sân bãi',
          date: d.issued_at
        });
      } else if (d.type === 'RED') {
        reputationEvents.push({
          id: `disc_${d.id}`,
          delta: isGuestPermanentRed ? -100 : -40,
          type: 'RED_CARD',
          title: isGuestPermanentRed ? 'Thẻ đỏ & Khóa tài khoản vĩnh viễn (Khách vãng lai)' : 'Thẻ đỏ kỷ luật',
          sessionTitle: null,
          reason: d.reason || 'Vi phạm kỷ luật nghiêm trọng',
          date: d.issued_at
        });
      }

      if (d.status === 'REVOKED' && d.revoked_at) {
        reputationEvents.push({
          id: `disc_rev_${d.id}`,
          delta: isGuestNoShow ? 50 : (d.type === 'YELLOW' ? 15 : 40),
          type: 'REVOKED_CARD',
          title: isGuestNoShow ? 'Gỡ bỏ Thẻ vàng (Hoàn thành 5 buổi tập)' : `Gỡ bỏ thẻ phạt ${d.type}`,
          sessionTitle: null,
          reason: d.revoked_reason || 'Ban Quản Trị đã xóa bỏ án kỷ luật',
          date: d.revoked_at
        });
      }
    });

    // Sắp xếp sự kiện mới nhất lên trước
    reputationEvents.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

    // 6. Fetch comprehensive competitive stats & achievements from playerStatsService
    const stats = await getPlayerProfileStats(userId);

    res.setHeader('Cache-Control', 'no-store, private');
    res.json({
      player: sanitizeUserResponse({
        ...player,
        ...(stats?.player || {})
      }),
      singles: stats?.singles || null,
      doubles: stats?.doubles || null,
      overall: stats?.overall || null,
      progression: stats?.progression || null,
      achievements: stats?.achievements || [],
      streak: stats?.streak || null,
      title: stats?.title || null,
      meta: stats?.meta || null,
      matches: formattedMatches,
      matchStats: lifetimeMatchStats,
      upcomingSession,
      attendanceHistory,
      guest_penalty: guestPenalty,
      inactivity_warning: (player?.role === 'member' || req.user?.role === 'member') ? await getUnacknowledgedInactivityWarning(userId) : null,
      reputation: {
        score: reliability.score,
        label: reliability.label,
        level: reliability.level,
        color: reliability.color,
        breakdown: reliability.breakdown,
        history: reputationEvents
      }
    });
  } catch (error) {
    console.error('Error fetching player profile:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// POST /api/profile/acknowledge-inactivity-warning - Xác nhận đã đọc cảnh báo kỷ luật chuyên cần tháng (chỉ hiện 1 lần)
router.post('/acknowledge-inactivity-warning', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const { recordId } = req.body;
    if (!recordId) {
      return res.status(400).json({ error: 'Thiếu recordId.' });
    }
    const result = await acknowledgeInactivityWarning(userId, recordId);
    res.json(result);
  } catch (error) {
    console.error('Error acknowledging inactivity warning:', error);
    res.status(500).json({ error: error.message || 'Lỗi khi xác nhận cảnh báo.' });
  }
});

// POST /api/profile/rsvp - Điểm danh / RSVP buổi tập (Chuyển tiếp sang Reservation Service)
router.post('/rsvp', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const { session_id, status } = req.body;

    if (!session_id || !status) {
      return res.status(400).json({ error: 'Vui lòng cung cấp session_id và status.' });
    }

    const { reserveSession, cancelReservation } = require('../services/sessionReservationService');

    if (status === 'going') {
      const result = await reserveSession(session_id, userId);
      return res.json({ success: true, attendance: result.reservation, message: result.message });
    } else if (status === 'absent') {
      const result = await cancelReservation(session_id, userId, 'Thành viên báo vắng / Hủy RSVP');
      return res.json({ success: true, message: result.message });
    } else {
      return res.status(400).json({ error: 'Status không hợp lệ (chỉ chấp nhận going hoặc absent).' });
    }
  } catch (error) {
    if (error.code === 'SESSION_FULL') {
      return res.status(409).json({ error: error.message, isFull: true });
    }
    if (error.code === 'LATE_CANCELLATION_DEADLINE_PASSED') {
      return res.status(403).json({ error: error.message, deadlinePassed: true });
    }
    console.error('Error handling RSVP:', error);
    res.status(400).json({ error: error.message || 'Lỗi xử lý đặt chỗ.' });
  }
});

// PATCH /api/profile/update - Cập nhật từng phần (Partial Update) thông tin hồ sơ
// Chỉ cập nhật đúng các trường được gửi lên, tuyệt đối không ghi đè trường không truyền và không trả password_hash
router.patch('/update', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const body = req.body || {};

    const setClauses = [];
    const params = [];
    let paramIdx = 1;

    if (Object.prototype.hasOwnProperty.call(body, 'full_name')) {
      const cleanFullName = typeof body.full_name === 'string' ? body.full_name.trim() : '';
      if (!cleanFullName || cleanFullName.length < 2 || cleanFullName.length > 80) {
        return res.status(400).json({ error: 'Họ và tên phải có độ dài từ 2 đến 80 ký tự.' });
      }
      setClauses.push(`full_name = $${paramIdx++}`);
      params.push(cleanFullName);
    }

    if (Object.prototype.hasOwnProperty.call(body, 'nickname')) {
      const cleanNickname =
        typeof body.nickname === 'string' && body.nickname.trim() ? body.nickname.trim() : null;
      if (cleanNickname && cleanNickname.length > 40) {
        return res.status(400).json({ error: 'Biệt danh (Nickname) tối đa 40 ký tự.' });
      }
      setClauses.push(`nickname = $${paramIdx++}`);
      params.push(cleanNickname);
    }

    if (Object.prototype.hasOwnProperty.call(body, 'academic_info')) {
      const cleanAcademic =
        typeof body.academic_info === 'string' && body.academic_info.trim()
          ? body.academic_info.trim()
          : null;
      if (cleanAcademic && cleanAcademic.length > 120) {
        return res.status(400).json({ error: 'Thông tin Khoa/Trường tối đa 120 ký tự.' });
      }
      setClauses.push(`academic_info = $${paramIdx++}`);
      params.push(cleanAcademic);
    }

    if (Object.prototype.hasOwnProperty.call(body, 'soft_skills')) {
      if (!Array.isArray(body.soft_skills)) {
        return res.status(400).json({ error: 'Danh sách kỹ năng (soft_skills) phải là mảng.' });
      }
      const safeSkills = body.soft_skills
        .filter((s) => typeof s === 'string' && s.trim().length > 0)
        .slice(0, 15)
        .map((s) => s.trim().slice(0, 50));
      setClauses.push(`soft_skills = $${paramIdx++}`);
      params.push(JSON.stringify(safeSkills));
    }

    if (setClauses.length === 0) {
      return res.status(400).json({ error: 'Không có trường hợp lệ nào được gửi lên để cập nhật.' });
    }

    params.push(userId);
    const result = await db.query(
      `UPDATE users
       SET ${setClauses.join(', ')}
       WHERE id = $${paramIdx}
       RETURNING id, full_name, nickname, phone_zalo, email, academic_info, badminton_level,
                 soft_skills, role, avatar_url, gender, status, hand_preference, play_style,
                 selected_avatar_frame, selected_title,
                 elo_singles, matches_singles, win_rate_singles,
                 elo_doubles, matches_doubles, win_rate_doubles,
                 level, xp, smash_coins, is_profile_completed, created_at`,
      params
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Không tìm thấy tài khoản.' });
    }

    res.setHeader('Cache-Control', 'no-store, private');
    res.json({ success: true, player: sanitizeUserResponse(result.rows[0]) });
  } catch (error) {
    console.error('Error updating profile:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// POST /api/profile/upload-avatar - Tải lên avatar cá nhân lên Cloudinary
router.post('/upload-avatar', authenticateToken, uploadAvatar.single('avatar'), async (req, res) => {
  try {
    const userId = req.user.id;

    if (req.user.role === 'guest') {
      return res.status(403).json({
        error: 'Tài khoản vãng lai chưa hỗ trợ tải ảnh từ thiết bị. Hãy chọn avatar từ bộ có sẵn hoặc nâng cấp lên thành viên chính thức.',
        code: 'GUEST_UPLOAD_RESTRICTED'
      });
    }

    if (!req.file) {
      return res.status(400).json({ error: 'Không tìm thấy file ảnh tải lên.' });
    }

    const newAvatarUrl = req.file.path;

    // Lấy thông tin avatar cũ để xóa dọn dẹp dung lượng Cloudinary
    const oldAvatarRes = await db.query('SELECT avatar_url FROM users WHERE id = $1', [userId]);
    const oldAvatarUrl = oldAvatarRes.rows[0]?.avatar_url;

    if (oldAvatarUrl && oldAvatarUrl.includes('res.cloudinary.com')) {
      const publicId = getPublicIdFromUrl(oldAvatarUrl);
      if (publicId) {
        console.log(`Deleting old avatar from Cloudinary: ${publicId}`);
        await cloudinary.uploader.destroy(publicId).catch(err => {
          console.error('Error deleting old avatar:', err);
        });
      }
    }

    // Cập nhật URL ảnh mới vào DB
    const result = await db.query(
      'UPDATE users SET avatar_url = $1 WHERE id = $2 RETURNING id, avatar_url',
      [newAvatarUrl, userId]
    );

    res.json({ success: true, avatar_url: result.rows[0].avatar_url });
  } catch (error) {
    console.error('Error uploading avatar:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// PUT /api/profile/change-password - Đổi mật khẩu thành viên
router.put('/change-password', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const { old_password, new_password } = req.body;

    if (!old_password || !new_password) {
      return res.status(400).json({ error: 'Vui lòng điền đầy đủ mật khẩu cũ và mật khẩu mới.' });
    }

    if (new_password.length < 6 || new_password.length > 128 || String(old_password).length > 128) {
      return res.status(400).json({ error: 'Mật khẩu phải có độ dài từ 6 đến 128 ký tự.' });
    }

    // Lấy password_hash hiện tại
    const userRes = await db.query('SELECT password_hash FROM users WHERE id = $1', [userId]);
    const user = userRes.rows[0];

    if (!user || !user.password_hash) {
      return res.status(400).json({ error: 'Không tìm thấy tài khoản để cập nhật mật khẩu.' });
    }

    // Xác thực mật khẩu cũ
    const isValid = await bcrypt.compare(old_password, user.password_hash);
    if (!isValid) {
      return res.status(400).json({ error: 'Mật khẩu cũ không chính xác.' });
    }

    // Mã hóa mật khẩu mới
    const saltRounds = 10;
    const newHash = await bcrypt.hash(new_password, saltRounds);

    // Cập nhật DB
    await db.query(
      'UPDATE users SET password_hash = $1 WHERE id = $2',
      [newHash, userId]
    );
    invalidateAuthUserCache(userId);

    res.json({ success: true, message: 'Đổi mật khẩu thành công.' });
  } catch (error) {
    console.error('Error changing password:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

module.exports = router;
