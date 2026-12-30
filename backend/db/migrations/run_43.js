const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../../.env') });
const db = require('../index');

async function run() {
  const sql = fs.readFileSync(path.join(__dirname, '43_season_reward_templates.sql'), 'utf8');
  try {
    await db.query(sql);
    console.log('✅ Migration 43 (season_reward_templates) applied successfully!');
  } catch (err) {
    console.error('❌ Migration 43 failed:', err);
    process.exitCode = 1;
  } finally {
    if (db.pool) await db.pool.end();
  }
}

run();
