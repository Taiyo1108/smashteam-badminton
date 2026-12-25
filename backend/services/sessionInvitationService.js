const db = require('../db');
const { SLOT_OCCUPYING_STATUSES, getSessionCapacity } = require('./sessionCapacityService');
const { reserveSession } = require('./sessionReservationService');

const DEFAULT_INVITE_MESSAGE =
  'Tối nay có lịch đánh cầu cùng Smash Team nè! Đi chung với mình không? 🏸';

const MAX_BATCH_INVITEES = 30;
const MAX_INVITES_PER_SESSION_PER_USER = 120;
const MAX_MESSAGE_LENGTH = 240;

// In-memory sliding-window anti-spam rate limiter (per userId)
const rateLimitBuckets = new Map();
const RATE_WINDOW_MS = 15 * 1000; // 15s window
const RATE_MAX_REQUESTS = 12; // tối đa 12 lượt bấm gửi trong 15 giây

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidUuid(val) {
  return typeof val === 'string' && UUID_REGEX.test(val.trim());
}

// Biểu thức SQL bỏ dấu Tiếng Việt để tìm kiếm mượt mà không phụ thuộc extension unaccent
const VN_ACCENT_FROM =
  'àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ';
const VN_ACCENT_TO =
  'aaaaaaaaaaaaaaaaaeeeeeeeeeeeiiiiiooooooooooooooooouuuuuuuuuuuyyyyyd';

function normalizeVnTextJs(str) {
  if (!str) return '';
  return String(str)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .trim();
}

