const express = require('express');
const router = express.Router();
const db = require('../db');
const { authenticateToken, isAdmin, requireOfficialMember } = require('../middleware/auth');
const { upload, cloudinary } = require('../utils/cloudinary');

// GET /api/shop/items - Lấy danh sách sản phẩm hoạt động
router.get('/items', async (req, res) => {
  try {
    const result = await db.query(
      `SELECT s.*, COALESCE(buy_stats.buy_count, 0)::int as monthly_buys
       FROM shop_items s
       LEFT JOIN (
           SELECT shop_item_id, COUNT(*)::int as buy_count
           FROM user_inventory
           WHERE purchased_at >= NOW() - INTERVAL '30 days' AND shop_item_id IS NOT NULL
           GROUP BY shop_item_id
       ) buy_stats ON s.id = buy_stats.shop_item_id
       WHERE s.is_active = true`
    );

    const items = result.rows;
    // Tìm top 3 mặt hàng được mua nhiều nhất trong tháng qua (chỉ tính mặt hàng đã được mua > 0 lần)
    const sortedByBuys = [...items]
      .filter(item => item.monthly_buys > 0)
      .sort((a, b) => b.monthly_buys - a.monthly_buys);
    
    const top3Ids = sortedByBuys.slice(0, 3).map(item => item.id);

    const processedItems = items.map(item => {
      const isHot = top3Ids.includes(item.id);
      return {
        ...item,
        is_hot: isHot
      };
    });

    // Sắp xếp:
    // 1. Mặt hàng HOT lên trên cùng (xếp theo lượng mua giảm dần)
    // 2. Tiếp theo là các mặt hàng không HOT, xếp theo giá (coin_price) từ thấp đến cao
    processedItems.sort((a, b) => {
      if (a.is_hot && !b.is_hot) return -1;
      if (!a.is_hot && b.is_hot) return 1;
      if (a.is_hot && b.is_hot) {
        if (b.monthly_buys !== a.monthly_buys) {
          return b.monthly_buys - a.monthly_buys;
        }
        return a.coin_price - b.coin_price;
      }
      return a.coin_price - b.coin_price;
    });

    res.json(processedItems);
  } catch (error) {
    console.error('Error fetching shop items:', error);
    res.status(500).json({ error: 'Lỗi hệ thống khi lấy danh sách sản phẩm.' });
  }
});

