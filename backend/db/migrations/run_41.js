const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });
const db = require('../index');

async function run() {
  console.log('🚀 Running Migration 41: Top Rivals, Season Data Lock & Inventory QR Link...');
  const sql = fs.readFileSync(path.join(__dirname, '41_season_rivals_lock_and_inventory_qr.sql'), 'utf8');
  await db.query(sql);
  console.log('✅ Migration 41 applied successfully!');
  process.exit(0);
}

run().catch((err) => {
  console.error('❌ Migration 41 failed:', err);
  process.exit(1);
});
