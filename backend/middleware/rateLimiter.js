/**
 * Memory-Bounded Sliding Window Rate Limiter Suite
 * Chống Brute-Force mật khẩu, OTP, PIN, mã điểm danh sân và chống spam form công khai
 * với chi phí CPU ~0ms và giới hạn bộ nhớ an toàn chống tràn RAM.
 */

const MAX_TRACKED_KEYS = 10000;

function extractClientIp(req) {
  return (
    req.ip ||
    (req.headers['x-forwarded-for']
      ? String(req.headers['x-forwarded-for']).split(',')[0].trim()
      : req.socket?.remoteAddress || 'unknown')
  );
}

function createRateLimiter({
  windowMs = 15 * 60 * 1000,
  max = 10,
  keyPrefix = 'rl',
  keyGenerator = null,
  message = 'Bạn đã gửi quá nhiều yêu cầu trong thời gian ngắn. Vui lòng thử lại sau ít phút.',
} = {}) {
  const requests = new Map();

  // Dọn dẹp định kỳ mỗi 3 phút
  setInterval(() => {
    const now = Date.now();
    for (const [key, timestamps] of requests.entries()) {
      const active = timestamps.filter((t) => now - t < windowMs);
      if (active.length === 0) {
        requests.delete(key);
      } else {
        requests.set(key, active);
      }
    }
  }, 3 * 60 * 1000).unref();

  return function rateLimiterMiddleware(req, res, next) {
    const rawKey = keyGenerator ? keyGenerator(req) : extractClientIp(req);
    const key = `${keyPrefix}:${rawKey}`;
    const now = Date.now();

    const timestamps = requests.get(key) || [];
    const validTimestamps = timestamps.filter((t) => now - t < windowMs);

    if (validTimestamps.length >= max) {
      const retryAfterMs = Math.max(1000, windowMs - (now - validTimestamps[0]));
      res.setHeader('Retry-After', String(Math.ceil(retryAfterMs / 1000)));
      return res.status(429).json({
        error: message,
        code: 'RATE_LIMIT_EXCEEDED',
        retryAfterMs,
      });
    }

    // Chống tấn công làm tràn bộ nhớ Map bằng hàng triệu IP giả
    if (!requests.has(key) && requests.size >= MAX_TRACKED_KEYS) {
      const oldestKey = requests.keys().next().value;
      if (oldestKey) requests.delete(oldestKey);
    }

    validTimestamps.push(now);
    requests.set(key, validTimestamps);
    next();
  };
}

// 1. Bảo vệ tổng thể API (360 req / phút / IP — cực kỳ thoải mái cho người dùng thật & bàn điều hành trận đấu, chặn flood bot)
const globalApiRateLimiter = createRateLimiter({
  keyPrefix: 'global',
  windowMs: 60 * 1000,
  max: 360,
  message: 'Hệ thống nhận quá nhiều truy vấn liên tục từ kết nối của bạn. Vui lòng đợi vài giây.',
});

// 2. Chống dò mật khẩu đăng nhập (15 lần / 10 phút / IP)
const loginRateLimiter = createRateLimiter({
  keyPrefix: 'login',
  windowMs: 10 * 60 * 1000,
  max: 15,
  message: 'Quá nhiều lần thử đăng nhập liên tiếp. Vui lòng đợi 10 phút rồi thử lại.',
});

// 3. Chống brute-force mã PIN kích hoạt CLB & OTP đặt lại mật khẩu (8 lần / 15 phút / IP)
const strictOtpPinRateLimiter = createRateLimiter({
  keyPrefix: 'otp-pin',
  windowMs: 15 * 60 * 1000,
  max: 8,
  message: 'Bạn đã nhập sai hoặc gửi yêu cầu mã xác thực quá nhiều lần. Vui lòng thử lại sau 15 phút.',
});

// 4. Chống dò mã điểm danh sân 5 ký tự (15 lần / 5 phút / User hoặc IP)
const checkinCodeRateLimiter = createRateLimiter({
  keyPrefix: 'checkin',
  windowMs: 5 * 60 * 1000,
  max: 15,
  keyGenerator: (req) => req.user?.id || extractClientIp(req),
  message: 'Bạn đã thử mã điểm danh quá nhiều lần. Vui lòng kiểm tra lại mã trực tiếp tại sân.',
});

// 5. Chống bot spam đơn đăng ký tuyển thành viên (15 đơn / 15 phút / IP)
const publicFormRateLimiter = createRateLimiter({
  keyPrefix: 'pub-form',
  windowMs: 15 * 60 * 1000,
  max: 15,
  message: 'Bạn đã gửi quá nhiều biểu mẫu đăng ký liên tiếp. Vui lòng thử lại sau ít phút.',
});

// 6. Onboarding & đăng ký tài khoản vãng lai
const onboardingRateLimiter = createRateLimiter({
  keyPrefix: 'onboarding',
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: 'Bạn đã thực hiện quá nhiều yêu cầu đăng ký trong thời gian ngắn. Vui lòng thử lại sau ít phút.',
});

module.exports = {
  createRateLimiter,
  globalApiRateLimiter,
  loginRateLimiter,
  strictOtpPinRateLimiter,
  checkinCodeRateLimiter,
  publicFormRateLimiter,
  onboardingRateLimiter,
};