// POST /api/shop/buy - Mua sản phẩm (Chống spam, Row locking, Giới hạn mua, Cấp độ)
router.post('/buy', authenticateToken, requireOfficialMember, async (req, res) => {
  const userId = req.user.id;
  const { itemId } = req.body;

  if (!itemId) {
    return res.status(400).json({ error: 'Thiếu thông tin sản phẩm (itemId).' });
  }

  // 1. Chống Spam (Cooldown 500ms)
  try {
    const lastPurchaseRes = await db.query(
      `SELECT purchased_at FROM user_inventory 
       WHERE user_id = $1 
       ORDER BY purchased_at DESC LIMIT 1`,
      [userId]
    );
    if (lastPurchaseRes.rows.length > 0) {
      const lastPurchase = new Date(lastPurchaseRes.rows[0].purchased_at);
      const now = new Date();
      if (now.getTime() - lastPurchase.getTime() < 500) {
        return res.status(429).json({ error: 'Bạn đang thao tác quá nhanh. Vui lòng đợi trong giây lát!' });
      }
    }
  } catch (err) {
    console.error('Error checking cooldown:', err);
  }

  const client = await db.connect();
  try {
    await client.query('BEGIN');

    // 2. Khóa dòng dữ liệu (Row Locking) người dùng và sản phẩm
    const userRes = await client.query(
      `SELECT level, smash_coins FROM users WHERE id = $1 FOR UPDATE`,
      [userId]
    );
    if (userRes.rows.length === 0) {
      throw new Error('Không tìm thấy tài khoản người dùng.');
    }
    const user = userRes.rows[0];

    const itemRes = await client.query(
      `SELECT * FROM shop_items WHERE id = $1 AND is_active = true FOR UPDATE`,
      [itemId]
    );
    if (itemRes.rows.length === 0) {
      throw new Error('Sản phẩm không tồn tại hoặc đã bị ẩn.');
    }
    const item = itemRes.rows[0];

    // 3. Kiểm tra cấp độ SmashPass yêu cầu
    if (user.level < item.level_required) {
      return res.status(400).json({ error: `Yêu cầu Cấp độ ${item.level_required} trở lên để mua vật phẩm này (Cấp hiện tại của bạn: ${user.level}).` });
    }

    // Chặn mua khung avatar (tính năng đã ngừng phát hành)
    if (item.category === 'avatar_frame' || (item.name && item.name.toLowerCase().includes('khung'))) {
      return res.status(400).json({ error: 'Vật phẩm khung viền đã ngừng phát hành.' });
    }

    // 4. Kiểm tra giới hạn mua tối đa của mỗi người
    const isHopeStar = item.name && (item.name.toLowerCase().includes('ngôi sao hy vọng') || item.name.toLowerCase().includes('hope star'));
    const isShield = !isHopeStar && (item.category === 'Bảo bối' || (item.name && item.name.toLowerCase().includes('khiên')));

    if (isHopeStar) {
      // Giới hạn kho đồ: tối đa 5 Ngôi Sao Hy Vọng còn hiệu lực trong tuần
      const activeStarsRes = await client.query(
        `SELECT COUNT(*)::int AS count FROM user_inventory 
         WHERE user_id = $1 AND (item_type = 'hope_star' OR shop_item_id = $2)
           AND status IN ('OWNED', 'ACTIVATED', 'unused')
           AND (expires_at IS NULL OR expires_at > NOW())`,
        [userId, item.id]
      );
      const activeCount = activeStarsRes.rows[0].count;
      if (activeCount >= 5) {
        return res.status(400).json({ error: 'Kho đồ của bạn đã chứa tối đa 5 Ngôi Sao Hy Vọng còn hiệu lực trong tuần. Hãy sử dụng trước khi mua thêm nhé!' });
      }

      // Giới hạn tháng: tối đa 20 sao mỗi tháng
      const monthlyStarsRes = await client.query(
        `SELECT COUNT(*)::int AS count FROM user_inventory 
         WHERE user_id = $1 AND (item_type = 'hope_star' OR shop_item_id = $2)
           AND purchased_at >= date_trunc('month', NOW())`,
        [userId, item.id]
      );
      const monthlyCount = monthlyStarsRes.rows[0].count;
      if (monthlyCount >= 20) {
        return res.status(400).json({ error: 'Bạn đã đạt giới hạn mua tối đa 20 Ngôi Sao Hy Vọng trong tháng này. Hãy quay lại vào tháng sau nhé!' });
      }
    } else if (isShield) {
      // Giới hạn mua tối đa 3 khiên trong 1 tháng
      const monthlyShieldPurchasesRes = await client.query(
        `SELECT COUNT(*)::int AS count FROM user_inventory 
         WHERE user_id = $1 AND shop_item_id = $2 
           AND purchased_at >= date_trunc('month', NOW())`,
        [userId, item.id]
      );
      const monthlyCount = monthlyShieldPurchasesRes.rows[0].count;
      if (monthlyCount >= (item.max_per_user || 3)) {
        return res.status(400).json({ error: `Bạn đã đạt giới hạn mua tối đa ${item.max_per_user || 3} khiên trong tháng này. Hãy quay lại vào tháng sau nhé!` });
      }
    } else {
      const ownedRes = await client.query(
        `SELECT COUNT(*)::int AS count FROM user_inventory 
         WHERE user_id = $1 AND shop_item_id = $2 AND (expires_at IS NULL OR expires_at > NOW())`,
        [userId, item.id]
      );
      const ownedCount = ownedRes.rows[0].count;
      if (ownedCount >= item.max_per_user) {
        return res.status(400).json({ error: `Bạn đã đạt giới hạn mua tối đa cho vật phẩm này (Tối đa: ${item.max_per_user} lần).` });
      }
    }

    // 5. Kiểm tra số dư xu
    if (user.smash_coins < item.coin_price) {
      return res.status(400).json({ error: `Số xu không đủ. Bạn cần ${item.coin_price} xu nhưng chỉ có ${user.smash_coins} xu.` });
    }

    // 6. Kiểm tra tồn kho đối với quà vật lý
    if (item.item_type === 'physical' && item.stock <= 0) {
      return res.status(400).json({ error: 'Sản phẩm này đã hết hàng trong kho.' });
    }

    // 7. Thực hiện trừ xu & ghi sổ coin_transactions
    const updatedUserCoinRes = await client.query(
      `UPDATE users SET smash_coins = smash_coins - $1 WHERE id = $2 RETURNING smash_coins`,
      [item.coin_price, userId]
    );
    const { recordCoinTransaction } = require('../utils/coinLedger');
    await recordCoinTransaction(client, {
      userId,
      amount: -Number(item.coin_price),
      balanceAfter: updatedUserCoinRes.rows[0]?.smash_coins,
      source: 'SHOP_PURCHASE',
      reason: `Mua vật phẩm: ${item.name}`
    });

    // 8. Trừ tồn kho nếu là quà vật lý
    if (item.item_type === 'physical') {
      await client.query(
        `UPDATE shop_items SET stock = stock - 1 WHERE id = $1`,
        [item.id]
      );
    }

    // 9. Xác định item_type và giá trị trong user_inventory
    let invItemType = 'physical';
    let invItemValue = null;
    let couponCode = null;

    if (item.item_type === 'virtual') {
      if (isHopeStar) {
        invItemType = 'hope_star';
        invItemValue = 'elo_double_next_win';
      } else if (item.name.toLowerCase().includes('danh hiệu') || item.name.toLowerCase().includes('title') || item.name.toLowerCase().includes('smash king')) {
        invItemType = 'title';
        invItemValue = item.name.replace(/danh hiệu\s*:?/i, '').trim() || 'Smash King';
      } else if (isShield) {
        invItemType = 'shield';
        invItemValue = 'elo_streak_protection';
        // Tăng streak_shields trên bảng users
        await client.query(
          `UPDATE users SET streak_shields = streak_shields + 1 WHERE id = $1`,
          [userId]
        );
      } else {
        invItemType = 'virtual';
        invItemValue = item.name;
      }
    } else {
      // Quà vật lý -> Sinh mã Coupon thông minh dựa theo category
      let prefix = 'SM-ITEM';
      const cat = (item.category || '').toLowerCase();
      if (cat.includes('grip') || cat.includes('cán')) {
        prefix = 'SM-GRIP';
      } else if (cat.includes('drink') || cat.includes('nước') || cat.includes('uống')) {
        prefix = 'SM-DRK';
      } else if (cat.includes('apparel') || cat.includes('áo') || cat.includes('quần')) {
        prefix = 'SM-TEE';
      } else if (cat.includes('voucher') || cat.includes('giảm')) {
        prefix = 'SM-VOU';
      }

      // Tạo mã duy nhất
      let attempts = 0;
      while (attempts < 10) {
        const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
        let code = '';
        for (let i = 0; i < 6; i++) {
          code += chars.charAt(Math.floor(Math.random() * chars.length));
        }
        const tempCode = `${prefix}-${code}`;

        const checkRes = await client.query('SELECT id FROM user_inventory WHERE coupon_code = $1', [tempCode]);
        if (checkRes.rows.length === 0) {
          couponCode = tempCode;
          break;
        }
        attempts++;
      }
      if (!couponCode) {
        throw new Error('Lỗi đồng bộ mã coupon, vui lòng thử lại.');
      }
    }

    // 10. Ghi nhận vào túi đồ (Khiên và Ngôi Sao Hy Vọng có hạn sử dụng 7 ngày kể từ khi nhận)
    const itemExpiresAt = (isShield || isHopeStar) ? new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) : null;
    const invStatus = isHopeStar ? 'OWNED' : 'unused';
    await client.query(
      `INSERT INTO user_inventory (user_id, item_type, item_name, item_value, shop_item_id, coupon_code, status, purchase_price, purchased_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW(), $9)`,
      [
        userId,
        invItemType,
        item.name,
        invItemValue,
        item.id,
        couponCode,
        invStatus,
        item.coin_price,
        itemExpiresAt
      ]
    );

    await client.query('COMMIT');
    res.json({
      success: true,
      message: `Đổi thành công: ${item.name}!`,
      couponCode
    });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Error buying item:', error);
    res.status(500).json({ error: error.message || 'Lỗi hệ thống khi thực hiện đổi quà.' });
  } finally {
    client.release();
  }
});

