require('dotenv').config();
const express = require('express');
const cors = require('cors');

const authRoutes = require('./routes/auth');
const userRoutes = require('./routes/users');
const mediaRoutes = require('./routes/media');
const matchRoutes = require('./routes/matches');
const campaignRoutes = require('./routes/campaigns');
const settingsRoutes = require('./routes/settings');
const profileRoutes = require('./routes/profile');
const sessionRoutes = require('./routes/sessions');
const adminRoutes = require('./routes/admin');
const gamificationRoutes = require('./routes/gamification');
const shopRoutes = require('./routes/shop');
const statsRoutes = require('./routes/stats');
const eventRoutes = require('./routes/events');
const emailRoutes = require('./routes/emails');
const rankingRoutes = require('./routes/ranking');
const announcementRoutes = require('./routes/announcements');
const seasonRoutes = require('./routes/seasons');
const invitationRoutes = require('./routes/invitations');

const path = require('path');
const {
  securityHeadersMiddleware,
  redactSensitiveJsonMiddleware,
} = require('./utils/security');
const { globalApiRateLimiter } = require('./middleware/rateLimiter');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
const PORT = process.env.PORT || 5000;

// Lớp bảo mật HTTP Headers & Bộ lọc chống rò rỉ khóa nhạy cảm (Defense-in-Depth)
app.use(securityHeadersMiddleware);
app.use(redactSensitiveJsonMiddleware);

// Cấu hình danh sách Origin hợp lệ cho Production
const allowedOrigins = [
  'http://localhost:3000',
  'http://localhost:5000',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:5000',
  'https://smashteam.id.vn',
  'https://www.smashteam.id.vn',
];

const extraAllowedOrigins = [
  process.env.FRONTEND_URL,
  ...(process.env.CORS_ALLOWED_ORIGINS ? process.env.CORS_ALLOWED_ORIGINS.split(',') : []),
]
  .map((o) => (o ? o.trim().replace(/\/$/, '') : ''))
  .filter(Boolean);

const productionOriginSet = new Set([
  ...allowedOrigins.map((o) => o.replace(/\/$/, '')),
  ...extraAllowedOrigins,
]);

app.use(
  cors({
    origin: function (origin, callback) {
      // Cho phép request không có Origin header (Server-to-Server, Next.js SSR, Mobile/Curl)
      if (!origin) return callback(null, true);

      // Môi trường local development / LAN testing
      if (process.env.NODE_ENV !== 'production') {
        return callback(null, true);
      }

      const normalizedOrigin = origin.trim().replace(/\/$/, '');
      if (productionOriginSet.has(normalizedOrigin)) {
        return callback(null, true);
      }

      // Từ chối cấp quyền CORS cho domain lạ trên Production (không ném lỗi 500)
      return callback(null, false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
  })
);

// Giới hạn kích thước JSON/Form body chống tấn công tràn bộ nhớ (Memory Exhaustion DoS)
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// Phục vụ file tĩnh an toàn (chặn thực thi script/HTML nhúng & chặn dotfiles)
app.use(
  '/uploads',
  express.static(path.join(__dirname, 'uploads'), {
    dotfiles: 'deny',
    index: false,
    maxAge: '7d',
    setHeaders: (res) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'"
      );
    },
  })
);

// Rate Limit tổng thể bảo vệ toàn bộ cụm /api (360 req/phút/IP)
app.use('/api', globalApiRateLimiter);

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/media', mediaRoutes);
app.use('/api/matches', matchRoutes);
app.use('/api/admin/matches', matchRoutes);
app.use('/api/campaigns', campaignRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/profile', profileRoutes);
app.use('/api/sessions', sessionRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/gamification', gamificationRoutes);
app.use('/api/shop', shopRoutes);
app.use('/api/stats', statsRoutes);
app.use('/api/events', eventRoutes);
app.use('/api/admin/emails', emailRoutes);
app.use('/api/ranking', rankingRoutes);
app.use('/api/announcements', announcementRoutes.publicRouter);
app.use('/api/admin/announcements', announcementRoutes.adminRouter);
app.use('/api/seasons', seasonRoutes.publicRouter);
app.use('/api/admin/seasons', seasonRoutes.adminRouter);
app.use('/api', invitationRoutes);

// Base route
app.get('/', (req, res) => {
  res.json({ message: 'Welcome to SmashTeam API' });
});

// 404 JSON Handler for API routes
app.use('/api', (req, res) => {
  res.status(404).json({ error: `API endpoint không tồn tại: ${req.method} ${req.originalUrl}` });
});

// Global error handler (Không rò rỉ stack trace nội bộ ra ngoài)
app.use((err, req, res, next) => {
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Định dạng dữ liệu JSON không hợp lệ.' });
  }
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Dữ liệu gửi lên vượt quá giới hạn dung lượng cho phép.' });
  }
  console.error('[Unhandled Error]:', err && err.stack ? err.stack : err);
  res.status(500).json({ error: 'Đã xảy ra lỗi hệ thống. Vui lòng thử lại sau.' });
});

const { startAutomationWorker } = require('./services/reservationAutomationService');

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Server is running on port ${PORT} (0.0.0.0)`);
  // Bật worker tự động xử lý auto-confirmation, waitlist expiration, và no-show
  startAutomationWorker(30000);
});

