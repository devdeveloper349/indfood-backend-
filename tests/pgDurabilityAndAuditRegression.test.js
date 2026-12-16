const assert = require('assert');
const path = require('path');
const { spawnSync } = require('child_process');
require('./testDbIsolation');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_jwt_secret_pg_durability_123456';
process.env.ADMIN_SECRET_KEY = process.env.ADMIN_SECRET_KEY || 'test_admin_secret_pg_durability_123456';
process.env.ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'admin@indfood.test';

const { readDb, writeDb, appendAdminAuditLog } = require('../src/models/db');
const { PostgresAdapter } = require('../src/models/pgAdapter');
const adminController = require('../src/controllers/adminController');
const kycController = require('../src/controllers/kycController');
const { setServerOtp } = require('../src/controllers/authController');

function createMockRes() {
  const res = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    }
  };
  return res;
}

function createMockPool({ failOnSave = false, simulateVersionConflict = false } = {}) {
  const executed = [];
  let committedState = null;
  let version = 0;

  const client = {
    async query(sql, params = []) {
      const norm = sql.replace(/\s+/g, ' ').trim();
      executed.push({ sql: norm, params });

      if (norm === 'BEGIN' || norm === 'COMMIT' || norm === 'ROLLBACK') {
        return { rows: [], rowCount: 0 };
      }
      if (norm.startsWith('INSERT INTO indfood_state')) {
        if (failOnSave) {
          throw new Error('Simulated PG write failure');
        }
        version = 1;
        committedState = JSON.parse(params[1]);
        return { rows: [{ version: 1 }], rowCount: 1 };
      }
      if (norm.startsWith('UPDATE indfood_state')) {
        if (failOnSave) {
          throw new Error('Simulated PG write failure');
        }
        if (simulateVersionConflict) {
          return { rows: [], rowCount: 0 };
        }
        version += 1;
        committedState = JSON.parse(params[1]);
        return { rows: [{ version }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    },
    release() {}
  };

  const pool = {
    async connect() {
      return client;
    },
    async query(sql, params = []) {
      const norm = sql.replace(/\s+/g, ' ').trim();
      executed.push({ sql: norm, params });
      if (norm.startsWith('SELECT data, version FROM indfood_state')) {
        if (!committedState) return { rows: [], rowCount: 0 };
        return { rows: [{ data: committedState, version }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    async end() {}
  };

  return {
    pool,
    executed,
    getVersion: () => version,
    setFailOnSave: (v) => { failOnSave = v; },
    setConflict: (v) => { simulateVersionConflict = v; }
  };
}

async function runTests() {
  console.log('🧪 Running Phase 2 PostgreSQL Durability & Admin Audit Regression Tests...');

  // 1. Admin Audit Log Fixes (Zero ReferenceError, correct action/targetType/targetId)
  {
    const db = readDb();
    db.restaurants.push({
      id: 'rest_audit_1',
      name: 'Audit Spice Kitchen',
      phone: '9876543210',
      verificationStatus: 'PENDING_APPROVAL',
      isActive: false,
      isOpen: false,
      menu: [],
      createdAt: new Date().toISOString()
    });
    db.riders.push({
      userId: 'usr_rd_audit_1',
      permanentRiderId: 'INDF-RD-AUD01',
      name: 'Audit Rider',
      phone: '9123456780',
      kycStatus: 'APPROVED',
      isBlocked: false,
      isOnline: true,
      createdAt: new Date().toISOString()
    });
    writeDb(db);

    const adminReqBase = {
      adminUser: { id: 'usr_admin_1', username: 'master_admin' },
      ip: '127.0.0.1'
    };

    // 1a. updateSettings
    const resSettings = createMockRes();
    adminController.updateSettings({ ...adminReqBase, body: { riderPerKmRate: 15 } }, resSettings);
    assert.strictEqual(resSettings.statusCode, 200);
    assert.strictEqual(resSettings.body.success, true);

    // 1b. approveRestaurant
    const resApprove = createMockRes();
    adminController.approveRestaurant({ ...adminReqBase, body: { restaurantId: 'rest_audit_1' } }, resApprove);
    assert.strictEqual(resApprove.statusCode, 200);
    assert.strictEqual(resApprove.body.success, true);

    // 1c. rejectRestaurant
    const resReject = createMockRes();
    adminController.rejectRestaurant({ ...adminReqBase, body: { restaurantId: 'rest_audit_1', reason: 'Missing FSSAI' } }, resReject);
    assert.strictEqual(resReject.statusCode, 200);
    assert.strictEqual(resReject.body.success, true);

    // 1d. updateRestaurantCommission (single)
    const resComm1 = createMockRes();
    adminController.updateRestaurantCommission({ ...adminReqBase, body: { restaurantId: 'rest_audit_1', commissionPercent: 18 } }, resComm1);
    assert.strictEqual(resComm1.statusCode, 200);

    // 1e. updateRestaurantCommission (global)
    const resCommGlobal = createMockRes();
    adminController.updateRestaurantCommission({ ...adminReqBase, body: { commissionPercent: 14 } }, resCommGlobal);
    assert.strictEqual(resCommGlobal.statusCode, 200);

    // 1f. toggleBlockRider (block + unblock)
    const resBlock = createMockRes();
    adminController.toggleBlockRider({ ...adminReqBase, body: { riderId: 'INDF-RD-AUD01' } }, resBlock);
    assert.strictEqual(resBlock.statusCode, 200);
    assert.strictEqual(resBlock.body.isBlocked, true);

    // 1g. Failed adminLogin (exercises recordAdminLoginFailure)
    const resFailLogin = createMockRes();
    await adminController.adminLogin({ body: { email: 'admin@indfood.test', otp: '000000', adminSecret: 'wrong_secret' }, ip: '10.0.0.5', headers: {} }, resFailLogin);
    assert.strictEqual(resFailLogin.statusCode, 401);

    // 1h. Successful adminLogin with fresh admin user creation (exercises CREATE_ADMIN_USER & ADMIN_LOGIN_SUCCESS)
    const freshDb = readDb();
    freshDb.users = freshDb.users.filter(u => u.role !== 'admin');
    writeDb(freshDb);
    const otp = '654321';
    setServerOtp('admin@indfood.test', otp, 10 * 60 * 1000, 'admin_login');
    const resAdminLogin = createMockRes();
    await adminController.adminLogin({ body: { email: 'admin@indfood.test', otp, adminSecret: process.env.ADMIN_SECRET_KEY }, ip: '10.0.0.6', headers: {} }, resAdminLogin);
    assert.strictEqual(resAdminLogin.statusCode, 200);
    assert.strictEqual(resAdminLogin.body.success, true);

    const logs = readDb().adminAuditLogs;
    const actions = logs.map(l => `${l.action}:${l.targetType}`);
    assert.ok(actions.includes('UPDATE_SETTINGS:settings'), 'UPDATE_SETTINGS audit log missing');
    assert.ok(actions.includes('APPROVE_RESTAURANT:restaurant'), 'APPROVE_RESTAURANT audit log missing');
    assert.ok(actions.includes('REJECT_RESTAURANT:restaurant'), 'REJECT_RESTAURANT audit log missing');
    assert.ok(actions.includes('UPDATE_RESTAURANT_COMMISSION:restaurant'), 'UPDATE_RESTAURANT_COMMISSION audit log missing');
    assert.ok(actions.includes('UPDATE_GLOBAL_COMMISSION:settings'), 'UPDATE_GLOBAL_COMMISSION audit log missing');
    assert.ok(actions.includes('BLOCK_RIDER:rider'), 'BLOCK_RIDER audit log missing');
    assert.ok(actions.includes('ADMIN_LOGIN_FAILED:admin_auth'), 'ADMIN_LOGIN_FAILED audit log missing');
    assert.ok(actions.includes('ADMIN_LOGIN_SUCCESS:admin_auth'), 'ADMIN_LOGIN_SUCCESS audit log missing');
    assert.ok(actions.includes('CREATE_ADMIN_USER:admin_user'), 'CREATE_ADMIN_USER audit log missing');

    // Ensure NO restaurant operation ever logged BLOCK_RIDER or targetType 'rider'
    const badRestLogs = logs.filter(l => l.targetId === 'rest_audit_1' && (l.targetType === 'rider' || l.action === 'BLOCK_RIDER'));
    assert.strictEqual(badRestLogs.length, 0, 'Restaurant operation must never log rider/BLOCK_RIDER audit');
    console.log('✅ [PASS] 1. Admin audit logging fixes & ReferenceError regression checks');
  }

  // 2. PostgresAdapter sync for promocodes, ota_updates, optimistic locking, and atomic audit log
  {
    const mock = createMockPool();
    const adapter = new PostgresAdapter({
      databaseUrl: 'postgres://localhost:5432/indfood_test',
      poolFactory: () => mock.pool
    });
    await adapter.init();
    const initial = await adapter.loadState({
      users: [], riders: [], restaurants: [], orders: [],
      promocodes: [{ id: 'promo_1', code: 'SAVE20', isActive: true }],
      otaUpdates: [{ id: 'ota_1', appId: 'customer', version: '1.0.1', status: 'ACTIVE' }]
    });
    assert.strictEqual(adapter.stateVersion, 1);
    assert.strictEqual(initial.promocodes.length, 1);

    mock.executed.length = 0;
    await adapter.saveState({
      users: [{ id: 'u1', role: 'customer', phone: '9000000001' }],
      riders: [],
      restaurants: [],
      orders: [],
      promocodes: [{ id: 'promo_1', code: 'SAVE20', isActive: true }],
      otaUpdates: [{ id: 'ota_1', appId: 'customer', version: '1.0.1', status: 'ACTIVE' }]
    }, {
      auditEntry: {
        id: 'aud_test_1',
        adminId: 'usr_admin_1',
        adminUsername: 'master',
        action: 'UPDATE_SETTINGS',
        targetType: 'settings',
        targetId: 'global',
        details: {},
        ip: '127.0.0.1',
        createdAt: new Date().toISOString()
      }
    });

    const sqls = mock.executed.map(e => e.sql);
    assert.ok(sqls.some(s => s.startsWith('INSERT INTO promocodes') && s.includes('ON CONFLICT (id) DO UPDATE')), 'promocodes must be upserted');
    assert.ok(sqls.some(s => s.startsWith('INSERT INTO ota_updates') && s.includes('ON CONFLICT (id) DO UPDATE')), 'ota_updates must be upserted');
    assert.ok(sqls.some(s => s.startsWith('INSERT INTO admin_audit_logs')), 'audit log must be committed in same transaction');
    assert.strictEqual(sqls.filter(s => s === 'BEGIN').length, 1, 'Single atomic transaction expected');
    assert.strictEqual(sqls.filter(s => s === 'COMMIT').length, 1, 'Single commit expected');
    assert.strictEqual(adapter.stateVersion, 2);

    // Optimistic concurrency conflict check
    mock.setConflict(true);
    await assert.rejects(
      () => adapter.saveState({ users: [], riders: [], restaurants: [], orders: [], promocodes: [], otaUpdates: [] }),
      /concurrent state conflict/i
    );
    assert.strictEqual(adapter.stateVersion, 2, 'Version must not advance on conflict');
    console.log('✅ [PASS] 2. PostgresAdapter sync (promocodes, ota_updates, atomic audit, optimistic lock)');
  }

  // 3. db.js Durability, Error Propagation & Rollback in Isolated Child Process
  {
    const script = `
      const assert = require('assert');
      delete process.env.INDFOOD_DB_FILE;
      process.env.DATABASE_URL = 'postgres://localhost:5432/indfood_mock';
      const db = require('./src/models/db');
      let shouldFail = false;
      class FakeAdapter {
        async init() {}
        async loadState(def) { return JSON.parse(JSON.stringify(def)); }
        async saveState() {
          if (shouldFail) throw new Error('DB_DISK_FULL');
        }
      }
      (async () => {
        const res = await db.initPersistence({ AdapterClass: FakeAdapter });
        assert.strictEqual(res.mode, 'postgres');
        const state = db.readDb();
        state.settings.businessName = 'CommittedName';
        await db.writeDbAsync(state);
        assert.strictEqual(db.readDb().settings.businessName, 'CommittedName');

        shouldFail = true;
        state.settings.businessName = 'PhantomFailedName';
        db.writeDb(state);
        assert.strictEqual(db.hasPendingWrites(), true);
        await assert.rejects(() => db.flushWrites(), /DB_DISK_FULL/);
        // memoryDb must roll back to lastCommittedSnapshot
        assert.strictEqual(db.readDb().settings.businessName, 'CommittedName');

        // Subsequent valid write must still succeed (queue not wedged)
        shouldFail = false;
        const s2 = db.readDb();
        s2.settings.businessName = 'RecoveredName';
        await db.writeDbAsync(s2);
        assert.strictEqual(db.readDb().settings.businessName, 'RecoveredName');
      })().catch((e) => { console.error(e); process.exit(1); });
    `;
    const run = spawnSync(process.execPath, ['-e', script], {
      cwd: path.join(__dirname, '..'),
      encoding: 'utf-8'
    });
    assert.strictEqual(run.status, 0, `PG durability child test failed: ${run.stderr || run.stdout}`);
    console.log('✅ [PASS] 3. db.js PostgreSQL durability, error propagation & memoryDb rollback');
  }

  // 4. Production Safety: Fail-closed without DATABASE_URL (no JSON fallback, server.listen not called)
  {
    const prodCheckScript = `
      delete process.env.INDFOOD_DB_FILE;
      process.env.DATABASE_URL = '';
      process.env.NODE_ENV = 'production';
      process.env.JWT_SECRET = '9f8e7d6c5b4a3928172635445362718091a2b3c4d5e6f708';
      require('./src/server');
    `;
    const run = spawnSync(process.execPath, ['-e', prodCheckScript], {
      cwd: path.join(__dirname, '..'),
      encoding: 'utf-8'
    });
    assert.notStrictEqual(run.status, 0, 'Production startup without DATABASE_URL must exit non-zero');
    assert.ok(
      (run.stderr || '').includes('DATABASE_URL'),
      `Expected DATABASE_URL error in stderr, got: ${run.stderr}`
    );
    console.log('✅ [PASS] 4. Production safety fail-closed without DATABASE_URL');
  }

  // 5. Rider Compatibility: toggleRiderOnlineStatus & getRiderDashboardStats error messages & riderLogin auth
  {
    const resToggleUnauth = createMockRes();
    kycController.toggleRiderOnlineStatus({ headers: {}, body: { isOnline: true } }, resToggleUnauth);
    assert.strictEqual(resToggleUnauth.statusCode, 401);
    assert.strictEqual(resToggleUnauth.body.message, 'Authentication required to modify rider online status.');

    const resStatsUnauth = createMockRes();
    kycController.getRiderDashboardStats({ headers: {}, query: {} }, resStatsUnauth);
    assert.strictEqual(resStatsUnauth.statusCode, 401);
    assert.strictEqual(resStatsUnauth.body.message, 'Authentication required to access rider dashboard stats.');

    const db5 = readDb();
    db5.riders.push({
      userId: 'usr_rd_compat_1',
      permanentRiderId: 'INDF-RD-CMP01',
      name: 'Compat Rider',
      phone: '9123456789',
      kycStatus: 'APPROVED',
      isBlocked: false,
      isOnline: false,
      createdAt: new Date().toISOString()
    });
    writeDb(db5);

    const resLoginNoOtp = createMockRes();
    await kycController.riderLogin({ body: { phone: '9123456789' } }, resLoginNoOtp);
    assert.strictEqual(resLoginNoOtp.statusCode, 401);

    setServerOtp('9123456789', '112233', 10 * 60 * 1000, 'rider_login');
    const resLoginOk = createMockRes();
    await kycController.riderLogin({ body: { phone: '9123456789', otp: '112233' } }, resLoginOk);
    assert.strictEqual(resLoginOk.statusCode, 200);
    assert.strictEqual(resLoginOk.body.success, true);
    assert.ok(resLoginOk.body.token, 'Rider login with OTP must return JWT');
    console.log('✅ [PASS] 5. Rider auth compatibility & toggleRiderOnlineStatus error message');
  }

  console.log('🎉 ALL Phase 2 Regression Tests PASSED!');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