// GET /api/shop/redemptions - Lấy danh sách chờ nhận quà (chỉ admin)
router.get('/redemptions', authenticateToken, isAdmin, async (req, res) => {
  try {
    const result = await db.query(
      `SELECT ui.id, u.full_name AS member_name, ui.item_name, ui.coupon_code, ui.acquired_at
       FROM user_inventory ui
       JOIN users u ON ui.user_id = u.id
       WHERE ui.status = 'unused' AND ui.coupon_code IS NOT NULL
       ORDER BY ui.acquired_at DESC`
    );
    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching redemptions:', error);
    res.status(500).json({ error: 'Lỗi hệ thống khi lấy danh sách đổi quà.' });
  }
});

// PUT /api/shop/redemptions/:id/deliver - Xác nhận đã trao quà và ghi audit log (chỉ admin)
router.put('/redemptions/:id/deliver', authenticateToken, isAdmin, async (req, res) => {
  const redemptionId = req.params.id;
  const adminId = req.user.id;

  const client = await db.connect();
  try {
    await client.query('BEGIN');

    // 1. Khóa bản ghi đổi quà để kiểm tra trùng lặp
    const redRes = await client.query(
      `SELECT ui.*, u.full_name AS member_name
       FROM user_inventory ui
       JOIN users u ON ui.user_id = u.id
       WHERE ui.id = $1 FOR UPDATE`,
      [redemptionId]
    );

    if (redRes.rows.length === 0) {
      return res.status(404).json({ error: 'Không tìm thấy yêu cầu đổi quà này.' });
    }

    const redemption = redRes.rows[0];

    // 2. Chặn Admin bấm đúp nút duyệt lần hai (Idempotency Check)
    if (redemption.status === 'redeemed') {
      return res.status(400).json({ error: 'Yêu cầu đổi quà này đã được xác nhận trao trước đó!' });
    }

    // 3. Cập nhật trạng thái kho đồ & đồng bộ trạng thái trao quà mùa giải (nếu vật phẩm này là quà mùa giải)
    await client.query(
      `UPDATE user_inventory
       SET status = 'redeemed', redeemed_at = NOW()
       WHERE id = $1`,
      [redemptionId]
    );

    if (redemption.season_claim_id) {
      await client.query(
        `UPDATE season_reward_claims
         SET status = 'DELIVERED', delivered_at = NOW(), delivered_by = $1::uuid, updated_at = NOW()
         WHERE id = $2::uuid`,
        [adminId, redemption.season_claim_id]
      );
    }

    // Fetch thông tin Admin phục vụ ghi log
    const adminRes = await client.query('SELECT full_name FROM users WHERE id = $1', [adminId]);
    const adminName = adminRes.rows[0]?.full_name || 'Admin';

    // 4. Ghi Audit Log vào bảng admin_logs
    const logDetails = `Admin ${adminName} đã trao quà "${redemption.item_name}" cho thành viên ${redemption.member_name} (Mã: ${redemption.coupon_code})`;
    await client.query(
      `INSERT INTO admin_logs (admin_id, action_type, details)
       VALUES ($1, 'deliver_item', $2)`,
      [adminId, logDetails]
    );

    await client.query('COMMIT');
    res.json({
      success: true,
      message: `Xác nhận trao quà: ${redemption.item_name} thành công!`
    });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Error delivering redemption:', error);
    res.status(500).json({ error: 'Lỗi hệ thống khi xác nhận trao quà.' });
  } finally {
    client.release();
  }
});

