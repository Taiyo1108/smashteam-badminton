const db = require('../db');
const { addXpToUser, trackActivity } = require('../utils/gamification');
const { getSessionCapacity, SLOT_OCCUPYING_STATUSES } = require('./sessionCapacityService');
const { checkBlacklist } = require('./guestDisciplineService');

/**
 * Lấy thông tin chi tiết buổi tập, số liệu slots, timing và trạng thái của user
 */
async function getSessionDetails(sessionId, userId = null) {
  // Lấy session record
  const sessionRes = await db.query(
    `SELECT s.*, 
            s.date_time::text AS date_time_str,
            s.session_start::text AS session_start_str,
            s.session_end::text AS session_end_str,
            s.reservation_open_at::text AS reservation_open_at_str,
            s.reservation_deadline::text AS reservation_deadline_str,
            s.checkin_open_at::text AS checkin_open_at_str,
            s.checkin_close_at::text AS checkin_close_at_str
     FROM sessions s
     WHERE s.id = $1::uuid;`,
    [sessionId]
  );

  if (sessionRes.rows.length === 0) {
    throw new Error('Không tìm thấy buổi tập này.');
  }

  const session = sessionRes.rows[0];

  // Đếm các số liệu trạng thái đặt chỗ từ Single Source of Truth
  const capInfo = await getSessionCapacity(sessionId, db);
  const capacity = capInfo.capacity;
  const availableSlots = capInfo.availableSlots;
  const isFull = capInfo.isFull;
  const stats = capInfo.stats;
  const waitingCount = capInfo.waitlistCount;
  const offeredCount = capInfo.offeredCount;

  // Lấy trạng thái của user hiện tại (nếu có userId)
  let userStatus = null;
  let userWaitlist = null;

  if (userId) {
    const userAttRes = await db.query(
      `SELECT * FROM attendances WHERE session_id = $1::uuid AND user_id = $2::uuid;`,
      [sessionId, userId]
    );
    if (userAttRes.rows.length > 0) {
      userStatus = userAttRes.rows[0];
    }

    const userWlRes = await db.query(
      `SELECT * FROM session_waitlist WHERE session_id = $1::uuid AND user_id = $2::uuid;`,
      [sessionId, userId]
    );
    if (userWlRes.rows.length > 0) {
      userWaitlist = userWlRes.rows[0];
    }
  }

  // Xác định trạng thái thời gian
  const now = new Date();
  const tStart = session.session_start ? new Date(session.session_start) : new Date(session.date_time);
  const sessionEnd = session.session_end ? new Date(session.session_end) : new Date(tStart.getTime() + 2 * 3600000);
  const resOpen = session.reservation_open_at ? new Date(session.reservation_open_at) : new Date(tStart.getTime() - 3 * 86400000);
  const resDeadline = session.reservation_deadline ? new Date(session.reservation_deadline) : new Date(tStart.getTime() - 2 * 3600000);
  const checkinOpen = session.checkin_open_at ? new Date(session.checkin_open_at) : new Date(tStart.getTime() - 30 * 60000);
  const checkinClose = session.checkin_close_at ? new Date(session.checkin_close_at) : new Date(tStart.getTime() + 30 * 60000);
  const checkoutOpen = session.checkout_open_at ? new Date(session.checkout_open_at) : new Date(tStart.getTime() + 30 * 60000);
  const checkoutClose = session.checkout_close_at ? new Date(session.checkout_close_at) : new Date(sessionEnd.getTime() + 60 * 60000);

  // Không giới hạn thời gian mở đăng ký sớm — ngay khi tạo buổi đánh là có thể đăng ký cho tới hạn chót (resDeadline)
  const canReserve = now < resDeadline && !session.is_closed;
  const canSelfCancel = now < resDeadline;
  const canCheckIn = now >= checkinOpen && now <= checkinClose;
  const canCheckOut = now >= checkoutOpen && now <= checkoutClose;
  const isExpired = now > sessionEnd;

  return {
    session,
    capacity,
    availableSlots,
    isFull,
    stats,
    timing: {
      canReserve,
      canSelfCancel,
      canCheckIn,
      canCheckOut,
      isExpired,
      reservationOpenAt: resOpen,
      reservationDeadline: resDeadline,
      checkinOpenAt: checkinOpen,
      checkinCloseAt: checkinClose,
      checkoutOpenAt: checkoutOpen,
      checkoutCloseAt: checkoutClose,
      sessionStart: tStart,
      sessionEnd: sessionEnd
    },
    userStatus,
    userWaitlist
  };
}

/**
 * Đăng ký giữ chỗ (Reservation) với PostgreSQL Row-Level Lock chống race condition
 */
