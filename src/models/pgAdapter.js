const { Pool } = require('pg');

/**
 * Idempotent PostgreSQL persistence adapter for INDFood.
 * Uses DATABASE_URL exclusively from environment variables.
 * Never imports legacy JSON test data.
 */
const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS indfood_state (
    id TEXT PRIMARY KEY,
    data JSONB NOT NULL,
    version BIGINT NOT NULL DEFAULT 1,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `ALTER TABLE indfood_state ADD COLUMN IF NOT EXISTS version BIGINT NOT NULL DEFAULT 1`,
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT,
    phone TEXT,
    email TEXT,
    role TEXT NOT NULL,
    restaurant_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    payload JSONB NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_users_phone ON users (phone)`,
  `CREATE INDEX IF NOT EXISTS idx_users_email ON users (email)`,
  `CREATE INDEX IF NOT EXISTS idx_users_role ON users (role)`,
  `CREATE TABLE IF NOT EXISTS riders (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    permanent_rider_id TEXT,
    phone TEXT,
    kyc_status TEXT NOT NULL DEFAULT 'NOT_SUBMITTED',
    is_online BOOLEAN NOT NULL DEFAULT FALSE,
    is_blocked BOOLEAN NOT NULL DEFAULT FALSE,
    wallet_balance NUMERIC(12,2) NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    payload JSONB NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_riders_user_id ON riders (user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_riders_phone ON riders (phone)`,
  `CREATE INDEX IF NOT EXISTS idx_riders_kyc_status ON riders (kyc_status)`,
  `CREATE TABLE IF NOT EXISTS restaurants (
    id TEXT PRIMARY KEY,
    owner_id TEXT,
    name TEXT,
    phone TEXT,
    owner_email TEXT,
    verification_status TEXT NOT NULL DEFAULT 'PENDING_APPROVAL',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    is_open BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    payload JSONB NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_restaurants_owner_id ON restaurants (owner_id)`,
  `CREATE INDEX IF NOT EXISTS idx_restaurants_phone ON restaurants (phone)`,
  `CREATE INDEX IF NOT EXISTS idx_restaurants_verif ON restaurants (verification_status)`,
  `CREATE TABLE IF NOT EXISTS orders (
    order_id TEXT PRIMARY KEY,
    customer_id TEXT,
    restaurant_id TEXT,
    assigned_rider_id TEXT,
    order_status TEXT,
    payment_method TEXT,
    payment_status TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    payload JSONB NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_orders_customer_id ON orders (customer_id)`,
  `CREATE INDEX IF NOT EXISTS idx_orders_restaurant_id ON orders (restaurant_id)`,
  `CREATE INDEX IF NOT EXISTS idx_orders_rider_id ON orders (assigned_rider_id)`,
  `CREATE INDEX IF NOT EXISTS idx_orders_status ON orders (order_status)`,
  `CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders (created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS promocodes (
    id TEXT PRIMARY KEY,
    code TEXT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    payload JSONB NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_promocodes_code ON promocodes (code)`,
  `CREATE TABLE IF NOT EXISTS ota_updates (
    id TEXT PRIMARY KEY,
    app_id TEXT,
    version TEXT,
    status TEXT,
    payload JSONB NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_ota_app_status ON ota_updates (app_id, status)`,
  `CREATE TABLE IF NOT EXISTS admin_audit_logs (
    id TEXT PRIMARY KEY,
    admin_id TEXT NOT NULL,
    admin_username TEXT,
    action TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT NOT NULL,
    details JSONB,
    ip TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_audit_admin_id ON admin_audit_logs (admin_id)`,
  `CREATE INDEX IF NOT EXISTS idx_audit_target ON admin_audit_logs (target_type, target_id)`,
  `CREATE INDEX IF NOT EXISTS idx_audit_created_at ON admin_audit_logs (created_at DESC)`
];

function buildPoolConfig(databaseUrl) {
  if (!databaseUrl || typeof databaseUrl !== 'string' || !databaseUrl.trim()) {
    throw new Error('DATABASE_URL is not configured.');
  }
  const isLocal = /localhost|127\.0\.0\.1/.test(databaseUrl) && process.env.PG_SSL !== 'true';
  return {
    connectionString: databaseUrl.trim(),
    ssl: isLocal ? false : { rejectUnauthorized: false },
    max: parseInt(process.env.PG_POOL_MAX || '10', 10),
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000
  };
}

async function pruneMissingIds(client, tableName, pkCol, ids) {
  if (ids.length === 0) {
    await client.query(`DELETE FROM ${tableName}`);
  } else {
    await client.query(`DELETE FROM ${tableName} WHERE NOT (${pkCol} = ANY($1::text[]))`, [ids]);
  }
}

class PostgresAdapter {
  constructor(options = {}) {
    this.databaseUrl = options.databaseUrl || process.env.DATABASE_URL || '';
    this.poolFactory = options.poolFactory || ((cfg) => new Pool(cfg));
    this.pool = null;
    this.initialized = false;
    this.stateVersion = null;
  }

  async init() {
    if (this.initialized && this.pool) return true;
    const cfg = buildPoolConfig(this.databaseUrl);
    const pool = this.poolFactory(cfg);
    let client;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      for (const stmt of SCHEMA_STATEMENTS) {
        await client.query(stmt);
      }
      await client.query('COMMIT');
      this.pool = pool;
      this.initialized = true;
      return true;
    } catch (err) {
      if (client) {
        try { await client.query('ROLLBACK'); } catch (_) {}
      }
      try { if (typeof pool.end === 'function') await pool.end(); } catch (_) {}
      throw err;
    } finally {
      if (client) client.release();
    }
  }

  async loadState(defaultData) {
    if (!this.initialized) await this.init();
    const res = await this.pool.query('SELECT data, version FROM indfood_state WHERE id = $1', ['primary']);
    if (res.rows && res.rows[0] && res.rows[0].data) {
      this.stateVersion = Number(res.rows[0].version || 1);
      return res.rows[0].data;
    }
    // Clean empty production initialization (zero legacy test data)
    this.stateVersion = 0;
    const clean = JSON.parse(JSON.stringify(defaultData));
    await this.saveState(clean);
    return clean;
  }

  async saveState(dbData, options = {}) {
    if (!this.initialized) await this.init();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      let nextVersion;
      if (!this.stateVersion || this.stateVersion === 0) {
        const insRes = await client.query(
          `INSERT INTO indfood_state (id, data, version, updated_at)
           VALUES ($1, $2::jsonb, 1, NOW())
           ON CONFLICT (id) DO NOTHING
           RETURNING version`,
          ['primary', JSON.stringify(dbData)]
        );
        if (!insRes.rows || insRes.rows.length === 0) {
          throw new Error('PostgreSQL state conflict: primary state already initialized by another instance.');
        }
        nextVersion = Number(insRes.rows[0].version || 1);
      } else {
        const updRes = await client.query(
          `UPDATE indfood_state
           SET data = $2::jsonb, version = version + 1, updated_at = NOW()
           WHERE id = $1 AND version = $3
           RETURNING version`,
          ['primary', JSON.stringify(dbData), this.stateVersion]
        );
        if (!updRes.rows || updRes.rows.length === 0) {
          throw new Error('PostgreSQL concurrent state conflict: state was modified by another instance.');
        }
        nextVersion = Number(updRes.rows[0].version);
      }

      // Sync indexed relational tables via UPSERT + prune (no full-table wipe)
      const users = (Array.isArray(dbData.users) ? dbData.users : []).filter(u => u && u.id);
      const userIds = [];
      for (const u of users) {
        userIds.push(String(u.id));
        await client.query(
          `INSERT INTO users (id, name, phone, email, role, restaurant_id, created_at, payload)
           VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7::timestamptz, NOW()), $8::jsonb)
           ON CONFLICT (id) DO UPDATE SET
             name = EXCLUDED.name,
             phone = EXCLUDED.phone,
             email = EXCLUDED.email,
             role = EXCLUDED.role,
             restaurant_id = EXCLUDED.restaurant_id,
             payload = EXCLUDED.payload`,
          [String(u.id), u.name || null, u.phone || null, u.email || null, u.role || 'customer', u.restaurantId || null, u.createdAt || null, JSON.stringify(u)]
        );
      }
      await pruneMissingIds(client, 'users', 'id', userIds);

      const riders = Array.isArray(dbData.riders) ? dbData.riders : [];
      const riderIds = [];
      for (const r of riders) {
        const rid = r && (r.permanentRiderId || r.userId || r.phone);
        if (!rid) continue;
        riderIds.push(String(rid));
        await client.query(
          `INSERT INTO riders (id, user_id, permanent_rider_id, phone, kyc_status, is_online, is_blocked, wallet_balance, created_at, payload)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, COALESCE($9::timestamptz, NOW()), $10::jsonb)
           ON CONFLICT (id) DO UPDATE SET
             user_id = EXCLUDED.user_id,
             permanent_rider_id = EXCLUDED.permanent_rider_id,
             phone = EXCLUDED.phone,
             kyc_status = EXCLUDED.kyc_status,
             is_online = EXCLUDED.is_online,
             is_blocked = EXCLUDED.is_blocked,
             wallet_balance = EXCLUDED.wallet_balance,
             payload = EXCLUDED.payload`,
          [
            String(rid), r.userId || null, r.permanentRiderId || null, r.phone || null,
            r.kycStatus || 'NOT_SUBMITTED', Boolean(r.isOnline), Boolean(r.isBlocked),
            Number(r.walletBalance || 0), r.createdAt || null, JSON.stringify(r)
          ]
        );
      }
      await pruneMissingIds(client, 'riders', 'id', riderIds);

      const rests = (Array.isArray(dbData.restaurants) ? dbData.restaurants : []).filter(rest => rest && rest.id);
      const restIds = [];
      for (const rest of rests) {
        restIds.push(String(rest.id));
        await client.query(
          `INSERT INTO restaurants (id, owner_id, name, phone, owner_email, verification_status, is_active, is_open, created_at, payload)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, COALESCE($9::timestamptz, NOW()), $10::jsonb)
           ON CONFLICT (id) DO UPDATE SET
             owner_id = EXCLUDED.owner_id,
             name = EXCLUDED.name,
             phone = EXCLUDED.phone,
             owner_email = EXCLUDED.owner_email,
             verification_status = EXCLUDED.verification_status,
             is_active = EXCLUDED.is_active,
             is_open = EXCLUDED.is_open,
             payload = EXCLUDED.payload`,
          [
            String(rest.id), rest.ownerId || rest.userId || null, rest.name || null, rest.phone || null,
            rest.ownerEmail || null, rest.verificationStatus || 'PENDING_APPROVAL',
            rest.isActive !== false, rest.isOpen !== false, rest.createdAt || null, JSON.stringify(rest)
          ]
        );
      }
      await pruneMissingIds(client, 'restaurants', 'id', restIds);

      const orders = (Array.isArray(dbData.orders) ? dbData.orders : []).filter(o => o && o.orderId);
      const orderIds = [];
      for (const o of orders) {
        orderIds.push(String(o.orderId));
        const riderId = o.assignedRider ? (o.assignedRider.permanentRiderId || o.assignedRider.userId || o.assignedRider.phone || null) : null;
        await client.query(
          `INSERT INTO orders (order_id, customer_id, restaurant_id, assigned_rider_id, order_status, payment_method, payment_status, created_at, payload)
           VALUES ($1, $2, $3, $4, $5, $6, $7, COALESCE($8::timestamptz, NOW()), $9::jsonb)
           ON CONFLICT (order_id) DO UPDATE SET
             customer_id = EXCLUDED.customer_id,
             restaurant_id = EXCLUDED.restaurant_id,
             assigned_rider_id = EXCLUDED.assigned_rider_id,
             order_status = EXCLUDED.order_status,
             payment_method = EXCLUDED.payment_method,
             payment_status = EXCLUDED.payment_status,
             payload = EXCLUDED.payload`,
          [
            String(o.orderId), o.customerId || null, o.restaurantId || null, riderId,
            o.orderStatus || o.status || null, o.paymentMethod || null, o.paymentStatus || null,
            o.createdAt || null, JSON.stringify(o)
          ]
        );
      }
      await pruneMissingIds(client, 'orders', 'order_id', orderIds);

      const promocodes = Array.isArray(dbData.promocodes) ? dbData.promocodes : [];
      const promoIds = [];
      for (const p of promocodes) {
        const pid = p && (p.id || p.code);
        if (!pid) continue;
        promoIds.push(String(pid));
        await client.query(
          `INSERT INTO promocodes (id, code, is_active, payload)
           VALUES ($1, $2, $3, $4::jsonb)
           ON CONFLICT (id) DO UPDATE SET
             code = EXCLUDED.code,
             is_active = EXCLUDED.is_active,
             payload = EXCLUDED.payload`,
          [String(pid), p.code || null, p.isActive !== false, JSON.stringify(p)]
        );
      }
      await pruneMissingIds(client, 'promocodes', 'id', promoIds);

      const otaUpdates = Array.isArray(dbData.otaUpdates) ? dbData.otaUpdates : [];
      const otaIds = [];
      for (const u of otaUpdates) {
        const oid = u && (u.id || (u.appId && u.version ? `${u.appId}:${u.version}` : null));
        if (!oid) continue;
        otaIds.push(String(oid));
        await client.query(
          `INSERT INTO ota_updates (id, app_id, version, status, payload)
           VALUES ($1, $2, $3, $4, $5::jsonb)
           ON CONFLICT (id) DO UPDATE SET
             app_id = EXCLUDED.app_id,
             version = EXCLUDED.version,
             status = EXCLUDED.status,
             payload = EXCLUDED.payload`,
          [String(oid), u.appId || null, u.version || null, u.status || null, JSON.stringify(u)]
        );
      }
      await pruneMissingIds(client, 'ota_updates', 'id', otaIds);

      if (options.auditEntry) {
        const entry = options.auditEntry;
        await client.query(
          `INSERT INTO admin_audit_logs (id, admin_id, admin_username, action, target_type, target_id, details, ip, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, COALESCE($9::timestamptz, NOW()))
           ON CONFLICT (id) DO NOTHING`,
          [
            entry.id, entry.adminId, entry.adminUsername || null, entry.action,
            entry.targetType, entry.targetId, JSON.stringify(entry.details || {}),
            entry.ip || null, entry.createdAt || null
          ]
        );
      }

      await client.query('COMMIT');
      this.stateVersion = nextVersion;
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch (_) {}
      throw err;
    } finally {
      client.release();
    }
  }

  async appendAuditLog(entry) {
    if (!this.initialized) return;
    await this.pool.query(
      `INSERT INTO admin_audit_logs (id, admin_id, admin_username, action, target_type, target_id, details, ip, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, COALESCE($9::timestamptz, NOW()))
       ON CONFLICT (id) DO NOTHING`,
      [
        entry.id, entry.adminId, entry.adminUsername || null, entry.action,
        entry.targetType, entry.targetId, JSON.stringify(entry.details || {}),
        entry.ip || null, entry.createdAt || null
      ]
    );
  }

  async close() {
    if (this.pool) {
      await this.pool.end();
      this.pool = null;
      this.initialized = false;
      this.stateVersion = null;
    }
  }
}

module.exports = {
  PostgresAdapter,
  SCHEMA_STATEMENTS,
  buildPoolConfig
};
