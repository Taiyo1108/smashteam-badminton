const jwt = require('jsonwebtoken');
const db = require('../db');

// Bộ nhớ đệm trạng thái tài khoản cực nhẹ (TTL 15 giây, giới hạn 2000 user)
// Đảm bảo kiểm tra tài khoản bị khóa/xóa/hạ quyền theo thời gian thực với độ trễ ~0ms và không gây tải DB Pool
const AUTH_CACHE_TTL_MS = 15 * 1000;
const AUTH_CACHE_MAX_SIZE = 2000;
const authStateCache = new Map();

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function invalidateAuthUserCache(userId = null) {
  if (!userId) {
    authStateCache.clear();
    return;
  }
  authStateCache.delete(String(userId).toLowerCase());
}

async function getVerifiedLiveUserState(userId) {
  if (!userId || !UUID_REGEX.test(String(userId))) return null;
  const key = String(userId).toLowerCase();
  const now = Date.now();

  const cached = authStateCache.get(key);
  if (cached && cached.expiresAt > now) {
    return cached.data;
  }

  const res = await db.query(
    `SELECT id, role, status, COALESCE(is_blocked, FALSE) AS is_blocked, deleted_at, is_profile_completed
     FROM users
     WHERE id = $1::uuid`,
    [key]
  );

  const liveUser = res.rows[0] || null;

  if (authStateCache.size >= AUTH_CACHE_MAX_SIZE) {
    const oldestKey = authStateCache.keys().next().value;
    if (oldestKey) authStateCache.delete(oldestKey);
  }

  authStateCache.set(key, {
    data: liveUser,
    expiresAt: now + AUTH_CACHE_TTL_MS,
  });

  return liveUser;
}

const authenticateToken = async (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ error: 'Access denied. No token provided.', code: 'NO_TOKEN' });
  }

  let verified;
  try {
    verified = jwt.verify(token, process.env.JWT_SECRET, {
      algorithms: ['HS256'],
    });
  } catch (error) {
    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({
        error: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.',
        code: 'TOKEN_EXPIRED',
      });
    }
    if (error.name === 'JsonWebTokenError') {
      return res.status(401).json({
        error: 'Mã xác thực không hợp lệ.',
        code: 'INVALID_TOKEN',
      });
    }
    return res.status(401).json({
      error: 'Xác thực phiên làm việc không thành công.',
      code: 'AUTH_ERROR',
    });
  }

  try {
    const liveUser = await getVerifiedLiveUserState(verified.id);
    if (!liveUser || liveUser.deleted_at) {
      return res.status(401).json({
        error: 'Tài khoản không tồn tại hoặc đã bị ngừng kích hoạt.',
        code: 'ACCOUNT_NOT_FOUND',
      });
    }
    if (liveUser.is_blocked || liveUser.status === 'inactive' || liveUser.status === 'left') {
      return res.status(403).json({
        error: 'Tài khoản của bạn đã bị khóa hoặc ngừng hoạt động.',
        code: 'ACCOUNT_BLOCKED',
      });
    }

    // Luôn đồng bộ role mới nhất từ DB để chống leo thang đặc quyền từ JWT cũ
    req.user = {
      ...verified,
      id: liveUser.id,
      role: liveUser.role,
      is_profile_completed: Boolean(liveUser.is_profile_completed),
    };
    next();
  } catch (dbErr) {
    console.error('[AuthMiddleware] DB verification error:', dbErr.message);
    return res.status(500).json({ error: 'Lỗi kiểm tra phiên đăng nhập.' });
  }
};

/**
 * Middleware xác thực tùy chọn cho các API công khai có cá nhân hóa (sessions, ranking, announcements)
 */
const optionalAuth = async (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) {
    req.user = null;
    return next();
  }

  try {
    const verified = jwt.verify(token, process.env.JWT_SECRET, {
      algorithms: ['HS256'],
    });
    const liveUser = await getVerifiedLiveUserState(verified.id);
    if (liveUser && !liveUser.deleted_at && !liveUser.is_blocked && liveUser.status === 'active') {
      req.user = {
        ...verified,
        id: liveUser.id,
        role: liveUser.role,
        is_profile_completed: Boolean(liveUser.is_profile_completed),
      };
    } else {
      req.user = null;
    }
  } catch {
    req.user = null;
  }
  next();
};

const isAdmin = (req, res, next) => {
  if (req.user && req.user.role === 'admin') {
    next();
  } else {
    res.status(403).json({ error: 'Access denied. Requires admin privileges.', code: 'FORBIDDEN_ROLE' });
  }
};

const requireOfficialMember = (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ error: 'Access denied. No token provided.', code: 'NO_TOKEN' });
  }
  if (req.user.role === 'guest') {
    return res.status(403).json({
      error: 'Bạn phải là thành viên chính thức mới được sử dụng chức năng này.',
      code: 'MEMBER_ONLY',
    });
  }
  next();
};

module.exports = {
  authenticateToken,
  optionalAuth,
  isAdmin,
  requireOfficialMember,
  invalidateAuthUserCache,
};
