const { testDbFile } = require('./testDbIsolation');
const fs = require('fs');
const path = require('path');
const http = require('http');
const express = require('express');
const jwt = require('jsonwebtoken');
const { readDb, writeDb } = require('../src/models/db');
const { getJwtSecret } = require('../src/config/jwt');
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
  console.log('🧪 Starting Phase 4B.1 Socket Scope & Consumer Verification Tests...\n');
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
  const restTargetId = 'rest_p4b1_target';
  const restTargetPhone = '9555551101';
  const restOtherId = 'rest_p4b1_other';
  const adminId = 'usr_p4b1_admin';

  const db = readDb();
  db.users = [
    { id: adminId, name: 'Admin', phone: '9999999999', username: 'admin_p4b1', role: 'admin' },
    { id: 'usr_p4b1_rest_target', name: 'Target Owner', phone: restTargetPhone, email: 'target@p4b1.local', role: 'restaurant', restaurantId: restTargetId },
    { id: 'usr_p4b1_rest_other', name: 'Other Owner', phone: '9555551102', email: 'other@p4b1.local', role: 'restaurant', restaurantId: restOtherId }
  ];
  db.restaurants = [
    {
      id: restTargetId,
      name: 'Target Spice Kitchen',
      phone: restTargetPhone,
      ownerEmail: 'target@p4b1.local',
      fssaiNumber: 'FSSAI_SECRET_123',
      fssaiDoc: 'data:image/png;base64,SECRET_DOC',
      verificationStatus: 'PENDING_APPROVAL',
      isApproved: false,
      isActive: true,
      isOpen: false,
      menu: []
    },
    {
      id: restOtherId,
      name: 'Other Kitchen',
      phone: '9555551102',
      ownerEmail: 'other@p4b1.local',
      verificationStatus: 'APPROVED',
      isApproved: true,
      isActive: true,
      isOpen: true,
      menu: []
    }
  ];
  db.orders = [];
  writeDb(db);

  const adminToken = jwt.sign({ id: adminId, username: 'admin_p4b1', role: 'admin' }, secret, { expiresIn: '1h' });

  const mockIo = createMockIo();
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.io = mockIo; next(); });
  app.use('/api', apiRoutes);

  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  try {
    // 1. Admin approveRestaurant socket scoping
    mockIo.roomEvents.length = 0;
    mockIo.globalEvents.length = 0;
    const approveRes = await httpRequest(
      port,
      'POST',
      '/api/admin/restaurants/approve',
      { Authorization: `Bearer ${adminToken}` },
      { restaurantId: restTargetId }
    );
    testAssert(approveRes.status === 200 && approveRes.json?.success === true, '1. Admin approveRestaurant returns 200');

    const globalApproveEvents = mockIo.globalEvents.filter(e => e.event === 'restaurant_verification_changed');
    const adminApproveEvents = mockIo.roomEvents.filter(e => e.room === 'admin_room' && e.event === 'restaurant_verification_changed');
    const targetRestApproveEvents = mockIo.roomEvents.filter(e => e.room === `restaurant_${restTargetId}` && e.event === 'restaurant_verification_changed');
    const phoneRestApproveEvents = mockIo.roomEvents.filter(e => e.room === `restaurant_${restTargetPhone}`);
    const otherRestApproveEvents = mockIo.roomEvents.filter(e => e.room === `restaurant_${restOtherId}` && e.event === 'restaurant_verification_changed');

    testAssert(
      globalApproveEvents.length === 0 &&
      mockIo.roomEvents.length === 2 &&
      adminApproveEvents.length === 1 &&
      targetRestApproveEvents.length === 1 &&
      phoneRestApproveEvents.length === 0 &&
      otherRestApproveEvents.length === 0,
      '2. approveRestaurant emits restaurant_verification_changed ONLY to admin_room and restaurant_${rest.id} (zero phone-room, global, or cross-restaurant leak)'
    );

    testAssert(
      targetRestApproveEvents[0]?.data?.verificationStatus === 'APPROVED' &&
      targetRestApproveEvents[0]?.data?.isApproved === true &&
      targetRestApproveEvents[0]?.data?.restaurant?.id === restTargetId,
      '3. approveRestaurant scoped payload preserves Admin & Restaurant app fields'
    );

    // 2. Admin rejectRestaurant socket scoping
    mockIo.roomEvents.length = 0;
    mockIo.globalEvents.length = 0;
    const rejectRes = await httpRequest(
      port,
      'POST',
      '/api/admin/restaurants/reject',
      { Authorization: `Bearer ${adminToken}` },
      { restaurantId: restTargetId, reason: 'Blurry FSSAI document' }
    );
    testAssert(rejectRes.status === 200 && rejectRes.json?.success === true, '4. Admin rejectRestaurant returns 200');

    const globalRejectEvents = mockIo.globalEvents.filter(e => e.event === 'restaurant_verification_changed');
    const adminRejectEvents = mockIo.roomEvents.filter(e => e.room === 'admin_room' && e.event === 'restaurant_verification_changed');
    const targetRestRejectEvents = mockIo.roomEvents.filter(e => e.room === `restaurant_${restTargetId}` && e.event === 'restaurant_verification_changed');
    const phoneRestRejectEvents = mockIo.roomEvents.filter(e => e.room === `restaurant_${restTargetPhone}`);
    const otherRestRejectEvents = mockIo.roomEvents.filter(e => e.room === `restaurant_${restOtherId}` && e.event === 'restaurant_verification_changed');

    testAssert(
      globalRejectEvents.length === 0 &&
      mockIo.roomEvents.length === 2 &&
      adminRejectEvents.length === 1 &&
      targetRestRejectEvents.length === 1 &&
      phoneRestRejectEvents.length === 0 &&
      otherRestRejectEvents.length === 0,
      '5. rejectRestaurant emits restaurant_verification_changed ONLY to admin_room and restaurant_${rest.id} (zero phone-room, global, or cross-restaurant leak)'
    );

    testAssert(
      targetRestRejectEvents[0]?.data?.verificationStatus === 'REJECTED' &&
      targetRestRejectEvents[0]?.data?.isApproved === false &&
      targetRestRejectEvents[0]?.data?.rejectionReason === 'Blurry FSSAI document' &&
      targetRestRejectEvents[0]?.data?.restaurant?.id === restTargetId,
      '6. rejectRestaurant scoped payload preserves Admin & Restaurant app fields'
    );

    // 3. Actual event consumers verification across all 4 apps
    const appsRoot = path.resolve(__dirname, '../../apps');
    const customerHtml = fs.readFileSync(path.join(appsRoot, 'indfood-customer/assets/index.html'), 'utf8');
    const riderHtml = fs.readFileSync(path.join(appsRoot, 'indfood-rider/assets/index.html'), 'utf8');
    const restaurantHtml = fs.readFileSync(path.join(appsRoot, 'indfood-restaurant/assets/index.html'), 'utf8');
    const adminHtml = fs.readFileSync(path.join(appsRoot, 'indfood-admin/assets/index.html'), 'utf8');

    testAssert(
      adminHtml.includes("adminSocket.on('restaurant_verification_changed'") &&
      restaurantHtml.includes("restSocket.on('restaurant_verification_changed'") &&
      !customerHtml.includes('restaurant_verification_changed') &&
      !riderHtml.includes('restaurant_verification_changed'),
      '7. restaurant_verification_changed is consumed only by Admin and Restaurant apps'
    );

    testAssert(
      !customerHtml.includes('order_taken') &&
      !riderHtml.includes('order_taken') &&
      !restaurantHtml.includes('order_taken') &&
      !adminHtml.includes('order_taken'),
      '8. order_taken has zero listeners across all four apps'
    );

    testAssert(
      riderHtml.includes("riderSocket.on('new_order_available_rider'") &&
      riderHtml.includes("riderSocket.on('order_status_update'"),
      '9. Rider app preserves pre-assignment new_order_available_rider and order_status_update listeners'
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