async function reserveSession(sessionId, userId, options = {}) {
  const { invitationId = null } = options || {};
  const client = await db.connect();
  try {
    await client.query('BEGIN');

    // 1. Row-level Lock trên sessions record để tuần tự hóa toàn bộ reservation của session này
    const sessionRes = await client.query(
      `SELECT id, title, capacity, is_closed,
              reservation_open_at, reservation_deadline, date_time
       FROM sessions
       WHERE id = $1::uuid
       FOR UPDATE;`,
      [sessionId]
    );

    if (sessionRes.rows.length === 0) {
      throw new Error('Không tìm thấy buổi tập này.');
    }

    const session = sessionRes.rows[0];

    if (session.is_closed) {
      throw new Error('Buổi tập này đã bị đóng.');
    }

    // Kiểm tra xem tài khoản có bị khóa hoặc phạt thẻ đỏ không
    const userRoleRes = await client.query(
      `SELECT id, role, is_blocked, status FROM users WHERE id = $1::uuid;`,
      [userId]
    );
    if (userRoleRes.rows.length > 0 && userRoleRes.rows[0].is_blocked) {
      throw new Error('Tài khoản của bạn đã bị khóa vĩnh viễn do vi phạm quy chế giữ chỗ của CLB (bị phạt Thẻ đỏ). Không thể tiếp tục đăng ký giữ chỗ.');
    }

    const now = new Date();
    const resDeadline = session.reservation_deadline ? new Date(session.reservation_deadline) : new Date(session.date_time.getTime() - 2 * 3600000);

    // Không giới hạn thời gian đăng ký sớm — chỉ kiểm tra hạn chót đăng ký cuối cùng
    if (now >= resDeadline) {
      throw new Error(`Hạn chót đăng ký (${resDeadline.toLocaleString('vi-VN')}) đã qua.`);
    }

    // 2. Kiểm tra xem user đã có reservation active chưa
    const existingRes = await client.query(
      `SELECT status FROM attendances WHERE session_id = $1::uuid AND user_id = $2::uuid;`,
      [sessionId, userId]
    );

    if (existingRes.rows.length > 0) {
      const currentStatus = existingRes.rows[0].status;
      if (['RESERVED', 'CONFIRMED', 'CHECKED_IN', 'going'].includes(currentStatus)) {
        throw new Error('Bạn đã đăng ký giữ chỗ cho buổi tập này rồi.');
      }
    }

    // 3. Đếm số lượng slot active hiện tại từ Single Source of Truth
    const countRes = await client.query(
      `SELECT count(*) as active_count
       FROM attendances
       WHERE session_id = $1::uuid AND status = ANY($2::varchar[]);`,
      [sessionId, SLOT_OCCUPYING_STATUSES]
    );

    const activeCount = parseInt(countRes.rows[0].active_count, 10);
    const capacity = session.capacity || 40;

    if (activeCount >= capacity) {
      const err = new Error('Buổi tập đã đủ số lượng chỗ (Hết slot). Vui lòng tham gia danh sách chờ (Waitlist).');
      err.code = 'SESSION_FULL';
      throw err;
    }

    // 3.1. KIỂM TRA ĐẶC QUYỀN HÀNG CHỜ (WAITLIST PRIORITY ENFORCEMENT)
    // Kiểm tra xem user hiện tại có đang được OFFERED hợp lệ không
    const userOfferRes = await client.query(
      `SELECT * FROM session_waitlist
       WHERE session_id = $1::uuid AND user_id = $2::uuid AND status = 'OFFERED' AND offer_expires_at > CURRENT_TIMESTAMP;`,
      [sessionId, userId]
    );
    const isUserOffered = userOfferRes.rows.length > 0;

    if (!isUserOffered) {
      // User KHÔNG phải người được cấp offer.
      // Kiểm tra xem số slot trống hiện tại có đang bị giữ cho danh sách chờ không:
      const wlStatsRes = await client.query(
        `SELECT 
           COUNT(*) FILTER (WHERE status = 'OFFERED' AND (offer_expires_at IS NULL OR offer_expires_at > CURRENT_TIMESTAMP)) as active_offers,
           COUNT(*) FILTER (WHERE status = 'WAITING') as waiting_count
         FROM session_waitlist
         WHERE session_id = $1::uuid;`,
        [sessionId]
      );
      const activeOffers = parseInt(wlStatsRes.rows[0].active_offers || 0, 10);
      const waitingCount = parseInt(wlStatsRes.rows[0].waiting_count || 0, 10);
      const rawAvailable = capacity - activeCount;

      // Nếu số slot còn lại nhỏ hơn hoặc bằng số người đang chờ / được offer,
      // người ngoài không được phép đăng ký trực tiếp cướp chỗ!
      if (rawAvailable <= (activeOffers + waitingCount)) {
        const err = new Error('Suất trống hiện đang được bảo lưu ưu tiên cho thành viên trong Danh sách chờ (Waitlist). Vui lòng tham gia Hàng chờ!');
        err.code = 'SESSION_FULL';
        throw err;
      }
    }

    // 3.2. Nếu người dùng đăng ký thông qua một lời mời hợp lệ, xác thực lời mời đó để ghi nhận nguồn chuyển đổi
    let validInvitationId = null;
    if (invitationId) {
      const invCheckRes = await client.query(
        `SELECT id FROM session_invitations
         WHERE id = $1::uuid AND session_id = $2::uuid AND invitee_id = $3::uuid`,
        [invitationId, sessionId, userId]
      );
      if (invCheckRes.rows.length > 0) {
        validInvitationId = invCheckRes.rows[0].id;
      }
    }
    const regSource = validInvitationId ? 'invitation' : 'direct';

    // 4. Ghi nhận reservation với status = 'RESERVED' kèm nguồn đăng ký
    const upsertRes = await client.query(
      `INSERT INTO attendances (
        session_id, user_id, status, reserved_at, updated_at,
        cancellation_reason, is_late_cancellation, cancellation_request_pending,
        registration_source, invited_by_invitation_id
      )
      VALUES ($1::uuid, $2::uuid, 'RESERVED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, NULL, FALSE, FALSE, $3, $4::uuid)
      ON CONFLICT (session_id, user_id)
      DO UPDATE SET
        status = 'RESERVED',
        reserved_at = CURRENT_TIMESTAMP,
        cancelled_at = NULL,
        cancellation_reason = NULL,
        is_late_cancellation = FALSE,
        cancellation_request_pending = FALSE,
        registration_source = $3,
        invited_by_invitation_id = $4::uuid,
        updated_at = CURRENT_TIMESTAMP
      RETURNING *;`,
      [sessionId, userId, regSource, validInvitationId]
    );

    // Nếu đăng ký từ lời mời cụ thể -> cập nhật duy nhất lời mời đó sang ACCEPTED (không ghi đè các lời mời từ người khác)
    if (validInvitationId) {
      await client.query(
        `UPDATE session_invitations
         SET status = 'ACCEPTED',
             viewed_at = COALESCE(viewed_at, CURRENT_TIMESTAMP),
             responded_at = CURRENT_TIMESTAMP,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1::uuid AND invitee_id = $2::uuid`,
        [validInvitationId, userId]
      );
    }

    // Nếu user đang trong waitlist, cập nhật waitlist thành CLAIMED hoặc CANCELLED
    await client.query(
      `UPDATE session_waitlist 
       SET status = 'CLAIMED', confirmed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       WHERE session_id = $1::uuid AND user_id = $2::uuid AND status IN ('WAITING', 'OFFERED');`,
      [sessionId, userId]
    );

    await client.query('COMMIT');

    return {
      success: true,
      message: `Giữ chỗ thành công buổi tập "${session.title}"!`,
      reservation: upsertRes.rows[0]
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Tham gia hàng chờ Waitlist (FIFO) khi buổi tập đã đầy
 * - Chỉ lưu email khi tài khoản CHƯA có email (không bao giờ ghi đè email đang dùng),
 *   và chỉ sau khi mọi điều kiện tham gia đã hợp lệ, trong cùng transaction với việc vào hàng chờ
 * - Tự động kích hoạt cấp slot ngay lập tức nếu session đang có sẵn slot trống
 */
async function joinWaitlist(sessionId, userId, email = null) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');

    // 1. Kiểm tra session
    const sessionRes = await client.query(
      `SELECT id, title, capacity, session_start, session_end, location, date_time, is_closed FROM sessions WHERE id = $1::uuid FOR UPDATE;`,
      [sessionId]
    );

    if (sessionRes.rows.length === 0) {
      throw new Error('Không tìm thấy buổi tập này.');
    }

    const session = sessionRes.rows[0];

    // 1.1. Không cho vào hàng chờ của buổi đã đóng hoặc đã kết thúc (sẽ không bao giờ được cấp slot)
    const rawStart = session.session_start || session.date_time;
    const tStart = rawStart ? new Date(rawStart) : null;
    const sessionEnd = session.session_end
      ? new Date(session.session_end)
      : (tStart && !Number.isNaN(tStart.getTime()) ? new Date(tStart.getTime() + 2 * 3600000) : null);
    if (session.is_closed || (sessionEnd && sessionEnd <= new Date())) {
      throw new Error('Buổi tập này đã đóng hoặc đã kết thúc, không thể tham gia danh sách chờ.');
    }

    // 2. Kiểm tra xem user đã có reservation active chưa
    const existingRes = await client.query(
      `SELECT status FROM attendances WHERE session_id = $1::uuid AND user_id = $2::uuid;`,
      [sessionId, userId]
    );
    if (existingRes.rows.length > 0 && ['RESERVED', 'CONFIRMED', 'CHECKED_IN', 'going'].includes(existingRes.rows[0].status)) {
      throw new Error('Bạn đã có chỗ chính thức trong buổi tập, không cần vào danh sách chờ.');
    }

    // 3. Kiểm tra user đã ở trong waitlist chưa
    const wlCheck = await client.query(
      `SELECT * FROM session_waitlist WHERE session_id = $1::uuid AND user_id = $2::uuid;`,
      [sessionId, userId]
    );

    if (wlCheck.rows.length > 0 && ['WAITING', 'OFFERED'].includes(wlCheck.rows[0].status)) {
      throw new Error(`Bạn đang ở trong danh sách chờ (Vị trí #${wlCheck.rows[0].position}).`);
    }

    // 3.1. Lưu email (nếu cần) - chỉ khi tài khoản chưa có email, kèm blacklist + trùng email (không phân biệt hoa thường)
    const curUserRes = await client.query(`SELECT email FROM users WHERE id = $1::uuid FOR UPDATE;`, [userId]);
    if (curUserRes.rows.length === 0) {
      throw new Error('Không tìm thấy tài khoản.');
    }
    const hasEmailAlready = Boolean((curUserRes.rows[0].email || '').trim());
    if (!hasEmailAlready && typeof email === 'string' && email.trim()) {
      const cleanEmail = email.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) || cleanEmail.length > 254) {
        throw new Error('Địa chỉ email không hợp lệ.');
      }
      const blacklist = await checkBlacklist({ email: cleanEmail, client });
      if (blacklist.isBanned) {
        throw new Error('Email này đã bị cấm do vi phạm quy định giữ chỗ của CLB.');
      }
      const dup = await client.query(
        `SELECT id FROM users WHERE LOWER(email) = $1 AND id <> $2::uuid LIMIT 1;`,
        [cleanEmail, userId]
      );
      if (dup.rows.length > 0) {
        throw new Error('Email này đã được sử dụng bởi một tài khoản khác. Vui lòng dùng email khác.');
      }
      await client.query(`UPDATE users SET email = $1 WHERE id = $2::uuid;`, [cleanEmail, userId]);
    }

    // 4. Lấy vị trí FIFO tiếp theo
    const maxPosRes = await client.query(
      `SELECT COALESCE(MAX(position), 0) AS max_pos 
       FROM session_waitlist 
       WHERE session_id = $1::uuid AND status IN ('WAITING', 'OFFERED');`,
      [sessionId]
    );
    const nextPosition = parseInt(maxPosRes.rows[0].max_pos, 10) + 1;

    // 5. Thêm hoặc cập nhật vào session_waitlist (Reset created_at để người vào lại xếp sau theo chuẩn FIFO)
    const insertRes = await client.query(
      `INSERT INTO session_waitlist (
        session_id, user_id, position, status, created_at, updated_at
      )
      VALUES ($1::uuid, $2::uuid, $3, 'WAITING', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
      ON CONFLICT (session_id, user_id)
      DO UPDATE SET
        status = 'WAITING',
        offered_at = NULL,
        offer_expires_at = NULL,
        confirmed_at = NULL,
        created_at = CURRENT_TIMESTAMP,
        updated_at = CURRENT_TIMESTAMP
      RETURNING *;`,
      [sessionId, userId, nextPosition]
    );

    // Chuẩn hóa lại số thứ tự position liên tục theo đúng thứ tự thời gian vào hàng chờ (created_at ASC)
    const renumberRes = await client.query(
      `WITH numbered AS (
         SELECT id, ROW_NUMBER() OVER (ORDER BY created_at ASC, id ASC) as new_pos
         FROM session_waitlist
         WHERE session_id = $1::uuid AND status IN ('WAITING', 'OFFERED')
       )
       UPDATE session_waitlist w
       SET position = numbered.new_pos, updated_at = CURRENT_TIMESTAMP
       FROM numbered
       WHERE w.id = numbered.id
       RETURNING w.*;`,
      [sessionId]
    );

    const userWl = renumberRes.rows.find(r => String(r.user_id) === String(userId)) || insertRes.rows[0];

    // Lấy email hiện tại của user để kiểm tra
    const uRes = await client.query(`SELECT email, full_name FROM users WHERE id = $1::uuid;`, [userId]);
    const userEmail = uRes.rows[0]?.email || null;

    await client.query('COMMIT');

    // Tự động kiểm tra và offer slot ngay lập tức nếu session đang có sẵn slot trống
    triggerWaitlistOffers(sessionId).catch(e => console.error('[joinWaitlist] Auto triggerWaitlistOffers error:', e));

    return {
      success: true,
      message: `Bạn đã tham gia danh sách chờ (Vị trí #${userWl.position}). ${userEmail ? 'Khi có slot trống, hệ thống sẽ tự động gửi email thông báo cho bạn!' : '⚠️ Tài khoản chưa có Email. Vui lòng cập nhật email để nhận thông báo nhận slot!'}`,
      waitlist: userWl,
      hasEmail: Boolean(userEmail),
      email: userEmail
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Hủy giữ chỗ (Cancel Reservation)
 * - Nếu TRƯỚC deadline: Hủy ngay, giải phóng slot, tự động offer cho Waitlist #1
 * - Nếu SAU deadline: Chặn tự hủy, yêu cầu gửi Late Cancellation Request
 */
async function cancelReservation(sessionId, userId, reason = 'Thành viên tự hủy') {
  const client = await db.connect();
  try {
    await client.query('BEGIN');

    // 1. Khóa row session
    const sessionRes = await client.query(
      `SELECT id, title, reservation_deadline, date_time, session_start, session_end, location, waitlist_offer_duration_minutes
       FROM sessions WHERE id = $1::uuid FOR UPDATE;`,
      [sessionId]
    );

    if (sessionRes.rows.length === 0) {
      throw new Error('Không tìm thấy buổi tập này.');
    }

    const session = sessionRes.rows[0];

    // 2. Kiểm tra reservation của user
    const attRes = await client.query(
      `SELECT * FROM attendances WHERE session_id = $1::uuid AND user_id = $2::uuid FOR UPDATE;`,
      [sessionId, userId]
    );

    if (attRes.rows.length === 0 || !['RESERVED', 'CONFIRMED', 'going'].includes(attRes.rows[0].status)) {
      throw new Error('Bạn không có lượt đặt chỗ hợp lệ nào để hủy.');
    }

    const now = new Date();
    const resDeadline = session.reservation_deadline 
      ? new Date(session.reservation_deadline) 
      : new Date(session.date_time.getTime() - 2 * 3600000);

    // 3. Kiểm tra hạn chót
    if (now >= resDeadline) {
      const err = new Error(
        `Đã quá hạn chót hủy chỗ miễn phí (${resDeadline.toLocaleString('vi-VN')}). Bạn không thể tự ý hủy slot. Vui lòng gửi Yêu cầu Hủy muộn để Admin xem xét duyệt.`
      );
      err.code = 'LATE_CANCELLATION_DEADLINE_PASSED';
      throw err;
    }

    // 4. Thực hiện hủy hợp lệ trước deadline
    await client.query(
      `UPDATE attendances
       SET status = 'CANCELLED',
           cancelled_at = CURRENT_TIMESTAMP,
           cancellation_reason = $1,
           is_late_cancellation = FALSE,
           updated_at = CURRENT_TIMESTAMP
       WHERE session_id = $2::uuid AND user_id = $3::uuid;`,
      [reason, sessionId, userId]
    );

    // 5. Tự động tìm kiếm và cấp quyền offer slot cho người tiếp theo trong Waitlist (nếu có)
    const offeredList = await triggerWaitlistOffers(sessionId, client);

    await client.query('COMMIT');

    // 6. Gửi email thông báo SAU KHI transaction đã được COMMIT an toàn
    const tStart = session.session_start ? new Date(session.session_start) : new Date(session.date_time);
    dispatchWaitlistOfferEmails(offeredList, session, tStart);

    return {
      success: true,
      message: 'Đã hủy giữ chỗ thành công. Slot của bạn đã được giải phóng.',
      offeredToWaitlist: offeredList && offeredList.length > 0 ? offeredList[0] : null
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Gửi yêu cầu hủy muộn (Late Cancellation Request) khi đã quá deadline
 */
async function requestLateCancel(sessionId, userId, reason) {
  if (!reason || !reason.trim()) {
    throw new Error('Vui lòng cung cấp lý do cho yêu cầu hủy muộn.');
  }

  const client = await db.connect();
  try {
    await client.query('BEGIN');

    const attRes = await client.query(
      `SELECT * FROM attendances WHERE session_id = $1::uuid AND user_id = $2::uuid FOR UPDATE;`,
      [sessionId, userId]
    );

    if (attRes.rows.length === 0 || !['RESERVED', 'CONFIRMED', 'going'].includes(attRes.rows[0].status)) {
      throw new Error('Bạn không có lượt đặt chỗ nào để yêu cầu hủy.');
    }

    await client.query(
      `UPDATE attendances
       SET cancellation_request_pending = TRUE,
           cancellation_request_reason = $1,
           cancellation_requested_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP
       WHERE session_id = $2::uuid AND user_id = $3::uuid;`,
      [reason.trim(), sessionId, userId]
    );

    await client.query('COMMIT');

    return {
      success: true,
      message: 'Đã gửi yêu cầu hủy muộn đến Ban Quản Trị. Vui lòng chờ Admin xem xét phê duyệt.'
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Dispatch email thông báo cấp slot cho thành viên Waitlist (chạy bất đồng bộ, sau khi transaction đã COMMIT an toàn)
 */
function dispatchWaitlistOfferEmails(offeredList, session, tStart) {
  if (!offeredList || offeredList.length === 0) return;
  setImmediate(() => {
    const { sendWaitlistSlotOfferEmail } = require('../utils/emailService');
    for (const offeredUser of offeredList) {
      if (offeredUser.email) {
        console.log(`[Waitlist Offer] Gửi email cấp slot cho ${offeredUser.email} (${offeredUser.fullName}) buổi "${session.title}"...`);
        sendWaitlistSlotOfferEmail({
          toEmail: offeredUser.email,
          userName: offeredUser.fullName,
          sessionTitle: session.title,
          sessionDate: tStart,
          sessionLocation: session.location,
          offerExpiresAt: offeredUser.offerExpiresAt,
          offerMinutes: offeredUser.offerMinutes,
          sessionId: session.id
        }).catch(err => {
          console.error(`[Waitlist Offer] Lỗi khi gửi email tới ${offeredUser.email}:`, err);
        });
      } else {
        console.warn(`[Waitlist Offer] Bỏ qua gửi email cho ${offeredUser.fullName} (ID: ${offeredUser.userId}) do tài khoản chưa cập nhật email.`);
      }
    }
  });
}

/**
 * Tự động tìm và cấp offer cho các thành viên trong Waitlist FIFO khi có slot trống
 * Hỗ trợ cấp đồng thời nhiều slot nếu có nhiều suất bị hủy cùng lúc.
 * 
 * @param {string} sessionId 
 * @param {object|null} existingClient - Transaction client nếu đang nằm trong transaction cha
 * @returns {Promise<Array>} Danh sách các user được cấp offer
 */
async function triggerWaitlistOffers(sessionId, existingClient = null) {
  const client = existingClient || (await db.connect());
  const shouldManageTransaction = !existingClient;

  try {
    if (shouldManageTransaction) {
      await client.query('BEGIN');
    }

    // 1. Khóa và lấy thông tin session
    const sessionRes = await client.query(
      `SELECT id, title, capacity, session_start, session_end, date_time, location, waitlist_offer_duration_minutes, is_closed
       FROM sessions
       WHERE id = $1::uuid
       FOR UPDATE;`,
      [sessionId]
    );

    if (sessionRes.rows.length === 0) {
      if (shouldManageTransaction) await client.query('COMMIT');
      return [];
    }

    const session = sessionRes.rows[0];
    if (session.is_closed) {
      if (shouldManageTransaction) await client.query('COMMIT');
      return [];
    }

    const now = new Date();
    const tStart = session.session_start ? new Date(session.session_start) : new Date(session.date_time);
    const sessionEnd = session.session_end ? new Date(session.session_end) : new Date(tStart.getTime() + 2 * 3600000);

    // Nếu buổi tập đã kết thúc hoặc chỉ còn dưới 10 phút, không cần offer nữa
    if (now.getTime() + 10 * 60000 >= sessionEnd.getTime()) {
      if (shouldManageTransaction) await client.query('COMMIT');
      return [];
    }

    // 1.1. Tự động chuyển các OFFER đã quá hạn sang EXPIRED ngay lập tức
    await client.query(
      `UPDATE session_waitlist
       SET status = 'EXPIRED', updated_at = CURRENT_TIMESTAMP
       WHERE session_id = $1::uuid AND status = 'OFFERED' AND offer_expires_at <= CURRENT_TIMESTAMP;`,
      [sessionId]
    );

    // 1.2. Tự động chuyển thành CLAIMED nếu bất kỳ thành viên nào trong Waitlist đã có mặt chính thức trong danh sách buổi tập
    await client.query(
      `UPDATE session_waitlist w
       SET status = 'CLAIMED', confirmed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       FROM attendances a
       WHERE w.session_id = $1::uuid
         AND w.user_id = a.user_id
         AND a.session_id = $1::uuid
         AND a.status = ANY($2::varchar[])
         AND w.status IN ('WAITING', 'OFFERED');`,
      [sessionId, SLOT_OCCUPYING_STATUSES]
    );

    // 1.3. Cập nhật lại số thứ tự position liên tục cho các bạn đang WAITING/OFFERED (FIFO chuẩn tuyệt đối theo created_at)
    await client.query(
      `WITH numbered AS (
         SELECT id, ROW_NUMBER() OVER (ORDER BY created_at ASC, id ASC) as new_pos
         FROM session_waitlist
         WHERE session_id = $1::uuid AND status IN ('WAITING', 'OFFERED')
       )
       UPDATE session_waitlist w
       SET position = numbered.new_pos, updated_at = CURRENT_TIMESTAMP
       FROM numbered
       WHERE w.id = numbered.id;`,
      [sessionId]
    );

    // 2. Đếm số slot đang chiếm giữ
    const countRes = await client.query(
      `SELECT count(*) as active_count
       FROM attendances
       WHERE session_id = $1::uuid AND status = ANY($2::varchar[]);`,
      [sessionId, SLOT_OCCUPYING_STATUSES]
    );
    const activeCount = parseInt(countRes.rows[0].active_count, 10);
    const capacity = session.capacity || 40;
    const rawAvailableSlots = Math.max(0, capacity - activeCount);

    if (rawAvailableSlots <= 0) {
      if (shouldManageTransaction) await client.query('COMMIT');
      return [];
    }

    // 3. Đếm số người hiện đang giữ OFFER chưa hết hạn
    const activeOfferRes = await client.query(
      `SELECT id, user_id FROM session_waitlist
       WHERE session_id = $1::uuid AND status = 'OFFERED' AND offer_expires_at > CURRENT_TIMESTAMP;`,
      [sessionId]
    );
    const currentOfferedCount = activeOfferRes.rows.length;
    const slotsToOffer = Math.max(0, rawAvailableSlots - currentOfferedCount);

    if (slotsToOffer <= 0) {
      if (shouldManageTransaction) await client.query('COMMIT');
      return [];
    }

    // 4. Lấy danh sách `slotsToOffer` người tiếp theo đang WAITING theo chuẩn FIFO created_at
    const nextUsersRes = await client.query(
      `SELECT w.id, w.user_id, w.position, u.full_name, u.email, u.phone_zalo
       FROM session_waitlist w
       JOIN users u ON w.user_id = u.id
       WHERE w.session_id = $1::uuid AND w.status = 'WAITING'
       ORDER BY w.created_at ASC
       LIMIT $2
       FOR UPDATE OF w;`,
      [sessionId, slotsToOffer]
    );

    if (nextUsersRes.rows.length === 0) {
      if (shouldManageTransaction) await client.query('COMMIT');
      return [];
    }

    const offerMinutes = session.waitlist_offer_duration_minutes || 10;
    const offerExpiresAt = new Date(Date.now() + offerMinutes * 60000);
    const offeredList = [];

    for (const userRow of nextUsersRes.rows) {
      await client.query(
        `UPDATE session_waitlist
         SET status = 'OFFERED',
             offered_at = CURRENT_TIMESTAMP,
             offer_expires_at = $1,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $2::uuid;`,
        [offerExpiresAt, userRow.id]
      );

      offeredList.push({
        waitlistId: userRow.id,
        userId: userRow.user_id,
        fullName: userRow.full_name,
        email: userRow.email,
        phoneZalo: userRow.phone_zalo,
        position: userRow.position,
        offerExpiresAt,
        offerMinutes
      });
    }

    if (shouldManageTransaction) {
      await client.query('COMMIT');
      // Gửi email sau khi transaction chính thức COMMIT thành công
      dispatchWaitlistOfferEmails(offeredList, session, tStart);
    }

    return offeredList;
  } catch (error) {
    if (shouldManageTransaction) {
      await client.query('ROLLBACK');
    }
    console.error('[triggerWaitlistOffers] Error:', error);
    throw error;
  } finally {
    if (shouldManageTransaction) {
      client.release();
    }
  }
}

/**
 * Tự động offer slot cho người đứng đầu Waitlist (hàm nội bộ tương thích ngược)
 */
async function triggerWaitlistOfferInternal(client, session) {
  const offers = await triggerWaitlistOffers(session.id, client);
  return offers && offers.length > 0 ? offers[0] : null;
}

/**
 * Xác nhận nhận slot từ Waitlist khi được OFFERED
 */
async function claimWaitlistOffer(sessionId, userId) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');

    // 1. Kiểm tra session
    const sessionRes = await client.query(
      `SELECT id, title, capacity, reservation_deadline FROM sessions WHERE id = $1::uuid FOR UPDATE;`,
      [sessionId]
    );
    if (sessionRes.rows.length === 0) {
      throw new Error('Không tìm thấy buổi tập này.');
    }
    const session = sessionRes.rows[0];

    // 2. Kiểm tra waitlist record của user
    const wlRes = await client.query(
      `SELECT * FROM session_waitlist 
       WHERE session_id = $1::uuid AND user_id = $2::uuid FOR UPDATE;`,
      [sessionId, userId]
    );

    if (wlRes.rows.length === 0) {
      throw new Error('Bạn không có trong danh sách chờ của buổi tập này.');
    }

    const wl = wlRes.rows[0];

    if (wl.status !== 'OFFERED') {
      throw new Error('Slot chờ của bạn hiện không ở trạng thái sẵn sàng để xác nhận.');
    }

    const now = new Date();
    if (new Date(wl.offer_expires_at) < now) {
      // Đã hết hạn
      await client.query(
        `UPDATE session_waitlist SET status = 'EXPIRED', updated_at = CURRENT_TIMESTAMP WHERE id = $1::uuid;`,
        [wl.id]
      );
      await client.query('COMMIT');
      // Kích hoạt ngay slot cho người kế tiếp
      triggerWaitlistOffers(sessionId).catch(e => console.error('[claimWaitlistOffer] Auto offer next error:', e));
      throw new Error('Thời gian giữ slot của bạn đã hết hạn. Hệ thống đã chuyển cơ hội cho người tiếp theo.');
    }

    // 3. Chuyển thành công sang trạng thái phù hợp
    const finalStatus = (session.reservation_deadline && now >= new Date(session.reservation_deadline)) ? 'CONFIRMED' : 'RESERVED';

    await client.query(
      `UPDATE session_waitlist 
       SET status = 'CLAIMED', confirmed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       WHERE id = $1::uuid;`,
      [wl.id]
    );

    const upsertRes = await client.query(
      `INSERT INTO attendances (
        session_id, user_id, status, reserved_at, updated_at
      )
      VALUES ($1::uuid, $2::uuid, $3, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
      ON CONFLICT (session_id, user_id)
      DO UPDATE SET
        status = $3,
        reserved_at = CURRENT_TIMESTAMP,
        cancelled_at = NULL,
        cancellation_reason = NULL,
        updated_at = CURRENT_TIMESTAMP
      RETURNING *;`,
      [sessionId, userId, finalStatus]
    );

    await client.query('COMMIT');

    return {
      success: true,
      message: '🎉 Xác nhận nhận slot thành công! Bạn đã có chỗ chính thức trong buổi tập.',
      reservation: upsertRes.rows[0]
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Xử lý QR Check-In tại sân
 * - Kiểm tra session identity và token chống giả mạo
 * - Kiểm tra time window
 * - Kiểm tra reservation status (RESERVED / CONFIRMED)
 * - Hỗ trợ Walk-in Override cho Admin
 */
async function processQrCheckIn({
  sessionId,
  userId,
  clientTokenOrCode = '',
  allowWalkIn = false,
  adminId = null,
  walkInReason = 'Khách vãng lai check-in trực tiếp tại sân'
}) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');

    // 1. Lấy thông tin session
    const sessionRes = await client.query(
      `SELECT s.*, 
              s.date_time::text AS date_time_str,
              s.session_start::text AS session_start_str,
              s.session_end::text AS session_end_str,
              s.checkin_open_at::text AS checkin_open_at_str,
              s.checkin_close_at::text AS checkin_close_at_str
       FROM sessions s
       WHERE s.id = $1::uuid
       FOR UPDATE;`,
      [sessionId]
    );

    if (sessionRes.rows.length === 0) {
      throw new Error('Không tìm thấy buổi tập này.');
    }

    const session = sessionRes.rows[0];

    if (session.is_closed) {
      throw new Error('Buổi tập này đã kết thúc hoặc bị đóng.');
    }

    // 2. Xác thực QR token hoặc checkin_code (nếu client có truyền mã lên)
    const isAdmin = Boolean(adminId);
    const rawCode = (clientTokenOrCode || '').trim().toUpperCase();
    
    if (rawCode) {
      const matchSecret = session.qr_secret_token && rawCode === session.qr_secret_token.toUpperCase();
      const matchQr = session.qr_code && rawCode === session.qr_code.toUpperCase();
      const matchCode = session.checkin_code && rawCode === session.checkin_code.toUpperCase();

      if (!matchSecret && !matchQr && !matchCode && !session.qr_code?.toUpperCase().includes(rawCode)) {
        throw new Error('Mã QR hoặc mã điểm danh không khớp với buổi tập này hoặc đã bị làm mới.');
      }
    } else if (!isAdmin) {
      throw new Error('Bạn cần phải quét mã QR tại sân hoặc nhập mã điểm danh để Check-in.');
    }

    // 3. Kiểm tra khung giờ check-in (Time Window)
    const now = new Date();
    const tStart = session.date_time ? new Date(session.date_time) : new Date(session.session_start);
    const checkinOpen = session.checkin_open_at ? new Date(session.checkin_open_at) : new Date(tStart.getTime() - 30 * 60000);
    const checkinClose = session.checkin_close_at ? new Date(session.checkin_close_at) : new Date(tStart.getTime() + 30 * 60000);

    if (!isAdmin && (now < checkinOpen || now > checkinClose)) {
      throw new Error(
        `Cổng điểm danh mở từ ${checkinOpen.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })} đến ${checkinClose.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })} ngày ${checkinOpen.toLocaleDateString('vi-VN')}.`
      );
    }

    // 4. Kiểm tra trạng thái reservation của user
    const attRes = await client.query(
      `SELECT * FROM attendances WHERE session_id = $1::uuid AND user_id = $2::uuid FOR UPDATE;`,
      [sessionId, userId]
    );

    let isWalkInUsed = false;

    if (attRes.rows.length === 0 || !['RESERVED', 'CONFIRMED', 'going'].includes(attRes.rows[0].status)) {
      const currentStatus = attRes.rows.length > 0 ? attRes.rows[0].status : null;

      if (currentStatus === 'CHECKED_IN') {
        throw new Error('Bạn đã điểm danh thành công cho buổi tập này rồi.');
      }

      if (currentStatus === 'CHECKED_OUT') {
        throw new Error('Bạn đã ghi nhận Check-out rời sân buổi tập này rồi. Vui lòng liên hệ Admin nếu muốn vào lại.');
      }

      if (currentStatus === 'MISSING_CHECKOUT') {
        throw new Error('Buổi tập này đã kết thúc.');
      }

      if (currentStatus === 'CANCELLED') {
        if (!allowWalkIn) {
          throw new Error('Bạn đã hủy đăng ký giữ chỗ buổi tập này. Vui lòng liên hệ Admin tại bàn tiếp đón để check-in bổ sung (Walk-in).');
        }
      }

      // Chưa có reservation: Nếu allowWalkIn = true thì cho phép
      if (allowWalkIn) {
        isWalkInUsed = true;
      } else {
        throw new Error('Bạn chưa có lượt giữ chỗ (Reservation) cho buổi tập này. Vui lòng liên hệ Ban Điều Phối sân.');
      }
    }

    // 5. Cập nhật status thành CHECKED_IN
    const updatedAttRes = await client.query(
      `INSERT INTO attendances (
        session_id, user_id, status, checked_in_at, is_walk_in, updated_at
      )
      VALUES ($1::uuid, $2::uuid, 'CHECKED_IN', CURRENT_TIMESTAMP, $3, CURRENT_TIMESTAMP)
      ON CONFLICT (session_id, user_id)
      DO UPDATE SET
        status = 'CHECKED_IN',
        checked_in_at = CURRENT_TIMESTAMP,
        is_walk_in = $3,
        updated_at = CURRENT_TIMESTAMP
      RETURNING *;`,
      [sessionId, userId, isWalkInUsed]
    );

    // 6. Ghi Audit Log nếu có can thiệp Walk-in hoặc Admin
    if (isWalkInUsed || isAdmin) {
      await client.query(
        `INSERT INTO session_audit_logs (
          session_id, admin_user_id, target_user_id, action, before_status, after_status, reason
        ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, 'CHECKED_IN', $6);`,
        [
          sessionId,
          adminId || userId,
          userId,
          isWalkInUsed ? 'ADMIN_WALK_IN_CHECKIN' : 'ADMIN_OVERRIDE_CHECKIN',
          attRes.rows[0]?.status || 'NONE',
          walkInReason
        ]
      );
    }

    // 7. Thưởng XP & Coins cho thành viên
    const lvlUpRes = await addXpToUser(userId, 25);
    await client.query('UPDATE users SET smash_coins = smash_coins + 10 WHERE id = $1', [userId]);
    await trackActivity(userId, 'check_in');

    // 8. Tự động loại khỏi hàng chờ (đánh dấu CLAIMED) nếu user đang trong waitlist
    await client.query(
      `UPDATE session_waitlist
       SET status = 'CLAIMED', confirmed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       WHERE session_id = $1::uuid AND user_id = $2::uuid AND status IN ('WAITING', 'OFFERED');`,
      [sessionId, userId]
    );

    // 8.1. Tự động kiểm tra và gỡ Thẻ vàng cho khách vãng lai nếu đã tham gia đủ 5 buổi tập tiếp theo
    try {
      const { checkAndRevokeGuestPenalty } = require('./guestDisciplineService');
      await checkAndRevokeGuestPenalty(userId, client);
    } catch (revokeErr) {
      console.error('Error auto-revoking guest penalty during check-in:', revokeErr);
    }

    await client.query('COMMIT');

    return {
      success: true,
      message: '✅ Điểm danh quét mã QR thành công!',
      attendance: updatedAttRes.rows[0],
      isWalkIn: isWalkInUsed,
      xpAwarded: 25,
      coinsAwarded: 10,
      levelUp: lvlUpRes
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Thành viên (rời sớm từ trang cá nhân) hoặc Admin thực hiện CHECK-OUT buổi tập
 */
async function processQrCheckOut({
  sessionId,
  userId,
  clientTokenOrCode = '',
  adminId = null,
  checkoutTime = null,
  reason = ''
}) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');

    // 1. Lấy thông tin session
    const sessionRes = await client.query(
      `SELECT s.*, 
              s.date_time::text AS date_time_str,
              s.session_start::text AS session_start_str,
              s.session_end::text AS session_end_str
       FROM sessions s
       WHERE s.id = $1::uuid
       FOR UPDATE;`,
      [sessionId]
    );

    if (sessionRes.rows.length === 0) {
      throw new Error('Không tìm thấy buổi tập này.');
    }

    const session = sessionRes.rows[0];

    // 2. Kiểm tra trận đấu đang diễn ra trên Match Desk (Tránh tình trạng vừa checkout vừa đang thi đấu)
    const activeMatchRes = await client.query(
      `SELECT id, status FROM matches
       WHERE status = 'pending'
         AND ($1::uuid IN (player1_id, player2_id, player1_partner_id, player2_partner_id))
       LIMIT 1;`,
      [userId]
    );

    if (activeMatchRes.rows.length > 0) {
      throw new Error('Bạn đang có trận đấu chưa kết thúc trên sân (Match Desk). Vui lòng hoàn thành hoặc báo Admin/Trọng tài kết thúc trận trước khi Check-out.');
    }

    const isAdmin = Boolean(adminId);

    // 3. Kiểm tra trạng thái attendance của user
    const attRes = await client.query(
      `SELECT * FROM attendances WHERE session_id = $1::uuid AND user_id = $2::uuid FOR UPDATE;`,
      [sessionId, userId]
    );

    if (attRes.rows.length === 0) {
      throw new Error('Bạn chưa đăng ký hoặc điểm danh buổi tập này nên không thể Check-out.');
    }

    const att = attRes.rows[0];

    // Idempotent: Nếu đã CHECKED_OUT từ trước
    if (att.status === 'CHECKED_OUT') {
      await client.query('COMMIT');
      return {
        success: true,
        alreadyCheckedOut: true,
        message: 'Bạn đã ghi nhận Check-out trước đó.',
        checked_in_at: att.checked_in_at,
        checked_out_at: att.checked_out_at,
        duration_minutes: att.duration_minutes || 0,
        checkout_status: att.checkout_status || 'completed'
      };
    }

    // Nếu chưa từng Check-in
    if (att.status === 'RESERVED' || att.status === 'CONFIRMED') {
      throw new Error('Bạn chưa Check-in tại sân nên không thể thực hiện Check-out.');
    }

    if (att.status === 'CANCELLED' || att.status === 'NO_SHOW') {
      throw new Error(`Lượt tham gia của bạn đang ở trạng thái "${att.status}". Không thể Check-out.`);
    }

    // Phải ở trạng thái CHECKED_IN hoặc going hoặc MISSING_CHECKOUT (cho admin override)
    if (att.status !== 'CHECKED_IN' && att.status !== 'going' && !(isAdmin && att.status === 'MISSING_CHECKOUT')) {
      throw new Error(`Trạng thái hiện tại (${att.status}) không hợp lệ để Check-out.`);
    }

    // 4. Thực hiện check-out: Cập nhật status thành CHECKED_OUT (tự động loại khỏi danh sách xếp trận)
    const effectiveOutTime = checkoutTime ? new Date(checkoutTime) : new Date();
    const checkInTime = att.checked_in_at ? new Date(att.checked_in_at) : new Date(att.created_at);
    const durationMinutes = Math.max(1, Math.round((effectiveOutTime.getTime() - checkInTime.getTime()) / 60000));
    const method = isAdmin ? 'admin' : 'profile_early';

    await client.query(
      `UPDATE attendances
       SET status = 'CHECKED_OUT',
           checked_out_at = $1,
           checkout_method = $2,
           checkout_status = 'early',
           duration_minutes = $3,
           updated_at = CURRENT_TIMESTAMP
       WHERE session_id = $4::uuid AND user_id = $5::uuid;`,
      [effectiveOutTime, method, durationMinutes, sessionId, userId]
    );

    // 5. Ghi audit log nếu admin can thiệp
    if (isAdmin) {
      await client.query(
        `INSERT INTO session_audit_logs (
          session_id, admin_user_id, target_user_id, action, before_status, after_status, reason
        ) VALUES ($1::uuid, $2::uuid, $3::uuid, 'ADMIN_CHECKOUT_OVERRIDE', $4, 'CHECKED_OUT', $5);`,
        [sessionId, adminId, userId, att.status, reason || 'Admin ghi nhận Check-out thủ công']
      );
    }

    await client.query('COMMIT');

    return {
      success: true,
      message: isAdmin 
        ? 'Admin đã ghi nhận Check-out thành công cho thành viên.' 
        : 'Check-out thành công! Bạn đã rời buổi tập và được tự động loại khỏi danh sách xếp trận.',
      checked_in_at: checkInTime,
      checked_out_at: effectiveOutTime,
      duration_minutes: durationMinutes,
      checkout_status: 'early',
      method
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Admin duyệt yêu cầu hủy muộn
 */
async function adminApproveLateCancel(sessionId, targetUserId, adminId, reason = 'Admin phê duyệt hủy muộn') {
  const client = await db.connect();
  try {
    await client.query('BEGIN');

    const sessionRes = await client.query(
      `SELECT * FROM sessions WHERE id = $1::uuid FOR UPDATE;`,
      [sessionId]
    );
    if (sessionRes.rows.length === 0) throw new Error('Không tìm thấy buổi tập.');

    const attRes = await client.query(
      `SELECT * FROM attendances WHERE session_id = $1::uuid AND user_id = $2::uuid FOR UPDATE;`,
      [sessionId, targetUserId]
    );
    if (attRes.rows.length === 0) throw new Error('Không tìm thấy lượt đặt chỗ của thành viên này.');

    const beforeStatus = attRes.rows[0].status;

    await client.query(
      `UPDATE attendances
       SET status = 'CANCELLED',
           cancelled_at = CURRENT_TIMESTAMP,
           cancellation_reason = $1,
           is_late_cancellation = TRUE,
           cancellation_request_pending = FALSE,
           updated_at = CURRENT_TIMESTAMP
       WHERE session_id = $2::uuid AND user_id = $3::uuid;`,
      [reason, sessionId, targetUserId]
    );

    // Ghi audit log
    await client.query(
      `INSERT INTO session_audit_logs (
        session_id, admin_user_id, target_user_id, action, before_status, after_status, reason
      ) VALUES ($1::uuid, $2::uuid, $3::uuid, 'ADMIN_APPROVE_LATE_CANCEL', $4, 'CANCELLED', $5);`,
      [sessionId, adminId, targetUserId, beforeStatus, reason]
    );

    // Tự động tìm kiếm và offer cho Waitlist
    const offeredList = await triggerWaitlistOffers(sessionId, client);

    await client.query('COMMIT');

    // Gửi email sau khi transaction đã COMMIT an toàn
    const sRow = sessionRes.rows[0];
    const tStart = sRow.session_start ? new Date(sRow.session_start) : new Date(sRow.date_time);
    dispatchWaitlistOfferEmails(offeredList, sRow, tStart);

    return {
      success: true,
      message: 'Đã phê duyệt hủy muộn và giải phóng slot thành công.',
      offeredToWaitlist: offeredList && offeredList.length > 0 ? offeredList[0] : null
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Admin từ chối yêu cầu hủy muộn
 */
async function adminRejectLateCancel(sessionId, targetUserId, adminId, reason = 'Admin từ chối hủy muộn') {
  const client = await db.connect();
  try {
    await client.query('BEGIN');

    const attRes = await client.query(
      `SELECT * FROM attendances WHERE session_id = $1::uuid AND user_id = $2::uuid FOR UPDATE;`,
      [sessionId, targetUserId]
    );
    if (attRes.rows.length === 0) throw new Error('Không tìm thấy lượt đặt chỗ của thành viên này.');

    const beforeStatus = attRes.rows[0].status;

    await client.query(
      `UPDATE attendances
       SET cancellation_request_pending = FALSE,
           updated_at = CURRENT_TIMESTAMP
       WHERE session_id = $1::uuid AND user_id = $2::uuid;`,
      [sessionId, targetUserId]
    );

    // Ghi audit log
    await client.query(
      `INSERT INTO session_audit_logs (
        session_id, admin_user_id, target_user_id, action, before_status, after_status, reason
      ) VALUES ($1::uuid, $2::uuid, $3::uuid, 'ADMIN_REJECT_LATE_CANCEL', $4, $4, $5);`,
      [sessionId, adminId, targetUserId, beforeStatus, reason]
    );

    await client.query('COMMIT');

    return {
      success: true,
      message: 'Đã từ chối yêu cầu hủy muộn. Lượt đặt chỗ vẫn giữ nguyên.'
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Lấy danh sách toàn bộ người tham gia phân theo trạng thái và audit logs cho Admin Dashboard
 */
async function getAdminSessionDashboard(sessionId) {
  const details = await getSessionDetails(sessionId);

  // Lấy danh sách tất cả người trong attendances
  const attendeesRes = await db.query(
    `SELECT a.*, 
            u.full_name, u.nickname, u.phone_zalo, u.avatar_url, u.badminton_level
     FROM attendances a
     JOIN users u ON a.user_id = u.id
     WHERE a.session_id = $1::uuid
     ORDER BY a.updated_at DESC;`,
    [sessionId]
  );

  // Lấy danh sách waitlist
  const waitlistRes = await db.query(
    `SELECT w.*, 
            u.full_name, u.nickname, u.phone_zalo, u.avatar_url, u.badminton_level
     FROM session_waitlist w
     JOIN users u ON w.user_id = u.id
     WHERE w.session_id = $1::uuid
     ORDER BY w.position ASC, w.created_at ASC;`,
    [sessionId]
  );

  // Lấy audit logs
  const auditLogsRes = await db.query(
    `SELECT l.*, 
            adm.full_name as admin_name,
            tar.full_name as target_user_name
     FROM session_audit_logs l
     LEFT JOIN users adm ON l.admin_user_id = adm.id
     LEFT JOIN users tar ON l.target_user_id = tar.id
     WHERE l.session_id = $1::uuid
     ORDER BY l.created_at DESC;`,
    [sessionId]
  );

  return {
    ...details,
    attendees: attendeesRes.rows,
    waitlist: waitlistRes.rows,
    auditLogs: auditLogsRes.rows
  };
}

module.exports = {
  getSessionDetails,
  reserveSession,
  joinWaitlist,
  cancelReservation,
  requestLateCancel,
  claimWaitlistOffer,
  triggerWaitlistOffers,
  triggerWaitlistOfferInternal,
  dispatchWaitlistOfferEmails,
  processQrCheckIn,
  processQrCheckOut,
  processCheckOut: processQrCheckOut,
  adminApproveLateCancel,
  adminRejectLateCancel,
  getAdminSessionDashboard
};