// POST /api/shop/mystery-box - Mở hộp quà bí ẩn hàng tuần (Weekly Box, Cooldown 168h = 7 ngày)
router.post('/mystery-box', authenticateToken, requireOfficialMember, async (req, res) => {
  const userId = req.user.id;

  const client = await db.connect();
  try {
    await client.query('BEGIN');

    // 1. Kiểm tra Cooldown 168h (7 ngày = 1 tuần)
    const lastClaimRes = await client.query(
      `SELECT purchased_at FROM user_inventory
       WHERE user_id = $1 AND item_type = 'mystery_box_claim'
       ORDER BY purchased_at DESC LIMIT 1`,
      [userId]
    );

    const now = new Date();
    if (lastClaimRes.rows.length > 0) {
      const lastClaim = new Date(lastClaimRes.rows[0].purchased_at);
      const diffMs = now.getTime() - lastClaim.getTime();
      const diffHours = diffMs / (1000 * 60 * 60);

      if (diffHours < 168) {
        const remainingHoursTotal = Math.ceil(168 - diffHours);
        const remDays = Math.floor(remainingHoursTotal / 24);
        const remHours = remainingHoursTotal % 24;
        const timeStr = remDays > 0 
          ? (remHours > 0 ? `${remDays} ngày ${remHours} giờ` : `${remDays} ngày`)
          : `${remainingHoursTotal} giờ`;

        return res.status(400).json({ 
          error: `Hộp quà bí ẩn đang trong thời gian chờ (mở 1 lần mỗi tuần). Vui lòng quay lại sau ${timeStr}!`,
          remainingHours: remainingHoursTotal,
          remainingMs: (168 * 3600 * 1000) - diffMs
        });
      }
    }

    // 2. Quay thưởng ngẫu nhiên (85% Smash Coins, 15% Khiên Hộ Mệnh - tối đa 1 khiên, hạn dùng 7 ngày)
    const rand = Math.random() * 100;
    let rewardType = '';
    let rewardName = '';
    let rewardValue = '';
    let expiresAt = null;

    if (rand < 85) {
      // 85% -> Coins (5-50 xu): Tỉ lệ cao ra 5 xu (60%), hiếm hơn là 10 xu (25%), 20 xu (10%), cực thấp là 40 xu (3%) & 50 xu (2%)
      rewardType = 'coins';
      const coinRoll = Math.random() * 100;
      let coinsAwarded = 5;
      if (coinRoll < 60) {
        coinsAwarded = 5;       // 60% tỉ lệ cao
      } else if (coinRoll < 85) {
        coinsAwarded = 10;      // 25% hiếm hơn
      } else if (coinRoll < 95) {
        coinsAwarded = 20;      // 10% hiếm
      } else if (coinRoll < 98) {
        coinsAwarded = 40;      // 3% cực thấp
      } else {
        coinsAwarded = 50;      // 2% cực thấp (Jackpot)
      }

      rewardName = `${coinsAwarded} Smash Coins`;
      rewardValue = coinsAwarded.toString();
      
      const updatedChestCoinRes = await client.query(
        `UPDATE users SET smash_coins = smash_coins + $1 WHERE id = $2 RETURNING smash_coins`,
        [coinsAwarded, userId]
      );
      const { recordCoinTransaction } = require('../utils/coinLedger');
      await recordCoinTransaction(client, {
        userId,
        amount: Number(coinsAwarded),
        balanceAfter: updatedChestCoinRes.rows[0]?.smash_coins,
        source: 'MYSTERY_CHEST',
        reason: `Mở Rương Bí Ẩn nhận ${coinsAwarded} Smash Coins`
      });
    } else {
      // 15% -> Streak Shield (Khiên Hộ Mệnh - mỗi lần mở nhận tối đa 1 khiên, thời hạn sử dụng 1 tuần)
      rewardType = 'streak_shield';
      const shieldsAwarded = 1; // Tối đa 1 khiên
      rewardName = `1 Khiên Hộ Mệnh (Hạn dùng 7 ngày)`;
      rewardValue = '1';
      expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

      // Lấy ảnh của Khiên Hộ Mệnh từ shop_items
      const shieldItemRes = await client.query('SELECT image_url FROM shop_items WHERE id = 10 OR name ILIKE \'%Khiên Hộ Mệnh%\' LIMIT 1');
      var shieldRewardImageUrl = shieldItemRes.rows[0]?.image_url || null;

      await client.query(
        `UPDATE users SET streak_shields = streak_shields + 1 WHERE id = $1`,
        [userId]
      );

      // Thêm khiên vào túi đồ (user_inventory) với thời hạn 7 ngày
      await client.query(
        `INSERT INTO user_inventory (user_id, item_type, item_name, item_value, shop_item_id, status, purchase_price, purchased_at, expires_at)
         VALUES ($1, 'shield', '🛡️ Khiên Hộ Mệnh', 'elo_streak_protection', 10, 'unused', 0, NOW(), NOW() + INTERVAL '7 days')`,
        [userId]
      );
    }

    // 3. Ghi nhận claim vào inventory để giữ cooldown
    await client.query(
      `INSERT INTO user_inventory (user_id, item_type, item_name, item_value, purchased_at)
       VALUES ($1, 'mystery_box_claim', $2, $3, NOW())`,
      [userId, `Hộp quà hàng tuần (${rewardType})`, rewardValue]
    );

    await client.query('COMMIT');
    res.json({
      success: true,
      message: `Chúc mừng bạn đã nhận được: ${rewardName}!`,
      reward: {
        type: rewardType,
        name: rewardName,
        value: rewardValue,
        expiresAt,
        imageUrl: rewardType === 'streak_shield' ? shieldRewardImageUrl : null
      }
    });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Error opening mystery box:', error);
    res.status(500).json({ error: 'Lỗi hệ thống khi mở hộp quà.' });
  } finally {
    client.release();
  }
});

