const fs = require('fs');
const path = require('path');
const db = require('../index');

(async () => {
  try {
    const sqlPath = path.join(__dirname, '42_session_invitations_system.sql');
    const sql = fs.readFileSync(sqlPath, 'utf8');
    await db.query(sql);
    console.log('✅ Migration 42 (session_invitations + smart match indexes + attendance attribution) applied successfully!');
    process.exit(0);
  } catch (err) {
    console.error('❌ Migration 42 failed:', err);
    process.exit(1);
  }
})();
