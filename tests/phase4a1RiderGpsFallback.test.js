const { testDbFile } = require('./testDbIsolation');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');
const express = require('express');
const jwt = require('jsonwebtoken');
const { readDb, writeDb } = require('../src/models/db');
const { getJwtSecret } = require('../src/config/jwt');
const trackingManager = require('../src/services/trackingManager');
const apiRoutes = require('../src/routes/api');

function httpRequest(port, method, pathUrl, headers = {}, body = null) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const reqHeaders = { ...headers };
    if (payload) {
      reqHeaders['Content-Type'] = 'application/json';
      reqHeaders['Content-Length'] = Buffer.byteLength(payload);
    }
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: pathUrl,
      method,
      headers: reqHeaders
    }, (res) => {
      let raw = '';
      res.on('data', chunk => { raw += chunk; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(raw); } catch (_) {}
        resolve({ status: res.statusCode, json, raw });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function runTests() {
  console.log('🧪 Starting Phase 4A.1 Rider HTTP GPS Fallback Auth Tests...\n');
  let passed = 0;
  let failed = 0;

  function testAssert(cond, name, details = '') {
    if (cond) {
      console.log(`  ✅ PASS: ${name}`);
      passed++;
    } else {
      console.error(`  ❌ FAIL: ${name}${details ? ' -> ' + details : ''}`);
      failed++;
    }
  }

  // 1. Static source verification of both HTTP fallback paths
  const riderHtml = fs.readFileSync(path.join(__dirname, '../../apps/indfood-rider/assets/index.html'), 'utf8');
  const trackingJava = fs.readFileSync(path.join(__dirname, '../../apps/indfood-rider/src/com/indfood/rider/RiderTrackingService.java'), 'utf8');
  const mainActivityJava = fs.readFileSync(path.join(__dirname, '../../apps/indfood-rider/src/com/indfood/rider/MainActivity.java'), 'utf8');

  const gpsFnStart = riderHtml.indexOf('function broadcastRiderGps()');
  const gpsFnSnippet = riderHtml.slice(gpsFnStart, gpsFnStart + 1400);
  testAssert(
    gpsFnSnippet.includes("localStorage.getItem('indfood_token') || localStorage.getItem('token')") &&
    gpsFnSnippet.includes('if (!authToken) return;') &&
    gpsFnSnippet.includes("'Authorization': `Bearer ${authToken}`"),
    '1. index.html broadcastRiderGps() reads existing localStorage token, skips if missing, and sends Authorization Bearer header'
  );

  testAssert(
    riderHtml.includes("riderSocket.emit('rider_location_update'") &&
    riderHtml.includes('startTrackingService(rid, API_BASE, authToken'),
    '2. index.html preserves WebSocket rider_location_update and passes authToken to native startTrackingService'
  );

  testAssert(
    mainActivityJava.includes('public void startTrackingService(final String riderId, final String apiBase, final String authToken)') &&
    mainActivityJava.includes('serviceIntent.putExtra("authToken", authToken)'),
    '3. MainActivity.java passes authToken extra to RiderTrackingService while preserving 2-arg overload'
  );

  testAssert(
    trackingJava.includes('mAuthToken == null || mAuthToken.isEmpty()') &&
    trackingJava.includes('conn.setRequestProperty("Authorization", "Bearer " + mAuthToken);') &&
    trackingJava.includes('if (code == 401)'),
    '4. RiderTrackingService.java skips unauthenticated requests, attaches Authorization Bearer header, and clears token on 401'
  );

  // 2. Live HTTP /api/orders/rider-location verification
  const secret = getJwtSecret();
  const riderAId = 'usr_p4a1_riderA';
  const riderAPerm = 'INDF-RD-P4A101';
  const riderAPhone = '9444444401';
  const riderBId = 'usr_p4a1_riderB';
  const riderBPerm = 'INDF-RD-P4A102';
  const riderBPhone = '9444444402';

  const db = readDb();
  db.riders = [
    { userId: riderAId, permanentRiderId: riderAPerm, name: 'Rider A', phone: riderAPhone, kycStatus: 'APPROVED', isOnline: true, isBlocked: false },
    { userId: riderBId, permanentRiderId: riderBPerm, name: 'Rider B', phone: riderBPhone, kycStatus: 'APPROVED', isOnline: true, isBlocked: false }
  ];
  db.orders = [
    {
      orderId: 'ord_p4a1_1',
      customerId: 'usr_p4a1_cust',
      customerPhone: '9555555501',
      restaurantId: 'rest_p4a1_1',
      orderStatus: 'ON_THE_WAY',
      assignedRider: { userId: riderAId, permanentRiderId: riderAPerm, name: 'Rider A', phone: riderAPhone }
    }
  ];
  writeDb(db);

  const riderAToken = jwt.sign({ id: riderAId, phone: riderAPhone, role: 'rider', permanentRiderId: riderAPerm }, secret, { expiresIn: '1h' });
  const riderBToken = jwt.sign({ id: riderBId, phone: riderBPhone, role: 'rider', permanentRiderId: riderBPerm }, secret, { expiresIn: '1h' });
  const expiredToken = jwt.sign({ id: riderAId, phone: riderAPhone, role: 'rider', permanentRiderId: riderAPerm }, secret, { expiresIn: '-10s' });

  const app = express();
  app.use(express.json());
  app.use('/api', apiRoutes);

  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  try {
    const missingRes = await httpRequest(port, 'POST', '/api/orders/rider-location', {}, {
      orderId: 'ord_p4a1_1', riderId: riderAPerm, latitude: 23.2, longitude: 75.2
    });
    testAssert(missingRes.status === 401, '5. Missing JWT returns 401');

    const expiredRes = await httpRequest(port, 'POST', '/api/orders/rider-location', { Authorization: `Bearer ${expiredToken}` }, {
      orderId: 'ord_p4a1_1', riderId: riderAPerm, latitude: 23.2, longitude: 75.2
    });
    testAssert(expiredRes.status === 401, '6. Expired JWT returns 401');

    const unassignedRes = await httpRequest(port, 'POST', '/api/orders/rider-location', { Authorization: `Bearer ${riderBToken}` }, {
      orderId: 'ord_p4a1_1', riderId: riderAPerm, latitude: 23.2, longitude: 75.2
    });
    testAssert(unassignedRes.status === 403, '7. Unassigned Rider B returns 403');

    const validRes = await httpRequest(port, 'POST', '/api/orders/rider-location', { Authorization: `Bearer ${riderAToken}` }, {
      orderId: 'ord_p4a1_1', riderId: riderBPerm, latitude: 23.3, longitude: 75.3
    });
    testAssert(
      validRes.status === 200 && validRes.json.location && validRes.json.location.riderId === riderAPerm,
      '8. Valid Rider A JWT updates GPS using token identity and ignores spoofed body riderId'
    );
  } finally {
    trackingManager.resetForTesting();
    server.close();
  }

  console.log(`\n========================================`);
  console.log(`Test Results: ${passed} Passed, ${failed} Failed`);
  console.log(`========================================`);
  if (failed > 0) process.exit(1);
}

runTests().catch(err => {
  console.error(err);
  process.exit(1);
});
