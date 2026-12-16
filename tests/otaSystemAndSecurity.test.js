require('./testDbIsolation');
const assert = require('assert');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const jwt = require('jsonwebtoken');
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });

const { getJwtSecret } = require('../src/config/jwt');
const apiRoutes = require('../src/routes/api');
const { readDb, writeDb } = require('../src/models/db');
const { compareSemver } = require('../src/controllers/otaController');

async function runOtaTests() {
  console.log('====================================================');
  console.log('  INDFOOD OVER-THE-AIR (OTA) SYSTEM TEST SUITE');
  console.log('====================================================');

  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/api', apiRoutes);

  let passed = 0;
  let total = 0;

  function recordPass(num, name, evidence) {
    passed++;
    console.log(`[PASS] ${num}. ${name}`);
    console.log(`       Evidence: ${evidence}`);
  }

  const server = app.listen(0);
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}/api`;

  function request(method, path, body = null, headers = {}) {
    return new Promise((resolve, reject) => {
      const u = new URL(baseUrl + path);
      const reqHeaders = Object.assign({}, headers);
      let payload = null;
      if (body) {
        payload = JSON.stringify(body);
        reqHeaders['Content-Type'] = 'application/json';
        reqHeaders['Content-Length'] = Buffer.byteLength(payload);
      }

      const req = http.request({
        hostname: u.hostname,
        port: u.port,
        path: u.pathname + u.search,
        method,
        headers: reqHeaders
      }, (res) => {
        let d = '';
        res.on('data', c => d += c);
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, body: JSON.parse(d) });
          } catch(e) {
            resolve({ status: res.statusCode, body: d });
          }
        });
      });
      req.on('error', reject);
      if (payload) req.write(payload);
      req.end();
    });
  }

  try {
    // Seed clean baseline v1.7.2 OTA entry for indfood-customer in isolated test DB
    const dbSeed = readDb();
    dbSeed.otaUpdates = dbSeed.otaUpdates || [];
    if (!dbSeed.otaUpdates.some(u => u && u.appId === 'indfood-customer' && u.version === '1.7.2' && u.status === 'ACTIVE')) {
      const baselineHtml = '<!DOCTYPE html><html><head><title>INDFood Customer v1.7.2</title></head><body><h1>Customer v1.7.2</h1></body></html>';
      dbSeed.otaUpdates.push({
        id: 'ota_test_cust_172',
        appId: 'indfood-customer',
        version: '1.7.2',
        status: 'ACTIVE',
        htmlContent: baselineHtml,
        sha256: crypto.createHash('sha256').update(baselineHtml, 'utf8').digest('hex'),
        releaseNotes: ['Baseline isolated test release'],
        publishedAt: new Date().toISOString()
      });
      writeDb(dbSeed);
    }

    // 1. Semver Comparison Logic
    total++;
    assert.strictEqual(compareSemver('1.7.2', '1.7.1'), 1);
    assert.strictEqual(compareSemver('1.7.1', '1.7.2'), -1);
    assert.strictEqual(compareSemver('1.7.1', '1.7.1'), 0);
    assert.strictEqual(compareSemver('2.0.0', '1.9.9'), 1);
    recordPass(1, 'Semantic versioning comparator strictly enforces version precedence',
      'compareSemver(1.7.2, 1.7.1) = 1, compareSemver(1.7.1, 1.7.2) = -1');

    // 2. Check update available when installed version < server version
    total++;
    const r2 = await request('GET', '/ota/check?appId=indfood-customer&currentVersion=1.7.1');
    assert.strictEqual(r2.status, 200);
    assert.strictEqual(r2.body.hasUpdate, true);
    assert.strictEqual(r2.body.latestVersion, '1.7.2');
    recordPass(2, 'Installed frontend v1.7.1 detects available OTA update v1.7.2',
      `Status: 200, hasUpdate: ${r2.body.hasUpdate}, latestVersion: ${r2.body.latestVersion}`);

    // 3. Check up-to-date confirmation when installed version == latest
    total++;
    const r3 = await request('GET', '/ota/check?appId=indfood-customer&currentVersion=1.7.2');
    assert.strictEqual(r3.status, 200);
    assert.strictEqual(r3.body.hasUpdate, false);
    assert.ok(r3.body.message.includes("You're up to date"));
    recordPass(3, 'Installed frontend v1.7.2 confirms up-to-date state with zero update prompt',
      `hasUpdate: ${r3.body.hasUpdate}, Message: '${r3.body.message}'`);

    // 4. Invalid or unmapped appId is rejected with 400 Bad Request
    total++;
    const r4 = await request('GET', '/ota/check?appId=unauthorized-external-app');
    assert.strictEqual(r4.status, 400);
    assert.strictEqual(r4.body.success, false);
    recordPass(4, 'Unmapped or invalid appId is strictly rejected with 400 Bad Request',
      `Status: 400, Message: ${r4.body.message}`);

    // 5. Unauthenticated attempt to publish OTA update is rejected with 401
    total++;
    const r5 = await request('POST', '/ota/publish', {
      appId: 'indfood-rider',
      version: '1.8.0',
      htmlContent: '<h1>Hacked Bundle</h1>'
    });
    assert.strictEqual(r5.status, 401);
    recordPass(5, 'Unauthenticated request to /ota/publish is rejected with 401 Unauthorized',
      `Status: 401 Unauthorized`);

    // 6. Customer or Rider token attempting to publish OTA is rejected with 401
    total++;
    const riderToken = jwt.sign({ id: 'rider_1', phone: '9988776655', role: 'rider' }, getJwtSecret(), { expiresIn: '1h' });
    const r6 = await request('POST', '/ota/publish', {
      appId: 'indfood-rider',
      version: '1.8.0',
      htmlContent: '<h1>Rider Injected Bundle</h1>'
    }, { 'Authorization': `Bearer ${riderToken}` });
    assert.strictEqual(r6.status, 401);
    recordPass(6, 'Rider/Customer role attempting to publish OTA is rejected with 401 Unauthorized',
      `Status: 401 Unauthorized`);

    // 7. Master Admin publishes new OTA update with auto SHA-256 calculation
    total++;
    const adminKey = process.env.ADMIN_SECRET_KEY || 'aureon_admin_secret_key_2026';
    const testContent = '<!DOCTYPE html><html><head><title>INDFood Rider v1.7.3</title></head><body><h1>Rider Fleet v1.7.3</h1></body></html>';
    const expectedSha = crypto.createHash('sha256').update(testContent, 'utf8').digest('hex');

    const r7 = await request('POST', '/ota/publish', {
      appId: 'indfood-rider',
      version: '1.7.3',
      releaseNotes: ['Battery-saving GPS tracker', 'Sound alerts in background'],
      htmlContent: testContent
    }, { 'Authorization': `Bearer ${adminKey}` });

    assert.strictEqual(r7.status, 201);
    assert.strictEqual(r7.body.update.version, '1.7.3');
    assert.strictEqual(r7.body.update.sha256, expectedSha);
    recordPass(7, 'Authorized Admin publishes new OTA update with verified SHA-256 checksum',
      `Status: 201, Version: ${r7.body.update.version}, SHA256: ${r7.body.update.sha256.substring(0, 16)}...`);

    // 8. Package Download delivers verified content matching SHA-256
    total++;
    const r8 = await request('GET', '/ota/download/indfood-rider/1.7.3');
    assert.strictEqual(r8.status, 200);
    assert.strictEqual(r8.body.htmlContent, testContent);
    assert.strictEqual(r8.body.sha256, expectedSha);
    recordPass(8, 'OTA download endpoint serves verified HTML bundle matching cryptographic hash',
      `Status: 200, Content bytes: ${Buffer.byteLength(r8.body.htmlContent)}, Verified SHA256 Match: true`);

    // 9. Cross-app isolation: customer cannot receive rider update bundle
    total++;
    const r9 = await request('GET', '/ota/check?appId=indfood-customer&currentVersion=1.7.2');
    assert.strictEqual(r9.body.latestVersion, '1.7.2'); // Customer does NOT see rider's 1.7.3!
    recordPass(9, 'Cross-app isolation: App updates remain strictly separated per appId',
      `Customer latestVersion: ${r9.body.latestVersion} (Rider v1.7.3 is completely isolated)`);

    // 10. Admin Rollback deactivates targeted update
    total++;
    const r10 = await request('POST', '/ota/rollback', {
      appId: 'indfood-rider',
      version: '1.7.3'
    }, { 'Authorization': `Bearer ${adminKey}` });
    assert.strictEqual(r10.status, 200);

    // Verify after rollback, rider check no longer returns 1.7.3
    const r10b = await request('GET', '/ota/check?appId=indfood-rider&currentVersion=1.7.2');
    assert.strictEqual(r10b.body.hasUpdate, false);
    recordPass(10, 'Admin Rollback safely deactivates update and prevents broken frontend delivery',
      `Rollback status: 200, Subsequent check hasUpdate: ${r10b.body.hasUpdate}`);

    // 11. All 4 apps (Customer, Rider, Restaurant, Admin) work cleanly with /api/ota/check
    total++;
    const allApps = ['indfood-customer', 'indfood-rider', 'indfood-restaurant', 'indfood-admin'];
    for (const aid of allApps) {
      const rApp = await request('GET', `/ota/check?appId=${aid}&currentVersion=1.7.1`);
      assert.strictEqual(rApp.status, 200, `Expected 200 for ${aid}`);
      assert.strictEqual(rApp.body.success, true, `Expected success:true for ${aid}`);
      assert.strictEqual(rApp.body.appId, aid, `Expected appId:${aid}`);
      const rAlias = await request('GET', `/ota/check?appId=${aid}&version=1.7.1`);
      assert.strictEqual(rAlias.status, 200, `Expected 200 for ${aid} version alias`);
      assert.strictEqual(rAlias.body.currentVersion, '1.7.1');
    }
    recordPass(11, 'All 4 apps (Customer, Rider, Restaurant, Admin) resolve /api/ota/check with currentVersion & version params',
      `Verified 200 OK across: ${allApps.join(', ')}`);

    console.log('====================================================');
    console.log(`TEST SUMMARY: ${passed}/${total} TESTS PASSED`);
    console.log('====================================================');

    // Clean up test-only OTA entry created during tests 7-10
    const dbClean = readDb();
    if (Array.isArray(dbClean.otaUpdates)) {
      dbClean.otaUpdates = dbClean.otaUpdates.filter(
        u => !(u && u.appId === 'indfood-rider' && u.version === '1.7.3' && String(u.htmlContent || '').includes('Rider Fleet v1.7.3'))
      );
      writeDb(dbClean);
    }

    server.close();
    process.exit(0);
  } catch (err) {
    console.error('❌ Test failed:', err);
    server.close();
    process.exit(1);
  }
}

runOtaTests();
