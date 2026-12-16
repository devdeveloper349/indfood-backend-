const { testDbFile } = require('./testDbIsolation');
const assert = require('assert');
const http = require('http');
const express = require('express');
const jwt = require('jsonwebtoken');
const { readDb, writeDb } = require('../src/models/db');
const { getJwtSecret } = require('../src/config/jwt');
const { setServerOtp } = require('../src/controllers/authController');
const apiRoutes = require('../src/routes/api');

function createMockIo() {
  const roomEvents = [];
  const globalEvents = [];
  return {
    roomEvents,
    globalEvents,
    to(room) {
      return {
        emit(event, data) {
          roomEvents.push({ room, event, data });
        }
      };
    },
    emit(event, data) {
      globalEvents.push({ event, data });
    }
  };
}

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
  console.log('🧪 Starting Phase 4B P1 Security Regression Tests (BUG-4, BUG-5, BUG-6)...\n');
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
  const riderAId = 'usr_p4b_riderA';
  const riderAPerm = 'INDF-RD-P4B01';
  const riderAPhone = '9111112201';

  const restAId = 'rest_p4b_A';
  const restBId = 'rest_p4b_B';

  const db = readDb();
  db.users = [
    { id: 'usr_p4b_custA', name: 'Cust A', phone: '9111112299', role: 'customer' },
    { id: riderAId, name: 'Rider A', phone: riderAPhone, role: 'rider', permanentRiderId: riderAPerm },
    { id: 'usr_p4b_restA', name: 'Rest A', phone: '9333332201', email: 'resta_p4b@test.local', role: 'restaurant', restaurantId: restAId },
    { id: 'usr_p4b_restB', name: 'Rest B', phone: '9333332202', email: 'restb_p4b@test.local', role: 'restaurant', restaurantId: restBId },
    { id: 'usr_p4b_admin', name: 'Admin', phone: '9999999999', role: 'admin' }
  ];
  db.riders = [
    { userId: riderAId, permanentRiderId: riderAPerm, name: 'Rider A', phone: riderAPhone, kycStatus: 'APPROVED', isOnline: true, isBlocked: false, walletBalance: 0, completedTrips: 0 }
  ];
  db.restaurants = [
    {
      id: restAId,
      name: 'Rest A',
      phone: '9333332201',
      ownerEmail: 'resta_p4b@test.local',
      fssaiNumber: 'FSSAI12345',
      commissionPercent: 15,
      verificationStatus: 'APPROVED',
      isApproved: true,
      isActive: true,
      isOpen: true,
      menu: [{ id: 'm1', name: 'Paneer', price: 200, isAvailable: true }]
    },
    {
      id: restBId,
      name: 'Rest B',
      phone: '9333332202',
      ownerEmail: 'restb_p4b@test.local',
      verificationStatus: 'APPROVED',
      isApproved: true,
      isActive: true,
      isOpen: true,
      menu: []
    }
  ];
  db.orders = [
    {
      orderId: 'ord_p4b_1',
      customerId: 'usr_p4b_custA',
      customerName: 'Secret Customer Name',
      customerPhone: '9111112299',
      restaurantId: restAId,
      deliveryAddress: 'Secret Street 42',
      items: [{ id: 'm1', name: 'Paneer', price: 200, quantity: 1 }],
      orderStatus: 'READY_FOR_PICKUP',
      paymentMethod: 'ONLINE',
      paymentStatus: 'PAID',
      deliveryOtp: '5678',
      financials: { customerTotalPaid: 220, riderPayout: 40, ownerCommission: 30, ownerNetProfit: 35 },
      createdAt: new Date().toISOString()
    }
  ];
  writeDb(db);

  const riderAToken = jwt.sign({ id: riderAId, phone: riderAPhone, role: 'rider', permanentRiderId: riderAPerm }, secret, { expiresIn: '1h' });
  const restAToken = jwt.sign({ id: 'usr_p4b_restA', phone: '9333332201', role: 'restaurant', restaurantId: restAId }, secret, { expiresIn: '1h' });

  const mockIo = createMockIo();
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.io = mockIo; next(); });
  app.use('/api', apiRoutes);

  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  try {
    // --- BUG-4 TESTS ---
    const acceptRes = await httpRequest(port, 'POST', '/api/orders/accept-rider', { Authorization: `Bearer ${riderAToken}` }, {
      orderId: 'ord_p4b_1'
    });
    testAssert(acceptRes.status === 200, '1. Rider A accepts order');

    const ridersApprovedAfterAccept = mockIo.roomEvents.filter(e => e.room === 'riders_approved');
    const takenEvent = ridersApprovedAfterAccept.find(e => e.event === 'order_taken');
    const leakedAvailAfterAccept = ridersApprovedAfterAccept.find(e => e.event === 'new_order_available_rider');
    testAssert(
      Boolean(takenEvent && takenEvent.data && takenEvent.data.orderId === 'ord_p4b_1' && Object.keys(takenEvent.data).length === 1) &&
      !leakedAvailAfterAccept,
      '2. BUG-4: riders_approved receives only minimal order_taken { orderId } on assignment with zero PII'
    );

    mockIo.roomEvents.length = 0;
    const arriveRes = await httpRequest(port, 'POST', '/api/orders/arrive-restaurant', { Authorization: `Bearer ${riderAToken}` }, { orderId: 'ord_p4b_1' });
    const handoverRes = await httpRequest(port, 'POST', '/api/orders/handover', { Authorization: `Bearer ${restAToken}` }, { orderId: 'ord_p4b_1' });
    const pickupRes = await httpRequest(port, 'POST', '/api/orders/pickup', { Authorization: `Bearer ${riderAToken}` }, { orderId: 'ord_p4b_1' });
    const deliverRes = await httpRequest(port, 'POST', '/api/orders/deliver', { Authorization: `Bearer ${riderAToken}` }, { orderId: 'ord_p4b_1', otp: '5678' });
    testAssert(
      arriveRes.status === 200 && handoverRes.status === 200 && pickupRes.status === 200 && deliverRes.status === 200,
      '3. Order lifecycle (arrive -> handover -> pickup -> deliver) succeeds'
    );

    const ridersApprovedPostAssign = mockIo.roomEvents.filter(e => e.room === 'riders_approved');
    testAssert(
      ridersApprovedPostAssign.length === 0,
      '4. BUG-4: Zero events emitted to riders_approved during arrive, handover, pickup, or deliver'
    );

    const hasScopedRider = mockIo.roomEvents.some(e => e.room === `rider_${riderAId}` && e.event === 'order_status_updated');
    const hasScopedRest = mockIo.roomEvents.some(e => e.room === `restaurant_${restAId}` && e.event === 'order_status_updated');
    const hasScopedAdmin = mockIo.roomEvents.some(e => e.room === 'admin_room' && e.event === 'order_status_updated');
    testAssert(
      hasScopedRider && hasScopedRest && hasScopedAdmin,
      '5. BUG-4: Assigned Rider, Restaurant, and Admin still receive scoped order_status_updated events'
    );

    // --- BUG-5 TESTS ---
    const beforeCount = readDb().restaurants.length;
    const missingById = await httpRequest(port, 'GET', '/api/restaurants/rest_nonexistent_999');
    const missingByPhone = await httpRequest(port, 'GET', '/api/restaurants/9898989898');
    const afterCount = readDb().restaurants.length;
    testAssert(
      missingById.status === 404 && missingByPhone.status === 404 && afterCount === beforeCount,
      '6. BUG-5: GET /api/restaurants/:id returns 404 for non-existent ID/phone and does NOT mutate DB'
    );

    const existingPublic = await httpRequest(port, 'GET', `/api/restaurants/${restAId}`);
    testAssert(
      existingPublic.status === 200 && existingPublic.json.restaurant.id === restAId && !existingPublic.json.restaurant.fssaiNumber,
      '7. BUG-5: Existing restaurant GET /api/restaurants/:id works and sanitizes public PII'
    );

    // --- BUG-6 TESTS ---
    mockIo.roomEvents.length = 0;
    mockIo.globalEvents.length = 0;
    setServerOtp('9444442209', '123456', 60000, 'verification');
    const regRes = await httpRequest(port, 'POST', '/api/restaurants/register', {}, {
      name: 'New Spicy Kitchen',
      phone: '9444442209',
      ownerEmail: 'newkitchen@test.local',
      fssaiNumber: 'FSSAI99999',
      fssaiDoc: 'data:image/png;base64,secret',
      otp: '123456'
    });
    testAssert(regRes.status === 200 && regRes.json.restaurant && regRes.json.restaurant.id,
      '8. Restaurant registration succeeds');

    const newRestId = regRes.json.restaurant.id;
    const globalVerifEvents = mockIo.globalEvents.filter(e => e.event === 'restaurant_verification_changed');
    const adminVerifEvents = mockIo.roomEvents.filter(e => e.room === 'admin_room' && e.event === 'restaurant_verification_changed');
    const ownRestVerifEvents = mockIo.roomEvents.filter(e => e.room === `restaurant_${newRestId}` && e.event === 'restaurant_verification_changed');
    const otherRestVerifEvents = mockIo.roomEvents.filter(e => e.room === `restaurant_${restBId}` && e.event === 'restaurant_verification_changed');

    testAssert(
      globalVerifEvents.length === 0 &&
      adminVerifEvents.length === 1 &&
      ownRestVerifEvents.length === 1 &&
      otherRestVerifEvents.length === 0,
      '9. BUG-6: restaurant_verification_changed is sent ONLY to admin_room and owning restaurant room (zero global or cross-restaurant leak)'
    );
  } finally {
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
