const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });
const db = require('../index');

async function run() {
  console.log('🚀 Running Migration 40: Season Gallery Hearts & Comments...');
  const sql = fs.readFileSync(path.join(__dirname, '40_season_gallery_social_interactions.sql'), 'utf8');
  await db.query(sql);
  console.log('✅ Migration 40 applied successfully!');
  process.exit(0);
}

run().catch((err) => {
  console.error('❌ Migration 40 failed:', err);
  process.exit(1);
});
