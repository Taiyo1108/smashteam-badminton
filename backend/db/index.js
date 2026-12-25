const { Pool } = require('pg');
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  // Force IPv4 DNS resolution to prevent ENETUNREACH errors on IPv6-incompatible hosts like Render
  family: 4,
  // Keep default pool size conservative (5) so Render + local dev never exceed Supabase Session Mode pool_size (15)
  max: Number(process.env.DB_POOL_MAX) || 5,
  idleTimeoutMillis: 10000,
  connectionTimeoutMillis: 15000,
});

// Catch errors on idle clients to prevent crashing the Node process when remote poolers (e.g. Supabase) drop idle sockets
pool.on('error', (err) => {
  console.warn('[PostgreSQL Pool] Idle client connection issue (will reconnect on next query):', err.message || err);
});

// Also attach an error listener to checked-out clients so sudden TCP drops (e.g. OS sleep/wake) reject the active query instead of crashing Node
pool.on('connect', (client) => {
  client.on('error', (err) => {
    console.warn('[PostgreSQL Client] Active socket dropped:', err.message || err);
  });
});

module.exports = {
  query: (text, params) => pool.query(text, params),
  connect: () => pool.connect(),
  pool,
};