function createAppError(message, statusCode = 400, code = 'BAD_REQUEST') {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

function checkInviteRateLimit(userId) {
  const now = Date.now();
  const prev = rateLimitBuckets.get(userId) || [];
  const active = prev.filter((ts) => now - ts < RATE_WINDOW_MS);
  if (active.length >= RATE_MAX_REQUESTS) {
    throw createAppError(
      'Bạn đang gửi lời mời quá nhanh. Vui lòng đợi vài giây rồi thử lại.',
      429,
      'RATE_LIMITED'
    );
  }
  active.push(now);
  rateLimitBuckets.set(userId, active);
}

function resetInviteRateLimit(userId = null) {
  if (userId) {
    rateLimitBuckets.delete(userId);
  } else {
    rateLimitBuckets.clear();
  }
}

function computeSessionLifecycle(session) {
  const now = new Date();
  const tStart = session.session_start
    ? new Date(session.session_start)
    : new Date(session.date_time);
  const tEnd = session.session_end
    ? new Date(session.session_end)
    : new Date(tStart.getTime() + 2 * 3600000);
  const resOpen = session.reservation_open_at
    ? new Date(session.reservation_open_at)
    : new Date(tStart.getTime() - 3 * 86400000);
  const resDeadline = session.reservation_deadline
    ? new Date(session.reservation_deadline)
    : new Date(tStart.getTime() - 2 * 3600000);

  const isClosed = Boolean(session.is_closed);
  const isEnded = now >= tEnd;
  const isDeadlinePassed = now >= resDeadline;
  // Không giới hạn thời gian đăng ký sớm — mở ngay từ khi buổi đánh được tạo cho đến hạn chót
  const isOpenWindow = !isDeadlinePassed && !isClosed && !isEnded;

  return {
    now,
    tStart,
    tEnd,
    resOpen,
    resDeadline,
    isClosed,
    isEnded,
    isDeadlinePassed,
    isOpenWindow,
    // Có thể gửi lời mời mới khi buổi tập chưa bị đóng, chưa kết thúc và chưa qua hạn đăng ký
    canInviteNow: !isClosed && !isEnded && !isDeadlinePassed,
  };
}

/**
 * Chuyển đổi trạng thái lời mời sang trạng thái HIỂN THỊ CHO NGƯỜI GỬI (PRIVACY-FIRST)
 * Tuyệt đối KHÔNG tiết lộ người nhận đã đăng ký (ACCEPTED) hay từ chối (DECLINED),
 * cả hai đều gom thành 'RESPONDED' ("Đã phản hồi").
 */
function toSenderPrivacySafeStatus(rawStatus, lifecycle) {
  if (rawStatus === 'CANCELLED' || lifecycle.isClosed) {
    return 'EXPIRED';
  }
  if (rawStatus === 'ACCEPTED' || rawStatus === 'DECLINED') {
    return 'RESPONDED';
  }
  if (rawStatus === 'EXPIRED' || lifecycle.isEnded || lifecycle.isDeadlinePassed) {
    return 'EXPIRED';
  }
  if (rawStatus === 'VIEWED') {
    return 'VIEWED';
  }
  return 'PENDING';
}

/**
 * Trạng thái hiệu lực cho chính NGƯỜI NHẬN xem lời mời của họ
 */
function toRecipientEffectiveStatus(rawStatus, lifecycle) {
  if (rawStatus === 'CANCELLED' || lifecycle.isClosed) {
    return 'CANCELLED';
  }
  if (rawStatus === 'ACCEPTED' || rawStatus === 'DECLINED') {
    return rawStatus;
  }
  if (rawStatus === 'EXPIRED' || lifecycle.isEnded || lifecycle.isDeadlinePassed) {
    return 'EXPIRED';
  }
  return rawStatus; // PENDING hoặc VIEWED
}

/**
 * Kiểm tra buổi sinh hoạt tồn tại và kiểm tra người dùng hiện tại có đã đăng ký buổi sinh hoạt hay không
 */
async function verifyInviterEligibility(client, sessionId, userId, { requireCanInviteNow = true } = {}) {
  if (!isValidUuid(sessionId)) {
    throw createAppError('Mã buổi sinh hoạt không hợp lệ.', 400, 'INVALID_SESSION_ID');
  }
  if (!isValidUuid(userId)) {
    throw createAppError('Mã tài khoản không hợp lệ.', 401, 'INVALID_USER_ID');
  }

  const sessionRes = await client.query(
    `SELECT id, title, location, date_time, session_start, session_end,
            reservation_open_at, reservation_deadline, capacity, is_closed
     FROM sessions
     WHERE id = $1::uuid`,
    [sessionId]
  );
  if (sessionRes.rows.length === 0) {
    throw createAppError('Không tìm thấy buổi sinh hoạt này.', 404, 'SESSION_NOT_FOUND');
  }
  const session = sessionRes.rows[0];
  const lifecycle = computeSessionLifecycle(session);

  const userRes = await client.query(
    `SELECT id, full_name, role, status, COALESCE(is_blocked, FALSE) AS is_blocked, deleted_at
     FROM users
     WHERE id = $1::uuid`,
    [userId]
  );
  if (
    userRes.rows.length === 0 ||
    userRes.rows[0].deleted_at ||
    userRes.rows[0].status !== 'active' ||
    userRes.rows[0].is_blocked
  ) {
    throw createAppError('Tài khoản không hợp lệ hoặc đã bị khóa.', 403, 'USER_BLOCKED');
  }

  const eligRes = await client.query(
    `SELECT
       EXISTS (
         SELECT 1 FROM attendances
         WHERE session_id = $1::uuid AND user_id = $2::uuid AND status = ANY($3::varchar[])
       ) AS is_registered,
       EXISTS (
         SELECT 1 FROM session_waitlist
         WHERE session_id = $1::uuid AND user_id = $2::uuid AND status IN ('WAITING', 'OFFERED')
       ) AS is_waitlisted`,
    [sessionId, userId, SLOT_OCCUPYING_STATUSES]
  );
  const isInviterRegistered = Boolean(eligRes.rows[0]?.is_registered);
  const isInviterWaitlisted = Boolean(eligRes.rows[0]?.is_waitlisted);

  if (!isInviterRegistered && !isInviterWaitlisted) {
    throw createAppError(
      'Chỉ thành viên đã đăng ký buổi đánh hoặc đang trong hàng chờ mới được gửi lời mời rủ bạn bè.',
      403,
      'INVITER_NOT_REGISTERED'
    );
  }

  if (requireCanInviteNow && !lifecycle.canInviteNow) {
    if (lifecycle.isClosed) {
      throw createAppError('Buổi sinh hoạt này đã bị đóng hoặc hủy, không thể gửi lời mời.', 400, 'SESSION_CLOSED');
    }
    if (lifecycle.isEnded) {
      throw createAppError('Buổi sinh hoạt này đã kết thúc, không thể gửi lời mời.', 400, 'SESSION_ENDED');
    }
    throw createAppError('Buổi sinh hoạt đã qua hạn đăng ký, không thể gửi lời mời mới.', 400, 'DEADLINE_PASSED');
  }

  return { session, lifecycle, inviter: userRes.rows[0] };
}

/**
 * 1. SMART INVITE CANDIDATES (GET /api/sessions/:id/invite-candidates)
 * - Ưu tiên sắp xếp theo tổng số set thực tế đã từng thi đấu cùng (cả đồng đội & đối thủ, đơn & đôi)
 * - Bằng số set -> lần đánh cùng gần nhất -> tên A-Z
 * - PRIVACY-FIRST: Không bao giờ truy vấn hay trả trạng thái đăng ký của thành viên khác!
 */
async function getInviteCandidates(
  sessionId,
  inviterId,
  { search = '', filter = 'all', page = 1, limit = 25 } = {}
) {
  const client = await db.connect();
  try {
    const { session, lifecycle } = await verifyInviterEligibility(client, sessionId, inviterId, {
      requireCanInviteNow: false,
    });

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 25));
    const offset = (pageNum - 1) * limitNum;

    const normalizedFilter = ['all', 'played', 'unplayed'].includes(filter) ? filter : 'all';
    const rawSearch = String(search || '').trim();
    const normSearch = normalizeVnTextJs(rawSearch);

    // Một truy vấn SQL duy nhất (0 N+1) tính số set đánh cùng hợp lệ + lọc + phân trang + đếm tab
    const sql = `
      WITH my_sets AS (
        SELECT m.id, m.created_at,
               m.player1_id, m.player1_partner_id, m.player2_id, m.player2_partner_id
        FROM matches m
        WHERE m.status = 'approved'
          AND m.winner_id IS NOT NULL
          AND (COALESCE(m.score_p1, 0) > 0 OR COALESCE(m.score_p2, 0) > 0)
          AND (
            m.player1_id = $1::uuid
            OR m.player1_partner_id = $1::uuid
            OR m.player2_id = $1::uuid
            OR m.player2_partner_id = $1::uuid
          )
      ),
      co_appearances AS (
        SELECT DISTINCT ms.id AS match_id, ms.created_at, p.other_user_id
        FROM my_sets ms
        CROSS JOIN LATERAL (
          VALUES
            (ms.player1_id),
            (ms.player1_partner_id),
            (ms.player2_id),
            (ms.player2_partner_id)
        ) AS p(other_user_id)
        WHERE p.other_user_id IS NOT NULL
          AND p.other_user_id != $1::uuid
      ),
      shared_stats AS (
        SELECT other_user_id,
               COUNT(*)::int AS sets_played_together,
               MAX(created_at) AS last_played_together_at
        FROM co_appearances
        GROUP BY other_user_id
      ),
      eligible_members AS (
        SELECT
          u.id,
          u.full_name,
          u.nickname,
          u.avatar_url,
          u.selected_avatar_frame,
          COALESCE(ss.sets_played_together, 0)::int AS sets_played_together,
          ss.last_played_together_at,
          EXISTS (
            SELECT 1
            FROM session_invitations si
            WHERE si.session_id = $2::uuid
              AND si.inviter_id = $1::uuid
              AND si.invitee_id = u.id
          ) AS already_invited_by_me
        FROM users u
        LEFT JOIN shared_stats ss ON ss.other_user_id = u.id
        WHERE u.id != $1::uuid
          AND u.status = 'active'
          AND COALESCE(u.is_blocked, FALSE) = FALSE
          AND u.deleted_at IS NULL
          AND u.role IN ('member', 'admin', 'guest')
          AND u.full_name != 'Super Admin'
          AND (u.phone_zalo IS NULL OR u.phone_zalo != '0999999999')
          AND (
            $3::text = ''
            OR LOWER(u.full_name) LIKE '%' || LOWER($3::text) || '%'
            OR LOWER(COALESCE(u.nickname, '')) LIKE '%' || LOWER($3::text) || '%'
            OR TRANSLATE(LOWER(u.full_name), '${VN_ACCENT_FROM}', '${VN_ACCENT_TO}') LIKE '%' || $4::text || '%'
            OR TRANSLATE(LOWER(COALESCE(u.nickname, '')), '${VN_ACCENT_FROM}', '${VN_ACCENT_TO}') LIKE '%' || $4::text || '%'
          )
      ),
      counts_cte AS (
        SELECT
          COUNT(*)::int AS all_count,
          COUNT(*) FILTER (WHERE sets_played_together > 0)::int AS played_count,
          COUNT(*) FILTER (WHERE sets_played_together = 0)::int AS unplayed_count
        FROM eligible_members
      ),
      filtered_members AS (
        SELECT *
        FROM eligible_members
        WHERE (
          $5::text = 'all'
          OR ($5::text = 'played' AND sets_played_together > 0)
          OR ($5::text = 'unplayed' AND sets_played_together = 0)
        )
        ORDER BY
          sets_played_together DESC,
          last_played_together_at DESC NULLS LAST,
          full_name ASC,
          id ASC
      )
      SELECT
        (SELECT row_to_json(c) FROM counts_cte c) AS counts,
        (SELECT COUNT(*)::int FROM filtered_members) AS filtered_total,
        COALESCE(
          (
            SELECT json_agg(row_to_json(fm))
            FROM (
              SELECT *
              FROM filtered_members
              LIMIT $6::int OFFSET $7::int
            ) fm
          ),
          '[]'::json
        ) AS candidates;
    `;

    const res = await client.query(sql, [
      inviterId,
      sessionId,
      rawSearch,
      normSearch,
      normalizedFilter,
      limitNum,
      offset,
    ]);

    const row = res.rows[0] || {};
    const counts = row.counts || { all_count: 0, played_count: 0, unplayed_count: 0 };
    const total = Number(row.filtered_total || 0);
    const candidates = Array.isArray(row.candidates) ? row.candidates : [];

    return {
      session: {
        id: session.id,
        title: session.title,
        location: session.location,
        session_start: session.session_start || session.date_time,
        can_invite_now: lifecycle.canInviteNow,
      },
      default_message: DEFAULT_INVITE_MESSAGE,
      filter: normalizedFilter,
      search: rawSearch,
      counts: {
        all: Number(counts.all_count || 0),
        played: Number(counts.played_count || 0),
        unplayed: Number(counts.unplayed_count || 0),
      },
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        total_pages: Math.ceil(total / limitNum),
        has_more: offset + candidates.length < total,
      },
      // PRIVACY-FIRST: Chỉ chứa thông tin hồ sơ cơ bản, sets_played_together và already_invited_by_me
      candidates,
    };
  } finally {
    client.release();
  }
}

