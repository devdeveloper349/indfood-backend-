const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const { testDbFile } = require('./testDbIsolation');
const { readDb, writeDb } = require('../src/models/db');
const { getJwtSecret } = require('../src/config/jwt');
const { generateUserJwt } = require('../src/controllers/authController');
const apiRoutes = require('../src/routes/api');

function startTestApp() {
  const app = express();
  app.use(express.json());
  app.use('/api', apiRoutes);
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function postJson(url, body, headers = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body)
  });
  const data = await res.json();
  return { status: res.status, data };
}

async function getJson(url, headers = {}) {
  const res = await fetch(url, { method: 'GET', headers });
  const data = await res.json();
  return { status: res.status, data };
}

function resetTestLockoutState() {
  const db = readDb();
  db.adminAuthSecurity = {
    account: { failedAttempts: 0, lockUntil: 0, lastFailedAt: 0, lastSuccessAt: 0 },
    sources: {}
  };
  writeDb(db);
}

test('Admin Username/Password Authentication & Persistent 3-Attempt / 15-Minute Lockout', async (t) => {
  const synthUser = 'test_admin_user';
  const synthPass = 'Synthetic_Test_Pass_9988!';
  const synthHash = bcrypt.hashSync(synthPass, 8);

  const origUser = process.env.ADMIN_USERNAME;
  const origHash = process.env.ADMIN_PASSWORD_HASH;

  t.after(() => {
    if (origUser === undefined) delete process.env.ADMIN_USERNAME;
    else process.env.ADMIN_USERNAME = origUser;
    if (origHash === undefined) delete process.env.ADMIN_PASSWORD_HASH;
    else process.env.ADMIN_PASSWORD_HASH = origHash;
    resetTestLockoutState();
  });

  const { server, baseUrl } = await startTestApp();
  t.after(() => new Promise((r) => server.close(r)));

  await t.test('5. Missing server credential configuration fails closed', async () => {
    resetTestLockoutState();
    delete process.env.ADMIN_USERNAME;
    delete process.env.ADMIN_PASSWORD_HASH;
    const res = await postJson(`${baseUrl}/api/admin/login`, {
      username: synthUser,
      password: synthPass
    });
    assert.equal(res.status, 503);
    assert.equal(res.data.success, false);
    assert.equal(res.data.token, undefined);
  });

  process.env.ADMIN_USERNAME = synthUser;
  process.env.ADMIN_PASSWORD_HASH = synthHash;

  await t.test('1, 4, 10, 11. Correct username + password succeeds, never leaks password/hash, issues valid JWT for dashboard', async () => {
    resetTestLockoutState();
    const res = await postJson(`${baseUrl}/api/admin/login`, {
      username: synthUser,
      password: synthPass
    });
    assert.equal(res.status, 200);
    assert.equal(res.data.success, true);
    assert.equal(res.data.authMethod, 'username_password');
    assert.ok(res.data.token);

    // Ensure no password or hash is returned
    const serialized = JSON.stringify(res.data);
    assert.equal(serialized.includes(synthPass), false);
    assert.equal(serialized.includes(synthHash), false);
    assert.equal(res.data.user.password, undefined);

    // Verify JWT payload
    const decoded = jwt.verify(res.data.token, getJwtSecret());
    assert.equal(decoded.role, 'admin');

    // Verify Admin dashboard accepts valid JWT
    const dash = await getJson(`${baseUrl}/api/admin/dashboard`, {
      Authorization: `Bearer ${res.data.token}`
    });
    assert.equal(dash.status, 200);
    assert.equal(dash.data.success, true);
  });

  await t.test('12. Unauthorized roles cannot access Admin APIs', async () => {
    for (const role of ['customer', 'rider', 'restaurant']) {
      const token = generateUserJwt({ id: `usr_${role}_1`, role, phone: '9000000001' });
      const dash = await getJson(`${baseUrl}/api/admin/dashboard`, {
        Authorization: `Bearer ${token}`
      });
      assert.ok(dash.status === 401 || dash.status === 403, `Expected 401 or 403, got ${dash.status}`);
      assert.equal(dash.data.success, false);
    }
  });

  await t.test('2, 3. Incorrect username or incorrect password fails with generic message', async () => {
    resetTestLockoutState();
    const badUser = await postJson(`${baseUrl}/api/admin/login`, {
      username: 'wrong_user',
      password: synthPass
    });
    assert.equal(badUser.status, 401);
    assert.equal(badUser.data.success, false);

    const badPass = await postJson(`${baseUrl}/api/admin/login`, {
      username: synthUser,
      password: 'WrongPassword123!'
    });
    assert.equal(badPass.status, 401);
    assert.equal(badPass.data.success, false);
    assert.equal(badUser.data.message, badPass.data.message);
  });

  await t.test('6, 7, 8, 9. Three failed attempts trigger 15-min lockout, survive process restart, and permit login after expiry', async () => {
    resetTestLockoutState();

    // 3 failed attempts
    for (let i = 0; i < 3; i++) {
      const fail = await postJson(`${baseUrl}/api/admin/login`, {
        username: synthUser,
        password: `WrongPass_${i}`
      });
      assert.equal(fail.status, 401);
    }

    // Verify DB persisted ~15-minute per-IP lockout without locking account globally
    const dbAfter3 = readDb();
    assert.equal(dbAfter3.adminAuthSecurity.account.lockUntil, 0);
    const srcState = dbAfter3.adminAuthSecurity.sources['127.0.0.1'];
    assert.ok(srcState);
    assert.equal(srcState.failedAttempts, 3);
    const remainingMs = srcState.lockUntil - Date.now();
    assert.ok(remainingMs > 14 * 60 * 1000 && remainingMs <= 15 * 60 * 1000 + 5000);

    // 4th attempt from IP-A during lockout is rejected even with valid credentials
    const lockedAttempt = await postJson(`${baseUrl}/api/admin/login`, {
      username: synthUser,
      password: synthPass
    });
    assert.equal(lockedAttempt.status, 429);
    assert.equal(lockedAttempt.data.success, false);
    assert.ok(lockedAttempt.data.retryAfterSeconds > 800 && lockedAttempt.data.retryAfterSeconds <= 900);

    // Spoofed X-Forwarded-For header cannot rotate IP buckets when trust proxy is not enabled
    const spoofedAttempt = await postJson(
      `${baseUrl}/api/admin/login`,
      { username: synthUser, password: synthPass },
      { 'X-Forwarded-For': '203.0.113.55' }
    );
    assert.equal(spoofedAttempt.status, 429);
    assert.equal(spoofedAttempt.data.success, false);

    // IP-B (distinct source IP) can still authenticate with valid credentials while IP-A remains locked
    const adminController = require('../src/controllers/adminController');
    const ipBResult = await new Promise((resolve) => {
      const mockReq = {
        ip: '198.51.100.22',
        headers: {},
        body: { username: synthUser, password: synthPass }
      };
      const mockRes = {
        statusCode: 200,
        status(code) { this.statusCode = code; return this; },
        json(payload) { resolve({ status: this.statusCode, data: payload }); }
      };
      adminController.adminLogin(mockReq, mockRes);
    });
    assert.equal(ipBResult.status, 200);
    assert.equal(ipBResult.data.success, true);
    assert.ok(ipBResult.data.token);

    // IP-A remains locked after IP-B succeeded
    const ipAStillLocked = await postJson(`${baseUrl}/api/admin/login`, {
      username: synthUser,
      password: synthPass
    });
    assert.equal(ipAStillLocked.status, 429);

    // 8. Simulate full backend process restart in a fresh Node child process reading the same isolated test DB
    const childScript = `
      process.env.INDFOOD_DB_FILE = ${JSON.stringify(testDbFile)};
      process.env.ADMIN_USERNAME = ${JSON.stringify(synthUser)};
      process.env.ADMIN_PASSWORD_HASH = ${JSON.stringify(synthHash)};
      const http = require('http');
      const express = require('express');
      const apiRoutes = require('./src/routes/api');
      const app = express();
      app.use(express.json());
      app.use('/api', apiRoutes);
      const s = http.createServer(app);
      s.listen(0, '127.0.0.1', async () => {
        const port = s.address().port;
        const r = await fetch('http://127.0.0.1:' + port + '/api/admin/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: process.env.ADMIN_USERNAME, password: ${JSON.stringify(synthPass)} })
        });
        const j = await r.json();
        console.log(JSON.stringify({ status: r.status, success: j.success }));
        s.close(() => process.exit(0));
      });
    `;
    const child = spawnSync(process.execPath, ['-e', childScript], {
      cwd: path.join(__dirname, '..'),
      encoding: 'utf8'
    });
    assert.equal(child.status, 0, child.stderr);
    const parsedChild = JSON.parse(child.stdout.trim().split('\n').pop());
    assert.equal(parsedChild.status, 429);
    assert.equal(parsedChild.success, false);

    // 9. Expire lockout in isolated DB and verify login succeeds and resets counters
    const dbExpire = readDb();
    const past = Date.now() - 1000;
    dbExpire.adminAuthSecurity.account.lockUntil = past;
    for (const k of Object.keys(dbExpire.adminAuthSecurity.sources)) {
      dbExpire.adminAuthSecurity.sources[k].lockUntil = past;
    }
    writeDb(dbExpire);

    const recovered = await postJson(`${baseUrl}/api/admin/login`, {
      username: synthUser,
      password: synthPass
    });
    assert.equal(recovered.status, 200);
    assert.equal(recovered.data.success, true);
    assert.ok(recovered.data.token);

    const dbReset = readDb();
    assert.equal(dbReset.adminAuthSecurity.account.failedAttempts, 0);
    assert.equal(dbReset.adminAuthSecurity.account.lockUntil, 0);
    assert.equal(dbReset.adminAuthSecurity.sources['127.0.0.1'], undefined);
  });
});