// Helper trích xuất public_id của Cloudinary để xóa ảnh cũ
function getCloudinaryPublicId(url) {
  if (!url || !url.includes('res.cloudinary.com')) return null;
  try {
    const parts = url.split('/');
    const uploadIndex = parts.indexOf('upload');
    if (uploadIndex === -1) return null;
    let publicIdParts = parts.slice(uploadIndex + 1);
    if (publicIdParts[0].match(/^v\d+$/)) {
      publicIdParts = publicIdParts.slice(1);
    }
    const fullId = publicIdParts.join('/');
    const dotIndex = fullId.lastIndexOf('.');
    return dotIndex !== -1 ? fullId.substring(0, dotIndex) : fullId;
  } catch (e) {
    console.error('Error parsing public_id from Cloudinary URL:', e);
    return null;
  }
}

// GET /api/admin/shop-items - Lấy toàn bộ sản phẩm quản trị (kèm cả sản phẩm ẩn)
router.get('/admin/shop-items', authenticateToken, isAdmin, async (req, res) => {
  try {
    const result = await db.query(
      `SELECT * FROM shop_items ORDER BY id ASC`
    );
    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching admin shop items:', error);
    res.status(500).json({ error: 'Lỗi hệ thống khi lấy danh sách sản phẩm quản trị.' });
  }
});