/**
 * 2. GỬI LỜI MỜI HÀNG LOẠT (POST /api/sessions/:id/invitations)
 * - Hỗ trợ xử lý từng người nhận độc lập (partial-success safe), chống trùng lặp idempotent,
 *   không lộ trạng thái đăng ký của người nhận!
 */
async function sendSessionInvitations(sessionId, inviterId, { inviteeIds = [], message = '' } = {}) {
  checkInviteRateLimit(inviterId);

  if (!Array.isArray(inviteeIds) || inviteeIds.length === 0) {
    throw createAppError('Vui lòng chọn ít nhất một đồng đội để gửi lời mời.', 400, 'EMPTY_INVITEES');
  }

  // Khử trùng lặp trong cùng 1 request nhưng vẫn phân loại kết quả rõ ràng
  const uniqueRequested = Array.from(
    new Set(inviteeIds.map((id) => String(id || '').trim()).filter(Boolean))
  );

  if (uniqueRequested.length > MAX_BATCH_INVITEES) {
    throw createAppError(
      `Mỗi lần chỉ được gửi tối đa ${MAX_BATCH_INVITEES} lời mời. Vui lòng chia nhỏ danh sách.`,
      400,
      'BATCH_LIMIT_EXCEEDED'
    );
  }

  const rawTrimmedMsg = String(message || '').trim().slice(0, MAX_MESSAGE_LENGTH);
  const cleanMessage = rawTrimmedMsg.length > 0 ? rawTrimmedMsg : null;

  const client = await db.connect();
  try {
    await client.query('BEGIN');

    await verifyInviterEligibility(client, sessionId, inviterId, {
      requireCanInviteNow: true,
    });

    // Kiểm tra tổng hạn mức lời mời của user trong buổi này để chống spam hàng loạt
    const quotaRes = await client.query(
      `SELECT COUNT(*)::int AS sent_count
       FROM session_invitations
       WHERE session_id = $1::uuid AND inviter_id = $2::uuid`,
      [sessionId, inviterId]
    );
    const currentSentCount = Number(quotaRes.rows[0]?.sent_count || 0);
    if (currentSentCount + uniqueRequested.length > MAX_INVITES_PER_SESSION_PER_USER) {
      throw createAppError(
        `Bạn đã đạt giới hạn tối đa (${MAX_INVITES_PER_SESSION_PER_USER}) lời mời cho buổi sinh hoạt này.`,
        429,
        'SESSION_INVITE_QUOTA_EXCEEDED'
      );
    }

    const failed = [];
    const skippedDuplicates = [];
    const candidateUuids = [];

    for (const rawId of uniqueRequested) {
      if (!isValidUuid(rawId)) {
        failed.push({
          invitee_id: rawId,
          reason: 'INVALID_USER_ID',
          message: 'Mã thành viên không hợp lệ.',
        });
        continue;
      }
      if (rawId.toLowerCase() === String(inviterId).toLowerCase()) {
        failed.push({
          invitee_id: rawId,
          reason: 'SELF_INVITE',
          message: 'Không thể tự gửi lời mời cho chính mình.',
        });
        continue;
      }
      candidateUuids.push(rawId.toLowerCase());
    }

    const sent = [];

    if (candidateUuids.length > 0) {
      // Tra cứu toàn bộ user hợp lệ trong 1 query
      const validUsersRes = await client.query(
        `SELECT id, full_name, nickname, avatar_url, status,
                COALESCE(is_blocked, FALSE) AS is_blocked, deleted_at, role
         FROM users
         WHERE id = ANY($1::uuid[])`,
        [candidateUuids]
      );
      const userMap = new Map(validUsersRes.rows.map((u) => [String(u.id).toLowerCase(), u]));

      // Tra cứu các lời mời đã gửi trước đó của chính inviterId trong buổi này
      const existingInvRes = await client.query(
        `SELECT invitee_id
         FROM session_invitations
         WHERE session_id = $1::uuid
           AND inviter_id = $2::uuid
           AND invitee_id = ANY($3::uuid[])`,
        [sessionId, inviterId, candidateUuids]
      );
      const existingSet = new Set(
        existingInvRes.rows.map((r) => String(r.invitee_id).toLowerCase())
      );

      const toInsertIds = [];
      for (const targetId of candidateUuids) {
        const u = userMap.get(targetId);
        if (!u || u.deleted_at || !['member', 'admin', 'guest'].includes(u.role)) {
          failed.push({
            invitee_id: targetId,
            reason: 'USER_NOT_FOUND',
            message: 'Tài khoản thành viên không tồn tại.',
          });
          continue;
        }
        if (u.status !== 'active' || u.is_blocked) {
          failed.push({
            invitee_id: targetId,
            reason: 'USER_INACTIVE',
            message: `Tài khoản "${u.full_name}" hiện không hoạt động.`,
          });
          continue;
        }
        if (existingSet.has(targetId)) {
          skippedDuplicates.push({
            invitee_id: targetId,
            full_name: u.full_name,
            reason: 'ALREADY_INVITED',
            message: `Bạn đã gửi lời mời cho ${u.full_name} trước đó.`,
          });
          continue;
        }
        toInsertIds.push(targetId);
      }

      if (toInsertIds.length > 0) {
        // Batch INSERT an toàn với ON CONFLICT DO NOTHING chống race condition khi bấm đúp đồng thời
        const insertRes = await client.query(
          `INSERT INTO session_invitations (session_id, inviter_id, invitee_id, message, status)
           SELECT $1::uuid, $2::uuid, unnest($3::uuid[]), $4::text, 'PENDING'
           ON CONFLICT (session_id, inviter_id, invitee_id) DO NOTHING
           RETURNING id, invitee_id, created_at`,
          [sessionId, inviterId, toInsertIds, cleanMessage]
        );

        const insertedMap = new Map(
          insertRes.rows.map((r) => [String(r.invitee_id).toLowerCase(), r])
        );

        for (const targetId of toInsertIds) {
          const u = userMap.get(targetId);
          const inserted = insertedMap.get(targetId);
          if (inserted) {
            sent.push({
              invitation_id: inserted.id,
              invitee_id: targetId,
              full_name: u.full_name,
              nickname: u.nickname,
              avatar_url: u.avatar_url,
              status: 'PENDING',
              created_at: inserted.created_at,
            });
          } else {
            skippedDuplicates.push({
              invitee_id: targetId,
              full_name: u?.full_name || '',
              reason: 'ALREADY_INVITED',
              message: 'Đã gửi lời mời trước đó.',
            });
          }
        }
      }
    }

    await client.query('COMMIT');

    // Nếu không gửi được bất kỳ ai VÀ không có duplicate (tức là toàn bộ ID lỗi như tự mời / user ảo) -> trả 400
    if (sent.length === 0 && skippedDuplicates.length === 0 && failed.length > 0) {
      throw createAppError(failed[0].message, 400, failed[0].reason);
    }

    return {
      success: true,
      message:
        sent.length > 0
          ? `Đã gửi lời mời thành công đến ${sent.length} đồng đội!`
          : 'Tất cả đồng đội được chọn đều đã được bạn mời trước đó.',
      summary: {
        requested_count: uniqueRequested.length,
        sent_count: sent.length,
        duplicate_count: skippedDuplicates.length,
        failed_count: failed.length,
      },
      sent,
      skipped_duplicates: skippedDuplicates,
      failed,
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * 3. THEO DÕI LỜI MỜI ĐÃ GỬI (GET /api/sessions/:id/invitations/sent)
 * - Cho phép xem nếu user đang đăng ký buổi tập HOẶC đã từng gửi lời mời cho buổi tập này (kể cả sau khi hủy giữ chỗ)
 * - PRIVACY-FIRST: Chỉ trả trạng thái của lời mời ('PENDING' | 'VIEWED' | 'RESPONDED' | 'EXPIRED'),
 *   TUYỆT ĐỐI KHÔNG trả trạng thái đăng ký hay ACCEPTED/DECLINED của người nhận!
 */
async function getSentInvitations(sessionId, inviterId) {
  if (!isValidUuid(sessionId)) {
    throw createAppError('Mã buổi sinh hoạt không hợp lệ.', 400, 'INVALID_SESSION_ID');
  }

  const sessionRes = await db.query(
    `SELECT id, title, location, date_time, session_start, session_end,
            reservation_open_at, reservation_deadline, is_closed
     FROM sessions
     WHERE id = $1::uuid`,
    [sessionId]
  );
  if (sessionRes.rows.length === 0) {
    throw createAppError('Không tìm thấy buổi sinh hoạt này.', 404, 'SESSION_NOT_FOUND');
  }
  const session = sessionRes.rows[0];
  const lifecycle = computeSessionLifecycle(session);

  const [attRes, wlRes, sentRes] = await Promise.all([
    db.query(
      `SELECT status FROM attendances WHERE session_id = $1::uuid AND user_id = $2::uuid`,
      [sessionId, inviterId]
    ),
    db.query(
      `SELECT status FROM session_waitlist WHERE session_id = $1::uuid AND user_id = $2::uuid AND status IN ('WAITING', 'OFFERED')`,
      [sessionId, inviterId]
    ),
    db.query(
      `SELECT
         si.id,
         si.invitee_id,
         si.message,
         si.status AS raw_status,
         si.created_at,
         si.viewed_at,
         si.responded_at,
         u.full_name,
         u.nickname,
         u.avatar_url,
         u.selected_avatar_frame
       FROM session_invitations si
       JOIN users u ON u.id = si.invitee_id
       WHERE si.session_id = $1::uuid
         AND si.inviter_id = $2::uuid
       ORDER BY si.created_at DESC`,
      [sessionId, inviterId]
    ),
  ]);

  const isRegisteredOrWaitlisted =
    (attRes.rows.length > 0 && SLOT_OCCUPYING_STATUSES.includes(attRes.rows[0].status)) ||
    wlRes.rows.length > 0;

  if (!isRegisteredOrWaitlisted && sentRes.rows.length === 0) {
    return {
      can_invite_more: false,
      summary: {
        total_sent: 0,
        pending_count: 0,
        viewed_count: 0,
        responded_count: 0,
        expired_count: 0,
      },
      invitations: [],
    };
  }

  const items = sentRes.rows.map((r) => {
    const privacySafeStatus = toSenderPrivacySafeStatus(r.raw_status, lifecycle);
    return {
      id: r.id,
      invitee_id: r.invitee_id,
      full_name: r.full_name,
      nickname: r.nickname,
      avatar_url: r.avatar_url,
      selected_avatar_frame: r.selected_avatar_frame,
      message: r.message,
      // PRIVACY-FIRST: Chỉ xuất status đã ẩn danh hóa ACCEPTED/DECLINED -> RESPONDED
      status: privacySafeStatus,
      created_at: r.created_at,
    };
  });

  const summary = {
    total_sent: items.length,
    pending_count: items.filter((i) => i.status === 'PENDING').length,
    viewed_count: items.filter((i) => i.status === 'VIEWED').length,
    responded_count: items.filter((i) => i.status === 'RESPONDED').length,
    expired_count: items.filter((i) => i.status === 'EXPIRED').length,
  };

  return {
    can_invite_more: isRegisteredOrWaitlisted && lifecycle.canInviteNow,
    summary,
    invitations: items,
  };
}

/**
 * 4. DANH SÁCH LỜI MỜI NHẬN ĐƯỢC CỦA TÔI (GET /api/sessions/invitations/me & GET /api/me/invitations)
 * - Hỗ trợ filter: 'all' | 'unread' | 'viewed' | 'responded'
 * - PRIVACY-FIRST: Chỉ hiển thị trạng thái đăng ký CỦA CHÍNH NGƯỜI NHẬN (my_registered),
 *   KHÔNG hiển thị số lượng người khác đã đăng ký hay danh sách người khác!
 */
async function getMyReceivedInvitations(
  userId,
  { filter = 'all', page = 1, limit = 30 } = {}
) {
  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 30));
  const offset = (pageNum - 1) * limitNum;
  const normalizedFilter = ['all', 'unread', 'viewed', 'responded'].includes(filter)
    ? filter
    : 'all';

  const res = await db.query(
    `SELECT
       si.id,
       si.session_id,
       si.inviter_id,
       si.invitee_id,
       si.message,
       si.status AS raw_status,
       si.viewed_at,
       si.responded_at,
       si.created_at,
       inv.full_name AS inviter_name,
       inv.nickname AS inviter_nickname,
       inv.avatar_url AS inviter_avatar,
       inv.selected_avatar_frame AS inviter_frame,
       s.title AS session_title,
       s.location AS session_location,
       s.date_time,
       s.session_start,
       s.session_end,
       s.reservation_open_at,
       s.reservation_deadline,
       s.capacity,
       s.is_closed,
       my_att.status AS my_attendance_status,
       my_wl.status AS my_waitlist_status,
       my_wl.position AS my_waitlist_position
     FROM session_invitations si
     JOIN users inv ON inv.id = si.inviter_id
     JOIN sessions s ON s.id = si.session_id
     LEFT JOIN attendances my_att
       ON my_att.session_id = si.session_id AND my_att.user_id = $1::uuid
     LEFT JOIN session_waitlist my_wl
       ON my_wl.session_id = si.session_id
      AND my_wl.user_id = $1::uuid
      AND my_wl.status IN ('WAITING', 'OFFERED')
     WHERE si.invitee_id = $1::uuid
     ORDER BY si.created_at DESC`,
    [userId]
  );

  // Kiểm tra buổi tập còn chỗ trống hay không (chỉ trả boolean is_session_full cho nút bấm, KHÔNG lộ con số người đăng ký)
  const distinctSessionIds = Array.from(new Set(res.rows.map((r) => r.session_id)));
  const sessionFullMap = new Map();
  for (const sid of distinctSessionIds) {
    try {
      const cap = await getSessionCapacity(sid, db);
      sessionFullMap.set(sid, Boolean(cap.isFull));
    } catch {
      sessionFullMap.set(sid, false);
    }
  }

  const allMapped = res.rows.map((r) => {
    const lifecycle = computeSessionLifecycle(r);
    const effectiveStatus = toRecipientEffectiveStatus(r.raw_status, lifecycle);
    const myRegistered =
      Boolean(r.my_attendance_status) &&
      SLOT_OCCUPYING_STATUSES.includes(r.my_attendance_status);

    return {
      id: r.id,
      session_id: r.session_id,
      inviter: {
        id: r.inviter_id,
        full_name: r.inviter_name,
        nickname: r.inviter_nickname,
        avatar_url: r.inviter_avatar,
        selected_avatar_frame: r.inviter_frame,
      },
      session: {
        id: r.session_id,
        title: r.session_title,
        location: r.session_location,
        session_start: r.session_start || r.date_time,
        session_end: r.session_end,
        reservation_deadline: r.reservation_deadline,
        is_closed: Boolean(r.is_closed),
        can_reserve_window: lifecycle.isOpenWindow,
        is_full: Boolean(sessionFullMap.get(r.session_id)),
      },
      message: r.message && String(r.message).trim().length > 0 ? String(r.message).trim() : null,
      priority: 1,
      is_popup: true,
      status: effectiveStatus,
      // Nếu chính người nhận đã đăng ký buổi tập này (dù qua lời mời nào hay đăng ký trước), hiển thị "Đã đăng ký" trên mọi lời mời của buổi đó
      display_state: myRegistered
        ? 'ALREADY_REGISTERED'
        : effectiveStatus,
      my_registered: myRegistered,
      my_waitlist_status: r.my_waitlist_status || null,
      my_waitlist_position: r.my_waitlist_position || null,
      viewed_at: r.viewed_at,
      responded_at: r.responded_at,
      created_at: r.created_at,
    };
  });

  const counts = {
    all: allMapped.length,
    unread: allMapped.filter((i) => i.status === 'PENDING').length,
    viewed: allMapped.filter((i) => i.status === 'VIEWED').length,
    responded: allMapped.filter(
      (i) => i.status === 'ACCEPTED' || i.status === 'DECLINED' || i.my_registered
    ).length,
  };

  const filtered = allMapped.filter((item) => {
    if (normalizedFilter === 'unread') return item.status === 'PENDING';
    if (normalizedFilter === 'viewed') return item.status === 'VIEWED';
    if (normalizedFilter === 'responded') {
      return item.status === 'ACCEPTED' || item.status === 'DECLINED' || item.my_registered;
    }
    return true;
  });

  const paged = filtered.slice(offset, offset + limitNum);

  return {
    unread_count: counts.unread,
    counts,
    filter: normalizedFilter,
    pagination: {
      page: pageNum,
      limit: limitNum,
      total: filtered.length,
      total_pages: Math.ceil(filtered.length / limitNum),
      has_more: offset + paged.length < filtered.length,
    },
    invitations: paged,
  };
}

/**
 * 5. ĐÁNH DẤU ĐÃ XEM LỜI MỜI (POST /api/sessions/invitations/mark-viewed)
 * - Idempotent trên nhiều thiết bị
 */
async function markInvitationsViewed(userId, { invitationIds = null } = {}) {
  if (Array.isArray(invitationIds) && invitationIds.length > 0) {
    const validIds = invitationIds.filter(isValidUuid);
    if (validIds.length === 0) return { updated_count: 0 };
    const res = await db.query(
      `UPDATE session_invitations
       SET status = 'VIEWED',
           viewed_at = COALESCE(viewed_at, CURRENT_TIMESTAMP),
           updated_at = CURRENT_TIMESTAMP
       WHERE invitee_id = $1::uuid
         AND id = ANY($2::uuid[])
         AND status = 'PENDING'`,
      [userId, validIds]
    );
    return { updated_count: res.rowCount };
  }

  const res = await db.query(
    `UPDATE session_invitations
     SET status = 'VIEWED',
         viewed_at = COALESCE(viewed_at, CURRENT_TIMESTAMP),
         updated_at = CURRENT_TIMESTAMP
     WHERE invitee_id = $1::uuid
       AND status = 'PENDING'`,
    [userId]
  );
  return { updated_count: res.rowCount };
}

/**
 * 6. PHẢN HỒI LỜI MỜI (PATCH /api/invitations/:id/respond & PATCH /api/sessions/invitations/:id/respond)
 * - action: 'ACCEPT' | 'DECLINE' | 'VIEW'
 * - Kiểm tra chặt quyền sở hữu (invitee_id === userId)
 * - Khi ACCEPT:
 *   + Nếu user đã đăng ký buổi sinh hoạt trước đó -> Idempotent! Không tạo bản ghi đăng ký mới, trả thông báo đã đăng ký.
 *   + Nếu chưa đăng ký -> Gọi reserveSession với { invitationId } để khóa row-level lock, chống race condition,
 *     ghi nguồn đăng ký 'invitation' + invited_by_invitation_id và chuyển lời mời này sang 'ACCEPTED'.
 *   + Không ghi đè hoặc xóa các lời mời khác của C, D gửi cho B!
 * - Khi DECLINE:
 *   + Chỉ cập nhật lời mời cụ thể này sang 'DECLINED', các lời mời từ người khác giữ nguyên trạng thái.
 */
async function respondToInvitation(invitationId, userId, { action } = {}) {
  if (!isValidUuid(invitationId)) {
    throw createAppError('Mã lời mời không hợp lệ.', 400, 'INVALID_INVITATION_ID');
  }

  const normalizedAction = String(action || '').trim().toUpperCase();
  if (!['ACCEPT', 'DECLINE', 'VIEW'].includes(normalizedAction)) {
    throw createAppError('Hành động phản hồi không hợp lệ (ACCEPT, DECLINE hoặc VIEW).', 400, 'INVALID_ACTION');
  }

  const invRes = await db.query(
    `SELECT si.*,
            s.title AS session_title,
            s.date_time,
            s.session_start,
            s.session_end,
            s.reservation_open_at,
            s.reservation_deadline,
            s.is_closed
     FROM session_invitations si
     JOIN sessions s ON s.id = si.session_id
     WHERE si.id = $1::uuid`,
    [invitationId]
  );

  if (invRes.rows.length === 0) {
    throw createAppError('Không tìm thấy lời mời này.', 404, 'INVITATION_NOT_FOUND');
  }

  const inv = invRes.rows[0];

  // Bảo mật: Tuyệt đối không cho người dùng khác xem hoặc thao tác lời mời không thuộc về mình
  if (String(inv.invitee_id).toLowerCase() !== String(userId).toLowerCase()) {
    throw createAppError('Bạn không có quyền truy cập hoặc phản hồi lời mời này.', 403, 'FORBIDDEN_INVITATION');
  }

  const lifecycle = computeSessionLifecycle(inv);

  if (normalizedAction === 'VIEW') {
    if (inv.status === 'PENDING') {
      await db.query(
        `UPDATE session_invitations
         SET status = 'VIEWED',
             viewed_at = COALESCE(viewed_at, CURRENT_TIMESTAMP),
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1::uuid AND status = 'PENDING'`,
        [invitationId]
      );
    }
    return { success: true, status: inv.status === 'PENDING' ? 'VIEWED' : inv.status };
  }

  if (lifecycle.isClosed || inv.status === 'CANCELLED') {
    throw createAppError('Buổi sinh hoạt này đã bị đóng hoặc hủy.', 400, 'SESSION_CLOSED');
  }

  if (normalizedAction === 'DECLINE') {
    if (inv.status === 'ACCEPTED') {
      return {
        success: true,
        status: 'ACCEPTED',
        message: 'Bạn đã chấp nhận lời mời này trước đó.',
      };
    }

    await db.query(
      `UPDATE session_invitations
       SET status = 'DECLINED',
           viewed_at = COALESCE(viewed_at, CURRENT_TIMESTAMP),
           responded_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1::uuid AND invitee_id = $2::uuid`,
      [invitationId, userId]
    );

    return {
      success: true,
      status: 'DECLINED',
      message: 'Đã bỏ qua lời mời này.',
    };
  }

  // normalizedAction === 'ACCEPT' (Chốt kèo lời mời -> đánh dấu ACCEPTED để điều hướng thành viên đến màn hình tự tay bấm Đăng ký buổi đánh / Hàng chờ)
  if (lifecycle.isEnded || lifecycle.isDeadlinePassed) {
    await db.query(
      `UPDATE session_invitations
       SET status = 'EXPIRED', updated_at = CURRENT_TIMESTAMP
       WHERE id = $1::uuid AND status IN ('PENDING', 'VIEWED')`,
      [invitationId]
    );
    throw createAppError('Lời mời đã hết hạn do buổi đánh đã đóng hạn chót đăng ký.', 400, 'INVITATION_EXPIRED');
  }

  if (['PENDING', 'VIEWED'].includes(inv.status)) {
    await db.query(
      `UPDATE session_invitations
       SET status = 'ACCEPTED',
           viewed_at = COALESCE(viewed_at, CURRENT_TIMESTAMP),
           responded_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1::uuid AND invitee_id = $2::uuid`,
      [invitationId, userId]
    );
  }

  return {
    success: true,
    redirect_to_session: true,
    session_id: inv.session_id,
    status: 'ACCEPTED',
    message: `Đã chốt kèo lời mời! Hãy bấm Đăng ký buổi đánh hoặc Đăng ký Hàng chờ tại buổi "${inv.session_title}".`,
  };
}

/**
 * 7. THỐNG KÊ HIỆU QUẢ LỜI MỜI (Dành cho Admin / Analytics sau này)
 */
async function getInvitationAnalytics({ sessionId = null } = {}) {
  const params = [];
  let whereSql = '';
  if (sessionId) {
    if (!isValidUuid(sessionId)) {
      throw createAppError('Mã buổi sinh hoạt không hợp lệ.', 400, 'INVALID_SESSION_ID');
    }
    params.push(sessionId);
    whereSql = 'WHERE si.session_id = $1::uuid';
  }

  const sql = `
    WITH base_inv AS (
      SELECT * FROM session_invitations si
      ${whereSql}
    ),
    distinct_invited_pairs AS (
      SELECT session_id, invitee_id, MIN(created_at) AS first_invited_at
      FROM base_inv
      GROUP BY session_id, invitee_id
    ),
    converted_pairs AS (
      SELECT dip.session_id, dip.invitee_id
      FROM distinct_invited_pairs dip
      JOIN attendances a
        ON a.session_id = dip.session_id
       AND a.user_id = dip.invitee_id
      WHERE a.status = ANY($${params.length + 1}::varchar[])
        AND (
          a.registration_source = 'invitation'
          OR a.invited_by_invitation_id IS NOT NULL
          OR COALESCE(a.reserved_at, a.created_at) >= dip.first_invited_at
        )
    )
    SELECT
      (SELECT COUNT(*)::int FROM base_inv) AS total_invitations,
      (SELECT COUNT(*)::int FROM base_inv WHERE status = 'ACCEPTED') AS direct_accepted_invitations,
      (SELECT COUNT(*)::int FROM distinct_invited_pairs) AS unique_invited_recipients,
      (SELECT COUNT(*)::int FROM converted_pairs) AS registered_after_invitation,
      (SELECT COUNT(DISTINCT inviter_id)::int FROM base_inv) AS active_inviters_count
  `;

  const res = await db.query(sql, [...params, SLOT_OCCUPYING_STATUSES]);
  const r = res.rows[0] || {};
  const uniqueInvited = Number(r.unique_invited_recipients || 0);
  const converted = Number(r.registered_after_invitation || 0);
  const conversionRate = uniqueInvited > 0 ? Number(((converted / uniqueInvited) * 100).toFixed(2)) : 0;

  return {
    total_invitations: Number(r.total_invitations || 0),
    accepted_invitations: Number(r.direct_accepted_invitations || 0),
    unique_invited_recipients: uniqueInvited,
    registered_after_invitation: converted,
    active_inviters_count: Number(r.active_inviters_count || 0),
    conversion_rate_percent: conversionRate,
  };
}

module.exports = {
  DEFAULT_INVITE_MESSAGE,
  getInviteCandidates,
  sendSessionInvitations,
  getSentInvitations,
  getMyReceivedInvitations,
  markInvitationsViewed,
  respondToInvitation,
  getInvitationAnalytics,
  resetInviteRateLimit,
};
