const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../../.env') });
const db = require('../index');

async function run() {
  const sql = fs.readFileSync(path.join(__dirname, '45_season_default_display.sql'), 'utf8');
  try {
    await db.query(sql);
    console.log('✅ Migration 45 (seasons.is_default_display) applied successfully!');
  } catch (err) {
    console.error('❌ Migration 45 failed:', err);
    process.exitCode = 1;
  } finally {
    if (db.pool) await db.pool.end();
  }
}

run();
