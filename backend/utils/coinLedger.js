const db = require('../db');

/**
 * Ghi nhận giao dịch Smash Coins vào bảng coin_transactions (Single Source of Truth cho kinh tế mùa giải).
 * Luôn gọi bên trong cùng transaction client với lệnh UPDATE users SET smash_coins = ...
 */
async function recordCoinTransaction(client, {
  userId,
  amount,
  balanceAfter = null,
  source = 'SYSTEM',
  reason = '',
  adminId = null
}) {
  const executor = client || db;
  const numericAmount = Number(amount) || 0;
  if (!userId || numericAmount === 0) return null;

  let finalBalance = balanceAfter;
  if (finalBalance === null || finalBalance === undefined) {
    const res = await executor.query(
      `SELECT COALESCE(smash_coins, 0) AS smash_coins FROM users WHERE id = $1::uuid`,
      [userId]
    );
    finalBalance = res.rows[0]?.smash_coins ?? 0;
  }

  const insertRes = await executor.query(
    `INSERT INTO coin_transactions (user_id, amount, balance_after, source, reason, admin_id, created_at)
     VALUES ($1::uuid, $2, $3, $4, $5, $6::uuid, CURRENT_TIMESTAMP)
     RETURNING *`,
    [userId, numericAmount, Number(finalBalance) || 0, source, reason, adminId || null]
  );

  return insertRes.rows[0];
}

module.exports = {
  recordCoinTransaction
};
