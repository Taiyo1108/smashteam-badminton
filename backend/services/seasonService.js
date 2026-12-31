const db = require('../db');
const { getRankName, getRankLabel } = require('../utils/elo');
const { recordCoinTransaction } = require('../utils/coinLedger');

const MIN_ATTENDANCE_FOR_REWARD = 5;
const MIN_MATCHES_FOR_REWARD = 25;
const MIN_MATCHES_FOR_OFFICIAL_RANK = 3;
const VALID_ATTENDANCE_STATUSES = ['CHECKED_IN', 'CHECKED_OUT', 'MISSING_CHECKOUT'];

const RANK_ORDER = {
  Bronze: 1,
  Silver: 2,
  Gold: 3,
  Platinum: 4,
  Diamond: 5,
  Challenger: 6
};

const VALID_RANKS = ['Challenger', 'Diamond', 'Platinum', 'Gold', 'Silver', 'Bronze'];

/**
 * Quy tắc Reset ELO mùa giải chính xác tuyệt đối theo đặc tả:
 * - Dưới 950: giữ nguyên
 * - 950 - 1199: 950
 * - 1200 - 1599: 1050
 * - Từ 1600 trở lên: 1150
 */
function calculateSeasonResetElo(currentElo) {
  const elo = Number(currentElo);
  if (Number.isNaN(elo)) return 950;
  if (elo < 950) return elo;
  if (elo < 1200) return 950;
  if (elo < 1600) return 1050;
  return 1150;
}

/**
 * Xác định nội dung (Đơn hoặc Đôi) có hạng (Rank/ELO) cao hơn để xét thưởng mùa giải.
 * - Nếu VĐV thi đấu cả 2 nội dung (>= 1 trận mỗi nội dung): chọn nội dung có Rank cao hơn (cùng Rank thì chọn ELO cao hơn; bằng nhau ưu tiên Đôi).
 * - Nếu chỉ thi đấu 1 trong 2 nội dung: chọn nội dung đó (tránh khai thác ELO mặc định 1000 khi chưa đánh trận nào).
 * - Nếu chưa đánh trận nào ở cả 2 nội dung: chọn nội dung có ELO cao hơn (mặc định Đôi).
 */
function selectHigherRankReward({ doublesElo, doublesMatches, singlesElo, singlesMatches }) {
  const dElo = Number(doublesElo) || 950;
  const sElo = Number(singlesElo) || 950;
  const dMatches = Number(doublesMatches) || 0;
  const sMatches = Number(singlesMatches) || 0;

  const dRank = getRankName(dElo);
  const sRank = getRankName(sElo);

  if (dMatches > 0 && sMatches === 0) {
    return { rewardMode: 'doubles', rewardRank: dRank, rewardElo: dElo };
  }
  if (sMatches > 0 && dMatches === 0) {
    return { rewardMode: 'singles', rewardRank: sRank, rewardElo: sElo };
  }

  const dOrder = RANK_ORDER[dRank] || 1;
  const sOrder = RANK_ORDER[sRank] || 1;

  if (sOrder > dOrder || (sOrder === dOrder && sElo > dElo)) {
    return { rewardMode: 'singles', rewardRank: sRank, rewardElo: sElo };
  }
  return { rewardMode: 'doubles', rewardRank: dRank, rewardElo: dElo };
}

/**
 * Đề xuất ngày kết thúc sau 3 tháng lịch (múi giờ Asia/Ho_Chi_Minh)
 */
function suggestEndDatePlus3Months(startDateStr) {
  const d = new Date(startDateStr);
  if (Number.isNaN(d.getTime())) return null;
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth();
  const day = d.getUTCDate();
  const target = new Date(Date.UTC(year, month + 3, day));
  // Xử lý tràn cuối tháng (vd 30/11 + 3 tháng -> 28/02)
  if (target.getUTCMonth() !== (month + 3) % 12) {
    target.setUTCDate(0);
  }
  return target.toISOString().slice(0, 10);
}

/**
 * Lấy ISO week string (YYYY-Www) theo múi giờ Việt Nam (UTC+7)
 */
function getVietnamIsoWeek(dateInput) {
  const raw = new Date(dateInput);
  if (Number.isNaN(raw.getTime())) return null;
  const vn = new Date(raw.getTime() + 7 * 3600000);
  const d = new Date(Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth(), vn.getUTCDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

/**
 * Ghi nhật ký kiểm toán quản trị mùa giải
 */
async function logSeasonAudit(client, { seasonId, adminId, action, beforeState = null, afterState = null, details = '' }) {
  const executor = client || db;
  await executor.query(
    `INSERT INTO season_audit_logs (season_id, admin_id, action, before_state, after_state, details, created_at)
     VALUES ($1, $2::uuid, $3, $4, $5, $6, CURRENT_TIMESTAMP)`,
    [
      seasonId || null,
      adminId || null,
      action,
      beforeState ? JSON.stringify(beforeState) : null,
      afterState ? JSON.stringify(afterState) : null,
      details || ''
    ]
  );
}

/**
 * Chuẩn hóa giá trị DATE từ node-pg (có thể là Date object hoặc string YYYY-MM-DD) sang 'YYYY-MM-DD'
 */
function toIsoDateOnly(val) {
  if (!val) return null;
  if (val instanceof Date) {
    if (Number.isNaN(val.getTime())) return null;
    const yyyy = val.getFullYear();
    const mm = String(val.getMonth() + 1).padStart(2, '0');
    const dd = String(val.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }
  const s = String(val).trim();
  const match = s.match(/^(\d{4}-\d{2}-\d{2})/);
  if (match) return match[1];
  const parsed = new Date(s);
  if (Number.isNaN(parsed.getTime())) return null;
  return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}`;
}

/**
 * Tính khoảng thời gian hợp lệ (startTs, endTs) của mùa giải theo giờ Việt Nam UTC+7
 */
function getSeasonTimeBounds(season) {
  const startIso = toIsoDateOnly(season.start_date) || '2026-01-01';
  const startDate = new Date(`${startIso}T00:00:00+07:00`);
  let endDate;
  if (season.closed_at) {
    endDate = new Date(season.closed_at);
  } else if (season.end_date) {
    const endIso = toIsoDateOnly(season.end_date);
    endDate = endIso ? new Date(`${endIso}T23:59:59+07:00`) : new Date();
  } else {
    endDate = new Date();
  }
  return { startTs: startDate, endTs: endDate };
}

/**
 * Xác định danh hiệu cá nhân đại diện mùa giải (Season Identity - dựa trên dữ liệu thực tế)
 */
function computeSeasonIdentity({
  totalMatches,
  totalWins,
  overallWinRate,
  validAttendance,
  activeWeeks,
  longestWinStreak,
  primaryEloChange,
  topTeammatesCount,
  topTeammateMatches
}) {
  if (totalMatches === 0) {
    return {
      code: 'FIRST_STEP',
      title: 'NEW CHALLENGER',
      subtitle: 'Hành Trình Mới Bắt Đầu',
      description: 'Bạn đã chính thức gia nhập đại gia đình Smash Team. Sân đấu mùa mới đang chờ những pha cầu đầu tiên của bạn!',
      stat_label: 'Trạng thái',
      stat_value: validAttendance > 0 ? `${validAttendance} buổi tham gia` : 'Sẵn sàng ra sân',
      accent: 'silver'
    };
  }

  if (primaryEloChange >= 100) {
    return {
      code: 'THE_RISING_STAR',
      title: 'THE RISING STAR',
      subtitle: 'Ngôi Sao Đang Lên',
      description: 'Bước nhảy vọt ấn tượng trên bảng xếp hạng với phong độ bứt phá xuyên suốt mùa giải.',
      stat_label: 'Tăng trưởng ELO',
      stat_value: `+${primaryEloChange} ELO`,
      accent: 'gold'
    };
  }

  if (longestWinStreak >= 5 || (totalMatches >= 15 && overallWinRate >= 62)) {
    return {
      code: 'THE_CLUTCH_PLAYER',
      title: 'THE CLUTCH PLAYER',
      subtitle: 'Bản Lĩnh Quyết Đoán',
      description: 'Tạo dấu ấn mạnh mẽ với những trận thắng thuyết phục và chuỗi phong độ ấn tượng.',
      stat_label: longestWinStreak >= 5 ? 'Chuỗi thắng dài nhất' : 'Tỷ lệ thắng',
      stat_value: longestWinStreak >= 5 ? `${longestWinStreak} trận liên tiếp` : `${overallWinRate}%`,
      accent: 'red'
    };
  }

  if (totalMatches >= 30) {
    return {
      code: 'THE_GRINDER',
      title: 'THE GRINDER',
      subtitle: 'Chiến Binh Cày Cuốc',
      description: 'Không ngừng ra sân và tích lũy kinh nghiệm qua từng séc đấu căng thẳng của CLB.',
      stat_label: 'Tổng trận thi đấu',
      stat_value: `${totalMatches} trận`,
      accent: 'red'
    };
  }

  if (validAttendance >= 8 || activeWeeks >= 6) {
    return {
      code: 'THE_CONSISTENT_ONE',
      title: 'THE CONSISTENT ONE',
      subtitle: 'Người Bền Bỉ',
      description: 'Luôn đều đặn có mặt trên sân mỗi tuần và giữ lửa phong trào cùng Smash Team.',
      stat_label: 'Số buổi tham gia',
      stat_value: `${validAttendance} buổi (${activeWeeks} tuần)`,
      accent: 'gold'
    };
  }

  if (topTeammatesCount >= 3 && topTeammateMatches >= 5) {
    return {
      code: 'THE_SOCIAL_PLAYER',
      title: 'THE SOCIAL PLAYER',
      subtitle: 'Người Gắn Kết Cộng Đồng',
      description: 'Kết nối ăn ý cùng nhiều đồng đội trên sân và mang lại năng lượng tích cực cho CLB.',
      stat_label: 'Đồng đội nổi bật',
      stat_value: `${topTeammateMatches} trận đánh cặp`,
      accent: 'gold'
    };
  }

  return {
    code: 'THE_CONSISTENT_ONE',
    title: 'SMASH COMPETITOR',
    subtitle: 'Tay Vợt Bản Lĩnh',
    description: 'Mỗi trận đấu đều là một dấu ấn đáng nhớ trong hành trình đồng hành cùng Smash Team.',
    stat_label: 'Thành tích mùa giải',
    stat_value: `${totalWins} thắng / ${totalMatches} trận`,
    accent: 'red'
  };
}

/**
 * Xác định khoảnh khắc nổi bật nhất (Chapter 05 - Your Signature Moment)
 */
function computeSignatureMoment({
  longestWinStreak,
  totalWins,
  totalMatches,
  overallWinRate,
  primaryEloChange,
  validAttendance,
  missionsCompleted
}) {
  if (longestWinStreak >= 3) {
    return {
      type: 'WIN_STREAK',
      badge: longestWinStreak >= 7 ? 'THE UNSTOPPABLE' : 'WIN STREAK MASTER',
      value: `${longestWinStreak} TRẬN THẮNG`,
      numericValue: longestWinStreak,
      subtitle: 'Chuỗi thắng liên tiếp dài nhất của bạn trong mùa giải này.'
    };
  }
  if (primaryEloChange >= 30) {
    return {
      type: 'ELO_CLIMB',
      badge: 'ELO BREAKTHROUGH',
      value: `+${primaryEloChange} ELO`,
      numericValue: primaryEloChange,
      subtitle: 'Mức thăng tiến ELO ấn tượng bạn đã chinh phục trong mùa.'
    };
  }
  if (totalWins >= 5) {
    return {
      type: 'VICTORIES',
      badge: 'THE CLUTCH PLAYER',
      value: `${totalWins} CHIẾN THẮNG`,
      numericValue: totalWins,
      subtitle: `Tỷ lệ thắng đạt ${overallWinRate}% sau ${totalMatches} trận thi đấu chính thức.`
    };
  }
  if (missionsCompleted >= 1) {
    return {
      type: 'MISSIONS',
      badge: 'SEASON ACHIEVER',
      value: `${missionsCompleted} NHIỆM VỤ`,
      numericValue: missionsCompleted,
      subtitle: 'Những cột mốc nhiệm vụ bạn đã chinh phục cùng CLB.'
    };
  }
  return {
    type: 'ACTIVITY',
    badge: 'CLUB PRESENCE',
    value: validAttendance > 0 ? `${validAttendance} BUỔI SÂN` : `${totalMatches} TRẬN ĐẤU`,
    numericValue: validAttendance > 0 ? validAttendance : totalMatches,
    subtitle: 'Dấu ấn tham gia hoạt động cùng đại gia đình Smash Team.'
  };
}

// ============================================================================
// 1. QUẢN LÝ SEASON (CRUD & LIFECYCLE)
// ============================================================================

async function listSeasons({ onlyVisible = false } = {}) {
  const whereClause = onlyVisible ? 'WHERE COALESCE(s.is_visible, TRUE) = TRUE' : '';
  const res = await db.query(
    `SELECT s.*,
            COALESCE(s.is_visible, TRUE) AS is_visible,
            COALESCE(s.is_default_display, FALSE) AS is_default_display,
            u.full_name AS created_by_name,
            (SELECT COUNT(*)::int FROM season_statistics ss WHERE ss.season_id = s.id) AS recap_count,
            (SELECT COUNT(*)::int FROM season_statistics ss WHERE ss.season_id = s.id AND ss.reward_eligible = true) AS reward_eligible_count,
            (SELECT COUNT(*)::int FROM season_rewards sr WHERE sr.season_id = s.id AND sr.is_active = true) AS rewards_count
     FROM seasons s
     LEFT JOIN users u ON s.created_by = u.id
     ${whereClause}
     ORDER BY COALESCE(s.is_default_display, FALSE) DESC,
              CASE s.status WHEN 'ACTIVE' THEN 1 WHEN 'CLOSING' THEN 2 WHEN 'SCHEDULED' THEN 3 WHEN 'DRAFT' THEN 4 ELSE 5 END,
              s.id DESC`
  );
  return res.rows;
}

async function getSeasonById(seasonId) {
  const res = await db.query(
    `SELECT s.*, u.full_name AS created_by_name
     FROM seasons s
     LEFT JOIN users u ON s.created_by = u.id
     WHERE s.id = $1`,
    [seasonId]
  );
  return res.rows[0] || null;
}

async function getCurrentSeasonOverview() {
  const activeRes = await db.query(
    `SELECT *, COALESCE(is_visible, TRUE) AS is_visible, COALESCE(is_default_display, FALSE) AS is_default_display
     FROM seasons
     WHERE COALESCE(is_visible, TRUE) = TRUE
       AND (COALESCE(is_default_display, FALSE) = TRUE OR status IN ('ACTIVE', 'CLOSING') OR is_active = true)
     ORDER BY COALESCE(is_default_display, FALSE) DESC,
              CASE status WHEN 'ACTIVE' THEN 1 WHEN 'CLOSING' THEN 2 ELSE 3 END,
              id DESC
     LIMIT 1`
  );
  const latestPublishedRecapRes = await db.query(
    `SELECT id, name, start_date, end_date, status, recap_published_at, closed_at,
            COALESCE(is_visible, TRUE) AS is_visible, COALESCE(is_default_display, FALSE) AS is_default_display
     FROM seasons
     WHERE COALESCE(is_visible, TRUE) = TRUE AND recap_published_at IS NOT NULL
     ORDER BY id DESC
     LIMIT 1`
  );
  const allSeasonsRes = await db.query(
    `SELECT id, name, description, start_date, end_date, status, is_active,
            COALESCE(is_visible, TRUE) AS is_visible,
            COALESCE(is_default_display, FALSE) AS is_default_display,
            activated_at, closed_at, reset_executed_at, recap_published_at
     FROM seasons
     WHERE COALESCE(is_visible, TRUE) = TRUE
     ORDER BY COALESCE(is_default_display, FALSE) DESC, id DESC`
  );

  return {
    activeSeason: activeRes.rows[0] || null,
    latestPublishedRecapSeason: latestPublishedRecapRes.rows[0] || null,
    seasons: allSeasonsRes.rows
  };
}

async function createSeason({ name, description = '', start_date, end_date, status = 'DRAFT', adminId }) {
  if (!name || !String(name).trim()) {
    throw new Error('Tên mùa giải không được để trống.');
  }
  if (!start_date) {
    throw new Error('Vui lòng chọn ngày bắt đầu mùa giải.');
  }
  const allowedInitialStatus = ['DRAFT', 'SCHEDULED'].includes(status) ? status : 'DRAFT';
  const finalEndDate = end_date || suggestEndDatePlus3Months(start_date);

  if (finalEndDate && new Date(finalEndDate) <= new Date(start_date)) {
    throw new Error('Ngày kết thúc phải sau ngày bắt đầu.');
  }

  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const insertRes = await client.query(
      `INSERT INTO seasons (name, description, start_date, end_date, status, is_active, created_by, created_at, updated_at)
       VALUES ($1, $2, $3::date, $4::date, $5, FALSE, $6::uuid, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
       RETURNING *`,
      [String(name).trim(), description || '', start_date, finalEndDate, allowedInitialStatus, adminId || null]
    );
    const created = insertRes.rows[0];
    await logSeasonAudit(client, {
      seasonId: created.id,
      adminId,
      action: 'CREATE_SEASON',
      afterState: created,
      details: `Tạo mùa giải mới "${created.name}" (${start_date} -> ${finalEndDate || 'Chưa chốt'})`
    });
    await client.query('COMMIT');
    return created;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function updateSeason(seasonId, { name, description, start_date, end_date, status, adminOverride = false }, adminId) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const curRes = await client.query(`SELECT * FROM seasons WHERE id = $1 FOR UPDATE`, [seasonId]);
    if (curRes.rows.length === 0) throw new Error('Không tìm thấy mùa giải.');
    const cur = curRes.rows[0];

    if (cur.status === 'CLOSED' && !adminOverride) {
      throw new Error('Không thể chỉnh sửa thông tin mùa giải đã đóng nếu không có xác nhận ghi đè quản trị.');
    }

    const nextName = name !== undefined ? String(name).trim() : cur.name;
    const nextDesc = description !== undefined ? description : cur.description;
    const nextStart = start_date !== undefined ? start_date : cur.start_date;
    const nextEnd = end_date !== undefined ? end_date : cur.end_date;

    let nextStatus = cur.status;
    if (status && ['DRAFT', 'SCHEDULED'].includes(status) && ['DRAFT', 'SCHEDULED'].includes(cur.status)) {
      nextStatus = status;
    }

    if (nextStart && nextEnd && new Date(nextEnd) <= new Date(nextStart)) {
      throw new Error('Ngày kết thúc phải sau ngày bắt đầu.');
    }

    const updRes = await client.query(
      `UPDATE seasons
       SET name = $1, description = $2, start_date = $3::date, end_date = $4::date, status = $5, updated_at = CURRENT_TIMESTAMP
       WHERE id = $6
       RETURNING *`,
      [nextName, nextDesc, nextStart, nextEnd, nextStatus, seasonId]
    );

    await logSeasonAudit(client, {
      seasonId,
      adminId,
      action: 'UPDATE_SEASON',
      beforeState: cur,
      afterState: updRes.rows[0],
      details: `Cập nhật cấu hình mùa giải "${nextName}"`
    });

    await client.query('COMMIT');
    return updRes.rows[0];
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function toggleSeasonVisibility(seasonId, isVisible, adminId) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const curRes = await client.query(`SELECT * FROM seasons WHERE id = $1 FOR UPDATE`, [seasonId]);
    if (curRes.rows.length === 0) throw new Error('Không tìm thấy mùa giải.');
    const cur = curRes.rows[0];
    const nextVisible = Boolean(isVisible);

    const updRes = await client.query(
      `UPDATE seasons
       SET is_visible = $1, updated_at = CURRENT_TIMESTAMP
       WHERE id = $2
       RETURNING *`,
      [nextVisible, seasonId]
    );

    await logSeasonAudit(client, {
      seasonId,
      adminId,
      action: nextVisible ? 'SHOW_SEASON' : 'HIDE_SEASON',
      beforeState: { is_visible: cur.is_visible },
      afterState: { is_visible: nextVisible },
      details: nextVisible
        ? `Hiện mùa giải "${cur.name}" trên trang công khai`
        : `Ẩn mùa giải "${cur.name}" khỏi trang công khai`
    });

    await client.query('COMMIT');
    return updRes.rows[0];
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function setDefaultDisplaySeason(seasonId, adminId) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const curRes = await client.query(`SELECT * FROM seasons WHERE id = $1 FOR UPDATE`, [seasonId]);
    if (curRes.rows.length === 0) throw new Error('Không tìm thấy mùa giải.');
    const cur = curRes.rows[0];

    // Gỡ cờ mặc định trên các mùa khác và bật mặc định + hiển thị cho mùa được chọn
    await client.query(`UPDATE seasons SET is_default_display = FALSE WHERE id != $1`, [seasonId]);
    const updRes = await client.query(
      `UPDATE seasons
       SET is_default_display = TRUE, is_visible = TRUE, updated_at = CURRENT_TIMESTAMP
       WHERE id = $1
       RETURNING *`,
      [seasonId]
    );

    await logSeasonAudit(client, {
      seasonId,
      adminId,
      action: 'SET_DEFAULT_SEASON',
      beforeState: { is_default_display: cur.is_default_display, is_visible: cur.is_visible },
      afterState: { is_default_display: true, is_visible: true },
      details: `Đặt "${cur.name}" làm mùa giải hiển thị mặc định ở trang chính`
    });

    await client.query('COMMIT');
    return updRes.rows[0];
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Kích hoạt mùa giải mới (DRAFT / SCHEDULED -> ACTIVE).
 * Bắt buộc không có mùa nào khác đang ACTIVE hoặc CLOSING.
 * Tự động chụp snapshot ELO đầu mùa cho toàn bộ tài khoản hoạt động.
 */
async function activateSeason(seasonId, adminId) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('season_lifecycle_lock'));`);

    const targetRes = await client.query(`SELECT * FROM seasons WHERE id = $1 FOR UPDATE`, [seasonId]);
    if (targetRes.rows.length === 0) throw new Error('Không tìm thấy mùa giải.');
    const target = targetRes.rows[0];

    if (!['DRAFT', 'SCHEDULED'].includes(target.status)) {
      throw new Error(`Không thể kích hoạt mùa giải ở trạng thái ${target.status}.`);
    }

    // Kiểm tra mùa cũ phải đã hoàn tất đóng mùa & reset
    const blockingRes = await client.query(
      `SELECT id, name, status, reset_executed_at FROM seasons
       WHERE id <> $1 AND (status IN ('ACTIVE', 'CLOSING') OR is_active = true)`,
      [seasonId]
    );
    if (blockingRes.rows.length > 0) {
      const b = blockingRes.rows[0];
      throw new Error(`Không thể kích hoạt mùa mới vì "${b.name}" vẫn đang ở trạng thái ${b.status}. Vui lòng hoàn tất quy trình đóng mùa và reset ELO trước.`);
    }

    // Kiểm tra mùa gần nhất đã đóng (nếu có) đã hoàn tất reset chưa
    const unresetRes = await client.query(
      `SELECT id, name FROM seasons WHERE id <> $1 AND status = 'CLOSING' LIMIT 1`,
      [seasonId]
    );
    if (unresetRes.rows.length > 0) {
      throw new Error(`Mùa "${unresetRes.rows[0].name}" đang trong quá trình đóng mùa, chưa hoàn tất.`);
    }

    const updatedRes = await client.query(
      `UPDATE seasons
       SET status = 'ACTIVE', is_active = TRUE, activated_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       WHERE id = $1
       RETURNING *`,
      [seasonId]
    );

    // Chụp snapshot ELO đầu mùa (start_elo) cho toàn bộ active users (member, admin, guest)
    const usersRes = await client.query(
      `SELECT id, role,
              COALESCE(elo_doubles, CASE WHEN role = 'guest' THEN 950 ELSE 1000 END) AS elo_doubles,
              COALESCE(elo_singles, CASE WHEN role = 'guest' THEN 950 ELSE 1000 END) AS elo_singles
       FROM users
       WHERE status = 'active'
         AND role IN ('member', 'admin', 'guest')
         AND full_name != 'Super Admin'
         AND (phone_zalo IS NULL OR phone_zalo != '0999999999')`
    );

    for (const u of usersRes.rows) {
      for (const mode of ['doubles', 'singles']) {
        const startElo = Number(mode === 'doubles' ? u.elo_doubles : u.elo_singles);
        const startRank = getRankName(startElo);
        await client.query(
          `INSERT INTO season_elo_snapshots (season_id, user_id, mode, start_elo, start_rank, created_at, updated_at)
           VALUES ($1, $2::uuid, $3, $4, $5, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
           ON CONFLICT (season_id, user_id, mode) DO NOTHING`,
          [seasonId, u.id, mode, startElo, startRank]
        );
      }
    }

    await logSeasonAudit(client, {
      seasonId,
      adminId,
      action: 'ACTIVATE_SEASON',
      beforeState: { status: target.status },
      afterState: { status: 'ACTIVE', initialSnapshotsCount: usersRes.rows.length * 2 },
      details: `Kích hoạt mùa giải "${target.name}" và chụp ELO đầu mùa cho ${usersRes.rows.length} tài khoản.`
    });

    await client.query('COMMIT');
    return updatedRes.rows[0];
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Chuyển mùa giải sang trạng thái CLOSING để chốt dữ liệu & chạy Recap trước khi Reset ELO
 */
async function initiateCloseSeason(seasonId, adminId) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('season_lifecycle_lock'));`);

    const curRes = await client.query(`SELECT * FROM seasons WHERE id = $1 FOR UPDATE`, [seasonId]);
    if (curRes.rows.length === 0) throw new Error('Không tìm thấy mùa giải.');
    const cur = curRes.rows[0];

    if (cur.status === 'CLOSED') {
      throw new Error('Mùa giải này đã đóng vĩnh viễn.');
    }
    if (cur.status === 'CLOSING') {
      await client.query('COMMIT');
      return cur;
    }
    if (cur.status !== 'ACTIVE') {
      throw new Error(`Chỉ có thể bắt đầu đóng mùa đang ACTIVE (hiện tại: ${cur.status}).`);
    }

    const updRes = await client.query(
      `UPDATE seasons
       SET status = 'CLOSING', updated_at = CURRENT_TIMESTAMP
       WHERE id = $1
       RETURNING *`,
      [seasonId]
    );

    await logSeasonAudit(client, {
      seasonId,
      adminId,
      action: 'INITIATE_CLOSE_SEASON',
      beforeState: { status: cur.status },
      afterState: { status: 'CLOSING' },
      details: `Chuyển mùa "${cur.name}" sang trạng thái CLOSING để chốt dữ liệu và tạo Recap.`
    });

    await client.query('COMMIT');
    return updRes.rows[0];
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function togglePublishRecap(seasonId, adminId, publish = true) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('season_lifecycle_lock'));`);

    const curRes = await client.query(`SELECT * FROM seasons WHERE id = $1 FOR UPDATE`, [seasonId]);
    if (curRes.rows.length === 0) throw new Error('Không tìm thấy mùa giải.');
    const cur = curRes.rows[0];

    const statsCnt = await client.query(`SELECT COUNT(*)::int AS cnt FROM season_statistics WHERE season_id = $1`, [seasonId]);
    if (publish && statsCnt.rows[0].cnt === 0) {
      throw new Error('Chưa có dữ liệu Recap nào được tạo cho mùa giải này. Vui lòng chạy Tạo Season Recap trước.');
    }

    // Khi Admin công bố Recap: nếu mùa đang ACTIVE thì tự chuyển sang CLOSING, đồng thời khóa dữ liệu mùa giải
    const nextStatus = publish && cur.status === 'ACTIVE' ? 'CLOSING' : cur.status;
    const nextIsActive = nextStatus === 'ACTIVE';
    const nextLocked = publish ? true : false;

    const updRes = await client.query(
      `UPDATE seasons
       SET status = $1,
           is_active = $2::boolean,
           recap_published_at = $3,
           is_data_locked = $4::boolean,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $5
       RETURNING *`,
      [nextStatus, nextIsActive, publish ? new Date() : null, nextLocked, seasonId]
    );

    await client.query(
      `UPDATE season_elo_snapshots SET is_locked = $1, updated_at = CURRENT_TIMESTAMP WHERE season_id = $2`,
      [nextLocked, seasonId]
    );

    await logSeasonAudit(client, {
      seasonId,
      adminId,
      action: publish ? 'PUBLISH_RECAP' : 'UNPUBLISH_RECAP',
      beforeState: { status: cur.status, is_data_locked: cur.is_data_locked },
      afterState: { status: nextStatus, is_data_locked: nextLocked },
      details: publish
        ? 'Kết thúc thi đấu, khóa dữ liệu mùa giải, công bố Season Recap và mở nhận thưởng.'
        : 'Tạm ẩn công bố Season Recap & mở khóa dữ liệu.'
    });

    await client.query('COMMIT');
    return updRes.rows[0];
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Mở khóa dữ liệu hoặc Hoàn tác trạng thái mùa giải (đề phòng Admin bấm nhầm hoặc cần sửa kết quả trận đấu bị sai)
 * mode:
 *   - 'REOPEN_ACTIVE': Đưa mùa từ CLOSING (hoặc CLOSED chưa reset ELO) quay lại ACTIVE (Đang diễn ra), mở khóa toàn bộ
 *   - 'UNLOCK_DATA': Giữ mùa ở trạng thái kết thúc nhưng mở khóa dữ liệu (is_data_locked = false) & tạm ẩn Recap để sửa dữ liệu và tính lại Recap
 */
async function unlockOrReopenSeason(seasonId, adminId, { mode = 'UNLOCK_DATA' } = {}) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('season_lifecycle_lock'));`);

    const curRes = await client.query(`SELECT * FROM seasons WHERE id = $1 FOR UPDATE`, [seasonId]);
    if (curRes.rows.length === 0) throw new Error('Không tìm thấy mùa giải.');
    const cur = curRes.rows[0];

    if (mode === 'REOPEN_ACTIVE') {
      if (cur.reset_executed_at) {
        throw new Error('Mùa giải này đã thực thi Reset ELO sang mùa mới nên không thể quay lại Đang diễn ra. Bạn vẫn có thể bấm "Mở khóa chỉnh sửa dữ liệu" để tính lại thống kê Recap.');
      }
      const otherActive = await client.query(
        `SELECT id, name FROM seasons WHERE id <> $1 AND (status = 'ACTIVE' OR is_active = true) LIMIT 1`,
        [seasonId]
      );
      if (otherActive.rows.length > 0) {
        throw new Error(`Không thể mở lại trạng thái Đang diễn ra vì "${otherActive.rows[0].name}" đang hoạt động. Vui lòng chuyển mùa kia về Nháp hoặc Đóng trước.`);
      }

      const updRes = await client.query(
        `UPDATE seasons
         SET status = 'ACTIVE',
             is_active = TRUE,
             is_data_locked = FALSE,
             recap_published_at = NULL,
             closed_at = NULL,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [seasonId]
      );
      await client.query(
        `UPDATE season_elo_snapshots SET is_locked = FALSE, updated_at = CURRENT_TIMESTAMP WHERE season_id = $1`,
        [seasonId]
      );

      await logSeasonAudit(client, {
        seasonId,
        adminId,
        action: 'REOPEN_SEASON_ACTIVE',
        beforeState: { status: cur.status, is_data_locked: cur.is_data_locked },
        afterState: { status: 'ACTIVE', is_data_locked: false },
        details: `Hoàn tác mùa giải "${cur.name}" quay lại trạng thái Đang diễn ra (ACTIVE) và mở khóa dữ liệu.`
      });

      await client.query('COMMIT');
      return updRes.rows[0];
    }

    // mode === 'UNLOCK_DATA': Mở khóa dữ liệu để chỉnh sửa trận đấu / tính lại Recap
    const updRes = await client.query(
      `UPDATE seasons
       SET is_data_locked = FALSE,
           recap_published_at = NULL,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1
       RETURNING *`,
      [seasonId]
    );
    await client.query(
      `UPDATE season_elo_snapshots SET is_locked = FALSE, updated_at = CURRENT_TIMESTAMP WHERE season_id = $1`,
      [seasonId]
    );

    await logSeasonAudit(client, {
      seasonId,
      adminId,
      action: 'UNLOCK_SEASON_DATA',
      beforeState: { status: cur.status, is_data_locked: cur.is_data_locked },
      afterState: { status: cur.status, is_data_locked: false },
      details: `Mở khóa dữ liệu mùa giải "${cur.name}" để cho phép chỉnh sửa và tính lại Recap.`
    });

    await client.query('COMMIT');
    return updRes.rows[0];
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Hoàn tất Đóng mùa giải sang CLOSED mà KHÔNG cần Reset ELO (giúp Admin có thể đóng hẳn mùa cũ để Kích hoạt mùa mới ngay)
 */