// POST /api/admin/shop-items - Thêm sản phẩm mới (Tải ảnh trực tiếp lên Cloudinary)
router.post('/admin/shop-items', authenticateToken, isAdmin, upload.single('image'), async (req, res) => {
  try {
    const { name, item_type, coin_price, stock, category, description, level_required, rarity, is_active } = req.body;
    
    // URL ảnh từ Cloudinary upload middleware
    const imageUrl = req.file ? req.file.path : null;

    const result = await db.query(
      `INSERT INTO shop_items (name, item_type, coin_price, stock, image_url, category, description, level_required, rarity, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING *`,
      [
        name,
        item_type || 'physical',
        parseInt(coin_price) || 0,
        parseInt(stock) || 0,
        imageUrl,
        category || 'Đồ dùng',
        description || '',
        parseInt(level_required) || 1,
        rarity || 'common',
        is_active === 'true' || is_active === true
      ]
    );

    res.status(201).json({
      success: true,
      message: 'Thêm sản phẩm mới thành công!',
      item: result.rows[0]
    });
  } catch (error) {
    console.error('Error creating shop item:', error);
    res.status(500).json({ error: 'Lỗi hệ thống khi thêm sản phẩm mới.' });
  }
});

// PUT /api/admin/shop-items/:id - Cập nhật sản phẩm (Fast Edit hoặc Sửa chi tiết)
router.put('/admin/shop-items/:id', authenticateToken, isAdmin, upload.single('image'), async (req, res) => {
  const itemId = req.params.id;
  try {
    // Tìm sản phẩm hiện tại
    const currentRes = await db.query('SELECT * FROM shop_items WHERE id = $1', [itemId]);
    if (currentRes.rows.length === 0) {
      return res.status(404).json({ error: 'Không tìm thấy sản phẩm.' });
    }
    const currentItem = currentRes.rows[0];

    const { name, item_type, coin_price, stock, category, description, level_required, rarity, is_active } = req.body;

    let imageUrl = currentItem.image_url;

    // Nếu tải lên hình ảnh mới, thay thế và xóa ảnh cũ trên Cloudinary
    if (req.file) {
      imageUrl = req.file.path;
      if (currentItem.image_url && currentItem.image_url.includes('res.cloudinary.com')) {
        const oldPublicId = getCloudinaryPublicId(currentItem.image_url);
        if (oldPublicId) {
          await cloudinary.uploader.destroy(oldPublicId).catch(err => {
            console.error('Failed to delete old image from Cloudinary:', err);
          });
        }
      }
    }

    const updatedActive = is_active !== undefined 
      ? (is_active === 'true' || is_active === true) 
      : currentItem.is_active;

    const result = await db.query(
      `UPDATE shop_items
       SET name = $1, item_type = $2, coin_price = $3, stock = $4, image_url = $5, 
           category = $6, description = $7, level_required = $8, rarity = $9, is_active = $10,
           updated_at = NOW()
       WHERE id = $11
       RETURNING *`,
      [
        name !== undefined ? name : currentItem.name,
        item_type !== undefined ? item_type : currentItem.item_type,
        coin_price !== undefined ? parseInt(coin_price) : currentItem.coin_price,
        stock !== undefined ? parseInt(stock) : currentItem.stock,
        imageUrl,
        category !== undefined ? category : currentItem.category,
        description !== undefined ? description : currentItem.description,
        level_required !== undefined ? parseInt(level_required) : currentItem.level_required,
        rarity !== undefined ? rarity : currentItem.rarity,
        updatedActive,
        itemId
      ]
    );

    res.json({
      success: true,
      message: 'Cập nhật sản phẩm thành công!',
      item: result.rows[0]
    });
  } catch (error) {
    console.error('Error updating shop item:', error);
    res.status(500).json({ error: 'Lỗi hệ thống khi cập nhật sản phẩm.' });
  }
});

