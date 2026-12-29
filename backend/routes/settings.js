const express = require('express');
const router = express.Router();
const db = require('../db');
const { upload } = require('../utils/cloudinary');
const { authenticateToken, isAdmin } = require('../middleware/auth');

// Danh sách khóa cấu hình nội bộ chỉ dùng ở Backend / Admin (không trả ra API công khai)
const PRIVATE_SETTING_KEYS = new Set([
  'email_welcome_template',
  'email_reset_template',
  'email_waitlist_template',
]);

function isPrivateSettingKey(key) {
  if (!key || typeof key !== 'string') return true;
  const lower = key.toLowerCase();
  if (PRIVATE_SETTING_KEYS.has(lower)) return true;
  return (
    lower.startsWith('secret_') ||
    lower.startsWith('smtp_') ||
    lower.startsWith('api_key') ||
    lower.startsWith('internal_') ||
    lower.startsWith('private_')
  );
}

// GET /api/settings - Lấy cấu hình giao diện website (công khai, đã lọc khóa nội bộ)
router.get('/', async (req, res) => {
  try {
    const result = await db.query('SELECT key, value FROM site_settings');
    const settings = {};
    result.rows.forEach((row) => {
      if (!isPrivateSettingKey(row.key)) {
        settings[row.key] = row.value;
      }
    });
    res.json(settings);
  } catch (error) {
    console.error('Error fetching settings:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// PUT /api/settings - Cập nhật cấu hình key-value (yêu cầu Admin, hỗ trợ 1 key hoặc nhiều key)
router.put('/', authenticateToken, isAdmin, async (req, res) => {
  try {
    const { key, value, settings } = req.body;

    if (settings && typeof settings === 'object') {
      const keys = Object.keys(settings);
      for (const k of keys) {
        await db.query(
          `INSERT INTO site_settings (key, value, updated_at)
           VALUES ($1, $2, CURRENT_TIMESTAMP)
           ON CONFLICT (key)
           DO UPDATE SET value = EXCLUDED.value, updated_at = CURRENT_TIMESTAMP`,
          [k, String(settings[k] ?? '')]
        );
      }
      return res.json({ message: 'Cập nhật cấu hình thành công' });
    }

    if (!key || value === undefined) {
      return res.status(400).json({ error: 'Key and value are required' });
    }

    await db.query(
      `INSERT INTO site_settings (key, value, updated_at)
       VALUES ($1, $2, CURRENT_TIMESTAMP)
       ON CONFLICT (key)
       DO UPDATE SET value = EXCLUDED.value, updated_at = CURRENT_TIMESTAMP`,
      [key, value]
    );

    res.json({ message: `Setting '${key}' updated successfully` });
  } catch (error) {
    console.error('Error updating setting:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// POST /api/settings/upload-cover - Tải ảnh bìa mới lên Cloudinary (yêu cầu Admin)
router.post('/upload-cover', authenticateToken, isAdmin, upload.single('image'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No image file uploaded' });
    }

    const coverUrl = req.file.path; // Cloudinary URL trả về từ middleware

    await db.query(
      `INSERT INTO site_settings (key, value, updated_at)
       VALUES ('homepage_cover_url', $1, CURRENT_TIMESTAMP)
       ON CONFLICT (key)
       DO UPDATE SET value = EXCLUDED.value, updated_at = CURRENT_TIMESTAMP`,
      [coverUrl]
    );

    res.json({ url: coverUrl });
  } catch (error) {
    console.error('Error uploading cover photo:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});


// POST /api/settings/upload-sponsor - Tải ảnh logo nhà tài trợ lên Cloudinary (yêu cầu Admin)
router.post('/upload-sponsor', authenticateToken, isAdmin, upload.single('image'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'Không tìm thấy tệp hình ảnh để tải lên' });
    }

    const logoUrl = req.file.path;
    res.json({ url: logoUrl });
  } catch (error) {
    console.error('Error uploading sponsor logo:', error);
    res.status(500).json({ error: 'Lỗi tải ảnh logo nhà tài trợ' });
  }
});

module.exports = router;
