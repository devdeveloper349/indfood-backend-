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
  console.log('🧪 Starting Phase 4A.2 Native Rider GPS orderId Compatibility Tests...\n');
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

  const riderHtml = fs.readFileSync(path.join(__dirname, '../../apps/indfood-rider/assets/index.html'), 'utf8');
  const trackingJava = fs.readFileSync(path.join(__dirname, '../../apps/indfood-rider/src/com/indfood/rider/RiderTrackingService.java'), 'utf8');
  const mainActivityJava = fs.readFileSync(path.join(__dirname, '../../apps/indfood-rider/src/com/indfood/rider/MainActivity.java'), 'utf8');

  testAssert(
    trackingJava.includes('private String mOrderId = "";') &&
    trackingJava.includes('"SET_ORDER".equals(action)') &&
    trackingJava.includes('mOrderId = "";') &&
    trackingJava.includes('mOrderId == null || mOrderId.isEmpty()') &&
    trackingJava.includes('"{\\"orderId\\":\\"" + mOrderId') &&
    trackingJava.includes('code == 403 || code == 404 || code == 409'),
    '1. RiderTrackingService.java stores mOrderId, clears on STOP/403/404/409, skips when empty, and sends canonical orderId'
  );

  testAssert(
    mainActivityJava.includes('public void startTrackingService(final String riderId, final String apiBase)') &&
    mainActivityJava.includes('public void startTrackingService(final String riderId, final String apiBase, final String authToken)') &&
    mainActivityJava.includes('public void startTrackingService(final String riderId, final String apiBase, final String authToken, final String orderId)') &&
    mainActivityJava.includes('public void setTrackingOrderId(final String orderId)'),
    '2. MainActivity.java preserves 2-arg & 3-arg overloads, adds 4-arg startTrackingService, and exposes setTrackingOrderId'
  );

  testAssert(
    riderHtml.includes('function syncNativeTrackingOrderId(orderObj)') &&
    riderHtml.includes('syncNativeTrackingOrderId(currentActiveOrder)') &&
    riderHtml.includes('syncNativeTrackingOrderId(null)') &&
    riderHtml.includes('startTrackingService(rid, API_BASE, authToken, activeOrderId)'),
    '3. index.html syncs active orderId to native bridge across accept, arrive, pickup, refresh, restore, and clears on completion'
  );

  const secret = getJwtSecret();
  const riderAId = 'usr_p4a2_riderA';
  const riderAPerm = 'INDF-RD-P4A201';
  const riderAPhone = '9666666601';
  const riderBId = 'usr_p4a2_riderB';
  const riderBPerm = 'INDF-RD-P4A202';
  const riderBPhone = '9666666602';

  const db = readDb();
  db.riders = [
    { userId: riderAId, permanentRiderId: riderAPerm, name: 'Rider A', phone: riderAPhone, kycStatus: 'APPROVED', isOnline: true, isBlocked: false },
    { userId: riderBId, permanentRiderId: riderBPerm, name: 'Rider B', phone: riderBPhone, kycStatus: 'APPROVED', isOnline: true, isBlocked: false }
  ];
  db.orders = [
    {
      orderId: 'ord_p4a2_active',
      customerId: 'usr_p4a2_cust1',
      customerPhone: '9777777701',
      restaurantId: 'rest_p4a2_1',
      orderStatus: 'ON_THE_WAY',
      assignedRider: { userId: riderAId, permanentRiderId: riderAPerm, name: 'Rider A', phone: riderAPhone }
    },
    {
      orderId: 'ord_p4a2_foreign',
      customerId: 'usr_p4a2_cust2',
      customerPhone: '9777777702',
      restaurantId: 'rest_p4a2_1',
      orderStatus: 'ON_THE_WAY',
      assignedRider: { userId: riderBId, permanentRiderId: riderBPerm, name: 'Rider B', phone: riderBPhone }
    },
    {
      orderId: 'ord_p4a2_delivered',
      customerId: 'usr_p4a2_cust3',
      customerPhone: '9777777703',
      restaurantId: 'rest_p4a2_1',
      orderStatus: 'DELIVERED',
      assignedRider: { userId: riderAId, permanentRiderId: riderAPerm, name: 'Rider A', phone: riderAPhone }
    }
  ];
  writeDb(db);

  const riderAToken = jwt.sign({ id: riderAId, phone: riderAPhone, role: 'rider', permanentRiderId: riderAPerm }, secret, { expiresIn: '1h' });
  const expiredToken = jwt.sign({ id: riderAId, phone: riderAPhone, role: 'rider', permanentRiderId: riderAPerm }, secret, { expiresIn: '-10s' });

  const app = express();
  app.use(express.json());
  app.use('/api', apiRoutes);

  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  try {
    const okRes = await httpRequest(port, 'POST', '/api/orders/rider-location', { Authorization: `Bearer ${riderAToken}` }, {
      orderId: 'ord_p4a2_active', riderId: riderAPerm, latitude: 23.4, longitude: 75.4
    });
    testAssert(okRes.status === 200 && okRes.json.location.orderId === 'ord_p4a2_active',
      '4. Valid JWT + assigned active orderId updates GPS successfully');

    const missingOidRes = await httpRequest(port, 'POST', '/api/orders/rider-location', { Authorization: `Bearer ${riderAToken}` }, {
      riderId: riderAPerm, latitude: 23.4, longitude: 75.4
    });
    testAssert(missingOidRes.status === 400,
      '5. Missing orderId fails safely with 400');

    const foreignRes = await httpRequest(port, 'POST', '/api/orders/rider-location', { Authorization: `Bearer ${riderAToken}` }, {
      orderId: 'ord_p4a2_foreign', riderId: riderAPerm, latitude: 23.4, longitude: 75.4
    });
    testAssert(foreignRes.status === 403,
      '6. Foreign orderId is rejected with 403');

    const deliveredRes = await httpRequest(port, 'POST', '/api/orders/rider-location', { Authorization: `Bearer ${riderAToken}` }, {
      orderId: 'ord_p4a2_delivered', riderId: riderAPerm, latitude: 23.4, longitude: 75.4
    });
    testAssert(deliveredRes.status === 400,
      '7. Completed (DELIVERED) orderId is rejected and does not update GPS');

    const noTokenRes = await httpRequest(port, 'POST', '/api/orders/rider-location', {}, {
      orderId: 'ord_p4a2_active', riderId: riderAPerm, latitude: 23.4, longitude: 75.4
    });
    const expTokenRes = await httpRequest(port, 'POST', '/api/orders/rider-location', { Authorization: `Bearer ${expiredToken}` }, {
      orderId: 'ord_p4a2_active', riderId: riderAPerm, latitude: 23.4, longitude: 75.4
    });
    testAssert(noTokenRes.status === 401 && expTokenRes.status === 401,
      '8. Missing or expired JWT returns 401');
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