// DELETE /api/admin/shop-items/:id - Xóa sản phẩm an toàn
router.delete('/admin/shop-items/:id', authenticateToken, isAdmin, async (req, res) => {
  const itemId = req.params.id;
  try {
    // 1. Kiểm tra ràng buộc lịch sử giao dịch (Đã có ai mua chưa?)
    const checkRes = await db.query(
      `SELECT COUNT(*)::int AS count FROM user_inventory WHERE shop_item_id = $1`,
      [itemId]
    );
    if (checkRes.rows[0].count > 0) {
      return res.status(400).json({ 
        error: 'Không thể xóa sản phẩm này vì đã có thành viên đổi quà trước đó. Vui lòng tắt công tắc "Bật bán" để ẩn sản phẩm khỏi giao diện.' 
      });
    }

    // 2. Lấy thông tin ảnh để xóa trên Cloudinary
    const itemRes = await db.query('SELECT image_url FROM shop_items WHERE id = $1', [itemId]);
    if (itemRes.rows.length === 0) {
      return res.status(404).json({ error: 'Sản phẩm không tồn tại.' });
    }
    const imageUrl = itemRes.rows[0].image_url;

    // 3. Xóa ảnh trên Cloudinary
    if (imageUrl && imageUrl.includes('res.cloudinary.com')) {
      const publicId = getCloudinaryPublicId(imageUrl);
      if (publicId) {
        await cloudinary.uploader.destroy(publicId).catch(err => {
          console.error('Failed to delete image from Cloudinary:', err);
        });
      }
    }

    // 4. Xóa bản ghi trong database
    await db.query('DELETE FROM shop_items WHERE id = $1', [itemId]);

    res.json({
      success: true,
      message: 'Xóa sản phẩm thành công!'
    });
  } catch (error) {
    console.error('Error deleting shop item:', error);
    res.status(500).json({ error: 'Lỗi hệ thống khi xóa sản phẩm.' });
  }
});

// GET /api/admin/redemptions/history - Lấy lịch sử đổi quà của tất cả thành viên đối soát
router.get('/admin/redemptions/history', authenticateToken, isAdmin, async (req, res) => {
  try {
    const result = await db.query(
      `SELECT 
         ui.id,
         ui.item_name,
         ui.item_type,
         ui.coupon_code,
         ui.status,
         ui.purchase_price,
         ui.purchased_at,
         ui.redeemed_at,
         ui.expires_at,
         u.full_name AS member_name,
         u.phone_zalo AS member_phone
       FROM user_inventory ui
       JOIN users u ON ui.user_id = u.id
       WHERE ui.item_type != 'smash_pass_reward_level' AND ui.item_type != 'mystery_box_claim'
       ORDER BY ui.purchased_at DESC`
    );
    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching redemptions history:', error);
    res.status(500).json({ error: 'Lỗi hệ thống khi lấy lịch sử đối soát đổi quà.' });
  }
});

module.exports = router;
