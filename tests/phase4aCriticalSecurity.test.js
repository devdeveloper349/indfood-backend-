const { testDbFile } = require('./testDbIsolation');
const assert = require('assert');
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
  console.log('🧪 Starting Phase 4A Critical Security Regression Tests (BUG-1, BUG-2, BUG-3)...\n');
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

  const secret = getJwtSecret();

  const custAId = 'usr_p4a_custA';
  const custAPhone = '9111111101';
  const custBId = 'usr_p4a_custB';
  const custBPhone = '9111111102';

  const riderAId = 'usr_p4a_riderA';
  const riderAPerm = 'INDF-RD-P4A01';
  const riderAPhone = '9222222201';

  const riderBId = 'usr_p4a_riderB';
  const riderBPerm = 'INDF-RD-P4A02';
  const riderBPhone = '9222222202';

  const restAId = 'rest_p4a_A';
  const restBId = 'rest_p4a_B';

  const db = readDb();
  db.users = [
    { id: custAId, name: 'Cust A', phone: custAPhone, email: 'custa@test.local', role: 'customer' },
    { id: custBId, name: 'Cust B', phone: custBPhone, email: 'custb@test.local', role: 'customer' },
    { id: riderAId, name: 'Rider A', phone: riderAPhone, email: 'ridera@test.local', role: 'rider', permanentRiderId: riderAPerm },
    { id: riderBId, name: 'Rider B', phone: riderBPhone, email: 'riderb@test.local', role: 'rider', permanentRiderId: riderBPerm },
    { id: 'usr_p4a_restA', name: 'Rest A', phone: '9333333301', email: 'resta@test.local', role: 'restaurant', restaurantId: restAId },
    { id: 'usr_p4a_restB', name: 'Rest B', phone: '9333333302', email: 'restb@test.local', role: 'restaurant', restaurantId: restBId },
    { id: 'usr_p4a_admin', name: 'Admin', phone: '9999999999', email: 'admin@test.local', role: 'admin' }
  ];
  db.riders = [
    { userId: riderAId, permanentRiderId: riderAPerm, name: 'Rider A', phone: riderAPhone, kycStatus: 'APPROVED', isOnline: true, isBlocked: false, walletBalance: 100, codCashInHand: 0, completedTrips: 5 },
    { userId: riderBId, permanentRiderId: riderBPerm, name: 'Rider B', phone: riderBPhone, kycStatus: 'APPROVED', isOnline: true, isBlocked: false, walletBalance: 500, codCashInHand: 50, completedTrips: 10 }
  ];
  db.restaurants = [
    { id: restAId, name: 'Rest A', phone: '9333333301', ownerEmail: 'resta@test.local', verificationStatus: 'APPROVED', isApproved: true, isActive: true, isOpen: true, menu: [] },
    { id: restBId, name: 'Rest B', phone: '9333333302', ownerEmail: 'restb@test.local', verificationStatus: 'APPROVED', isApproved: true, isActive: true, isOpen: true, menu: [] }
  ];
  db.orders = [
    {
      orderId: 'ord_p4a_1',
      customerId: custAId,
      customerName: 'Cust A',
      customerPhone: custAPhone,
      restaurantId: restAId,
      deliveryAddress: 'Secret Address A',
      orderStatus: 'ON_THE_WAY',
      paymentMethod: 'COD',
      paymentStatus: 'PENDING',
      deliveryOtp: '4321',
      assignedRider: {
        userId: riderAId,
        permanentRiderId: riderAPerm,
        name: 'Rider A',
        phone: riderAPhone
      },
      financials: {
        customerTotalPaid: 250,
        riderPayout: 40,
        ownerCommission: 30,
        deliveryMargin: 5,
        ownerNetProfit: 35
      },
      createdAt: new Date().toISOString()
    },
    {
      orderId: 'ord_p4a_2',
      customerId: custBId,
      customerName: 'Cust B',
      customerPhone: custBPhone,
      restaurantId: restBId,
      deliveryAddress: 'Secret Address B',
      orderStatus: 'PLACED',
      paymentMethod: 'ONLINE',
      paymentStatus: 'PAID',
      deliveryOtp: '8765',
      financials: {
        customerTotalPaid: 300,
        riderPayout: 45
      },
      createdAt: new Date().toISOString()
    }
  ];
  writeDb(db);

  const custAToken = jwt.sign({ id: custAId, phone: custAPhone, role: 'customer' }, secret, { expiresIn: '1h' });
  const riderAToken = jwt.sign({ id: riderAId, phone: riderAPhone, role: 'rider', permanentRiderId: riderAPerm }, secret, { expiresIn: '1h' });
  const riderBToken = jwt.sign({ id: riderBId, phone: riderBPhone, role: 'rider', permanentRiderId: riderBPerm }, secret, { expiresIn: '1h' });
  const restAToken = jwt.sign({ id: 'usr_p4a_restA', phone: '9333333301', role: 'restaurant', restaurantId: restAId }, secret, { expiresIn: '1h' });
  const adminToken = jwt.sign({ id: 'usr_p4a_admin', role: 'admin' }, secret, { expiresIn: '1h' });

  const app = express();
  app.use(express.json());
  app.use('/api', apiRoutes);

  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  try {
    // --- BUG-1 TESTS ---
    const unauthOrders = await httpRequest(port, 'GET', '/api/orders');
    testAssert(unauthOrders.status === 401 && unauthOrders.json && unauthOrders.json.success === false,
      '1. Unauthenticated GET /api/orders returns 401');

    const unauthFiltered = await httpRequest(port, 'GET', '/api/orders?status=ON_THE_WAY');
    testAssert(unauthFiltered.status === 401,
      '2. Unauthenticated GET /api/orders?status=... returns 401');

    const custACrossList = await httpRequest(port, 'GET', `/api/orders?customerId=${custBId}`, { Authorization: `Bearer ${custAToken}` });
    testAssert(custACrossList.status === 403,
      '3. Customer A querying Customer B orders returns 403');

    const custAOwnList = await httpRequest(port, 'GET', '/api/orders', { Authorization: `Bearer ${custAToken}` });
    testAssert(custAOwnList.status === 200 && custAOwnList.json.orders.length === 1 && custAOwnList.json.orders[0].orderId === 'ord_p4a_1',
      '4. Authenticated Customer A GET /api/orders returns only own order');

    const riderNoAvail = await httpRequest(port, 'GET', '/api/orders', { Authorization: `Bearer ${riderAToken}` });
    testAssert(riderNoAvail.status === 403,
      '5. Rider calling GET /api/orders without availableForRider=true returns 403');

    const restCross = await httpRequest(port, 'GET', `/api/orders?restaurantId=${restBId}`, { Authorization: `Bearer ${restAToken}` });
    testAssert(restCross.status === 403,
      '6. Restaurant A querying Restaurant B orders returns 403');

    const adminList = await httpRequest(port, 'GET', '/api/orders', { Authorization: `Bearer ${adminToken}` });
    testAssert(adminList.status === 200 && adminList.json.orders.length === 2,
      '7. Admin GET /api/orders succeeds and sees all orders');

    // --- BUG-2 TESTS ---
    const locUnauth = await httpRequest(port, 'POST', '/api/orders/rider-location', {}, {
      orderId: 'ord_p4a_1', riderId: riderAPerm, latitude: 23.1, longitude: 75.1
    });
    testAssert(locUnauth.status === 401,
      '8. Unauthenticated POST /api/orders/rider-location returns 401');

    const locCust = await httpRequest(port, 'POST', '/api/orders/rider-location', { Authorization: `Bearer ${custAToken}` }, {
      orderId: 'ord_p4a_1', riderId: riderAPerm, latitude: 23.1, longitude: 75.1
    });
    testAssert(locCust.status === 403,
      '9. Customer calling POST /api/orders/rider-location returns 403');

    const locUnassignedRider = await httpRequest(port, 'POST', '/api/orders/rider-location', { Authorization: `Bearer ${riderBToken}` }, {
      orderId: 'ord_p4a_1', riderId: riderAPerm, latitude: 23.1, longitude: 75.1
    });
    testAssert(locUnassignedRider.status === 403,
      '10. Unassigned Rider B spoofing Rider A ID in POST /api/orders/rider-location returns 403');

    const locAssignedRiderSpoofBody = await httpRequest(port, 'POST', '/api/orders/rider-location', { Authorization: `Bearer ${riderAToken}` }, {
      orderId: 'ord_p4a_1', riderUserId: riderBId, riderId: riderBPerm, latitude: 23.5, longitude: 75.5
    });
    testAssert(
      locAssignedRiderSpoofBody.status === 200 &&
      locAssignedRiderSpoofBody.json.location &&
      locAssignedRiderSpoofBody.json.location.riderId === riderAPerm,
      '11. Assigned Rider A GPS update succeeds using token identity and ignores spoofed body riderId'
    );

    const locAdmin = await httpRequest(port, 'POST', '/api/orders/rider-location', { Authorization: `Bearer ${adminToken}` }, {
      orderId: 'ord_p4a_1', latitude: 23.6, longitude: 75.6
    });
    testAssert(locAdmin.status === 200 && locAdmin.json.location.latitude === 23.6,
      '12. Admin GPS update for assigned order succeeds');

    const tmEmptyRider = trackingManager.updateLocation({
      orderId: 'ord_p4a_1', riderId: '', latitude: 23.7, longitude: 75.7
    });
    testAssert(tmEmptyRider.success === false && tmEmptyRider.status === 401,
      '13. trackingManager.updateLocation rejects empty/missing riderId');

    // --- BUG-3 TESTS ---
    const deliverRes = await httpRequest(port, 'POST', '/api/orders/deliver', { Authorization: `Bearer ${riderAToken}` }, {
      orderId: 'ord_p4a_1',
      riderUserId: riderBId,
      otp: '4321',
      paymentType: 'CASH'
    });
    const afterDb = readDb();
    const riderAAfter = afterDb.riders.find(r => r.userId === riderAId);
    const riderBAfter = afterDb.riders.find(r => r.userId === riderBId);

    testAssert(deliverRes.status === 200 && deliverRes.json.success === true,
      '14. Assigned Rider A completes delivery with valid OTP');
    testAssert(
      riderAAfter.walletBalance === (100 - 250 + 40) &&
      riderAAfter.codCashInHand === 250 &&
      riderAAfter.completedTrips === 6,
      '15. Assigned Rider A walletBalance, codCashInHand, and completedTrips updated accurately'
    );
    testAssert(
      riderBAfter.walletBalance === 500 &&
      riderBAfter.codCashInHand === 50 &&
      riderBAfter.completedTrips === 10,
      '16. Spoofed Rider B walletBalance, codCashInHand, and completedTrips remain completely unchanged'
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