async function finalizeCloseWithoutReset(seasonId, adminId) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('season_lifecycle_lock'));`);

    const curRes = await client.query(`SELECT * FROM seasons WHERE id = $1 FOR UPDATE`, [seasonId]);
    if (curRes.rows.length === 0) throw new Error('Không tìm thấy mùa giải.');
    const cur = curRes.rows[0];

    if (!['ACTIVE', 'CLOSING'].includes(cur.status)) {
      throw new Error(`Không thể đóng mùa giải ở trạng thái ${cur.status}.`);
    }

    const updRes = await client.query(
      `UPDATE seasons
       SET status = 'CLOSED',
           is_active = FALSE,
           is_data_locked = TRUE,
           closed_at = COALESCE(closed_at, CURRENT_TIMESTAMP),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1
       RETURNING *`,
      [seasonId]
    );
    await client.query(
      `UPDATE season_elo_snapshots SET is_locked = TRUE, updated_at = CURRENT_TIMESTAMP WHERE season_id = $1`,
      [seasonId]
    );

    await logSeasonAudit(client, {
      seasonId,
      adminId,
      action: 'CLOSE_SEASON_WITHOUT_RESET',
      beforeState: { status: cur.status },
      afterState: { status: 'CLOSED', is_data_locked: true },
      details: `Đóng hoàn tất mùa giải "${cur.name}" (CLOSED) giữ nguyên ELO hiện tại.`
    });

    await client.query('COMMIT');
    return updRes.rows[0];
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// ============================================================================
// 2. XỬ LÝ NỀN TẠO RECAP & SNAPSHOT (BACKGROUND BATCH PROCESSING)
// ============================================================================

/**
 * Truy vấn danh sách tài khoản đủ điều kiện tạo Recap:
 * completed_matches >= 1 OR account_activated_successfully = true
 * (Không hardcode 150, truy vấn trực tiếp từ DB)
 */
async function queryRecapEligibleUsers(season) {
  const { startTs, endTs } = getSeasonTimeBounds(season);
  const res = await db.query(
    `WITH season_match_users AS (
       SELECT player1_id AS uid FROM matches WHERE status = 'approved' AND created_at >= $1 AND created_at <= $2
       UNION
       SELECT player2_id AS uid FROM matches WHERE status = 'approved' AND created_at >= $1 AND created_at <= $2
       UNION
       SELECT player1_partner_id AS uid FROM matches WHERE status = 'approved' AND player1_partner_id IS NOT NULL AND created_at >= $1 AND created_at <= $2
       UNION
       SELECT player2_partner_id AS uid FROM matches WHERE status = 'approved' AND player2_partner_id IS NOT NULL AND created_at >= $1 AND created_at <= $2
     )
     SELECT u.id, u.full_name, u.nickname, u.avatar_url, u.role, u.badminton_level,
            COALESCE(u.elo_doubles, CASE WHEN u.role = 'guest' THEN 950 ELSE 1000 END) AS elo_doubles,
            COALESCE(u.elo_singles, CASE WHEN u.role = 'guest' THEN 950 ELSE 1000 END) AS elo_singles,
            COALESCE(u.smash_coins, 0) AS smash_coins,
            u.created_at
     FROM users u
     WHERE u.status = 'active'
       AND u.role IN ('member', 'admin', 'guest')
       AND u.full_name != 'Super Admin'
       AND (u.phone_zalo IS NULL OR u.phone_zalo != '0999999999')
       AND (
         u.id IN (SELECT uid FROM season_match_users)
         OR (u.role IN ('member', 'admin') AND (u.password_hash IS NOT NULL OR u.is_profile_completed = true))
         OR (u.role = 'guest' AND u.is_profile_completed = true AND (u.password_hash IS NOT NULL OR u.email IS NOT NULL) AND EXISTS (
           SELECT 1 FROM attendances a WHERE a.user_id = u.id AND a.status = ANY($3::varchar[])
         ))
       )
     ORDER BY u.full_name ASC`,
    [startTs, endTs, VALID_ATTENDANCE_STATUSES]
  );
  return res.rows;
}

/**
 * Khởi chạy job nền tính Recap cho mùa giải (không chặn HTTP request)
 */
async function startGenerateRecapJob(seasonId, adminId, { retryOnly = false } = {}) {
  const season = await getSeasonById(seasonId);
  if (!season) throw new Error('Không tìm thấy mùa giải.');
  if (season.is_data_locked) {
    throw new Error('Dữ liệu mùa giải này đang được khóa. Nếu bạn vừa sửa kết quả trận đấu và muốn tính lại, hãy bấm nút "Mở khóa dữ liệu" trước.');
  }
  if (season.status === 'CLOSED' && season.reset_executed_at && season.is_data_locked) {
    throw new Error('Mùa giải đã đóng và khóa dữ liệu.');
  }

  // Kiểm tra có job nào đang chạy cho mùa này không
  const runningRes = await db.query(
    `SELECT id FROM season_processing_jobs WHERE season_id = $1 AND status IN ('PENDING', 'PROCESSING') LIMIT 1`,
    [seasonId]
  );
  if (runningRes.rows.length > 0) {
    throw new Error('Đang có tiến trình xử lý Recap chạy cho mùa giải này. Vui lòng chờ hoàn tất.');
  }

  let targetUsers = [];
  if (retryOnly) {
    const failedRes = await db.query(
      `SELECT DISTINCT u.id, u.full_name, u.nickname, u.avatar_url, u.role, u.badminton_level,
              COALESCE(u.elo_doubles, CASE WHEN u.role = 'guest' THEN 950 ELSE 1000 END) AS elo_doubles,
              COALESCE(u.elo_singles, CASE WHEN u.role = 'guest' THEN 950 ELSE 1000 END) AS elo_singles,
              COALESCE(u.smash_coins, 0) AS smash_coins,
              u.created_at
       FROM season_processing_job_items ji
       JOIN users u ON ji.user_id = u.id
       WHERE ji.job_id = (
         SELECT id FROM season_processing_jobs WHERE season_id = $1 ORDER BY created_at DESC LIMIT 1
       ) AND ji.status = 'FAILED'`,
      [seasonId]
    );
    targetUsers = failedRes.rows;
    if (targetUsers.length === 0) {
      throw new Error('Không có tài khoản lỗi nào cần chạy lại.');
    }
  } else {
    targetUsers = await queryRecapEligibleUsers(season);
  }

  const client = await db.connect();
  let job;
  try {
    await client.query('BEGIN');
    const jobRes = await client.query(
      `INSERT INTO season_processing_jobs (
         season_id, job_type, status, total_accounts, completed_accounts, failed_accounts,
         batch_size, started_at, triggered_by, created_at, updated_at
       ) VALUES ($1, $2, 'PROCESSING', $3, 0, 0, 25, CURRENT_TIMESTAMP, $4::uuid, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
       RETURNING *`,
      [seasonId, retryOnly ? 'RETRY_RECAP' : 'GENERATE_RECAP', targetUsers.length, adminId || null]
    );
    job = jobRes.rows[0];

    if (targetUsers.length > 0) {
      const vals = [];
      const params = [];
      let p = 1;
      for (const u of targetUsers) {
        vals.push(`($${p}::uuid, $${p + 1}, $${p + 2}::uuid, 'PENDING')`);
        params.push(job.id, seasonId, u.id);
        p += 3;
      }
      await client.query(
        `INSERT INTO season_processing_job_items (job_id, season_id, user_id, status) VALUES ${vals.join(', ')}`,
        params
      );
    }

    await logSeasonAudit(client, {
      seasonId,
      adminId,
      action: retryOnly ? 'RETRY_RECAP_JOB' : 'START_GENERATE_RECAP',
      afterState: { jobId: job.id, totalAccounts: targetUsers.length },
      details: `${retryOnly ? 'Chạy lại' : 'Khởi chạy'} xử lý Recap cho ${targetUsers.length} tài khoản.`
    });

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  // Chạy xử lý nền theo batch (không chặn HTTP response)
  setImmediate(() => {
    runRecapBackgroundWorker(job.id, season, targetUsers).catch(err => {
      console.error(`[SeasonRecapWorker] Fatal error in job ${job.id}:`, err);
    });
  });

  return job;
}

/**
 * Worker chạy nền tổng hợp dữ liệu theo batch (tránh N+1 queries, cô lập lỗi từng tài khoản)
 */
async function runRecapBackgroundWorker(jobId, season, targetUsers) {
  const seasonId = season.id;
  const { startTs, endTs } = getSeasonTimeBounds(season);
  const BATCH_SIZE = 25;

  let completedCount = 0;
  let failedCount = 0;
  const errorSummary = [];

  try {
    // 1. Pre-load TOÀN BỘ dữ liệu cần thiết trong mùa bằng ~7 truy vấn bulk (ZERO N+1!)
    const [
      allUsersRes,
      matchesRes,
      attRes,
      shieldsRes,
      coinTxRes,
      invRes,
      questsRes,
      existingSnapRes
    ] = await Promise.all([
      db.query(`SELECT id, full_name, nickname, avatar_url, role, badminton_level FROM users`),
      db.query(
        `SELECT id, created_at, player1_id, player2_id, player1_partner_id, player2_partner_id, winner_id,
                p1_elo_before, p1_elo_after, p2_elo_before, p2_elo_after,
                p1_partner_elo_before, p1_partner_elo_after, p2_partner_elo_before, p2_partner_elo_after
         FROM matches
         WHERE status = 'approved' AND created_at >= $1 AND created_at <= $2
         ORDER BY created_at ASC, id ASC`,
        [startTs, endTs]
      ),
      db.query(
        `SELECT DISTINCT a.user_id, a.session_id, COALESCE(s.session_start, s.date_time, a.checked_in_at, a.created_at) AS session_time
         FROM attendances a
         JOIN sessions s ON a.session_id = s.id
         WHERE a.status = ANY($1::varchar[])
           AND COALESCE(s.session_start, s.date_time, a.checked_in_at, a.created_at) >= $2
           AND COALESCE(s.session_start, s.date_time, a.checked_in_at, a.created_at) <= $3`,
        [VALID_ATTENDANCE_STATUSES, startTs, endTs]
      ),
      db.query(`SELECT user_id, match_id, elo_restored FROM shield_usages`),
      db.query(
        `SELECT user_id, amount, source, created_at FROM coin_transactions
         WHERE created_at >= $1 AND created_at <= $2`,
        [startTs, endTs]
      ),
      db.query(
        `SELECT user_id, COALESCE(purchase_price, 0)::int AS purchase_price, COALESCE(purchased_at, acquired_at) AS bought_at
         FROM user_inventory
         WHERE COALESCE(purchased_at, acquired_at) >= $1 AND COALESCE(purchased_at, acquired_at) <= $2
           AND COALESCE(purchase_price, 0) > 0`,
        [startTs, endTs]
      ),
      db.query(
        `SELECT uq.user_id, q.coin_reward, uq.updated_at
         FROM user_quests uq
         JOIN quests q ON uq.quest_id = q.id
         WHERE uq.is_completed = true AND uq.updated_at >= $1 AND uq.updated_at <= $2`,
        [startTs, endTs]
      ),
      db.query(`SELECT user_id, mode, start_elo, start_rank FROM season_elo_snapshots WHERE season_id = $1`, [seasonId])
    ]);

    // Index bulk data in memory
    const userInfoMap = new Map();
    for (const u of allUsersRes.rows) userInfoMap.set(u.id, u);

    const matchesByUser = new Map();
    const pushUserMatch = (uid, m) => {
      if (!uid) return;
      if (!matchesByUser.has(uid)) matchesByUser.set(uid, []);
      matchesByUser.get(uid).push(m);
    };
    for (const m of matchesRes.rows) {
      pushUserMatch(m.player1_id, m);
      pushUserMatch(m.player2_id, m);
      if (m.player1_partner_id) pushUserMatch(m.player1_partner_id, m);
      if (m.player2_partner_id) pushUserMatch(m.player2_partner_id, m);
    }

    const attByUser = new Map();
    for (const a of attRes.rows) {
      if (!attByUser.has(a.user_id)) attByUser.set(a.user_id, []);
      attByUser.get(a.user_id).push(a);
    }

    const shieldByUser = new Map();
    for (const s of shieldsRes.rows) {
      if (!shieldByUser.has(s.user_id)) shieldByUser.set(s.user_id, new Set());
      shieldByUser.get(s.user_id).add(s.match_id);
    }

    const coinTxByUser = new Map();
    for (const tx of coinTxRes.rows) {
      if (!coinTxByUser.has(tx.user_id)) coinTxByUser.set(tx.user_id, []);
      coinTxByUser.get(tx.user_id).push(tx);
    }

    const invSpentByUser = new Map();
    for (const inv of invRes.rows) {
      invSpentByUser.set(inv.user_id, (invSpentByUser.get(inv.user_id) || 0) + Number(inv.purchase_price || 0));
    }

    const questsByUser = new Map();
    for (const q of questsRes.rows) {
      if (!questsByUser.has(q.user_id)) questsByUser.set(q.user_id, { count: 0, coins: 0 });
      const entry = questsByUser.get(q.user_id);
      entry.count += 1;
      entry.coins += Number(q.coin_reward || 0);
    }

    const existingStartSnap = new Map();
    for (const s of existingSnapRes.rows) {
      existingStartSnap.set(`${s.user_id}:${s.mode}`, { start_elo: s.start_elo, start_rank: s.start_rank });
    }

    // 2. Xử lý từng batch 25 tài khoản (chạy song song có giới hạn 6 worker mỗi cụm để đạt tốc độ cao qua mạng DB)
    const CONCURRENCY = 6;
    for (let i = 0; i < targetUsers.length; i += BATCH_SIZE) {
      const batch = targetUsers.slice(i, i + BATCH_SIZE);

      for (let c = 0; c < batch.length; c += CONCURRENCY) {
        const chunk = batch.slice(c, c + CONCURRENCY);
        await Promise.all(
          chunk.map(async (user) => {
            try {
              await computeAndSaveSingleUserRecap({
                seasonId,
                user,
                userMatches: matchesByUser.get(user.id) || [],
                userAttendances: attByUser.get(user.id) || [],
                userShieldSet: shieldByUser.get(user.id) || new Set(),
                userCoinTxs: coinTxByUser.get(user.id) || [],
                userInvSpent: invSpentByUser.get(user.id) || 0,
                userQuests: questsByUser.get(user.id) || { count: 0, coins: 0 },
                existingStartSnap,
                userInfoMap
              });

              await db.query(
                `UPDATE season_processing_job_items
                 SET status = 'COMPLETED', error_message = NULL, processed_at = CURRENT_TIMESTAMP
                 WHERE job_id = $1::uuid AND user_id = $2::uuid`,
                [jobId, user.id]
              );
              completedCount++;
            } catch (userErr) {
              failedCount++;
              const msg = userErr.message || String(userErr);
              errorSummary.push({ user_id: user.id, full_name: user.full_name, error: msg });
              await db.query(
                `UPDATE season_processing_job_items
                 SET status = 'FAILED', error_message = $1, processed_at = CURRENT_TIMESTAMP
                 WHERE job_id = $2::uuid AND user_id = $3::uuid`,
                [msg, jobId, user.id]
              ).catch(() => {});
            }
          })
        );
      }

      // Cập nhật tiến độ sau mỗi batch
      await db.query(
        `UPDATE season_processing_jobs
         SET completed_accounts = $1, failed_accounts = $2, error_summary = $3, updated_at = CURRENT_TIMESTAMP
         WHERE id = $4::uuid`,
        [completedCount, failedCount, JSON.stringify(errorSummary.slice(0, 50)), jobId]
      );
    }

    // 3. Tính thứ hạng cuối mùa (final_position) & tự động vinh danh Hall of Fame & khởi tạo quyền nhận thưởng
    await finalizePositionsAwardsAndClaims(seasonId);

    const finalStatus = failedCount === 0 ? 'COMPLETED' : (completedCount > 0 ? 'COMPLETED_WITH_ERRORS' : 'FAILED');
    await db.query(
      `UPDATE season_processing_jobs
       SET status = $1, completed_accounts = $2, failed_accounts = $3,
           error_summary = $4, completed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       WHERE id = $5::uuid`,
      [finalStatus, completedCount, failedCount, JSON.stringify(errorSummary.slice(0, 50)), jobId]
    );
  } catch (fatalErr) {
    console.error(`[SeasonRecapWorker] Fatal failure for job ${jobId}:`, fatalErr);
    await db.query(
      `UPDATE season_processing_jobs
       SET status = 'FAILED', completed_accounts = $1, failed_accounts = $2,
           error_summary = $3, completed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       WHERE id = $4::uuid`,
      [completedCount, failedCount, JSON.stringify([{ error: fatalErr.message }]), jobId]
    ).catch(() => {});
  }
}

/**
 * Tính toán và lưu Recap + Snapshot cho 1 tài khoản (Idempotent UPSERT)
 */
async function computeAndSaveSingleUserRecap({
  seasonId,
  user,
  userMatches,
  userAttendances,
  userShieldSet,
  userCoinTxs,
  userInvSpent,
  userQuests,
  existingStartSnap,
  userInfoMap
}) {
  const uid = user.id;

  const doublesMatches = [];
  const singlesMatches = [];
  for (const m of userMatches) {
    const isDoubles = !!(m.player1_partner_id && m.player2_partner_id);
    if (isDoubles) doublesMatches.push(m);
    else singlesMatches.push(m);
  }

  const analyzeMode = (modeMatches, mode) => {
    const curElo = Number(mode === 'doubles' ? user.elo_doubles : user.elo_singles) || (user.role === 'guest' ? 950 : 1000);
    const snapKey = `${uid}:${mode}`;
    let startElo = existingStartSnap.has(snapKey) ? Number(existingStartSnap.get(snapKey).start_elo) : null;

    let wins = 0;
    let losses = 0;
    let curStreak = 0;
    let longestWinStreak = 0;
    let peakElo = curElo;

    for (let idx = 0; idx < modeMatches.length; idx++) {
      const m = modeMatches[idx];
      const isTeam1 = (m.player1_id === uid || m.player1_partner_id === uid);
      const won = isTeam1
        ? (m.winner_id === m.player1_id || (m.player1_partner_id && m.winner_id === m.player1_partner_id))
        : (m.winner_id === m.player2_id || (m.player2_partner_id && m.winner_id === m.player2_partner_id));

      let eb = null;
      let ea = null;
      if (m.player1_id === uid) { eb = m.p1_elo_before; ea = m.p1_elo_after; }
      else if (m.player2_id === uid) { eb = m.p2_elo_before; ea = m.p2_elo_after; }
      else if (m.player1_partner_id === uid) { eb = m.p1_partner_elo_before; ea = m.p1_partner_elo_after; }
      else if (m.player2_partner_id === uid) { eb = m.p2_partner_elo_before; ea = m.p2_partner_elo_after; }

      if (idx === 0 && startElo === null && eb !== null && eb !== undefined) {
        startElo = Number(eb);
      }
      if (ea !== null && ea !== undefined) {
        peakElo = Math.max(peakElo, Number(ea));
      }

      if (won) {
        wins++;
        curStreak++;
        if (curStreak > longestWinStreak) longestWinStreak = curStreak;
      } else {
        losses++;
        if (!userShieldSet.has(m.id)) {
          curStreak = 0;
        }
      }
    }

    if (startElo === null) startElo = curElo;
    const total = modeMatches.length;
    const winRate = total > 0 ? Number(((wins / total) * 100).toFixed(2)) : 0;
    const endElo = curElo;
    const eloChange = endElo - startElo;
    const endRank = getRankName(endElo);
    const startRank = getRankName(startElo);
    peakElo = Math.max(peakElo, endElo);

    return {
      startElo,
      startRank,
      endElo,
      endRank,
      eloChange,
      matches: total,
      wins,
      losses,
      winRate,
      peakElo,
      longestWinStreak
    };
  };

  const dStats = analyzeMode(doublesMatches, 'doubles');
  const sStats = analyzeMode(singlesMatches, 'singles');

  // Tính chuỗi thắng dài nhất trên toàn bộ các trận (đơn + đôi theo thứ tự thời gian)
  let overallStreak = 0;
  let longestOverallStreak = 0;
  for (const m of userMatches) {
    const isTeam1 = (m.player1_id === uid || m.player1_partner_id === uid);
    const won = isTeam1
      ? (m.winner_id === m.player1_id || (m.player1_partner_id && m.winner_id === m.player1_partner_id))
      : (m.winner_id === m.player2_id || (m.player2_partner_id && m.winner_id === m.player2_partner_id));
    if (won) {
      overallStreak++;
      if (overallStreak > longestOverallStreak) longestOverallStreak = overallStreak;
    } else if (!userShieldSet.has(m.id)) {
      overallStreak = 0;
    }
  }
  const bestStreak = Math.max(longestOverallStreak, dStats.longestWinStreak, sStats.longestWinStreak);

  // Tính Top 3 đồng đội đánh cặp nhiều nhất (chỉ từ các trận Doubles hợp lệ!)
  const teammateCounts = new Map();
  for (const m of doublesMatches) {
    let partnerId = null;
    let won = false;
    if (m.player1_id === uid) {
      partnerId = m.player1_partner_id;
      won = (m.winner_id === m.player1_id || m.winner_id === m.player1_partner_id);
    } else if (m.player1_partner_id === uid) {
      partnerId = m.player1_id;
      won = (m.winner_id === m.player1_id || m.winner_id === m.player1_partner_id);
    } else if (m.player2_id === uid) {
      partnerId = m.player2_partner_id;
      won = (m.winner_id === m.player2_id || m.winner_id === m.player2_partner_id);
    } else if (m.player2_partner_id === uid) {
      partnerId = m.player2_id;
      won = (m.winner_id === m.player2_id || m.winner_id === m.player2_partner_id);
    }
    if (partnerId && partnerId !== uid) {
      if (!teammateCounts.has(partnerId)) {
        teammateCounts.set(partnerId, { matches: 0, wins: 0 });
      }
      const entry = teammateCounts.get(partnerId);
      entry.matches += 1;
      if (won) entry.wins += 1;
    }
  }

  const topTeammates = Array.from(teammateCounts.entries())
    .sort((a, b) => b[1].matches - a[1].matches || b[1].wins - a[1].wins)
    .slice(0, 3)
    .map(([partnerId, stat]) => {
      const info = userInfoMap.get(partnerId) || {};
      return {
        user_id: partnerId,
        full_name: info.full_name || 'Thành viên CLB',
        nickname: info.nickname || null,
        avatar_url: info.avatar_url || null,
        matches_together: stat.matches,
        wins_together: stat.wins,
        win_rate_together: stat.matches > 0 ? Math.round((stat.wins / stat.matches) * 100) : 0
      };
    });

  // Tính Top 3 Kỳ Phùng Địch Thủ (đối thủ chạm trán nhiều nhất trên cả trận Đơn + Đôi!)
  const rivalCounts = new Map();
  for (const m of userMatches) {
    const isTeam1 = (m.player1_id === uid || m.player1_partner_id === uid);
    const won = isTeam1
      ? (m.winner_id === m.player1_id || (m.player1_partner_id && m.winner_id === m.player1_partner_id))
      : (m.winner_id === m.player2_id || (m.player2_partner_id && m.winner_id === m.player2_partner_id));
    const oppIds = isTeam1
      ? [m.player2_id, m.player2_partner_id].filter(Boolean)
      : [m.player1_id, m.player1_partner_id].filter(Boolean);

    for (const oppId of oppIds) {
      if (oppId && oppId !== uid) {
        if (!rivalCounts.has(oppId)) {
          rivalCounts.set(oppId, { matches: 0, wins: 0, losses: 0 });
        }
        const entry = rivalCounts.get(oppId);
        entry.matches += 1;
        if (won) entry.wins += 1;
        else entry.losses += 1;
      }
    }
  }

  const topRivals = Array.from(rivalCounts.entries())
    .sort((a, b) => b[1].matches - a[1].matches || b[1].wins - a[1].wins)
    .slice(0, 3)
    .map(([oppId, stat]) => {
      const info = userInfoMap.get(oppId) || {};
      return {
        user_id: oppId,
        full_name: info.full_name || 'Thành viên CLB',
        nickname: info.nickname || null,
        avatar_url: info.avatar_url || null,
        matches_against: stat.matches,
        wins_against: stat.wins,
        losses_against: stat.losses,
        win_rate_against: stat.matches > 0 ? Math.round((stat.wins / stat.matches) * 100) : 0
      };
    });

  // Hoạt động theo tuần (Weekly Activity Heatmap & Most Active Week)
  const weekBuckets = new Map();
  const touchWeek = (wk) => {
    if (!wk) return null;
    if (!weekBuckets.has(wk)) weekBuckets.set(wk, { week: wk, sessions: 0, matches: 0 });
    return weekBuckets.get(wk);
  };
  for (const a of userAttendances) {
    const wk = getVietnamIsoWeek(a.session_time);
    const b = touchWeek(wk);
    if (b) b.sessions += 1;
  }
  for (const m of userMatches) {
    const wk = getVietnamIsoWeek(m.created_at);
    const b = touchWeek(wk);
    if (b) b.matches += 1;
  }

  const weeklyActivity = Array.from(weekBuckets.values()).sort((a, b) => a.week.localeCompare(b.week));
  const activeWeeks = weeklyActivity.length;
  let mostActiveWeek = null;
  for (const w of weeklyActivity) {
    const score = w.matches * 2 + w.sessions * 3;
    const bestScore = mostActiveWeek ? (mostActiveWeek.matches * 2 + mostActiveWeek.sessions * 3) : -1;
    if (score > bestScore) {
      mostActiveWeek = { ...w, label: `Tuần ${w.week.split('-W')[1]}` };
    }
  }

  // Thống kê Smash Coins từ ledger + nguồn xác thực
  let ledgerEarned = 0;
  let ledgerSpent = 0;
  for (const tx of userCoinTxs) {
    const amt = Number(tx.amount) || 0;
    if (amt > 0) ledgerEarned += amt;
    else if (amt < 0) ledgerSpent += Math.abs(amt);
  }

  let coinsEarned = ledgerEarned;
  let coinsSpent = ledgerSpent;
  let coinsLedgerSource = 'coin_transactions';

  // Nếu dữ liệu mùa cũ chưa ghi đầy đủ vào coin_transactions, kết hợp với user_inventory & điểm danh + nhiệm vụ thực tế
  if (userCoinTxs.length === 0) {
    const checkInCoins = userAttendances.length * 10;
    const questCoins = userQuests.coins || 0;
    coinsEarned = checkInCoins + questCoins;
    coinsSpent = userInvSpent;
    coinsLedgerSource = 'reconstructed_records';
  }

  // Tổng hợp & Quy tắc xét thưởng theo nội dung có Rank cao hơn (Đơn vs Đôi)
  const totalMatches = dStats.matches + sStats.matches;
  const totalWins = dStats.wins + sStats.wins;
  const totalLosses = dStats.losses + sStats.losses;
  const overallWinRate = totalMatches > 0 ? Number(((totalWins / totalMatches) * 100).toFixed(2)) : 0;
  const validAttendance = userAttendances.length;

  const rewardEligible = (validAttendance >= MIN_ATTENDANCE_FOR_REWARD && totalMatches >= MIN_MATCHES_FOR_REWARD);
  // Xét thưởng theo vị trí Rank cao nhất mà VĐV đạt được trong mùa giải (giữa Đơn & Đôi, tính theo đỉnh peakElo đạt được trong mùa)
  const { rewardMode, rewardRank, rewardElo } = selectHigherRankReward({
    doublesElo: dStats.peakElo,
    doublesMatches: dStats.matches,
    singlesElo: sStats.peakElo,
    singlesMatches: sStats.matches
  });

  const primaryEloChange = rewardMode === 'doubles' ? dStats.eloChange : sStats.eloChange;

  const seasonIdentity = computeSeasonIdentity({
    totalMatches,
    totalWins,
    overallWinRate,
    validAttendance,
    activeWeeks,
    longestWinStreak: bestStreak,
    primaryEloChange,
    topTeammatesCount: teammateCounts.size,
    topTeammateMatches: topTeammates[0]?.matches_together || 0
  });

  const signatureMoment = computeSignatureMoment({
    longestWinStreak: bestStreak,
    totalWins,
    totalMatches,
    overallWinRate,
    primaryEloChange,
    validAttendance,
    missionsCompleted: userQuests.count || 0
  });

  // Lưu 2 bản ghi season_elo_snapshots (doubles & singles) - không ghi đè nếu đã is_locked = true
  for (const [mode, st] of [['doubles', dStats], ['singles', sStats]]) {
    await db.query(
      `INSERT INTO season_elo_snapshots (
         season_id, user_id, mode, start_elo, start_rank, end_elo, end_rank, elo_change,
         matches_count, wins_count, losses_count, win_rate, peak_elo, longest_win_streak, updated_at
       ) VALUES ($1, $2::uuid, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, CURRENT_TIMESTAMP)
       ON CONFLICT (season_id, user_id, mode)
       DO UPDATE SET
         start_elo = CASE WHEN season_elo_snapshots.is_locked THEN season_elo_snapshots.start_elo ELSE EXCLUDED.start_elo END,
         start_rank = CASE WHEN season_elo_snapshots.is_locked THEN season_elo_snapshots.start_rank ELSE EXCLUDED.start_rank END,
         end_elo = CASE WHEN season_elo_snapshots.is_locked THEN season_elo_snapshots.end_elo ELSE EXCLUDED.end_elo END,
         end_rank = CASE WHEN season_elo_snapshots.is_locked THEN season_elo_snapshots.end_rank ELSE EXCLUDED.end_rank END,
         elo_change = CASE WHEN season_elo_snapshots.is_locked THEN season_elo_snapshots.elo_change ELSE EXCLUDED.elo_change END,
         matches_count = CASE WHEN season_elo_snapshots.is_locked THEN season_elo_snapshots.matches_count ELSE EXCLUDED.matches_count END,
         wins_count = CASE WHEN season_elo_snapshots.is_locked THEN season_elo_snapshots.wins_count ELSE EXCLUDED.wins_count END,
         losses_count = CASE WHEN season_elo_snapshots.is_locked THEN season_elo_snapshots.losses_count ELSE EXCLUDED.losses_count END,
         win_rate = CASE WHEN season_elo_snapshots.is_locked THEN season_elo_snapshots.win_rate ELSE EXCLUDED.win_rate END,
         peak_elo = CASE WHEN season_elo_snapshots.is_locked THEN season_elo_snapshots.peak_elo ELSE EXCLUDED.peak_elo END,
         longest_win_streak = CASE WHEN season_elo_snapshots.is_locked THEN season_elo_snapshots.longest_win_streak ELSE EXCLUDED.longest_win_streak END,
         updated_at = CURRENT_TIMESTAMP`,
      [
        seasonId, uid, mode, st.startElo, st.startRank, st.endElo, st.endRank, st.eloChange,
        st.matches, st.wins, st.losses, st.winRate, st.peakElo, st.longestWinStreak
      ]
    );
  }

  // Lưu season_statistics (Personal Recap Record)
  await db.query(
    `INSERT INTO season_statistics (
       season_id, user_id, recap_eligible, reward_eligible,
       reward_mode, reward_rank, reward_elo,
       total_matches, total_wins, total_losses, overall_win_rate,
       doubles_start_elo, doubles_end_elo, doubles_elo_change, doubles_final_rank,
       doubles_matches, doubles_wins, doubles_losses, doubles_win_rate, doubles_longest_streak,
       singles_start_elo, singles_end_elo, singles_elo_change, singles_final_rank,
       singles_matches, singles_wins, singles_losses, singles_win_rate, singles_longest_streak,
       valid_attendance_sessions, active_weeks, most_active_week, weekly_activity,
       longest_win_streak, top_teammates, top_rivals, season_identity, signature_moment,
       coins_earned, coins_spent, coins_balance_end, coins_ledger_source,
       missions_completed, mission_coins_earned, generated_at, updated_at
     ) VALUES (
       $1, $2::uuid, TRUE, $3,
       $4, $5, $6,
       $7, $8, $9, $10,
       $11, $12, $13, $14,
       $15, $16, $17, $18, $19,
       $20, $21, $22, $23,
       $24, $25, $26, $27, $28,
       $29, $30, $31, $32,
       $33, $34, $43, $35, $36,
       $37, $38, $39, $40,
       $41, $42, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
     )
     ON CONFLICT (season_id, user_id)
     DO UPDATE SET
       reward_eligible = EXCLUDED.reward_eligible,
       reward_mode = EXCLUDED.reward_mode,
       reward_rank = EXCLUDED.reward_rank,
       reward_elo = EXCLUDED.reward_elo,
       total_matches = EXCLUDED.total_matches,
       total_wins = EXCLUDED.total_wins,
       total_losses = EXCLUDED.total_losses,
       overall_win_rate = EXCLUDED.overall_win_rate,
       doubles_start_elo = EXCLUDED.doubles_start_elo,
       doubles_end_elo = EXCLUDED.doubles_end_elo,
       doubles_elo_change = EXCLUDED.doubles_elo_change,
       doubles_final_rank = EXCLUDED.doubles_final_rank,
       doubles_matches = EXCLUDED.doubles_matches,
       doubles_wins = EXCLUDED.doubles_wins,
       doubles_losses = EXCLUDED.doubles_losses,
       doubles_win_rate = EXCLUDED.doubles_win_rate,
       doubles_longest_streak = EXCLUDED.doubles_longest_streak,
       singles_start_elo = EXCLUDED.singles_start_elo,
       singles_end_elo = EXCLUDED.singles_end_elo,
       singles_elo_change = EXCLUDED.singles_elo_change,
       singles_final_rank = EXCLUDED.singles_final_rank,
       singles_matches = EXCLUDED.singles_matches,
       singles_wins = EXCLUDED.singles_wins,
       singles_losses = EXCLUDED.singles_losses,
       singles_win_rate = EXCLUDED.singles_win_rate,
       singles_longest_streak = EXCLUDED.singles_longest_streak,
       valid_attendance_sessions = EXCLUDED.valid_attendance_sessions,
       active_weeks = EXCLUDED.active_weeks,
       most_active_week = EXCLUDED.most_active_week,
       weekly_activity = EXCLUDED.weekly_activity,
       longest_win_streak = EXCLUDED.longest_win_streak,
       top_teammates = EXCLUDED.top_teammates,
       top_rivals = EXCLUDED.top_rivals,
       season_identity = EXCLUDED.season_identity,
       signature_moment = EXCLUDED.signature_moment,
       coins_earned = EXCLUDED.coins_earned,
       coins_spent = EXCLUDED.coins_spent,
       coins_balance_end = EXCLUDED.coins_balance_end,
       coins_ledger_source = EXCLUDED.coins_ledger_source,
       missions_completed = EXCLUDED.missions_completed,
       mission_coins_earned = EXCLUDED.mission_coins_earned,
       generated_at = CURRENT_TIMESTAMP,
       updated_at = CURRENT_TIMESTAMP`,
    [
      seasonId, uid, rewardEligible,
      rewardMode, rewardRank, rewardElo,
      totalMatches, totalWins, totalLosses, overallWinRate,
      dStats.startElo, dStats.endElo, dStats.eloChange, dStats.endRank,
      dStats.matches, dStats.wins, dStats.losses, dStats.winRate, dStats.longestWinStreak,
      sStats.startElo, sStats.endElo, sStats.eloChange, sStats.endRank,
      sStats.matches, sStats.wins, sStats.losses, sStats.winRate, sStats.longestWinStreak,
      validAttendance, activeWeeks, mostActiveWeek ? JSON.stringify(mostActiveWeek) : null, JSON.stringify(weeklyActivity),
      bestStreak, JSON.stringify(topTeammates), JSON.stringify(seasonIdentity), JSON.stringify(signatureMoment),
      coinsEarned, coinsSpent, Number(user.smash_coins) || 0, coinsLedgerSource,
      userQuests.count || 0, userQuests.coins || 0, JSON.stringify(topRivals)
    ]
  );
}

/**
 * Tính thứ hạng cuối mùa (Singles & Doubles), tự động tạo danh hiệu Hall of Fame (is_auto = true),
 * và khởi tạo bản ghi eligibility nhận thưởng theo nội dung có Rank cao hơn.
 */
async function finalizePositionsAwardsAndClaims(seasonId) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');

    // 1. Tính final_position cho Singles & Doubles (chỉ xếp hạng người >= 3 trận như BXH chính thức)
    for (const mode of ['doubles', 'singles']) {
      await client.query(
        `WITH ranked AS (
           SELECT s.id, s.user_id,
                  ROW_NUMBER() OVER (
                    ORDER BY s.end_elo DESC, s.matches_count DESC, s.win_rate DESC, u.created_at ASC, u.id ASC
                  ) AS pos
           FROM season_elo_snapshots s
           JOIN users u ON s.user_id = u.id
           WHERE s.season_id = $1 AND s.mode = $2 AND s.matches_count >= $3
         )
         UPDATE season_elo_snapshots s
         SET final_position = r.pos, updated_at = CURRENT_TIMESTAMP
         FROM ranked r
         WHERE s.id = r.id`,
        [seasonId, mode, MIN_MATCHES_FOR_OFFICIAL_RANK]
      );

      const posCol = mode === 'doubles' ? 'doubles_position' : 'singles_position';
      await client.query(
        `UPDATE season_statistics ss
         SET ${posCol} = snap.final_position, updated_at = CURRENT_TIMESTAMP
         FROM season_elo_snapshots snap
         WHERE ss.season_id = $1 AND snap.season_id = $1 AND snap.mode = $2 AND ss.user_id = snap.user_id`,
        [seasonId, mode]
      );
    }

    // 2. Xóa các danh hiệu auto cũ của mùa (giữ nguyên danh hiệu thủ công do Admin trao!)
    await client.query(
      `DELETE FROM season_achievements WHERE season_id = $1 AND is_auto = true`,
      [seasonId]
    );

    const insertAutoAward = async ({ userId, partnerUserId = null, category, code, title, description, metricLabel, metricValue }) => {
      if (!userId) return;
      await client.query(
        `INSERT INTO season_achievements (
           season_id, user_id, partner_user_id, category, award_code, award_title,
           award_description, metric_label, metric_value, is_auto
         ) VALUES ($1, $2::uuid, $3::uuid, $4, $5, $6, $7, $8, $9, TRUE)
         ON CONFLICT (season_id, award_code, user_id) DO NOTHING`,
        [seasonId, userId, partnerUserId, category, code, title, description, metricLabel, metricValue]
      );
    };

    // Season Champion & Top 3 Doubles
    const top3Doubles = await client.query(
      `SELECT ss.user_id, ss.doubles_end_elo, ss.doubles_position, u.full_name
       FROM season_statistics ss
       JOIN users u ON ss.user_id = u.id
       WHERE ss.season_id = $1 AND ss.doubles_position IS NOT NULL AND ss.doubles_position <= 3
       ORDER BY ss.doubles_position ASC`,
      [seasonId]
    );
    for (const r of top3Doubles.rows) {
      await insertAutoAward({
        userId: r.user_id,
        category: 'competitive',
        code: r.doubles_position === 1 ? 'season_champion_doubles' : `top_${r.doubles_position}_doubles`,
        title: r.doubles_position === 1 ? 'Top 1 BXH Đánh Đôi' : `Top ${r.doubles_position} BXH Đánh Đôi`,
        description:
          r.doubles_position === 1
            ? 'Dẫn đầu Bảng Xếp Hạng Đánh Đôi toàn CLB cuối mùa giải.'
            : `Xuất sắc cán đích ở vị trí Top ${r.doubles_position} nội dung Đánh Đôi.`,
        metricLabel: `Top ${r.doubles_position} Đánh Đôi`,
        metricValue: `${r.doubles_end_elo} ELO`
      });
    }

    // Top 3 Singles
    const top3Singles = await client.query(
      `SELECT ss.user_id, ss.singles_end_elo, ss.singles_position
       FROM season_statistics ss
       WHERE ss.season_id = $1 AND ss.singles_position IS NOT NULL AND ss.singles_position <= 3
       ORDER BY ss.singles_position ASC`,
      [seasonId]
    );
    for (const r of top3Singles.rows) {
      await insertAutoAward({
        userId: r.user_id,
        category: 'competitive',
        code: r.singles_position === 1 ? 'season_champion_singles' : `top_${r.singles_position}_singles`,
        title: r.singles_position === 1 ? 'Top 1 BXH Đánh Đơn' : `Top ${r.singles_position} BXH Đánh Đơn`,
        description:
          r.singles_position === 1
            ? 'Dẫn đầu Bảng Xếp Hạng Đánh Đơn toàn CLB cuối mùa giải.'
            : `Xuất sắc cán đích ở vị trí Top ${r.singles_position} nội dung Đánh Đơn.`,
        metricLabel: `Top ${r.singles_position} Đánh Đơn`,
        metricValue: `${r.singles_end_elo} ELO`
      });
    }

    // Biggest Climber
    const climber = await client.query(
      `SELECT user_id, GREATEST(COALESCE(doubles_elo_change, 0), COALESCE(singles_elo_change, 0)) AS best_climb
       FROM season_statistics
       WHERE season_id = $1 AND total_matches >= 5
       ORDER BY best_climb DESC
       LIMIT 1`,
      [seasonId]
    );
    if (climber.rows[0] && climber.rows[0].best_climb > 0) {
      await insertAutoAward({
        userId: climber.rows[0].user_id,
        category: 'competitive',
        code: 'biggest_climber',
        title: 'Bước Nhảy Vọt Của Mùa',
        description: 'Thành viên có mức tăng điểm ELO ấn tượng nhất mùa giải.',
        metricLabel: 'Tăng ELO',
        metricValue: `+${climber.rows[0].best_climb} ELO`
      });
    }

    // Win Streak King
    const streakKing = await client.query(
      `SELECT user_id, longest_win_streak
       FROM season_statistics
       WHERE season_id = $1 AND longest_win_streak >= 3
       ORDER BY longest_win_streak DESC, total_wins DESC
       LIMIT 1`,
      [seasonId]
    );
    if (streakKing.rows[0]) {
      await insertAutoAward({
        userId: streakKing.rows[0].user_id,
        category: 'competitive',
        code: 'win_streak_king',
        title: 'Vua Chuỗi Thắng',
        description: 'Sở hữu chuỗi thắng liên tiếp dài nhất toàn CLB trong mùa.',
        metricLabel: 'Chuỗi thắng',
        metricValue: `${streakKing.rows[0].longest_win_streak} trận liên tiếp`
      });
    }

    // Best Duo (Cặp đôi đánh cùng nhau nhiều trận thắng nhất)
    const duoRes = await client.query(
      `SELECT user_id, top_teammates->0 AS top1
       FROM season_statistics
       WHERE season_id = $1 AND jsonb_array_length(top_teammates) > 0
       ORDER BY COALESCE((top_teammates->0->>'matches_together')::int, 0) DESC,
                COALESCE((top_teammates->0->>'wins_together')::int, 0) DESC
       LIMIT 1`,
      [seasonId]
    );
    if (duoRes.rows[0] && duoRes.rows[0].top1 && Number(duoRes.rows[0].top1.matches_together) >= 3) {
      const top1 = duoRes.rows[0].top1;
      const duoMatches = Number(top1.matches_together) || 0;
      const duoWins = Number(top1.wins_together) || 0;
      const duoLosses = Math.max(0, duoMatches - duoWins);
      await insertAutoAward({
        userId: duoRes.rows[0].user_id,
        partnerUserId: top1.user_id,
        category: 'competitive',
        code: 'best_duo',
        title: 'Cặp Đôi Ăn Ý Nhất Mùa',
        description: `Bộ đôi sát cánh ăn ý nhất mùa giải với ${duoMatches} trận đứng chung sân (${duoWins} trận thắng, ${duoLosses} trận thua).`,
        metricLabel: 'Số trận đánh cùng',
        metricValue: `${duoMatches} trận`
      });
    }

    // Most Active Player (Attendance)
    const mostActive = await client.query(
      `SELECT user_id, valid_attendance_sessions, active_weeks
       FROM season_statistics
       WHERE season_id = $1 AND valid_attendance_sessions > 0
       ORDER BY valid_attendance_sessions DESC, active_weeks DESC
       LIMIT 1`,
      [seasonId]
    );
    if (mostActive.rows[0]) {
      await insertAutoAward({
        userId: mostActive.rows[0].user_id,
        category: 'community',
        code: 'most_active_player',
        title: 'Thành Viên Chăm Chỉ Nhất',
        description: 'Có số buổi điểm danh sinh hoạt CLB nhiều nhất trong mùa.',
        metricLabel: 'Số buổi tham gia',
        metricValue: `${mostActive.rows[0].valid_attendance_sessions} buổi`
      });
    }

    // Match Grinder
    const grinder = await client.query(
      `SELECT user_id, total_matches
       FROM season_statistics
       WHERE season_id = $1 AND total_matches > 0
       ORDER BY total_matches DESC, total_wins DESC
       LIMIT 1`,
      [seasonId]
    );
    if (grinder.rows[0]) {
      await insertAutoAward({
        userId: grinder.rows[0].user_id,
        category: 'community',
        code: 'match_grinder',
        title: 'Chiến Binh Cày Trận',
        description: 'Hoàn thành nhiều trận đấu chính thức nhất toàn CLB trong mùa.',
        metricLabel: 'Tổng số trận',
        metricValue: `${grinder.rows[0].total_matches} trận`
      });
    }

    // 3. Đồng bộ quyền nhận thưởng (season_reward_claims status = 'ELIGIBLE') cho các VĐV đủ điều kiện (5 buổi & 25 trận) theo rank CAO HƠN giữa Đơn & Đôi
    await client.query(
      `INSERT INTO season_reward_claims (season_id, reward_id, user_id, reward_mode, reward_rank, status)
       SELECT ss.season_id, sr.id, ss.user_id, ss.reward_mode, ss.reward_rank, 'ELIGIBLE'
       FROM season_statistics ss
       JOIN season_rewards sr ON sr.season_id = ss.season_id AND sr.rank_tier = ss.reward_rank AND sr.is_active = true
       WHERE ss.season_id = $1
         AND ss.valid_attendance_sessions >= sr.min_attendance
         AND ss.total_matches >= sr.min_matches
       ON CONFLICT (season_id, reward_id, user_id) DO NOTHING`,
      [seasonId]
    );

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function getProcessingStatus(seasonId) {
  const jobRes = await db.query(
    `SELECT j.*, u.full_name AS triggered_by_name
     FROM season_processing_jobs j
     LEFT JOIN users u ON j.triggered_by = u.id
     WHERE j.season_id = $1
     ORDER BY j.created_at DESC
     LIMIT 1`,
    [seasonId]
  );

  if (jobRes.rows.length === 0) {
    return { latestJob: null, failedItems: [], statsCount: 0 };
  }

  const latestJob = jobRes.rows[0];
  const [failedItemsRes, statsCountRes] = await Promise.all([
    db.query(
      `SELECT ji.user_id, ji.error_message, ji.processed_at, u.full_name, u.phone_zalo
       FROM season_processing_job_items ji
       JOIN users u ON ji.user_id = u.id
       WHERE ji.job_id = $1::uuid AND ji.status = 'FAILED'
       ORDER BY ji.processed_at DESC`,
      [latestJob.id]
    ),
    db.query(`SELECT COUNT(*)::int AS cnt FROM season_statistics WHERE season_id = $1`, [seasonId])
  ]);

  return {
    latestJob,
    failedItems: failedItemsRes.rows,
    statsCount: statsCountRes.rows[0]?.cnt || 0
  };
}

// ============================================================================
// 3. PREVIEW RESET & THỰC THI RESET ELO AN TOÀN (IDEMPOTENT & LOCKED)
// ============================================================================

async function previewSeasonReset(seasonId) {
  const season = await getSeasonById(seasonId);
  if (!season) throw new Error('Không tìm thấy mùa giải.');

  const usersRes = await db.query(
    `SELECT u.id, u.full_name, u.nickname, u.role, u.avatar_url,
            COALESCE(u.elo_doubles, CASE WHEN u.role = 'guest' THEN 950 ELSE 1000 END) AS elo_doubles,
            COALESCE(u.elo_singles, CASE WHEN u.role = 'guest' THEN 950 ELSE 1000 END) AS elo_singles,
            COALESCE(u.matches_doubles, 0) AS matches_doubles,
            COALESCE(u.matches_singles, 0) AS matches_singles,
            ss.reward_eligible, ss.reward_mode, ss.reward_rank, ss.valid_attendance_sessions, ss.total_matches
     FROM users u
     LEFT JOIN season_statistics ss ON ss.season_id = $1 AND ss.user_id = u.id
     WHERE u.status = 'active'
       AND u.role IN ('member', 'admin', 'guest')
       AND u.full_name != 'Super Admin'
       AND (u.phone_zalo IS NULL OR u.phone_zalo != '0999999999')
     ORDER BY u.elo_doubles DESC, u.full_name ASC`,
    [seasonId]
  );

  const rankDistribution = { Challenger: 0, Diamond: 0, Platinum: 0, Gold: 0, Silver: 0, Bronze: 0 };
  const players = usersRes.rows.map(u => {
    const dCur = Number(u.elo_doubles);
    const dRank = getRankName(dCur);
    const dNew = calculateSeasonResetElo(dCur);
    const dNewRank = getRankName(dNew);

    const sCur = Number(u.elo_singles);
    const sRank = getRankName(sCur);
    const sNew = calculateSeasonResetElo(sCur);
    const sNewRank = getRankName(sNew);

    if (rankDistribution[dRank] !== undefined) rankDistribution[dRank]++;

    return {
      user_id: u.id,
      full_name: u.full_name,
      nickname: u.nickname,
      role: u.role,
      avatar_url: u.avatar_url,
      doubles: {
        current_elo: dCur,
        current_rank: dRank,
        current_rank_label: getRankLabel(dCur),
        new_elo: dNew,
        new_rank: dNewRank,
        new_rank_label: getRankLabel(dNew),
        delta: dNew - dCur,
        matches: Number(u.matches_doubles)
      },
      singles: {
        current_elo: sCur,
        current_rank: sRank,
        current_rank_label: getRankLabel(sCur),
        new_elo: sNew,
        new_rank: sNewRank,
        new_rank_label: getRankLabel(sNew),
        delta: sNew - sCur,
        matches: Number(u.matches_singles)
      },
      reward_eligible: Boolean(u.reward_eligible),
      reward_mode: u.reward_mode,
      reward_rank: u.reward_rank
    };
  });

  const recapCountRes = await db.query(`SELECT COUNT(*)::int AS cnt FROM season_statistics WHERE season_id = $1`, [seasonId]);
  const runningJobRes = await db.query(
    `SELECT COUNT(*)::int AS cnt FROM season_processing_jobs WHERE season_id = $1 AND status IN ('PENDING', 'PROCESSING')`,
    [seasonId]
  );

  return {
    season: {
      id: season.id,
      name: season.name,
      status: season.status,
      reset_executed_at: season.reset_executed_at
    },
    canExecuteReset: (
      season.status === 'CLOSING' &&
      !season.reset_executed_at &&
      recapCountRes.rows[0].cnt > 0 &&
      runningJobRes.rows[0].cnt === 0
    ),
    blockers: [
      ...(season.status !== 'CLOSING' ? [`Mùa giải phải ở trạng thái CLOSING (hiện tại: ${season.status}).`] : []),
      ...(season.reset_executed_at ? ['Mùa giải này đã được reset ELO trước đó.'] : []),
      ...(recapCountRes.rows[0].cnt === 0 ? ['Chưa hoàn tất tạo Recap cuối mùa. Vui lòng chạy Generate Recap trước khi reset.'] : []),
      ...(runningJobRes.rows[0].cnt > 0 ? ['Đang có job xử lý Recap chạy ngầm, vui lòng chờ hoàn tất.'] : [])
    ],
    totalPlayers: players.length,
    recapGeneratedCount: recapCountRes.rows[0].cnt,
    rankDistribution,
    players
  };
}

/**
 * Thực thi Reset ELO mùa giải trong 1 Transaction nguyên tử + Advisory Lock
 * - Không bao giờ reset 2 lần cùng 1 mùa
 * - Không cho 2 Admin chạy đồng thời
 * - Không xóa lịch sử trận đấu hoặc snapshot cuối mùa
 */
async function executeSeasonReset(seasonId, adminId, { confirmSeasonName } = {}) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    // Khóa độc quyền toàn hệ thống tránh 2 Admin bấm Reset cùng lúc
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('season_elo_reset_lock'));`);

    const seasonRes = await client.query(`SELECT * FROM seasons WHERE id = $1 FOR UPDATE`, [seasonId]);
    if (seasonRes.rows.length === 0) throw new Error('Không tìm thấy mùa giải.');
    const season = seasonRes.rows[0];

    if (season.reset_executed_at || season.status === 'CLOSED') {
      const err = new Error('Mùa giải này đã được đóng và Reset ELO trước đó. Không thể reset lần thứ hai.');
      err.code = 'ALREADY_RESET';
      throw err;
    }

    if (season.status !== 'CLOSING') {
      throw new Error(`Chỉ có thể thực thi Reset ELO khi mùa ở trạng thái CLOSING (hiện tại: ${season.status}).`);
    }

    if (confirmSeasonName !== undefined && String(confirmSeasonName).trim() !== season.name) {
      throw new Error('Tên mùa giải xác nhận không khớp.');
    }

    // Kiểm tra Recap đã được tạo và không có job nào đang chạy
    const recapCnt = await client.query(`SELECT COUNT(*)::int AS cnt FROM season_statistics WHERE season_id = $1`, [seasonId]);
    if (recapCnt.rows[0].cnt === 0) {
      throw new Error('Không thể Reset ELO khi chưa chốt Recap cuối mùa.');
    }

    const runningJobs = await client.query(
      `SELECT COUNT(*)::int AS cnt FROM season_processing_jobs WHERE season_id = $1 AND status IN ('PENDING', 'PROCESSING')`,
      [seasonId]
    );
    if (runningJobs.rows[0].cnt > 0) {
      throw new Error('Đang có job tạo Recap chạy nền. Vui lòng đợi hoàn tất trước khi Reset.');
    }

    // Lấy và khóa toàn bộ active users
    const usersRes = await client.query(
      `SELECT id, role,
              COALESCE(elo_doubles, CASE WHEN role = 'guest' THEN 950 ELSE 1000 END) AS elo_doubles,
              COALESCE(elo_singles, CASE WHEN role = 'guest' THEN 950 ELSE 1000 END) AS elo_singles
       FROM users
       WHERE status = 'active'
         AND role IN ('member', 'admin', 'guest')
         AND full_name != 'Super Admin'
         AND (phone_zalo IS NULL OR phone_zalo != '0999999999')
       ORDER BY id ASC
       FOR UPDATE`
    );

    let resetUsersCount = 0;
    const nowTs = new Date();

    for (const u of usersRes.rows) {
      const dBefore = Number(u.elo_doubles);
      const dAfter = calculateSeasonResetElo(dBefore);
      const sBefore = Number(u.elo_singles);
      const sAfter = calculateSeasonResetElo(sBefore);

      // Khóa bất biến snapshot cuối mùa & lưu kết quả sau reset
      for (const [mode, before, after] of [['doubles', dBefore, dAfter], ['singles', sBefore, sAfter]]) {
        await client.query(
          `INSERT INTO season_elo_snapshots (
             season_id, user_id, mode, start_elo, start_rank, end_elo, end_rank,
             post_reset_elo, post_reset_rank, reset_at, is_locked, updated_at
           ) VALUES ($1, $2::uuid, $3, $4, $5, $4, $5, $6, $7, $8, TRUE, CURRENT_TIMESTAMP)
           ON CONFLICT (season_id, user_id, mode)
           DO UPDATE SET
             end_elo = COALESCE(season_elo_snapshots.end_elo, EXCLUDED.end_elo),
             end_rank = COALESCE(season_elo_snapshots.end_rank, EXCLUDED.end_rank),
             post_reset_elo = EXCLUDED.post_reset_elo,
             post_reset_rank = EXCLUDED.post_reset_rank,
             reset_at = EXCLUDED.reset_at,
             is_locked = TRUE,
             updated_at = CURRENT_TIMESTAMP`,
          [seasonId, u.id, mode, before, getRankName(before), after, getRankName(after), nowTs]
        );
      }

      // Cập nhật ELO sau reset lên users (KHÔNG xóa lịch sử trận đấu trong matches!)
      await client.query(
        `UPDATE users
         SET elo_doubles = $1,
             elo_singles = $2,
             rating_points = $1,
             streak_doubles = 0,
             streak_singles = 0,
             grind_matches_count = 0,
             grind_loss_count = 0
         WHERE id = $3::uuid`,
        [dAfter, sAfter, u.id]
      );
      resetUsersCount++;
    }

    // Đánh dấu mùa giải CLOSED & ghi nhận reset_executed_at
    const closedRes = await client.query(
      `UPDATE seasons
       SET status = 'CLOSED',
           is_active = FALSE,
           closed_at = $1,
           reset_executed_at = $1,
           recap_published_at = COALESCE(recap_published_at, $1),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $2
       RETURNING *`,
      [nowTs, seasonId]
    );

    await logSeasonAudit(client, {
      seasonId,
      adminId,
      action: 'EXECUTE_SEASON_RESET',
      beforeState: { status: season.status },
      afterState: { status: 'CLOSED', resetUsersCount, resetExecutedAt: nowTs.toISOString() },
      details: `Hoàn tất đóng mùa "${season.name}" và Reset ELO cho ${resetUsersCount} tài khoản.`
    });

    await client.query('COMMIT');
    return {
      success: true,
      season: closedRes.rows[0],
      resetUsersCount,
      message: `Đã hoàn tất đóng mùa "${season.name}" và Reset ELO thành công cho ${resetUsersCount} tài khoản!`
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// ============================================================================
// 4. SEASON CENTER, LEADERBOARD, RECAP, GALLERY, REWARDS & HALL OF FAME
// ============================================================================

async function getSeasonCenterSummary(seasonId, userId) {
  const season = seasonId
    ? await getSeasonById(seasonId)
    : (await getCurrentSeasonOverview()).activeSeason;

  if (!season) return null;

  const { startTs, endTs } = getSeasonTimeBounds(season);
  const rewardsRes = await db.query(
    `SELECT sr.*, si.name AS shop_item_name, si.image_url AS shop_item_image
     FROM season_rewards sr
     LEFT JOIN shop_items si ON sr.shop_item_id = si.id
     WHERE sr.season_id = $1 AND sr.is_active = true
     ORDER BY CASE sr.rank_tier
       WHEN 'Challenger' THEN 1 WHEN 'Diamond' THEN 2 WHEN 'Platinum' THEN 3
       WHEN 'Gold' THEN 4 WHEN 'Silver' THEN 5 ELSE 6 END, sr.created_at ASC`,
    [season.id]
  );

  const missionsRes = await db.query(
    `SELECT q.*
     FROM quests q
     WHERE q.is_active = true AND (q.season_id IS NULL OR q.season_id = $1)
     ORDER BY CASE q.quest_type WHEN 'seasonal' THEN 1 WHEN 'weekly' THEN 2 WHEN 'daily' THEN 3 ELSE 4 END, q.id ASC`,
    [season.id]
  );

  let mySummary = null;
  if (userId) {
    // Nếu đã có bản ghi recap lưu sẵn cho mùa CLOSED -> đọc trực tiếp
    const savedRecapRes = await db.query(
      `SELECT * FROM season_statistics WHERE season_id = $1 AND user_id = $2::uuid`,
      [season.id, userId]
    );
    const savedRecap = savedRecapRes.rows[0] || null;

    const uRes = await db.query(
      `SELECT id, full_name, nickname, avatar_url, role,
              COALESCE(elo_doubles, CASE WHEN role = 'guest' THEN 950 ELSE 1000 END) AS elo_doubles,
              COALESCE(elo_singles, CASE WHEN role = 'guest' THEN 950 ELSE 1000 END) AS elo_singles,
              COALESCE(matches_doubles, 0) AS matches_doubles,
              COALESCE(matches_singles, 0) AS matches_singles,
              COALESCE(win_doubles, 0) AS win_doubles,
              COALESCE(win_singles, 0) AS win_singles,
              COALESCE(loss_doubles, 0) AS loss_doubles,
              COALESCE(loss_singles, 0) AS loss_singles,
              COALESCE(smash_coins, 0) AS smash_coins
       FROM users WHERE id = $1::uuid`,
      [userId]
    );
    const u = uRes.rows[0];

    if (u) {
      // Đếm số buổi điểm danh hợp lệ và trận hợp lệ trong mùa
      const [attCntRes, seasonMatchesRes, coinsRes, claimsRes, uqRes] = await Promise.all([
        db.query(
          `SELECT COUNT(DISTINCT a.session_id)::int AS cnt
           FROM attendances a
           JOIN sessions s ON a.session_id = s.id
           WHERE a.user_id = $1::uuid
             AND a.status = ANY($2::varchar[])
             AND COALESCE(s.session_start, s.date_time, a.checked_in_at, a.created_at) >= $3
             AND COALESCE(s.session_start, s.date_time, a.checked_in_at, a.created_at) <= $4`,
          [userId, VALID_ATTENDANCE_STATUSES, startTs, endTs]
        ),
        db.query(
          `SELECT
             COUNT(*) FILTER (WHERE player1_partner_id IS NOT NULL AND player2_partner_id IS NOT NULL)::int AS d_matches,
             COUNT(*) FILTER (WHERE player1_partner_id IS NOT NULL AND player2_partner_id IS NOT NULL AND (
               ((player1_id = $1::uuid OR player1_partner_id = $1::uuid) AND (winner_id = player1_id OR winner_id = player1_partner_id))
               OR ((player2_id = $1::uuid OR player2_partner_id = $1::uuid) AND (winner_id = player2_id OR winner_id = player2_partner_id))
             ))::int AS d_wins,
             COUNT(*) FILTER (WHERE player1_partner_id IS NULL AND player2_partner_id IS NULL)::int AS s_matches,
             COUNT(*) FILTER (WHERE player1_partner_id IS NULL AND player2_partner_id IS NULL AND winner_id = $1::uuid)::int AS s_wins
           FROM matches
           WHERE status = 'approved'
             AND created_at >= $2 AND created_at <= $3
             AND (player1_id = $1::uuid OR player2_id = $1::uuid OR player1_partner_id = $1::uuid OR player2_partner_id = $1::uuid)`,
          [userId, startTs, endTs]
        ),
        db.query(
          `SELECT
             COALESCE(SUM(CASE WHEN amount > 0 THEN amount ELSE 0 END), 0)::int AS earned,
             COALESCE(SUM(CASE WHEN amount < 0 THEN ABS(amount) ELSE 0 END), 0)::int AS spent
           FROM coin_transactions
           WHERE user_id = $1::uuid AND created_at >= $2 AND created_at <= $3`,
          [userId, startTs, endTs]
        ),
        db.query(
          `SELECT * FROM season_reward_claims WHERE season_id = $1 AND user_id = $2::uuid`,
          [season.id, userId]
        ),
        db.query(
          `SELECT quest_id, current_count, is_completed, is_claimed FROM user_quests WHERE user_id = $1::uuid`,
          [userId]
        )
      ]);

      const ms = seasonMatchesRes.rows[0] || { d_matches: 0, d_wins: 0, s_matches: 0, s_wins: 0 };
      const validAttendance = savedRecap && season.status !== 'ACTIVE'
        ? savedRecap.valid_attendance_sessions
        : (attCntRes.rows[0]?.cnt || 0);
      const totalMatches = savedRecap && season.status !== 'ACTIVE'
        ? savedRecap.total_matches
        : (ms.d_matches + ms.s_matches);
      const totalWins = savedRecap && season.status !== 'ACTIVE'
        ? savedRecap.total_wins
        : (ms.d_wins + ms.s_wins);
      const totalLosses = Math.max(0, totalMatches - totalWins);
      const winRate = totalMatches > 0 ? Number(((totalWins / totalMatches) * 100).toFixed(1)) : 0;

      const doublesElo = savedRecap && season.status !== 'ACTIVE' ? savedRecap.doubles_end_elo : Number(u.elo_doubles);
      const singlesElo = savedRecap && season.status !== 'ACTIVE' ? savedRecap.singles_end_elo : Number(u.elo_singles);
      const computedHigher = selectHigherRankReward({
        doublesElo,
        doublesMatches: savedRecap && season.status !== 'ACTIVE' ? savedRecap.doubles_matches : ms.d_matches,
        singlesElo,
        singlesMatches: savedRecap && season.status !== 'ACTIVE' ? savedRecap.singles_matches : ms.s_matches
      });
      const higherReward = savedRecap && savedRecap.reward_rank
        ? {
            rewardMode: savedRecap.reward_mode || computedHigher.rewardMode,
            rewardRank: savedRecap.reward_rank,
            rewardElo: Number(savedRecap.reward_elo || computedHigher.rewardElo)
          }
        : computedHigher;

      const rewardEligible = validAttendance >= MIN_ATTENDANCE_FOR_REWARD && totalMatches >= MIN_MATCHES_FOR_REWARD;

      // Tính vị trí BXH hiện tại cho Đôi & Đơn
      let doublesRankPos = savedRecap?.doubles_position || null;
      let singlesRankPos = savedRecap?.singles_position || null;
      if (season.status !== 'CLOSED') {
        const [dPosRes, sPosRes] = await Promise.all([
          Number(u.matches_doubles) >= MIN_MATCHES_FOR_OFFICIAL_RANK
            ? db.query(
              `SELECT COUNT(*)::int + 1 AS pos FROM users
               WHERE role IN ('member','admin','guest') AND status = 'active'
                 AND full_name != 'Super Admin' AND (phone_zalo IS NULL OR phone_zalo != '0999999999')
                 AND COALESCE(matches_doubles,0) >= $2 AND COALESCE(elo_doubles,950) > $1`,
              [doublesElo, MIN_MATCHES_FOR_OFFICIAL_RANK]
            )
            : Promise.resolve({ rows: [{ pos: null }] }),
          Number(u.matches_singles) >= MIN_MATCHES_FOR_OFFICIAL_RANK
            ? db.query(
              `SELECT COUNT(*)::int + 1 AS pos FROM users
               WHERE role IN ('member','admin','guest') AND status = 'active'
                 AND full_name != 'Super Admin' AND (phone_zalo IS NULL OR phone_zalo != '0999999999')
                 AND COALESCE(matches_singles,0) >= $2 AND COALESCE(elo_singles,950) > $1`,
              [singlesElo, MIN_MATCHES_FOR_OFFICIAL_RANK]
            )
            : Promise.resolve({ rows: [{ pos: null }] })
        ]);
        doublesRankPos = dPosRes.rows[0]?.pos || null;
        singlesRankPos = sPosRes.rows[0]?.pos || null;
      }

      const claimsMap = new Map(claimsRes.rows.map(c => [c.reward_id, c]));
      const uqMap = new Map(uqRes.rows.map(q => [q.quest_id, q]));

      const myMissions = missionsRes.rows.map(q => {
        const prog = uqMap.get(q.id);
        return {
          ...q,
          current_count: prog?.current_count || 0,
          is_completed: Boolean(prog?.is_completed),
          is_claimed: Boolean(prog?.is_claimed)
        };
      });

      // CHỈ cho phép bấm Nhận thưởng khi Admin đã kết thúc mùa giải (CLOSING/CLOSED) VÀ đã công bố Recap!
      const isRewardClaimWindowOpen =
        ['CLOSING', 'CLOSED'].includes(season.status) && Boolean(season.recap_published_at);

      const myRewards = rewardsRes.rows.map(r => {
        const claim = claimsMap.get(r.id);
        const matchesTier = r.rank_tier === higherReward.rewardRank;
        const meetsThresholds = validAttendance >= (r.min_attendance || MIN_ATTENDANCE_FOR_REWARD)
          && totalMatches >= (r.min_matches || MIN_MATCHES_FOR_REWARD);
        const isExpired = r.claim_deadline && new Date(r.claim_deadline) < new Date();
        let status = 'LOCKED';
        if (claim && ['CLAIMED', 'DELIVERED'].includes(claim.status)) {
          status = claim.status;
        } else if (matchesTier && meetsThresholds) {
          status = isExpired ? 'EXPIRED' : (!isRewardClaimWindowOpen ? 'PENDING' : 'ELIGIBLE');
        }
        return {
          ...r,
          claim_id: claim?.id || null,
          claim_status: status,
          coupon_code: claim?.coupon_code || null,
          claimed_at: claim?.claimed_at || null,
          delivered_at: claim?.delivered_at || null,
          can_claim: status === 'ELIGIBLE' && isRewardClaimWindowOpen && !isExpired
        };
      });

      mySummary = {
        user: {
          id: u.id,
          full_name: u.full_name,
          nickname: u.nickname,
          avatar_url: u.avatar_url,
          role: u.role,
          smash_coins: Number(u.smash_coins)
        },
        doubles: {
          elo: doublesElo,
          rank: getRankName(doublesElo),
          rankLabel: getRankLabel(doublesElo),
          position: doublesRankPos,
          matches: savedRecap && season.status === 'CLOSED' ? savedRecap.doubles_matches : ms.d_matches,
          wins: savedRecap && season.status === 'CLOSED' ? savedRecap.doubles_wins : ms.d_wins
        },
        singles: {
          elo: singlesElo,
          rank: getRankName(singlesElo),
          rankLabel: getRankLabel(singlesElo),
          position: singlesRankPos,
          matches: savedRecap && season.status === 'CLOSED' ? savedRecap.singles_matches : ms.s_matches,
          wins: savedRecap && season.status === 'CLOSED' ? savedRecap.singles_wins : ms.s_wins
        },
        higherReward: {
          ...higherReward,
          rankLabel: getRankLabel(higherReward.rewardElo)
        },
        totalMatches,
        totalWins,
        totalLosses,
        winRate,
        validAttendance,
        rewardEligible,
        eligibilityThresholds: {
          minAttendance: MIN_ATTENDANCE_FOR_REWARD,
          minMatches: MIN_MATCHES_FOR_REWARD
        },
        coinsEarnedInSeason: savedRecap ? savedRecap.coins_earned : (coinsRes.rows[0]?.earned || validAttendance * 10),
        coinsSpentInSeason: savedRecap ? savedRecap.coins_spent : (coinsRes.rows[0]?.spent || 0),
        hasRecap: Boolean(savedRecap),
        recapAvailable: Boolean(
          savedRecap &&
          ['CLOSING', 'CLOSED'].includes(season.status) &&
          Boolean(season.recap_published_at)
        ),
        myMissions,
        myRewards
      };
    }
  }

  return {
    season,
    rewards: rewardsRes.rows,
    missions: missionsRes.rows,
    mySummary
  };
}

/**
 * Bảng xếp hạng mùa giải (Hỗ trợ cả mùa đang diễn ra & snapshot bất biến mùa đã đóng + pagination)
 */
async function getSeasonLeaderboard(seasonId, { mode = 'doubles', page = 1, limit = 30, search = '', currentUserId = null }) {
  const season = await getSeasonById(seasonId);
  if (!season) throw new Error('Không tìm thấy mùa giải.');
  const cleanMode = mode === 'singles' ? 'singles' : 'doubles';
  const safePage = Math.max(1, parseInt(page, 10) || 1);
  const safeLimit = Math.min(100, Math.max(5, parseInt(limit, 10) || 30));
  const offset = (safePage - 1) * safeLimit;

  // Nếu mùa đã có snapshot (CLOSING / CLOSED), đọc từ season_elo_snapshots bất biến
  const hasLockedSnap = (await db.query(
    `SELECT COUNT(*)::int AS cnt FROM season_elo_snapshots WHERE season_id = $1 AND mode = $2 AND end_elo IS NOT NULL`,
    [seasonId, cleanMode]
  )).rows[0].cnt > 0;

  if (season.status === 'CLOSED' || (season.status === 'CLOSING' && hasLockedSnap)) {
    const params = [seasonId, cleanMode];
    let searchSql = '';
    if (search && search.trim()) {
      params.push(`%${search.trim().toLowerCase()}%`);
      searchSql = `AND (LOWER(u.full_name) LIKE $3 OR LOWER(COALESCE(u.nickname, '')) LIKE $3)`;
    }

    const totalRes = await db.query(
      `SELECT COUNT(*)::int AS total
       FROM season_elo_snapshots s
       JOIN users u ON s.user_id = u.id
       WHERE s.season_id = $1 AND s.mode = $2 AND s.end_elo IS NOT NULL ${searchSql}`,
      params
    );

    const dataRes = await db.query(
      `SELECT s.user_id, s.start_elo, s.end_elo AS elo, s.end_rank AS rank_name, s.elo_change,
              s.final_position AS rank, s.matches_count AS matches, s.wins_count AS wins,
              s.losses_count AS losses, s.win_rate, s.post_reset_elo,
              u.full_name, u.nickname, u.avatar_url, u.role
       FROM season_elo_snapshots s
       JOIN users u ON s.user_id = u.id
       WHERE s.season_id = $1 AND s.mode = $2 AND s.end_elo IS NOT NULL ${searchSql}
       ORDER BY s.final_position ASC NULLS LAST, s.end_elo DESC, s.matches_count DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, safeLimit, offset]
    );

    return {
      season: { id: season.id, name: season.name, status: season.status },
      mode: cleanMode,
      isHistoricalSnapshot: true,
      page: safePage,
      limit: safeLimit,
      total: totalRes.rows[0].total,
      totalPages: Math.ceil(totalRes.rows[0].total / safeLimit) || 1,
      rankings: dataRes.rows.map(r => ({
        ...r,
        rank_label: getRankLabel(r.elo)
      }))
    };
  }

  // Mùa đang ACTIVE: đọc ELO live kèm start_elo từ season_elo_snapshots để tính elo_change trong mùa
  const eloCol = cleanMode === 'doubles' ? 'elo_doubles' : 'elo_singles';
  const matchesCol = cleanMode === 'doubles' ? 'matches_doubles' : 'matches_singles';
  const winCol = cleanMode === 'doubles' ? 'win_doubles' : 'win_singles';
  const lossCol = cleanMode === 'doubles' ? 'loss_doubles' : 'loss_singles';
  const winRateCol = cleanMode === 'doubles' ? 'win_rate_doubles' : 'win_rate_singles';

  const params = [seasonId, cleanMode];
  let searchSql = '';
  if (search && search.trim()) {
    params.push(`%${search.trim().toLowerCase()}%`);
    searchSql = `AND (LOWER(u.full_name) LIKE $3 OR LOWER(COALESCE(u.nickname, '')) LIKE $3)`;
  }

  const baseWhere = `
    u.status = 'active'
    AND u.role IN ('member', 'admin', 'guest')
    AND u.full_name != 'Super Admin'
    AND (u.phone_zalo IS NULL OR u.phone_zalo != '0999999999')
    AND (u.role != 'guest' OR COALESCE(u.${matchesCol}, 0) > 0)
    ${searchSql}
  `;

  const totalRes = await db.query(`SELECT COUNT(*)::int AS total FROM users u WHERE ${baseWhere}`, params.slice(2));
  const dataRes = await db.query(
    `WITH ranked AS (
       SELECT u.id AS user_id, u.full_name, u.nickname, u.avatar_url, u.role, u.created_at,
              COALESCE(u.${eloCol}, CASE WHEN u.role = 'guest' THEN 950 ELSE 1000 END) AS elo,
              COALESCE(u.${matchesCol}, 0) AS matches,
              COALESCE(u.${winCol}, 0) AS wins,
              COALESCE(u.${lossCol}, 0) AS losses,
              COALESCE(u.${winRateCol}, 0) AS win_rate,
              COALESCE(snap.start_elo, COALESCE(u.${eloCol}, CASE WHEN u.role = 'guest' THEN 950 ELSE 1000 END)) AS start_elo,
              CASE WHEN COALESCE(u.${matchesCol}, 0) >= ${MIN_MATCHES_FOR_OFFICIAL_RANK}
                   THEN ROW_NUMBER() OVER (
                     PARTITION BY (COALESCE(u.${matchesCol}, 0) >= ${MIN_MATCHES_FOR_OFFICIAL_RANK})
                     ORDER BY COALESCE(u.${eloCol}, 950) DESC, COALESCE(u.${matchesCol}, 0) DESC, COALESCE(u.${winRateCol}, 0) DESC, u.created_at ASC, u.id ASC
                   )
                   ELSE NULL END AS rank
       FROM users u
       LEFT JOIN season_elo_snapshots snap ON snap.season_id = $1 AND snap.mode = $2 AND snap.user_id = u.id
       WHERE u.status = 'active'
         AND u.role IN ('member', 'admin', 'guest')
         AND u.full_name != 'Super Admin'
         AND (u.phone_zalo IS NULL OR u.phone_zalo != '0999999999')
         AND (u.role != 'guest' OR COALESCE(u.${matchesCol}, 0) > 0)
     )
     SELECT *, (elo - start_elo) AS elo_change
     FROM ranked r
     WHERE 1=1 ${search && search.trim() ? `AND (LOWER(r.full_name) LIKE $3 OR LOWER(COALESCE(r.nickname, '')) LIKE $3)` : ''}
     ORDER BY r.rank ASC NULLS LAST, r.elo DESC, r.matches DESC
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, safeLimit, offset]
  );

  return {
    season: { id: season.id, name: season.name, status: season.status },
    mode: cleanMode,
    isHistoricalSnapshot: false,
    page: safePage,
    limit: safeLimit,
    total: totalRes.rows[0].total,
    totalPages: Math.ceil(totalRes.rows[0].total / safeLimit) || 1,
    rankings: dataRes.rows.map(r => ({
      ...r,
      rank_name: getRankName(r.elo),
      rank_label: getRankLabel(r.elo)
    }))
  };
}

/**
 * Đọc dữ liệu Recap cá nhân đã lưu sẵn (ZERO recalculation khi mở recap!)
 * Bảo mật nghiêm ngặt: chỉ cho phép chính chủ, Admin, hoặc nếu người đó đã chọn công khai (`is_public = true`)
 */
async function getSavedUserRecap(seasonId, targetUserId, requester) {
  const season = await getSeasonById(seasonId);
  if (!season) throw new Error('Không tìm thấy mùa giải.');

  const isAdmin = requester?.role === 'admin';
  const isSelf = requester && String(requester.id) === String(targetUserId);

  if (!isAdmin && !season.recap_published_at) {
    const err = new Error('Tổng kết mùa giải (Season Recap) chưa được Ban Quản Trị công bố.');
    err.statusCode = 403;
    throw err;
  }

  const statRes = await db.query(
    `SELECT ss.*, u.full_name, u.nickname, u.avatar_url, u.role, u.selected_avatar_frame, u.selected_title
     FROM season_statistics ss
     JOIN users u ON ss.user_id = u.id
     WHERE ss.season_id = $1 AND ss.user_id = $2::uuid`,
    [seasonId, targetUserId]
  );

  if (statRes.rows.length === 0) {
    const err = new Error('Không tìm thấy dữ liệu Recap cho tài khoản này trong mùa giải.');
    err.statusCode = 404;
    throw err;
  }

  const recap = statRes.rows[0];
  if (!isSelf && !isAdmin && !recap.is_public) {
    const err = new Error('Bạn không có quyền xem Recap riêng tư của thành viên khác.');
    err.statusCode = 403;
    throw err;
  }

  // Tự động bổ sung top_rivals (Kỳ Phùng Địch Thủ) nếu bản ghi Recap cũ chưa có trường này
  if ((!Array.isArray(recap.top_rivals) || recap.top_rivals.length === 0) && Number(recap.total_matches) > 0) {
    const { startTs, endTs } = getSeasonTimeBounds(season);
    const rvMatchesRes = await db.query(
      `SELECT player1_id, player1_partner_id, player2_id, player2_partner_id, winner_id
       FROM matches
       WHERE status = 'approved'
         AND created_at >= $1 AND created_at <= $2
         AND (player1_id = $3::uuid OR player1_partner_id = $3::uuid OR player2_id = $3::uuid OR player2_partner_id = $3::uuid)`,
      [startTs, endTs, targetUserId]
    );
    const rCounts = new Map();
    for (const m of rvMatchesRes.rows) {
      const isT1 = String(m.player1_id) === String(targetUserId) || String(m.player1_partner_id) === String(targetUserId);
      const won = isT1
        ? (m.winner_id === m.player1_id || (m.player1_partner_id && m.winner_id === m.player1_partner_id))
        : (m.winner_id === m.player2_id || (m.player2_partner_id && m.winner_id === m.player2_partner_id));
      const opps = isT1
        ? [m.player2_id, m.player2_partner_id].filter(Boolean)
        : [m.player1_id, m.player1_partner_id].filter(Boolean);
      for (const oid of opps) {
        if (String(oid) !== String(targetUserId)) {
          if (!rCounts.has(oid)) rCounts.set(oid, { matches: 0, wins: 0, losses: 0 });
          const ent = rCounts.get(oid);
          ent.matches += 1;
          if (won) ent.wins += 1;
          else ent.losses += 1;
        }
      }
    }
    const topIds = Array.from(rCounts.entries())
      .sort((a, b) => b[1].matches - a[1].matches || b[1].wins - a[1].wins)
      .slice(0, 3);
    if (topIds.length > 0) {
      const uInfos = await db.query(
        `SELECT id, full_name, nickname, avatar_url FROM users WHERE id = ANY($1::uuid[])`,
        [topIds.map(([id]) => id)]
      );
      const uMap = new Map(uInfos.rows.map((u) => [u.id, u]));
      recap.top_rivals = topIds.map(([oid, st]) => {
        const inf = uMap.get(oid) || {};
        return {
          user_id: oid,
          full_name: inf.full_name || 'Thành viên CLB',
          nickname: inf.nickname || null,
          avatar_url: inf.avatar_url || null,
          matches_against: st.matches,
          wins_against: st.wins,
          losses_against: st.losses,
          win_rate_against: st.matches > 0 ? Math.round((st.wins / st.matches) * 100) : 0
        };
      });
      await db.query(
        `UPDATE season_statistics SET top_rivals = $1 WHERE id = $2`,
        [JSON.stringify(recap.top_rivals), recap.id]
      ).catch(() => {});
    }
  }

  // Lấy danh sách phần thưởng tương ứng với rank cao hơn (reward_rank) + trạng thái claim
  const rewardsRes = await db.query(
    `SELECT sr.*, src.id AS claim_id, src.status AS claim_status, src.coupon_code, src.claimed_at, src.delivered_at
     FROM season_rewards sr
     LEFT JOIN season_reward_claims src
       ON src.season_id = sr.season_id AND src.reward_id = sr.id AND src.user_id = $2::uuid
     WHERE sr.season_id = $1 AND sr.rank_tier = $3 AND sr.is_active = true
     ORDER BY sr.created_at ASC`,
    [seasonId, targetUserId, recap.reward_rank]
  );

  // Lấy các danh hiệu Hall of Fame (nếu có) của thành viên trong mùa
  const awardsRes = await db.query(
    `SELECT award_code, award_title, award_description, category, metric_label, metric_value
     FROM season_achievements
     WHERE season_id = $1 AND (user_id = $2::uuid OR partner_user_id = $2::uuid)`,
    [seasonId, targetUserId]
  );

  return {
    season: {
      id: season.id,
      name: season.name,
      description: season.description,
      start_date: season.start_date,
      end_date: season.end_date,
      status: season.status,
      closed_at: season.closed_at
    },
    isOwner: isSelf,
    recap: {
      ...recap,
      reward_rank_label: getRankLabel(recap.reward_elo || 1000),
      doubles_final_rank_label: getRankLabel(recap.doubles_end_elo || 1000),
      singles_final_rank_label: getRankLabel(recap.singles_end_elo || 1000),
      eligibility_thresholds: {
        min_attendance: MIN_ATTENDANCE_FOR_REWARD,
        min_matches: MIN_MATCHES_FOR_REWARD
      }
    },
    rewards: rewardsRes.rows,
    awards: awardsRes.rows
  };
}

async function toggleRecapPrivacy(seasonId, userId, isPublic) {
  const res = await db.query(
    `UPDATE season_statistics
     SET is_public = $1, updated_at = CURRENT_TIMESTAMP
     WHERE season_id = $2 AND user_id = $3::uuid
     RETURNING id, season_id, user_id, is_public`,
    [Boolean(isPublic), seasonId, userId]
  );
  if (res.rows.length === 0) throw new Error('Không tìm thấy bản ghi Recap để cập nhật.');
  return res.rows[0];
}

async function toggleGalleryFeatured(seasonId, targetUserId, isFeatured, adminId) {
  const res = await db.query(
    `UPDATE season_statistics
     SET is_featured_in_gallery = $1, updated_at = CURRENT_TIMESTAMP
     WHERE season_id = $2 AND user_id = $3::uuid
     RETURNING id, season_id, user_id, is_public, is_featured_in_gallery`,
    [Boolean(isFeatured), seasonId, targetUserId]
  );
  if (res.rows.length === 0) throw new Error('Không tìm thấy Recap.');
  await logSeasonAudit(null, {
    seasonId,
    adminId,
    action: 'TOGGLE_GALLERY_FEATURED',
    afterState: res.rows[0],
    details: `${isFeatured ? 'Ghim' : 'Bỏ ghim'} Recap của user ${targetUserId} lên đầu Gallery`
  });
  return res.rows[0];
}

async function getSeasonGallery(seasonId, { page = 1, limit = 24 } = {}) {
  const safePage = Math.max(1, parseInt(page, 10) || 1);
  const safeLimit = Math.min(60, Math.max(6, parseInt(limit, 10) || 24));
  const offset = (safePage - 1) * safeLimit;

  const [countRes, rowsRes] = await Promise.all([
    db.query(
      `SELECT COUNT(*)::int AS total FROM season_statistics WHERE season_id = $1 AND is_public = true`,
      [seasonId]
    ),
    db.query(
      `SELECT ss.user_id, ss.reward_mode, ss.reward_rank, ss.reward_elo,
              ss.total_matches, ss.total_wins, ss.overall_win_rate, ss.valid_attendance_sessions,
              ss.longest_win_streak, ss.season_identity, ss.signature_moment, ss.top_teammates,
              ss.doubles_end_elo, ss.singles_end_elo, ss.is_featured_in_gallery,
              COALESCE(ss.hearts_count, 0)::int AS hearts_count,
              (SELECT COUNT(*)::int FROM season_recap_comments c
               WHERE c.season_id = ss.season_id AND c.target_user_id = ss.user_id) AS comments_count,
              u.full_name, u.nickname, u.avatar_url
       FROM season_statistics ss
       JOIN users u ON ss.user_id = u.id
       WHERE ss.season_id = $1 AND ss.is_public = true
       ORDER BY ss.is_featured_in_gallery DESC, ss.reward_elo DESC, ss.total_matches DESC
       LIMIT $2 OFFSET $3`,
      [seasonId, safeLimit, offset]
    )
  ]);

  return {
    total: countRes.rows[0].total,
    page: safePage,
    totalPages: Math.ceil(countRes.rows[0].total / safeLimit) || 1,
    items: rowsRes.rows.map(r => ({
      ...r,
      reward_rank_label: getRankLabel(r.reward_elo || 1000)
    }))
  };
}

/**
 * Thả tim bài đăng Recap trên Gallery (cho phép mỗi người thả tim nhiều lần trên 1 bài!)
 */
async function addGalleryHearts(seasonId, targetUserId, count = 1) {
  const safeCount = Math.min(50, Math.max(1, parseInt(count, 10) || 1));
  const res = await db.query(
    `UPDATE season_statistics
     SET hearts_count = COALESCE(hearts_count, 0) + $1,
         updated_at = CURRENT_TIMESTAMP
     WHERE season_id = $2 AND user_id = $3::uuid AND is_public = true
     RETURNING season_id, user_id, hearts_count`,
    [safeCount, seasonId, targetUserId]
  );
  if (res.rows.length === 0) {
    const err = new Error('Không tìm thấy bài đăng Recap công khai này.');
    err.statusCode = 404;
    throw err;
  }
  return res.rows[0];
}

/**
 * Lấy danh sách bình luận của một bài đăng Recap công khai trên Gallery (tất cả mọi người đều đọc được)
 */
async function listGalleryComments(seasonId, targetUserId) {
  const checkRes = await db.query(
    `SELECT is_public, COALESCE(hearts_count, 0)::int AS hearts_count
     FROM season_statistics
     WHERE season_id = $1 AND user_id = $2::uuid`,
    [seasonId, targetUserId]
  );
  if (checkRes.rows.length === 0 || !checkRes.rows[0].is_public) {
    const err = new Error('Không tìm thấy bài đăng Recap công khai này.');
    err.statusCode = 404;
    throw err;
  }

  const res = await db.query(
    `SELECT c.id, c.season_id, c.target_user_id, c.author_user_id,
            c.parent_comment_id, c.reply_to_user_id, c.content, c.created_at,
            u.full_name AS author_name, u.nickname AS author_nickname, u.avatar_url AS author_avatar, u.role AS author_role,
            ru.full_name AS reply_to_name
     FROM season_recap_comments c
     JOIN users u ON c.author_user_id = u.id
     LEFT JOIN users ru ON c.reply_to_user_id = ru.id
     WHERE c.season_id = $1 AND c.target_user_id = $2::uuid
     ORDER BY c.created_at ASC`,
    [seasonId, targetUserId]
  );

  return {
    hearts_count: checkRes.rows[0].hearts_count,
    comments_count: res.rows.length,
    comments: res.rows
  };
}

/**
 * Thêm bình luận hoặc trả lời bình luận dạng Facebook vào bài đăng Recap trên Gallery
 * Tự động tạo thông báo gửi về chuông của chủ bài Recap và/hoặc người được rep bình luận
 */
async function addGalleryComment(seasonId, targetUserId, authorUserId, rawContent, options = {}) {
  const content = String(rawContent || '').trim();
  if (!content) {
    throw new Error('Nội dung bình luận không được để trống.');
  }
  if (content.length > 600) {
    throw new Error('Bình luận tối đa 600 ký tự.');
  }

  const checkRes = await db.query(
    `SELECT 1 FROM season_statistics WHERE season_id = $1 AND user_id = $2::uuid AND is_public = true`,
    [seasonId, targetUserId]
  );
  if (checkRes.rows.length === 0) {
    const err = new Error('Bài đăng Recap này không tồn tại hoặc không ở chế độ công khai.');
    err.statusCode = 404;
    throw err;
  }

  let effectiveParentId = null;
  let effectiveReplyToUserId = null;
  let parentAuthorId = null;

  if (options?.parentCommentId) {
    const parentRes = await db.query(
      `SELECT id, parent_comment_id, author_user_id
       FROM season_recap_comments
       WHERE id = $1::uuid AND season_id = $2 AND target_user_id = $3::uuid`,
      [options.parentCommentId, seasonId, targetUserId]
    );
    if (parentRes.rows.length === 0) {
      const err = new Error('Không tìm thấy bình luận gốc để trả lời.');
      err.statusCode = 404;
      throw err;
    }
    const parentRow = parentRes.rows[0];
    // Phẳng hóa 2 cấp giống Facebook: trả lời 1 reply vẫn gắn vào comment gốc
    effectiveParentId = parentRow.parent_comment_id || parentRow.id;
    parentAuthorId = parentRow.author_user_id;
    effectiveReplyToUserId = options.replyToUserId || parentRow.author_user_id;
  }

  const insRes = await db.query(
    `INSERT INTO season_recap_comments (season_id, target_user_id, author_user_id, parent_comment_id, reply_to_user_id, content)
     VALUES ($1, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6)
     RETURNING id, season_id, target_user_id, author_user_id, parent_comment_id, reply_to_user_id, content, created_at`,
    [seasonId, targetUserId, authorUserId, effectiveParentId, effectiveReplyToUserId, content]
  );
  const newComment = insRes.rows[0];

  // Tạo thông báo cho người được bình luận (chủ Recap) và/hoặc người được rep bình luận
  const previewText = content.length > 140 ? `${content.slice(0, 137)}...` : content;
  const recipients = new Map(); // recipientId -> 'REPLY' | 'COMMENT'

  if (effectiveParentId) {
    if (effectiveReplyToUserId && String(effectiveReplyToUserId) !== String(authorUserId)) {
      recipients.set(String(effectiveReplyToUserId), 'REPLY');
    }
    if (
      parentAuthorId &&
      String(parentAuthorId) !== String(authorUserId) &&
      !recipients.has(String(parentAuthorId))
    ) {
      recipients.set(String(parentAuthorId), 'REPLY');
    }
    if (
      targetUserId &&
      String(targetUserId) !== String(authorUserId) &&
      !recipients.has(String(targetUserId))
    ) {
      recipients.set(String(targetUserId), 'COMMENT');
    }
  } else {
    if (targetUserId && String(targetUserId) !== String(authorUserId)) {
      recipients.set(String(targetUserId), 'COMMENT');
    }
  }

  for (const [recipientId, notifType] of recipients.entries()) {
    await db.query(
      `INSERT INTO recap_comment_notifications
         (recipient_user_id, actor_user_id, season_id, target_user_id, comment_id, notification_type, preview_text)
       VALUES ($1::uuid, $2::uuid, $3, $4::uuid, $5::uuid, $6, $7)`,
      [recipientId, authorUserId, seasonId, targetUserId, newComment.id, notifType, previewText]
    );
  }

  const [authorRes, replyUserRes, cntRes] = await Promise.all([
    db.query(
      `SELECT full_name AS author_name, nickname AS author_nickname, avatar_url AS author_avatar, role AS author_role
       FROM users WHERE id = $1::uuid`,
      [authorUserId]
    ),
    effectiveReplyToUserId
      ? db.query(`SELECT full_name FROM users WHERE id = $1::uuid`, [effectiveReplyToUserId])
      : Promise.resolve({ rows: [] }),
    db.query(
      `SELECT COUNT(*)::int AS cnt FROM season_recap_comments WHERE season_id = $1 AND target_user_id = $2::uuid`,
      [seasonId, targetUserId]
    )
  ]);

  return {
    comment: {
      ...newComment,
      ...(authorRes.rows[0] || {}),
      reply_to_name: replyUserRes.rows[0]?.full_name || null
    },
    comments_count: cntRes.rows[0].cnt
  };
}

/**
 * Bình luận đã đăng trong Recap Gallery không thể gỡ bỏ theo quy định của CLB
 */
async function deleteGalleryComment() {
  const err = new Error('Bình luận đã đăng trong Recap Gallery không thể gỡ bỏ.');
  err.statusCode = 403;
  throw err;
}

/**
 * Lấy danh sách thông báo bình luận / trả lời bình luận Recap của tài khoản đang đăng nhập
 */
async function listMyCommentNotifications(userId, { limit = 30 } = {}) {
  const safeLimit = Math.min(60, Math.max(5, parseInt(limit, 10) || 30));
  const [rowsRes, unreadRes] = await Promise.all([
    db.query(
      `SELECT n.id, n.season_id, n.target_user_id, n.comment_id, n.notification_type,
              n.preview_text, n.is_read, n.read_at, n.created_at,
              actor.id AS actor_user_id, actor.full_name AS actor_name, actor.avatar_url AS actor_avatar,
              owner.full_name AS target_owner_name,
              s.name AS season_name
       FROM recap_comment_notifications n
       JOIN users actor ON n.actor_user_id = actor.id
       JOIN users owner ON n.target_user_id = owner.id
       JOIN seasons s ON n.season_id = s.id
       WHERE n.recipient_user_id = $1::uuid
       ORDER BY n.created_at DESC
       LIMIT $2`,
      [userId, safeLimit]
    ),
    db.query(
      `SELECT COUNT(*)::int AS cnt
       FROM recap_comment_notifications
       WHERE recipient_user_id = $1::uuid AND is_read = FALSE`,
      [userId]
    )
  ]);

  return {
    notifications: rowsRes.rows,
    unread_count: unreadRes.rows[0]?.cnt || 0
  };
}

/**
 * Đánh dấu đã đọc thông báo bình luận Recap (theo danh sách ID hoặc toàn bộ)
 */
async function markCommentNotificationsRead(userId, notificationIds = null) {
  if (Array.isArray(notificationIds) && notificationIds.length > 0) {
    await db.query(
      `UPDATE recap_comment_notifications
       SET is_read = TRUE, read_at = CURRENT_TIMESTAMP
       WHERE recipient_user_id = $1::uuid AND id = ANY($2::uuid[]) AND is_read = FALSE`,
      [userId, notificationIds]
    );
  } else {
    await db.query(
      `UPDATE recap_comment_notifications
       SET is_read = TRUE, read_at = CURRENT_TIMESTAMP
       WHERE recipient_user_id = $1::uuid AND is_read = FALSE`,
      [userId]
    );
  }
  const unreadRes = await db.query(
    `SELECT COUNT(*)::int AS cnt
     FROM recap_comment_notifications
     WHERE recipient_user_id = $1::uuid AND is_read = FALSE`,
    [userId]
  );
  return { success: true, unread_count: unreadRes.rows[0]?.cnt || 0 };
}

// ============================================================================
// 4B. REUSABLE REWARD TEMPLATES (KHO MẪU PHẦN QUÀ DÙNG CHUNG CHO MỌI RANK & MÙA)
// ============================================================================

async function listRewardTemplates() {
  const res = await db.query(
    `SELECT t.*,
            (SELECT COUNT(*)::int FROM season_rewards sr WHERE sr.template_id = t.id) AS usage_count
     FROM season_reward_templates t
     WHERE t.is_active = TRUE
     ORDER BY CASE WHEN t.reward_type = 'coin' THEN 0 ELSE 1 END, t.created_at DESC`
  );
  return res.rows;
}

async function createRewardTemplate(data, adminId) {
  const {
    name,
    description = '',
    reward_type: rawType = 'physical',
    default_value = 0,
    default_quantity = 1,
    unit_label = '',
    image_url = null,
    shop_item_id = null,
  } = data || {};

  const reward_type = String(rawType || 'physical').toLowerCase();
  if (!name || !String(name).trim()) {
    throw new Error('Tên mẫu phần quà không được để trống.');
  }
  if (!['coin', 'physical', 'shop_item', 'other'].includes(reward_type)) {
    throw new Error('Loại phần quà không hợp lệ.');
  }

  const cleanDefaultValue = reward_type === 'coin' ? Math.max(0, parseInt(default_value, 10) || 0) : 0;
  const cleanDefaultQty = Math.max(1, parseInt(default_quantity, 10) || 1);
  const cleanUnit = String(unit_label || (reward_type === 'coin' ? 'Xu' : '')).trim().slice(0, 40);

  const res = await db.query(
    `INSERT INTO season_reward_templates (
       name, description, reward_type, default_value, default_quantity,
       unit_label, image_url, shop_item_id, created_by
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING *`,
    [
      String(name).trim(),
      String(description || '').trim(),
      reward_type,
      cleanDefaultValue,
      cleanDefaultQty,
      cleanUnit,
      image_url || null,
      shop_item_id || null,
      adminId || null,
    ]
  );

  return { ...res.rows[0], usage_count: 0 };
}

async function updateRewardTemplate(templateId, data, adminId) {
  const curRes = await db.query(
    `SELECT * FROM season_reward_templates WHERE id = $1::uuid`,
    [templateId]
  );
  if (curRes.rows.length === 0) {
    throw new Error('Không tìm thấy mẫu phần quà.');
  }
  const cur = curRes.rows[0];
  const nextType = data.reward_type ? String(data.reward_type).toLowerCase() : cur.reward_type;
  if (!['coin', 'physical', 'shop_item', 'other'].includes(nextType)) {
    throw new Error('Loại phần quà không hợp lệ.');
  }

  const nextName = data.name !== undefined ? String(data.name).trim() : cur.name;
  if (!nextName) throw new Error('Tên mẫu phần quà không được để trống.');

  const nextDesc = data.description !== undefined ? String(data.description || '').trim() : cur.description;
  const nextVal =
    nextType === 'coin'
      ? data.default_value !== undefined
        ? Math.max(0, parseInt(data.default_value, 10) || 0)
        : cur.default_value
      : 0;
  const nextQty =
    data.default_quantity !== undefined
      ? Math.max(1, parseInt(data.default_quantity, 10) || 1)
      : cur.default_quantity;
  const nextUnit =
    data.unit_label !== undefined ? String(data.unit_label || '').trim().slice(0, 40) : cur.unit_label;
  const nextImage = data.image_url !== undefined ? (data.image_url || null) : cur.image_url;

  const updRes = await db.query(
    `UPDATE season_reward_templates
     SET name = $1, description = $2, reward_type = $3, default_value = $4,
         default_quantity = $5, unit_label = $6, image_url = $7, updated_at = CURRENT_TIMESTAMP
     WHERE id = $8::uuid
     RETURNING *`,
    [nextName, nextDesc, nextType, nextVal, nextQty, nextUnit, nextImage, templateId]
  );

  // Đồng bộ ảnh & tên mẫu sang các phần quà mùa giải đang liên kết nếu admin bật sync (mặc định đồng bộ ảnh để tránh ảnh cũ)
  if (data.image_url !== undefined) {
    await db.query(
      `UPDATE season_rewards
       SET reward_image = $1, updated_at = CURRENT_TIMESTAMP
       WHERE template_id = $2::uuid`,
      [nextImage, templateId]
    );
  }

  const usageRes = await db.query(
    `SELECT COUNT(*)::int AS cnt FROM season_rewards WHERE template_id = $1::uuid`,
    [templateId]
  );
  return { ...updRes.rows[0], usage_count: usageRes.rows[0]?.cnt || 0 };
}

async function deleteRewardTemplate(templateId) {
  const res = await db.query(
    `DELETE FROM season_reward_templates WHERE id = $1::uuid RETURNING id, name`,
    [templateId]
  );
  if (res.rows.length === 0) {
    throw new Error('Không tìm thấy mẫu phần quà để xóa.');
  }
  return { success: true, deleted: res.rows[0] };
}

// ============================================================================
// 5. REWARDS CRUD & IDEMPOTENT CLAIM (THEO HẠNG CAO HƠN GIỮA ĐƠN & ĐÔI)
// ============================================================================

async function listSeasonRewards(seasonId) {
  const res = await db.query(
    `SELECT sr.*,
            COALESCE(sr.reward_image, srt.image_url) AS reward_image,
            srt.unit_label AS template_unit_label,
            srt.name AS template_name,
            si.name AS shop_item_name,
            si.image_url AS shop_item_image,
            (SELECT COUNT(*)::int FROM season_reward_claims c WHERE c.reward_id = sr.id AND c.status IN ('CLAIMED', 'DELIVERED')) AS claimed_count
     FROM season_rewards sr
     LEFT JOIN season_reward_templates srt ON sr.template_id = srt.id
     LEFT JOIN shop_items si ON sr.shop_item_id = si.id
     WHERE sr.season_id = $1
     ORDER BY CASE sr.rank_tier
       WHEN 'Challenger' THEN 1 WHEN 'Diamond' THEN 2 WHEN 'Platinum' THEN 3
       WHEN 'Gold' THEN 4 WHEN 'Silver' THEN 5 ELSE 6 END, sr.created_at ASC`,
    [seasonId]
  );
  return res.rows;
}

async function createSeasonReward(seasonId, data, adminId) {
  let tpl = null;
  if (data.template_id) {
    const tplRes = await db.query(
      `SELECT * FROM season_reward_templates WHERE id = $1::uuid`,
      [data.template_id]
    );
    if (tplRes.rows.length === 0) {
      throw new Error('Mẫu phần quà không tồn tại.');
    }
    tpl = tplRes.rows[0];
  }

  const rank_tier = data.rank_tier;
  const reward_type = String(data.reward_type || tpl?.reward_type || 'coin').toLowerCase();
  const reward_name = data.reward_name !== undefined && String(data.reward_name).trim()
    ? String(data.reward_name).trim()
    : (tpl?.name || '');
  const reward_description =
    data.reward_description !== undefined
      ? data.reward_description
      : data.description !== undefined
      ? data.description
      : (tpl?.description || '');
  const reward_value =
    data.reward_value !== undefined
      ? Number(data.reward_value) || 0
      : data.coin_amount !== undefined
      ? Number(data.coin_amount) || 0
      : (tpl?.default_value ?? 0);
  const shop_item_id = data.shop_item_id !== undefined ? (data.shop_item_id || null) : (tpl?.shop_item_id || null);
  const reward_image = data.reward_image !== undefined ? (data.reward_image || null) : (tpl?.image_url || null);
  const quantity =
    data.quantity !== undefined
      ? Math.max(1, Number(data.quantity) || 1)
      : Math.max(1, Number(tpl?.default_quantity) || 1);
  const min_attendance = data.min_attendance !== undefined ? Number(data.min_attendance) : MIN_ATTENDANCE_FOR_REWARD;
  const min_matches = data.min_matches !== undefined ? Number(data.min_matches) : MIN_MATCHES_FOR_REWARD;
  const claim_deadline = data.claim_deadline || null;
  const is_active = data.is_active !== false && data.is_active !== 'false';

  if (!VALID_RANKS.includes(rank_tier)) throw new Error('Hạng Rank không hợp lệ.');
  if (!reward_name) throw new Error('Tên phần thưởng không được để trống.');
  if (!['coin', 'physical', 'shop_item', 'other'].includes(reward_type)) throw new Error('Loại phần thưởng không hợp lệ.');

  const res = await db.query(
    `INSERT INTO season_rewards (
       season_id, template_id, rank_tier, reward_name, reward_description, reward_type,
       reward_value, shop_item_id, reward_image, quantity,
       min_attendance, min_matches, claim_deadline, is_active
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
     RETURNING *`,
    [
      seasonId, tpl ? tpl.id : null, rank_tier, reward_name, reward_description, reward_type,
      reward_value, shop_item_id, reward_image, quantity,
      Math.max(0, min_attendance),
      Math.max(0, min_matches),
      claim_deadline, is_active
    ]
  );

  await logSeasonAudit(null, {
    seasonId,
    adminId,
    action: 'CREATE_SEASON_REWARD',
    afterState: res.rows[0],
    details: `Thêm phần thưởng "${res.rows[0].reward_name}" cho hạng ${rank_tier}`
  });

  return res.rows[0];
}

async function updateSeasonReward(seasonId, rewardId, data, adminId) {
  const curRes = await db.query(`SELECT * FROM season_rewards WHERE id = $1::uuid AND season_id = $2`, [rewardId, seasonId]);
  if (curRes.rows.length === 0) throw new Error('Không tìm thấy cấu hình phần thưởng.');
  const cur = curRes.rows[0];

  const updRes = await db.query(
    `UPDATE season_rewards
     SET rank_tier = $1, reward_name = $2, reward_description = $3, reward_type = $4,
         reward_value = $5, shop_item_id = $6, reward_image = $7, quantity = $8,
         min_attendance = $9, min_matches = $10, claim_deadline = $11, is_active = $12,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $13::uuid AND season_id = $14
     RETURNING *`,
    [
      data.rank_tier ?? cur.rank_tier,
      data.reward_name !== undefined ? String(data.reward_name).trim() : cur.reward_name,
      data.reward_description !== undefined ? data.reward_description : cur.reward_description,
      data.reward_type ?? cur.reward_type,
      data.reward_value !== undefined ? Number(data.reward_value) : cur.reward_value,
      data.shop_item_id !== undefined ? (data.shop_item_id || null) : cur.shop_item_id,
      data.reward_image !== undefined ? (data.reward_image || null) : cur.reward_image,
      data.quantity !== undefined ? Math.max(1, Number(data.quantity)) : cur.quantity,
      data.min_attendance !== undefined ? Number(data.min_attendance) : cur.min_attendance,
      data.min_matches !== undefined ? Number(data.min_matches) : cur.min_matches,
      data.claim_deadline !== undefined ? (data.claim_deadline || null) : cur.claim_deadline,
      data.is_active !== undefined ? Boolean(data.is_active) : cur.is_active,
      rewardId, seasonId
    ]
  );

  await logSeasonAudit(null, {
    seasonId,
    adminId,
    action: 'UPDATE_SEASON_REWARD',
    beforeState: cur,
    afterState: updRes.rows[0],
    details: `Cập nhật phần thưởng "${updRes.rows[0].reward_name}"`
  });

  return updRes.rows[0];
}

async function deleteSeasonReward(seasonId, rewardId, adminId) {
  const res = await db.query(
    `DELETE FROM season_rewards WHERE id = $1::uuid AND season_id = $2 RETURNING *`,
    [rewardId, seasonId]
  );
  if (res.rows.length === 0) throw new Error('Không tìm thấy phần thưởng.');
  await logSeasonAudit(null, {
    seasonId,
    adminId,
    action: 'DELETE_SEASON_REWARD',
    beforeState: res.rows[0],
    details: `Xóa phần thưởng "${res.rows[0].reward_name}"`
  });
  return { success: true };
}

/**
 * Nhận phần thưởng mùa giải (Idempotent tuyệt đối - chống nhận trùng dù gửi 5 request đồng thời!)
 */
async function claimSeasonReward(seasonId, rewardId, userId) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    // Khóa giao dịch theo (seasonId, rewardId, userId)
    await client.query(
      `SELECT pg_advisory_xact_lock(hashtext($1));`,
      [`season_claim:${seasonId}:${rewardId}:${userId}`]
    );

    const seasonRes = await client.query(`SELECT * FROM seasons WHERE id = $1`, [seasonId]);
    if (seasonRes.rows.length === 0) throw new Error('Không tìm thấy mùa giải.');
    const season = seasonRes.rows[0];
    if (!['CLOSING', 'CLOSED'].includes(season.status) || !season.recap_published_at) {
      throw new Error('Phần thưởng mùa giải chỉ mở nhận sau khi Ban Quản Trị kết thúc mùa giải và công bố Season Recap.');
    }

    const rewardRes = await client.query(
      `SELECT * FROM season_rewards WHERE id = $1::uuid AND season_id = $2 AND is_active = true FOR UPDATE`,
      [rewardId, seasonId]
    );
    if (rewardRes.rows.length === 0) throw new Error('Phần thưởng không tồn tại hoặc đã bị tắt.');
    const reward = rewardRes.rows[0];

    if (reward.claim_deadline && new Date(reward.claim_deadline) < new Date()) {
      throw new Error('Đã quá hạn chót nhận phần thưởng này.');
    }

    // Kiểm tra hồ sơ thống kê mùa của người dùng (xét theo nội dung có Rank cao hơn!)
    const statRes = await client.query(
      `SELECT * FROM season_statistics WHERE season_id = $1 AND user_id = $2::uuid`,
      [seasonId, userId]
    );
    if (statRes.rows.length === 0) {
      throw new Error('Bạn chưa có dữ liệu tổng kết cho mùa giải này.');
    }
    const stat = statRes.rows[0];

    if (stat.valid_attendance_sessions < reward.min_attendance || stat.total_matches < reward.min_matches) {
      throw new Error(`Chưa đủ điều kiện nhận thưởng (Yêu cầu: tối thiểu ${reward.min_attendance} buổi điểm danh & ${reward.min_matches} trận đấu).`);
    }

    if (stat.reward_rank !== reward.rank_tier) {
      throw new Error(`Phần thưởng này dành cho hạng ${reward.rank_tier}. Hạng xét thưởng cao nhất của bạn là ${stat.reward_rank}.`);
    }

    // Kiểm tra đã claim trước đó chưa
    const existingClaimRes = await client.query(
      `SELECT * FROM season_reward_claims
       WHERE season_id = $1 AND reward_id = $2::uuid AND user_id = $3::uuid
       FOR UPDATE`,
      [seasonId, rewardId, userId]
    );

    if (existingClaimRes.rows.length > 0 && ['CLAIMED', 'DELIVERED'].includes(existingClaimRes.rows[0].status)) {
      const err = new Error('Bạn đã nhận phần thưởng này rồi.');
      err.code = 'ALREADY_CLAIMED';
      throw err;
    }

    // Xác định trạng thái sau khi nhận (coin -> cộng ví ngay DELIVERED; vật phẩm/quà hiện vật -> đưa vào Kho đồ kèm mã QR CLAIMED chờ Admin quét đổi)
    let shopItem = null;
    if (reward.shop_item_id) {
      const itemRes = await client.query(`SELECT * FROM shop_items WHERE id = $1`, [reward.shop_item_id]);
      shopItem = itemRes.rows[0] || null;
    }

    const isVirtualAutoDeliver =
      reward.reward_type === 'coin' ||
      (reward.reward_type === 'shop_item' && shopItem && shopItem.item_type === 'virtual');

    const nextStatus = isVirtualAutoDeliver ? 'DELIVERED' : 'CLAIMED';

    // Nếu là quà vật phẩm / hiện vật -> Sinh mã QR Coupon duy nhất để VĐV đổi trực tiếp với Admin giống vật phẩm Shop!
    let couponCode = null;
    if (reward.reward_type !== 'coin' && !isVirtualAutoDeliver) {
      const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
      for (let attempt = 0; attempt < 12; attempt++) {
        let rand = '';
        for (let i = 0; i < 6; i++) rand += chars.charAt(Math.floor(Math.random() * chars.length));
        const candidate = `SM-SEA-${rand}`;
        const dup = await client.query(`SELECT 1 FROM user_inventory WHERE coupon_code = $1`, [candidate]);
        if (dup.rows.length === 0) {
          couponCode = candidate;
          break;
        }
      }
      if (!couponCode) throw new Error('Không thể khởi tạo mã QR nhận quà, vui lòng thử lại.');
    }

    let claimRow;
    const isDeliveredNow = nextStatus === 'DELIVERED';
    if (existingClaimRes.rows.length > 0) {
      const upd = await client.query(
        `UPDATE season_reward_claims
         SET status = $1, reward_mode = $2, reward_rank = $3, coupon_code = COALESCE($6, coupon_code),
             claimed_at = CURRENT_TIMESTAMP,
             delivered_at = CASE WHEN $4::boolean THEN CURRENT_TIMESTAMP ELSE delivered_at END,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $5::uuid
         RETURNING *`,
        [nextStatus, stat.reward_mode, stat.reward_rank, isDeliveredNow, existingClaimRes.rows[0].id, couponCode]
      );
      claimRow = upd.rows[0];
    } else {
      const ins = await client.query(
        `INSERT INTO season_reward_claims (
           season_id, reward_id, user_id, reward_mode, reward_rank, status, coupon_code, claimed_at, delivered_at
         ) VALUES (
           $1, $2::uuid, $3::uuid, $4, $5, $6, $8, CURRENT_TIMESTAMP,
           CASE WHEN $7::boolean THEN CURRENT_TIMESTAMP ELSE NULL END
         )
         RETURNING *`,
        [seasonId, rewardId, userId, stat.reward_mode, stat.reward_rank, nextStatus, isDeliveredNow, couponCode]
      );
      claimRow = ins.rows[0];
    }

    // Thực thi cấp quà: Xu cộng thẳng vào ví; Vật phẩm chuyển thẳng vào Kho đồ (user_inventory) kèm mã QR riêng!
    let coinsAwarded = 0;
    if (reward.reward_type === 'coin' && Number(reward.reward_value) > 0) {
      coinsAwarded = Number(reward.reward_value);
      const uCoinRes = await client.query(
        `UPDATE users SET smash_coins = COALESCE(smash_coins, 0) + $1 WHERE id = $2::uuid RETURNING smash_coins`,
        [coinsAwarded, userId]
      );
      await recordCoinTransaction(client, {
        userId,
        amount: coinsAwarded,
        balanceAfter: uCoinRes.rows[0]?.smash_coins,
        source: 'SEASON_REWARD',
        reason: `Phần thưởng mùa giải "${season.name}" - Hạng ${stat.reward_rank} (${stat.reward_mode === 'doubles' ? 'Đánh Đôi' : 'Đánh Đơn'}): ${reward.reward_name}`
      });
    } else {
      const itemName = shopItem ? shopItem.name : reward.reward_name;
      const itemImg = reward.reward_image || shopItem?.image_url || null;
      let invType = 'physical';
      let invVal = season.name;
      let invStatus = 'unused';
      let expiresAt = null;

      if (shopItem && shopItem.item_type === 'virtual') {
        const lowerName = (shopItem.name || '').toLowerCase();
        if (lowerName.includes('ngôi sao hy vọng') || lowerName.includes('hope star')) {
          invType = 'hope_star';
          invVal = 'elo_double_next_win';
          invStatus = 'OWNED';
          expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
        } else if (lowerName.includes('khiên')) {
          invType = 'shield';
          invVal = 'elo_streak_protection';
          expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
          await client.query(`UPDATE users SET streak_shields = COALESCE(streak_shields, 0) + 1 WHERE id = $1::uuid`, [userId]);
        } else if (lowerName.includes('danh hiệu') || lowerName.includes('title')) {
          invType = 'title';
          invVal = shopItem.name.replace(/danh hiệu\s*:?/i, '').trim() || shopItem.name;
        } else {
          invType = 'virtual';
          invVal = shopItem.name;
        }
      }

      await client.query(
        `INSERT INTO user_inventory (
           user_id, item_type, item_name, item_value, shop_item_id, coupon_code,
           status, purchase_price, purchased_at, acquired_at, expires_at, image_url, season_claim_id
         ) VALUES (
           $1::uuid, $2, $3, $4, $5, $6,
           $7, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, $8, $9, $10::uuid
         )`,
        [
          userId,
          invType,
          `${itemName} (${season.name})`,
          invVal,
          shopItem ? shopItem.id : null,
          couponCode,
          invStatus,
          expiresAt,
          itemImg,
          claimRow.id
        ]
      );
    }

    await logSeasonAudit(client, {
      seasonId,
      adminId: null,
      action: 'USER_CLAIM_REWARD',
      afterState: { claimId: claimRow.id, userId, rewardId, rewardName: reward.reward_name, status: nextStatus, coinsAwarded, couponCode },
      details: `User ${userId} nhận thưởng "${reward.reward_name}" (${stat.reward_rank} - ${stat.reward_mode})${couponCode ? ` - Mã QR: ${couponCode}` : ''}`
    });

    await client.query('COMMIT');
    return {
      success: true,
      claim: claimRow,
      coinsAwarded,
      couponCode,
      message: coinsAwarded > 0
        ? `🎉 Đã cộng trực tiếp +${coinsAwarded} Smash Coins vào tài khoản của bạn!`
        : couponCode
        ? `🎉 Đã chuyển "${reward.reward_name}" vào Kho đồ cá nhân (Mã QR: ${couponCode})! Mở Kho đồ để đưa mã QR cho Admin nhận quà.`
        : `🎉 Đã chuyển vật phẩm "${reward.reward_name}" vào Kho đồ cá nhân của bạn!`
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function listSeasonClaims(seasonId) {
  const res = await db.query(
    `SELECT c.*, u.full_name, u.phone_zalo, u.avatar_url,
            sr.reward_name, sr.reward_type, sr.reward_value, sr.rank_tier,
            adm.full_name AS delivered_by_name
     FROM season_reward_claims c
     JOIN users u ON c.user_id = u.id
     JOIN season_rewards sr ON c.reward_id = sr.id
     LEFT JOIN users adm ON c.delivered_by = adm.id
     WHERE c.season_id = $1
     ORDER BY CASE c.status WHEN 'CLAIMED' THEN 1 WHEN 'ELIGIBLE' THEN 2 WHEN 'DELIVERED' THEN 3 ELSE 4 END, c.claimed_at DESC NULLS LAST`,
    [seasonId]
  );
  return res.rows;
}

async function markClaimDelivered(claimId, adminId, notes = '') {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const res = await client.query(
      `UPDATE season_reward_claims
       SET status = 'DELIVERED', delivered_at = CURRENT_TIMESTAMP, delivered_by = $1::uuid,
           notes = COALESCE(NULLIF($2, ''), notes), updated_at = CURRENT_TIMESTAMP
       WHERE id = $3::uuid
       RETURNING *`,
      [adminId, notes || '', claimId]
    );
    if (res.rows.length === 0) throw new Error('Không tìm thấy bản ghi nhận thưởng.');

    // Đồng bộ trạng thái đã đổi quà trong Kho đồ (user_inventory) của VĐV
    await client.query(
      `UPDATE user_inventory
       SET status = 'redeemed', redeemed_at = CURRENT_TIMESTAMP
       WHERE season_claim_id = $1::uuid AND status = 'unused'`,
      [claimId]
    );

    await logSeasonAudit(client, {
      seasonId: res.rows[0].season_id,
      adminId,
      action: 'MARK_REWARD_DELIVERED',
      afterState: res.rows[0],
      details: `Xác nhận đã trao quà vật lý (claim ${claimId})`
    });

    await client.query('COMMIT');
    return res.rows[0];
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// ============================================================================
// 6. HALL OF FAME (ACHIEVEMENTS), ADMIN REVIEW, AUDIT LOGS & EXPORT
// ============================================================================

/**
 * Tính toán Bảng Vinh Danh (Hall of Fame) REALTIME trực tiếp từ trận đấu, BXH & điểm danh trong mùa đang diễn ra
 */
async function computeLiveRealtimeHallOfFame(season) {
  const { startTs, endTs } = getSeasonTimeBounds(season);
  const client = await db.connect();
  let usersRes;
  let matchesRes;
  let attRes;
  let startSnapRes;
  let manualRes;
  try {
    usersRes = await client.query(
      `SELECT id, full_name, nickname, avatar_url, role, created_at,
              COALESCE(elo_doubles, CASE WHEN role = 'guest' THEN 950 ELSE 1000 END)::int AS elo_doubles,
              COALESCE(elo_singles, CASE WHEN role = 'guest' THEN 950 ELSE 1000 END)::int AS elo_singles,
              COALESCE(matches_doubles, 0)::int AS matches_doubles,
              COALESCE(matches_singles, 0)::int AS matches_singles,
              COALESCE(win_doubles, 0)::int AS win_doubles,
              COALESCE(loss_doubles, 0)::int AS loss_doubles,
              COALESCE(win_rate_doubles, 0)::numeric AS win_rate_doubles,
              COALESCE(win_singles, 0)::int AS win_singles,
              COALESCE(loss_singles, 0)::int AS loss_singles,
              COALESCE(win_rate_singles, 0)::numeric AS win_rate_singles
       FROM users
       WHERE status = 'active'
         AND role IN ('member', 'admin', 'guest')
         AND full_name != 'Super Admin'
         AND (phone_zalo IS NULL OR phone_zalo != '0999999999')`
    );
    matchesRes = await client.query(
      `SELECT id, player1_id, player1_partner_id, player2_id, player2_partner_id, winner_id,
              p1_elo_before, p1_elo_after, p2_elo_before, p2_elo_after,
              p1_partner_elo_before, p1_partner_elo_after, p2_partner_elo_before, p2_partner_elo_after
       FROM matches
       WHERE status = 'approved' AND created_at >= $1 AND created_at <= $2
       ORDER BY created_at ASC, id ASC`,
      [startTs, endTs]
    );
    attRes = await client.query(
      `SELECT a.user_id, COUNT(DISTINCT a.session_id)::int AS att_count
       FROM attendances a
       JOIN sessions s ON a.session_id = s.id
       WHERE a.status = ANY($1::varchar[])
         AND COALESCE(s.session_start, s.date_time, a.checked_in_at, a.created_at) >= $2
         AND COALESCE(s.session_start, s.date_time, a.checked_in_at, a.created_at) <= $3
       GROUP BY a.user_id`,
      [VALID_ATTENDANCE_STATUSES, startTs, endTs]
    );
    startSnapRes = await client.query(
      `SELECT user_id, mode, start_elo FROM season_elo_snapshots WHERE season_id = $1`,
      [season.id]
    );
    manualRes = await client.query(
      `SELECT a.*, u.full_name, u.nickname, u.avatar_url,
              p.full_name AS partner_full_name, p.nickname AS partner_nickname, p.avatar_url AS partner_avatar_url
       FROM season_achievements a
       JOIN users u ON a.user_id = u.id
       LEFT JOIN users p ON a.partner_user_id = p.id
       WHERE a.season_id = $1 AND a.is_auto = FALSE
       ORDER BY a.created_at ASC`,
      [season.id]
    );
  } finally {
    client.release();
  }

  const userMap = new Map(usersRes.rows.map((u) => [u.id, u]));
  const attMap = new Map(attRes.rows.map((r) => [r.user_id, Number(r.att_count) || 0]));
  const snapMap = new Map(startSnapRes.rows.map((s) => [`${s.user_id}:${s.mode}`, Number(s.start_elo)]));

  // Thống kê trận trong mùa cho từng VĐV & từng cặp đôi
  const perUser = new Map();
  const ensureU = (uid) => {
    if (!perUser.has(uid)) {
      perUser.set(uid, {
        total: 0, wins: 0, losses: 0,
        dMatches: 0, dWins: 0, dLosses: 0, dFirstBefore: null,
        sMatches: 0, sWins: 0, sLosses: 0, sFirstBefore: null,
        curStreak: 0, bestStreak: 0
      });
    }
    return perUser.get(uid);
  };

  const duoMap = new Map(); // canonical "idA:idB" -> { uA, uB, matches, wins }

  for (const m of matchesRes.rows) {
    const isDoubles = Boolean(m.player1_partner_id && m.player2_partner_id);
    const t1Won = m.winner_id === m.player1_id || (m.player1_partner_id && m.winner_id === m.player1_partner_id);

    const recordParticipant = (uid, won, eb) => {
      if (!uid || !userMap.has(uid)) return;
      const st = ensureU(uid);
      st.total++;
      if (won) {
        st.wins++;
        st.curStreak++;
        if (st.curStreak > st.bestStreak) st.bestStreak = st.curStreak;
      } else {
        st.losses++;
        st.curStreak = 0;
      }
      if (isDoubles) {
        if (st.dMatches === 0 && eb !== null && eb !== undefined) st.dFirstBefore = Number(eb);
        st.dMatches++;
        if (won) st.dWins++; else st.dLosses++;
      } else {
        if (st.sMatches === 0 && eb !== null && eb !== undefined) st.sFirstBefore = Number(eb);
        st.sMatches++;
        if (won) st.sWins++; else st.sLosses++;
      }
    };

    recordParticipant(m.player1_id, t1Won, m.p1_elo_before);
    recordParticipant(m.player2_id, !t1Won, m.p2_elo_before);
    if (isDoubles) {
      recordParticipant(m.player1_partner_id, t1Won, m.p1_partner_elo_before);
      recordParticipant(m.player2_partner_id, !t1Won, m.p2_partner_elo_before);

      const recordPair = (a, b, won) => {
        if (!a || !b || a === b || !userMap.has(a) || !userMap.has(b)) return;
        const [uA, uB] = String(a) < String(b) ? [a, b] : [b, a];
        const key = `${uA}:${uB}`;
        if (!duoMap.has(key)) duoMap.set(key, { uA, uB, matches: 0, wins: 0 });
        const d = duoMap.get(key);
        d.matches++;
        if (won) d.wins++;
      };
      recordPair(m.player1_id, m.player1_partner_id, t1Won);
      recordPair(m.player2_id, m.player2_partner_id, !t1Won);
    }
  }

  const liveItems = [];

  // 1. Top 1 - 2 - 3 BXH Đánh Đôi (Realtime)
  const topDoubles = usersRes.rows
    .filter((u) => u.matches_doubles >= MIN_MATCHES_FOR_OFFICIAL_RANK)
    .sort((a, b) => b.elo_doubles - a.elo_doubles || b.matches_doubles - a.matches_doubles || Number(b.win_rate_doubles) - Number(a.win_rate_doubles))
    .slice(0, 3);

  topDoubles.forEach((u, idx) => {
    const pos = idx + 1;
    const st = perUser.get(u.id);
    const startElo = snapMap.get(`${u.id}:doubles`) ?? st?.dFirstBefore ?? u.elo_doubles;
    const delta = u.elo_doubles - startElo;
    const mCnt = st ? st.dMatches : u.matches_doubles;
    const wCnt = st ? st.dWins : u.win_doubles;
    const lCnt = st ? st.dLosses : u.loss_doubles;
    const wr = mCnt > 0 ? ((wCnt / mCnt) * 100).toFixed(1) : Number(u.win_rate_doubles).toFixed(1);

    liveItems.push({
      id: `live-doubles-${pos}-${u.id}`,
      season_id: season.id,
      user_id: u.id,
      category: 'competitive',
      award_code: pos === 1 ? 'season_champion_doubles' : `top_${pos}_doubles`,
      award_title: `Top ${pos} BXH Đánh Đôi`,
      display_title: `Top ${pos} BXH Đánh Đôi`,
      card_badge: `TOP ${pos}`,
      card_value: `${u.elo_doubles} ELO`,
      card_sub_label: 'BXH Nội dung Đôi',
      detail_rank_key: getRankName(u.elo_doubles),
      detail_elo: u.elo_doubles,
      detail_description:
        pos === 1
          ? 'Đang dẫn đầu Bảng Xếp Hạng Đánh Đôi toàn CLB (cập nhật thời gian thực).'
          : `Đang giữ vị trí Top ${pos} nội dung Đánh Đôi toàn CLB (cập nhật thời gian thực).`,
      detail_stats: [
        { label: 'Thứ hạng hiện tại', value: `Top ${pos} Đôi` },
        { label: 'Điểm ELO', value: `${u.elo_doubles} (${delta >= 0 ? `+${delta}` : delta})` },
        { label: 'Số trận / Thắng - Thua', value: `${mCnt} trận (${wCnt}W - ${lCnt}L)` },
        { label: 'Tỷ lệ thắng', value: `${wr}%` }
      ],
      is_auto: true,
      full_name: u.full_name,
      nickname: u.nickname,
      avatar_url: u.avatar_url
    });
  });

  // 2. Top 1 - 2 - 3 BXH Đánh Đơn (Realtime)
  const topSingles = usersRes.rows
    .filter((u) => u.matches_singles >= MIN_MATCHES_FOR_OFFICIAL_RANK)
    .sort((a, b) => b.elo_singles - a.elo_singles || b.matches_singles - a.matches_singles || Number(b.win_rate_singles) - Number(a.win_rate_singles))
    .slice(0, 3);

  topSingles.forEach((u, idx) => {
    const pos = idx + 1;
    const st = perUser.get(u.id);
    const startElo = snapMap.get(`${u.id}:singles`) ?? st?.sFirstBefore ?? u.elo_singles;
    const delta = u.elo_singles - startElo;
    const mCnt = st ? st.sMatches : u.matches_singles;
    const wCnt = st ? st.sWins : u.win_singles;
    const lCnt = st ? st.sLosses : u.loss_singles;
    const wr = mCnt > 0 ? ((wCnt / mCnt) * 100).toFixed(1) : Number(u.win_rate_singles).toFixed(1);

    liveItems.push({
      id: `live-singles-${pos}-${u.id}`,
      season_id: season.id,
      user_id: u.id,
      category: 'competitive',
      award_code: pos === 1 ? 'season_champion_singles' : `top_${pos}_singles`,
      award_title: `Top ${pos} BXH Đánh Đơn`,
      display_title: `Top ${pos} BXH Đánh Đơn`,
      card_badge: `TOP ${pos}`,
      card_value: `${u.elo_singles} ELO`,
      card_sub_label: 'BXH Nội dung Đơn',
      detail_rank_key: getRankName(u.elo_singles),
      detail_elo: u.elo_singles,
      detail_description:
        pos === 1
          ? 'Đang dẫn đầu Bảng Xếp Hạng Đánh Đơn toàn CLB (cập nhật thời gian thực).'
          : `Đang giữ vị trí Top ${pos} nội dung Đánh Đơn toàn CLB (cập nhật thời gian thực).`,
      detail_stats: [
        { label: 'Thứ hạng hiện tại', value: `Top ${pos} Đơn` },
        { label: 'Điểm ELO', value: `${u.elo_singles} (${delta >= 0 ? `+${delta}` : delta})` },
        { label: 'Số trận / Thắng - Thua', value: `${mCnt} trận (${wCnt}W - ${lCnt}L)` },
        { label: 'Tỷ lệ thắng', value: `${wr}%` }
      ],
      is_auto: true,
      full_name: u.full_name,
      nickname: u.nickname,
      avatar_url: u.avatar_url
    });
  });

  // 3. Cặp Đôi Ăn Ý Nhất Mùa (Realtime)
  const bestDuo = Array.from(duoMap.values())
    .filter((d) => d.matches >= 3)
    .sort((a, b) => b.matches - a.matches || b.wins - a.wins)[0];
  if (bestDuo) {
    const pA = userMap.get(bestDuo.uA);
    const pB = userMap.get(bestDuo.uB);
    const losses = Math.max(0, bestDuo.matches - bestDuo.wins);
    const wr = Math.round((bestDuo.wins / bestDuo.matches) * 100);
    liveItems.push({
      id: `live-best-duo-${bestDuo.uA}-${bestDuo.uB}`,
      season_id: season.id,
      user_id: pA.id,
      partner_user_id: pB.id,
      category: 'competitive',
      award_code: 'best_duo',
      award_title: 'Cặp Đôi Ăn Ý Nhất Mùa',
      display_title: 'Cặp Đôi Ăn Ý Nhất Mùa',
      card_badge: 'CẶP BÀI TRÙNG',
      card_value: `${bestDuo.matches} Trận`,
      card_sub_label: 'Đánh cùng nhau',
      detail_rank_key: null,
      detail_description: `Bộ đôi ${pA.full_name} & ${pB.full_name} đang dẫn đầu về độ ăn ý với ${bestDuo.matches} trận đứng chung sân, giành ${bestDuo.wins} chiến thắng (${wr}% tỷ lệ thắng).`,
      detail_stats: [
        { label: 'Đánh cùng nhau', value: `${bestDuo.matches} trận` },
        { label: 'Số trận thắng', value: `${bestDuo.wins} thắng` },
        { label: 'Số trận thua', value: `${losses} thua` },
        { label: 'Tỷ lệ thắng cặp', value: `${wr}%` }
      ],
      is_auto: true,
      full_name: pA.full_name,
      nickname: pA.nickname,
      avatar_url: pA.avatar_url,
      partner_full_name: pB.full_name,
      partner_avatar_url: pB.avatar_url
    });
  }

  // 4. Vua Chuỗi Thắng (Realtime)
  const streakLeader = Array.from(perUser.entries())
    .filter(([, st]) => st.bestStreak >= 3)
    .sort((a, b) => b[1].bestStreak - a[1].bestStreak || b[1].wins - a[1].wins)[0];
  if (streakLeader) {
    const [uid, st] = streakLeader;
    const u = userMap.get(uid);
    const higherElo = Math.max(u.elo_doubles, u.elo_singles);
    liveItems.push({
      id: `live-streak-${uid}`,
      season_id: season.id,
      user_id: uid,
      category: 'competitive',
      award_code: 'win_streak_king',
      award_title: 'Vua Chuỗi Thắng',
      display_title: 'Vua Chuỗi Thắng',
      card_value: `${st.bestStreak} trận liên tiếp`,
      card_sub_label: 'Chuỗi thắng',
      detail_rank_key: getRankName(higherElo),
      detail_elo: higherElo,
      detail_description: 'Đang nắm giữ kỷ lục chuỗi thắng liên tiếp dài nhất CLB trong mùa giải hiện tại.',
      detail_stats: [
        { label: 'Chuỗi thắng kỷ lục', value: `${st.bestStreak} trận` },
        { label: 'Tổng trận mùa giải', value: `${st.total} trận` },
        { label: 'Thắng / Thua', value: `${st.wins}W - ${st.losses}L` },
        { label: 'Buổi tham gia', value: `${attMap.get(uid) || 0} buổi` }
      ],
      is_auto: true,
      full_name: u.full_name,
      nickname: u.nickname,
      avatar_url: u.avatar_url
    });
  }

  // 5. Bước Nhảy Vọt Của Mùa (Realtime ELO Climb)
  let bestClimber = null;
  for (const [uid, st] of perUser.entries()) {
    if (st.total < 5) continue;
    const u = userMap.get(uid);
    const dStart = snapMap.get(`${uid}:doubles`) ?? st.dFirstBefore ?? u.elo_doubles;
    const sStart = snapMap.get(`${uid}:singles`) ?? st.sFirstBefore ?? u.elo_singles;
    const climb = Math.max(
      st.dMatches > 0 ? u.elo_doubles - dStart : 0,
      st.sMatches > 0 ? u.elo_singles - sStart : 0
    );
    if (climb > 0 && (!bestClimber || climb > bestClimber.climb)) {
      bestClimber = { uid, climb, st };
    }
  }
  if (bestClimber) {
    const u = userMap.get(bestClimber.uid);
    const higherElo = Math.max(u.elo_doubles, u.elo_singles);
    liveItems.push({
      id: `live-climber-${u.id}`,
      season_id: season.id,
      user_id: u.id,
      category: 'competitive',
      award_code: 'biggest_climber',
      award_title: 'Bước Nhảy Vọt Của Mùa',
      display_title: 'Bước Nhảy Vọt Của Mùa',
      card_value: `+${bestClimber.climb} ELO`,
      card_sub_label: 'Tăng trưởng ELO',
      detail_rank_key: getRankName(higherElo),
      detail_elo: higherElo,
      detail_description: 'Tay vợt đang có mức bứt phá điểm ELO ấn tượng nhất kể từ đầu mùa giải.',
      detail_stats: [
        { label: 'Mức tăng ELO', value: `+${bestClimber.climb} ELO` },
        { label: 'Tổng trận mùa giải', value: `${bestClimber.st.total} trận` },
        { label: 'Thắng / Thua', value: `${bestClimber.st.wins}W - ${bestClimber.st.losses}L` },
        { label: 'Buổi tham gia', value: `${attMap.get(u.id) || 0} buổi` }
      ],
      is_auto: true,
      full_name: u.full_name,
      nickname: u.nickname,
      avatar_url: u.avatar_url
    });
  }

  // 6. Thành Viên Chăm Chỉ Nhất (Realtime Attendance)
  const topAtt = Array.from(attMap.entries())
    .filter(([uid, cnt]) => cnt > 0 && userMap.has(uid))
    .sort((a, b) => b[1] - a[1])[0];
  if (topAtt) {
    const [uid, cnt] = topAtt;
    const u = userMap.get(uid);
    const st = perUser.get(uid) || { total: 0, wins: 0, losses: 0 };
    const higherElo = Math.max(u.elo_doubles, u.elo_singles);
    liveItems.push({
      id: `live-active-${uid}`,
      season_id: season.id,
      user_id: uid,
      category: 'community',
      award_code: 'most_active_player',
      award_title: 'Thành Viên Chăm Chỉ Nhất',
      display_title: 'Thành Viên Chăm Chỉ Nhất',
      card_value: `${cnt} buổi`,
      card_sub_label: 'Số buổi tham gia',
      detail_rank_key: getRankName(higherElo),
      detail_elo: higherElo,
      detail_description: 'Đang dẫn đầu toàn CLB về số buổi điểm danh sinh hoạt trong mùa giải.',
      detail_stats: [
        { label: 'Buổi điểm danh', value: `${cnt} buổi` },
        { label: 'Tổng trận mùa giải', value: `${st.total} trận` },
        { label: 'Thắng / Thua', value: `${st.wins}W - ${st.losses}L` },
        { label: 'Tỷ lệ thắng', value: `${st.total > 0 ? ((st.wins / st.total) * 100).toFixed(1) : '0.0'}%` }
      ],
      is_auto: true,
      full_name: u.full_name,
      nickname: u.nickname,
      avatar_url: u.avatar_url
    });
  }

  // 7. Chiến Binh Cày Trận (Realtime Match Grinder)
  const topGrinder = Array.from(perUser.entries())
    .filter(([, st]) => st.total > 0)
    .sort((a, b) => b[1].total - a[1].total || b[1].wins - a[1].wins)[0];
  if (topGrinder) {
    const [uid, st] = topGrinder;
    const u = userMap.get(uid);
    const higherElo = Math.max(u.elo_doubles, u.elo_singles);
    liveItems.push({
      id: `live-grinder-${uid}`,
      season_id: season.id,
      user_id: uid,
      category: 'community',
      award_code: 'match_grinder',
      award_title: 'Chiến Binh Cày Trận',
      display_title: 'Chiến Binh Cày Trận',
      card_value: `${st.total} trận`,
      card_sub_label: 'Tổng số trận',
      detail_rank_key: getRankName(higherElo),
      detail_elo: higherElo,
      detail_description: 'Đang dẫn đầu toàn CLB về tổng số trận thi đấu chính thức trong mùa giải.',
      detail_stats: [
        { label: 'Tổng số trận', value: `${st.total} trận` },
        { label: 'Thắng / Thua', value: `${st.wins}W - ${st.losses}L` },
        { label: 'Tỷ lệ thắng', value: `${((st.wins / st.total) * 100).toFixed(1)}%` },
        { label: 'Buổi tham gia', value: `${attMap.get(uid) || 0} buổi` }
      ],
      is_auto: true,
      full_name: u.full_name,
      nickname: u.nickname,
      avatar_url: u.avatar_url
    });
  }

  // Gộp thêm các danh hiệu thủ công do Admin trao (nếu có)
  for (const m of manualRes.rows) {
    liveItems.push({
      ...m,
      display_title: m.award_title,
      card_value: m.metric_value || '',
      card_sub_label: m.metric_label || '',
      detail_description: m.award_description || '',
      detail_stats: []
    });
  }

  return {
    isLocked: false,
    isRealtime: true,
    competitive: liveItems.filter((r) => r.category === 'competitive'),
    community: liveItems.filter((r) => r.category === 'community'),
    all: liveItems
  };
}

const TOP_PODIUM_AWARD_CODES = new Set([
  'season_champion_doubles',
  'top_2_doubles',
  'top_3_doubles',
  'season_champion_singles',
  'top_2_singles',
  'top_3_singles',
]);

async function getSeasonHallOfFame(seasonId, options = {}) {
  const { includeAllForAdmin = false } = options || {};
  const season = await getSeasonById(seasonId);
  if (!season) throw new Error('Không tìm thấy mùa giải.');

  const isRecapPublished = Boolean(season.recap_published_at);
  const shouldRestrictToTopPodium = !includeAllForAdmin && !isRecapPublished;

  const isLocked = Boolean(
    season.is_data_locked ||
    season.status === 'CLOSED' ||
    (season.status === 'CLOSING' && season.recap_published_at)
  );

  const applyVisibilityFilter = (payload) => {
    if (!shouldRestrictToTopPodium) {
      return { ...payload, isRecapPublished, specialAwardsHidden: false };
    }
    const onlyTop = (payload.all || []).filter((item) =>
      TOP_PODIUM_AWARD_CODES.has(String(item.award_code || '').toLowerCase())
    );
    return {
      ...payload,
      isRecapPublished: false,
      specialAwardsHidden: true,
      competitive: onlyTop,
      community: [],
      all: onlyTop,
    };
  };

  // Khi mùa giải đang diễn ra (chưa khóa dữ liệu), cập nhật Vinh danh liên tục theo REALTIME!
  if (!isLocked) {
    const livePayload = await computeLiveRealtimeHallOfFame(season);
    return applyVisibilityFilter(livePayload);
  }

  const res = await db.query(
    `SELECT a.*,
            u.full_name, u.nickname, u.avatar_url,
            COALESCE(u.elo_doubles, 1000) AS live_elo_doubles,
            COALESCE(u.elo_singles, 1000) AS live_elo_singles,
            p.full_name AS partner_full_name, p.nickname AS partner_nickname, p.avatar_url AS partner_avatar_url,
            ss.reward_rank, ss.reward_elo, ss.reward_mode,
            ss.total_matches, ss.total_wins, ss.total_losses, ss.overall_win_rate,
            ss.doubles_end_elo, ss.doubles_elo_change, ss.doubles_final_rank, ss.doubles_position,
            ss.doubles_matches, ss.doubles_wins, ss.doubles_losses, ss.doubles_win_rate,
            ss.singles_end_elo, ss.singles_elo_change, ss.singles_final_rank, ss.singles_position,
            ss.singles_matches, ss.singles_wins, ss.singles_losses, ss.singles_win_rate,
            ss.valid_attendance_sessions, ss.active_weeks, ss.longest_win_streak,
            ss.top_teammates
     FROM season_achievements a
     JOIN users u ON a.user_id = u.id
     LEFT JOIN users p ON a.partner_user_id = p.id
     LEFT JOIN season_statistics ss ON ss.season_id = a.season_id AND ss.user_id = a.user_id
     WHERE a.season_id = $1
     ORDER BY
       CASE a.category WHEN 'competitive' THEN 1 ELSE 2 END,
       CASE a.award_code
         WHEN 'season_champion_doubles' THEN 1
         WHEN 'top_2_doubles' THEN 2
         WHEN 'top_3_doubles' THEN 3
         WHEN 'season_champion_singles' THEN 4
         WHEN 'top_2_singles' THEN 5
         WHEN 'top_3_singles' THEN 6
         WHEN 'best_duo' THEN 7
         WHEN 'win_streak_king' THEN 8
         WHEN 'biggest_climber' THEN 9
         WHEN 'most_active_player' THEN 10
         WHEN 'match_grinder' THEN 11
         ELSE 50
       END,
       a.created_at ASC`,
    [seasonId]
  );

  const enriched = res.rows.map((row) => {
    const code = String(row.award_code || '').toLowerCase();
    let cardBadge = null;
    let cardValue = row.metric_value || '';
    let cardSubLabel = row.metric_label || '';
    let detailRankKey = row.reward_rank || getRankName(row.reward_elo || row.live_elo_doubles || 1000);
    let detailElo = row.reward_elo || row.live_elo_doubles || 1000;
    let detailDescription = row.award_description || '';
    const detailStats = [];

    // 1. Cặp đôi ăn ý nhất mùa (chỉ hiện số trận đánh cùng ở ngoài; khi bấm vào hiện chi tiết trận/thắng/thua/% + mô tả)
    if (code === 'best_duo' || row.partner_user_id) {
      const mates = Array.isArray(row.top_teammates) ? row.top_teammates : [];
      const mate =
        mates.find((m) => String(m.user_id) === String(row.partner_user_id)) || mates[0] || null;
      const duoMatches = mate ? Number(mate.matches_together) || 0 : parseInt(row.metric_value, 10) || 0;
      const duoWins = mate ? Number(mate.wins_together) || 0 : 0;
      const duoLosses = Math.max(0, duoMatches - duoWins);
      const duoWinRate =
        mate && mate.win_rate_together !== undefined
          ? Number(mate.win_rate_together)
          : duoMatches > 0
          ? Math.round((duoWins / duoMatches) * 100)
          : 0;

      cardBadge = 'CẶP BÀI TRÙNG';
      cardValue = `${duoMatches} Trận`;
      cardSubLabel = 'Đánh cùng nhau';
      detailRankKey = null; // Giải cặp đôi không gắn 1 cá nhân đơn lẻ
      detailDescription =
        `Bộ đôi ${row.full_name} & ${row.partner_full_name || 'đồng đội'} đã sát cánh ăn ý nhất mùa giải với tổng cộng ${duoMatches} trận đứng chung sân, giành ${duoWins} chiến thắng (${duoWinRate}% tỷ lệ thắng).`;

      detailStats.push(
        { label: 'Đánh cùng nhau', value: `${duoMatches} trận` },
        { label: 'Số trận thắng', value: `${duoWins} thắng` },
        { label: 'Số trận thua', value: `${duoLosses} thua` },
        { label: 'Tỷ lệ thắng cặp', value: `${duoWinRate}%` }
      );
    }
    // 2. Top 1 / Top 2 / Top 3 BXH Đôi hoặc Đơn (ở ngoài chỉ hiện Top 1/2/3 + điểm ELO; bấm vào hiện mức Rank, số trận, thắng/thua, tỷ lệ thắng...)
    else if (
      code === 'season_champion_doubles' ||
      code === 'top_2_doubles' ||
      code === 'top_3_doubles' ||
      code === 'season_champion_singles' ||
      code === 'top_2_singles' ||
      code === 'top_3_singles'
    ) {
      const isSingles = code.endsWith('_singles');
      const pos = code.startsWith('season_champion')
        ? 1
        : code.startsWith('top_2')
        ? 2
        : 3;
      const modeElo = isSingles
        ? (row.singles_end_elo ?? row.live_elo_singles ?? 1000)
        : (row.doubles_end_elo ?? row.live_elo_doubles ?? 1000);
      const modeMatches = isSingles ? (row.singles_matches ?? 0) : (row.doubles_matches ?? 0);
      const modeWins = isSingles ? (row.singles_wins ?? 0) : (row.doubles_wins ?? 0);
      const modeLosses = isSingles ? (row.singles_losses ?? 0) : (row.doubles_losses ?? 0);
      const modeWinRate = isSingles ? Number(row.singles_win_rate ?? 0) : Number(row.doubles_win_rate ?? 0);
      const modeDelta = isSingles ? Number(row.singles_elo_change ?? 0) : Number(row.doubles_elo_change ?? 0);

      cardBadge = `TOP ${pos}`;
      cardValue = `${modeElo} ELO`;
      cardSubLabel = isSingles ? 'BXH Nội dung Đơn' : 'BXH Nội dung Đôi';
      detailRankKey = getRankName(modeElo);
      detailElo = modeElo;

      detailStats.push(
        { label: 'Thứ hạng mùa', value: `Top ${pos} ${isSingles ? 'Đơn' : 'Đôi'}` },
        { label: 'Điểm ELO', value: `${modeElo} (${modeDelta >= 0 ? `+${modeDelta}` : modeDelta})` },
        { label: 'Số trận / Thắng - Thua', value: `${modeMatches} trận (${modeWins}W - ${modeLosses}L)` },
        { label: 'Tỷ lệ thắng', value: `${modeWinRate.toFixed(1)}%` }
      );
    }
    // 3. Các danh hiệu khác (Chuỗi thắng, Nhảy vọt ELO, Chăm chỉ, Cày trận, Danh hiệu cộng đồng)
    else {
      if (row.total_matches !== null && row.total_matches !== undefined) {
        detailStats.push(
          { label: 'Tổng trận mùa giải', value: `${row.total_matches} trận` },
          { label: 'Thắng / Thua', value: `${row.total_wins || 0}W - ${row.total_losses || 0}L` },
          { label: 'Tỷ lệ thắng', value: `${Number(row.overall_win_rate || 0).toFixed(1)}%` },
          { label: 'Buổi tham gia', value: `${row.valid_attendance_sessions || 0} buổi` }
        );
      }
    }

    // Chuẩn hóa tiêu đề hiển thị ngoài thẻ cho đồng bộ (Top 1 BXH Đánh Đôi thay vì lệch kiểu chữ)
    let displayTitle = row.award_title;
    if (code === 'season_champion_doubles') displayTitle = 'Top 1 BXH Đánh Đôi';
    if (code === 'season_champion_singles') displayTitle = 'Top 1 BXH Đánh Đơn';

    return {
      ...row,
      display_title: displayTitle,
      card_badge: cardBadge,
      card_value: cardValue,
      card_sub_label: cardSubLabel,
      detail_rank_key: detailRankKey,
      detail_elo: detailElo,
      detail_description: detailDescription,
      detail_stats: detailStats
    };
  });

  return applyVisibilityFilter({
    isLocked: true,
    isRealtime: false,
    competitive: enriched.filter((r) => r.category === 'competitive'),
    community: enriched.filter((r) => r.category === 'community'),
    all: enriched
  });
}

async function upsertManualAchievement(seasonId, {
  user_id, partner_user_id = null, category = 'community',
  award_code, award_title, award_description = '', metric_label = '', metric_value = ''
}, adminId) {
  if (!user_id || !award_title) throw new Error('Thiếu thành viên hoặc tên danh hiệu.');
  const code = (award_code && String(award_code).trim()) || `custom_${Date.now()}`;
  const res = await db.query(
    `INSERT INTO season_achievements (
       season_id, user_id, partner_user_id, category, award_code, award_title,
       award_description, metric_label, metric_value, is_auto, assigned_by
     ) VALUES ($1, $2::uuid, $3::uuid, $4, $5, $6, $7, $8, $9, FALSE, $10::uuid)
     ON CONFLICT (season_id, award_code, user_id)
     DO UPDATE SET
       award_title = EXCLUDED.award_title,
       award_description = EXCLUDED.award_description,
       metric_label = EXCLUDED.metric_label,
       metric_value = EXCLUDED.metric_value,
       partner_user_id = EXCLUDED.partner_user_id,
       assigned_by = EXCLUDED.assigned_by
     RETURNING *`,
    [seasonId, user_id, partner_user_id || null, category, code, award_title, award_description, metric_label, metric_value, adminId || null]
  );

  await logSeasonAudit(null, {
    seasonId,
    adminId,
    action: 'ASSIGN_ACHIEVEMENT',
    afterState: res.rows[0],
    details: `Trao danh hiệu "${award_title}" cho user ${user_id}`
  });
  return res.rows[0];
}

async function deleteAchievement(seasonId, awardId, adminId) {
  const res = await db.query(
    `DELETE FROM season_achievements WHERE id = $1::uuid AND season_id = $2 RETURNING *`,
    [awardId, seasonId]
  );
  if (res.rows.length === 0) throw new Error('Không tìm thấy danh hiệu.');
  await logSeasonAudit(null, {
    seasonId,
    adminId,
    action: 'DELETE_ACHIEVEMENT',
    beforeState: res.rows[0],
    details: `Gỡ danh hiệu "${res.rows[0].award_title}"`
  });
  return { success: true };
}

async function listSeasonRecapsForAdmin(seasonId, { search = '', onlyEligible = false } = {}) {
  const params = [seasonId];
  const clauses = ['ss.season_id = $1'];
  if (onlyEligible) clauses.push('ss.reward_eligible = true');
  if (search && search.trim()) {
    params.push(`%${search.trim().toLowerCase()}%`);
    clauses.push(`(LOWER(u.full_name) LIKE $${params.length} OR COALESCE(u.phone_zalo, '') LIKE $${params.length})`);
  }

  const res = await db.query(
    `SELECT ss.*, u.full_name, u.nickname, u.phone_zalo, u.avatar_url, u.role
     FROM season_statistics ss
     JOIN users u ON ss.user_id = u.id
     WHERE ${clauses.join(' AND ')}
     ORDER BY ss.reward_elo DESC NULLS LAST, ss.total_matches DESC`,
    params
  );

  return res.rows.map(r => ({
    ...r,
    reward_rank_label: getRankLabel(r.reward_elo || 1000)
  }));
}

async function getSeasonAuditLogs(seasonId) {
  const res = await db.query(
    `SELECT l.*, u.full_name AS admin_name
     FROM season_audit_logs l
     LEFT JOIN users u ON l.admin_id = u.id
     WHERE l.season_id = $1
     ORDER BY l.created_at DESC
     LIMIT 100`,
    [seasonId]
  );
  return res.rows;
}

module.exports = {
  MIN_ATTENDANCE_FOR_REWARD,
  MIN_MATCHES_FOR_REWARD,
  calculateSeasonResetElo,
  selectHigherRankReward,
  suggestEndDatePlus3Months,
  listSeasons,
  getSeasonById,
  getCurrentSeasonOverview,
  createSeason,
  updateSeason,
  toggleSeasonVisibility,
  setDefaultDisplaySeason,
  activateSeason,
  initiateCloseSeason,
  togglePublishRecap,
  unlockOrReopenSeason,
  finalizeCloseWithoutReset,
  queryRecapEligibleUsers,
  startGenerateRecapJob,
  getProcessingStatus,
  previewSeasonReset,
  executeSeasonReset,
  getSeasonCenterSummary,
  getSeasonLeaderboard,
  getSavedUserRecap,
  toggleRecapPrivacy,
  toggleGalleryFeatured,
  getSeasonGallery,
  addGalleryHearts,
  listGalleryComments,
  addGalleryComment,
  deleteGalleryComment,
  listMyCommentNotifications,
  markCommentNotificationsRead,
  listRewardTemplates,
  createRewardTemplate,
  updateRewardTemplate,
  deleteRewardTemplate,
  listSeasonRewards,
  createSeasonReward,
  updateSeasonReward,
  deleteSeasonReward,
  claimSeasonReward,
  listSeasonClaims,
  markClaimDelivered,
  getSeasonHallOfFame,
  upsertManualAchievement,
  deleteAchievement,
  listSeasonRecapsForAdmin,
  getSeasonAuditLogs
};
