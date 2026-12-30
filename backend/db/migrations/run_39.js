const fs = require('fs');
const path = require('path');
const db = require('../index');

async function runMigration39() {
  const sqlPath = path.join(__dirname, '39_seasonal_ranking_gamification_system.sql');
  const sql = fs.readFileSync(sqlPath, 'utf8');
  const client = await db.connect();
  try {
    console.log('🚀 Running Migration 39: Seasonal Ranking & Gamification System...');
    await client.query(sql);
    console.log('✅ Migration 39 applied successfully!');
  } catch (err) {
    console.error('❌ Migration 39 failed:', err);
    process.exit(1);
  } finally {
    client.release();
    process.exit(0);
  }
}

runMigration39();
