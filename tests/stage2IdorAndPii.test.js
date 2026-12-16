require('./testDbIsolation');
const http = require('http');
const crypto = require('crypto');
const path = require('path');
const express = require('express');
const jwt = require('jsonwebtoken');

require('dotenv').config({ path: path.join(__dirname, '../.env') });

const apiRoutes = require('../src/routes/api');
const { readDb, writeDb } = require('../src/models/db');
const { getJwtSecret } = require('../src/config/jwt');
const razorpay = require('../src/config/razorpay');

function httpRequest(port, method, urlPath, headers = {}, body = null) {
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
      path: urlPath,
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

function signToken(payload) {
  return jwt.sign(payload, getJwtSecret(), { expiresIn: '1h' });
}

async function runStage2Tests() {
  console.log('================================================================');
  console.log('  INDFOOD STAGE 2 SECURITY TEST SUITE (IDOR, AUTH, ISOLATION, PII)');
  console.log('================================================================\n');

  let passed = 0;
  let failed = 0;

  function testAssert(cond, title, detail = '') {
    if (cond) {
      passed++;
      console.log(`[PASS] ${passed + failed}. ${title}`);
      if (detail) console.log(`       Evidence: ${detail}`);
    } else {
      failed++;
      console.error(`[FAIL] ${passed + failed}. ${title}`);
      if (detail) console.error(`       Evidence: ${detail}`);
    }
  }

  const origPlinkCreate = razorpay.paymentLink.create;
  const origPlinkFetch = razorpay.paymentLink.fetch;
  const origPayFetch = razorpay.payments.fetch;

  const db = readDb();
  const restAId = 'rest_s2_alpha';
  const restBId = 'rest_s2_beta';
  const custAPhone = '9811110001';
  const custBPhone = '9811110002';
  const riderAPermId = 'INDF-RD-S2A';
  const riderBPermId = 'INDF-RD-S2B';

  db.users = [
    { id: 'usr_s2_cust_a', phone: custAPhone, email: 's2custa@indfood.app', name: 'Cust A', role: 'customer' },
    { id: 'usr_s2_cust_b', phone: custBPhone, email: 's2custb@indfood.app', name: 'Cust B', role: 'customer' },
    { id: 'usr_s2_rest_a', phone: '9822220001', email: 'resta@indfood.app', name: 'Owner A', role: 'restaurant', restaurantId: restAId },
    { id: 'usr_s2_rest_b', phone: '9822220002', email: 'restb@indfood.app', name: 'Owner B', role: 'restaurant', restaurantId: restBId },
    { id: 'usr_s2_rider_a', phone: '9833330001', email: 'ridera@indfood.app', name: 'Rider A', role: 'rider', permanentRiderId: riderAPermId },
    { id: 'usr_s2_rider_b', phone: '9833330002', email: 'riderb@indfood.app', name: 'Rider B', role: 'rider', permanentRiderId: riderBPermId },
    { id: 'usr_s2_admin', phone: '9999990001', email: 'admin@indfood.app', name: 'Admin', role: 'admin' }
  ];

  db.riders = [
    { userId: 'usr_s2_rider_a', permanentRiderId: riderAPermId, phone: '9833330001', email: 'ridera@indfood.app', name: 'Rider A', kycStatus: 'APPROVED', isOnline: true, isBlocked: false },
    { userId: 'usr_s2_rider_b', permanentRiderId: riderBPermId, phone: '9833330002', email: 'riderb@indfood.app', name: 'Rider B', kycStatus: 'APPROVED', isOnline: true, isBlocked: false }
  ];

  db.restaurants = [
    {
      id: restAId,
      name: 'Alpha Kitchen',
      phone: '9822220001',
      ownerEmail: 'resta@indfood.app',
      ownerName: 'Alpha Owner Secret',
      fssaiNumber: '11223344556677',
      fssaiDoc: 'data:image/png;base64,SECRET_DOC_A',
      userId: 'usr_s2_rest_a',
      ownerId: 'usr_s2_rest_a',
      commissionPercent: 18,
      address: '10 MG Road',
      cuisine: 'North Indian',
      latitude: 22.7196,
      longitude: 75.8577,
      isActive: true,
      isOpen: true,
      isApproved: true,
      verificationStatus: 'APPROVED',
      approvedBy: 'admin_internal',
      menu: [{ id: 'dish_a1', name: 'Paneer Bowl', price: 220, isAvailable: true }]
    },
    {
      id: restBId,
      name: 'Beta Bistro',
      phone: '9822220002',
      ownerEmail: 'restb@indfood.app',
      ownerName: 'Beta Owner Secret',
      fssaiNumber: '99887766554433',
      fssaiDoc: 'data:image/png;base64,SECRET_DOC_B',
      userId: 'usr_s2_rest_b',
      ownerId: 'usr_s2_rest_b',
      commissionPercent: 22,
      address: '20 AB Road',
      cuisine: 'Chinese',
      latitude: 22.7250,
      longitude: 75.8600,
      isActive: true,
      isOpen: true,
      isApproved: true,
      verificationStatus: 'APPROVED',
      rejectedBy: 'none',
      menu: [{ id: 'dish_b1', name: 'Hakka Noodles', price: 180, isAvailable: true }]
    }
  ];

  const codOrderId = 'ORD-S2-COD-1';
  const unpaidOrderId = 'ORD-S2-UNPAID-1';
  const onlinePayOrderId = 'ORD-S2-PAY-1';
  const rzpOrderId = 'order_s2_rzp_1';
  const otherRestOrderId = 'ORD-S2-RESTB-1';

  db.orders = [
    {
      orderId: codOrderId,
      indOrderId: '100000000001',
      displayOrderId: '100000000001',
      customerId: 'usr_s2_cust_a',
      customerPhone: custAPhone,
      customerName: 'Cust A',
      restaurantId: restAId,
      restaurantName: 'Alpha Kitchen',
      orderStatus: 'ON_THE_WAY',
      paymentMethod: 'COD',
      paymentStatus: 'PENDING',
      deliveryOtp: '4321',
      payloadFingerprint: 'fp_secret_cod',
      idempotencyKey: 'idem_secret_cod',
      razorpaySignature: 'sig_secret',
      riderOfferExpiries: { [riderAPermId]: Date.now() + 10000 },
      assignedRider: { userId: 'usr_s2_rider_a', permanentRiderId: riderAPermId, phone: '9833330001', name: 'Rider A' },
      financials: {
        foodTotal: 220,
        deliveryFee: 30,
        platformFee: 8,
        customerTotalPaid: 258,
        restaurantCommissionPercent: 18,
        restaurantNetPayout: 180.4,
        ownerCommission: 39.6,
        deliveryMargin: 12,
        ownerNetProfit: 51.6
      },
      items: [{ id: 'dish_a1', name: 'Paneer Bowl', price: 220, quantity: 1 }]
    },
    {
      orderId: unpaidOrderId,
      customerId: 'usr_s2_cust_a',
      customerPhone: custAPhone,
      customerName: 'Cust A',
      restaurantId: restAId,
      orderStatus: 'PENDING_PAYMENT',
      paymentMethod: 'ONLINE',
      paymentStatus: 'PAYMENT_PENDING',
      financials: { customerTotalPaid: 258 },
      items: [{ id: 'dish_a1', name: 'Paneer Bowl', price: 220, quantity: 1 }]
    },
    {
      orderId: onlinePayOrderId,
      customerId: 'usr_s2_cust_a',
      customerPhone: custAPhone,
      customerName: 'Cust A',
      restaurantId: restAId,
      orderStatus: 'PENDING_PAYMENT',
      paymentMethod: 'ONLINE',
      paymentStatus: 'PAYMENT_PENDING',
      razorpayOrderId: rzpOrderId,
      deliveryOtp: '7788',
      payloadFingerprint: 'fp_secret_pay',
      idempotencyKey: 'idem_secret_pay',
      financials: {
        foodTotal: 220,
        deliveryFee: 30,
        platformFee: 8,
        customerTotalPaid: 258,
        ownerCommission: 39.6,
        deliveryMargin: 12,
        ownerNetProfit: 51.6
      },
      items: [{ id: 'dish_a1', name: 'Paneer Bowl', price: 220, quantity: 1 }]
    },
    {
      orderId: otherRestOrderId,
      customerId: 'usr_s2_cust_b',
      customerPhone: custBPhone,
      customerName: 'Cust B',
      restaurantId: restBId,
      orderStatus: 'PLACED',
      paymentMethod: 'COD',
      paymentStatus: 'PENDING',
      deliveryOtp: '9911',
      financials: { customerTotalPaid: 218, ownerCommission: 39.6, deliveryMargin: 10, ownerNetProfit: 49.6 },
      items: [{ id: 'dish_b1', name: 'Hakka Noodles', price: 180, quantity: 1 }]
    }
  ];

  db.shifts = [
    {
      id: 'shift_morning',
      name: 'Morning Peak',
      time: '09:00 AM - 01:00 PM',
      maxSlots: 5,
      bookedRiders: [riderAPermId, '9833330001']
    },
    {
      id: 'shift_evening',
      name: 'Evening Peak',
      time: '06:00 PM - 10:00 PM',
      maxSlots: 5,
      bookedRiders: [riderBPermId]
    }
  ];

  db.promocodes = [
    {
      id: 'promo_s2_1',
      code: 'S2SAVE50',
      discount: 50,
      minOrder: 150,
      active: true,
      usedBy: [custAPhone]
    }
  ];

  db.settings = {
    ...(db.settings || {}),
    businessName: 'INDFood',
    businessUpiId: 'secretmerchant@upi',
    riderPerKmRate: 12,
    riderIncentiveBonus: 15,
    riderIncentiveActive: true,
    riderMinBasePay: 20,
    defaultRestaurantCommission: 15,
    defaultPlatformFee: 8,
    customerBaseDeliveryFee: 30,
    customerPerKmDeliveryFee: 12.5
  };

  writeDb(db);

  const custAToken = signToken({ id: 'usr_s2_cust_a', phone: custAPhone, email: 's2custa@indfood.app', role: 'customer', name: 'Cust A' });
  const custBToken = signToken({ id: 'usr_s2_cust_b', phone: custBPhone, email: 's2custb@indfood.app', role: 'customer', name: 'Cust B' });
  const restAToken = signToken({ id: 'usr_s2_rest_a', phone: '9822220001', email: 'resta@indfood.app', role: 'restaurant', restaurantId: restAId });
  const restBToken = signToken({ id: 'usr_s2_rest_b', phone: '9822220002', email: 'restb@indfood.app', role: 'restaurant', restaurantId: restBId });
  const riderAToken = signToken({ id: 'usr_s2_rider_a', phone: '9833330001', email: 'ridera@indfood.app', role: 'rider', permanentRiderId: riderAPermId });
  const riderBToken = signToken({ id: 'usr_s2_rider_b', phone: '9833330002', email: 'riderb@indfood.app', role: 'rider', permanentRiderId: riderBPermId });
  const adminToken = signToken({ id: 'usr_s2_admin', phone: '9999990001', email: 'admin@indfood.app', role: 'admin', name: 'Admin' });

  const app = express();
  app.use(express.json());
  app.use('/api', apiRoutes);
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  try {
    // 1. Restaurant Order Feed IDOR
    const restFeedNoAuth = await httpRequest(port, 'GET', `/api/orders?restaurantId=${restAId}`);
    testAssert(restFeedNoAuth.status === 401, '1. Unauthenticated GET /api/orders?restaurantId=... rejected with 401');

    const restFeedCust = await httpRequest(port, 'GET', `/api/orders?restaurantId=${restAId}`, { Authorization: `Bearer ${custAToken}` });
    testAssert(restFeedCust.status === 403, '2. Customer calling GET /api/orders?restaurantId=... rejected with 403');

    const restFeedCross = await httpRequest(port, 'GET', `/api/orders?restaurantId=${restAId}`, { Authorization: `Bearer ${restBToken}` });
    testAssert(restFeedCross.status === 403, '3. Cross-restaurant GET /api/orders?restaurantId=... rejected with 403');

    const restFeedOwn = await httpRequest(port, 'GET', `/api/orders?restaurantId=${restAId}`, { Authorization: `Bearer ${restAToken}` });
    const ownRestOrders = (restFeedOwn.json && restFeedOwn.json.orders) || [];
    const restFirstOrder = ownRestOrders.find(o => o.orderId === codOrderId);
    testAssert(
      restFeedOwn.status === 200 &&
      ownRestOrders.every(o => o.restaurantId === restAId) &&
      restFirstOrder &&
      restFirstOrder.deliveryOtp === undefined &&
      restFirstOrder.payloadFingerprint === undefined &&
      restFirstOrder.financials &&
      restFirstOrder.financials.ownerCommission === undefined &&
      restFirstOrder.financials.ownerNetProfit === undefined,
      '4. Owning restaurant GET /api/orders?restaurantId=... returns only own orders with secrets & admin margins stripped'
    );

    const restFeedAdmin = await httpRequest(port, 'GET', `/api/orders?restaurantId=${restAId}`, { Authorization: `Bearer ${adminToken}` });
    testAssert(restFeedAdmin.status === 200 && Array.isArray(restFeedAdmin.json.orders), '5. Admin GET /api/orders?restaurantId=... succeeds (200)');

    // 2. COD QR & Unpaid Order Authorization
    razorpay.paymentLink.create = async () => ({ id: 'plink_s2_mock', short_url: 'https://rzp.io/i/mock_s2' });
    razorpay.paymentLink.fetch = async () => ({ id: 'plink_s2_mock', status: 'created', amount_paid: 0, amount: 25800 });

    const genQrNoAuth = await httpRequest(port, 'POST', '/api/orders/generate-cod-qr', {}, { orderId: codOrderId });
    testAssert(genQrNoAuth.status === 401, '6. Unauthenticated POST /api/orders/generate-cod-qr rejected with 401');

    const genQrCust = await httpRequest(port, 'POST', '/api/orders/generate-cod-qr', { Authorization: `Bearer ${custAToken}` }, { orderId: codOrderId });
    testAssert(genQrCust.status === 403, '7. Customer calling POST /api/orders/generate-cod-qr rejected with 403');

    const genQrWrongRider = await httpRequest(port, 'POST', '/api/orders/generate-cod-qr', { Authorization: `Bearer ${riderBToken}` }, { orderId: codOrderId });
    testAssert(genQrWrongRider.status === 403, '8. Unassigned rider calling POST /api/orders/generate-cod-qr rejected with 403');

    const genQrAssignedRider = await httpRequest(port, 'POST', '/api/orders/generate-cod-qr', { Authorization: `Bearer ${riderAToken}` }, { orderId: codOrderId });
    testAssert(genQrAssignedRider.status === 200 && genQrAssignedRider.json.paymentLinkId === 'plink_s2_mock', '9. Assigned rider POST /api/orders/generate-cod-qr succeeds (200)');

    const checkQrNoAuth = await httpRequest(port, 'POST', '/api/orders/check-cod-qr', {}, { orderId: codOrderId });
    testAssert(checkQrNoAuth.status === 401, '10. Unauthenticated POST /api/orders/check-cod-qr rejected with 401');

    const checkQrOtherCust = await httpRequest(port, 'POST', '/api/orders/check-cod-qr', { Authorization: `Bearer ${custBToken}` }, { orderId: codOrderId });
    testAssert(checkQrOtherCust.status === 403, '11. Non-owner customer POST /api/orders/check-cod-qr rejected with 403');

    const checkQrWrongRider = await httpRequest(port, 'POST', '/api/orders/check-cod-qr', { Authorization: `Bearer ${riderBToken}` }, { orderId: codOrderId });
    testAssert(checkQrWrongRider.status === 403, '12. Unassigned rider POST /api/orders/check-cod-qr rejected with 403');

    const checkQrOwnerCust = await httpRequest(port, 'POST', '/api/orders/check-cod-qr', { Authorization: `Bearer ${custAToken}` }, { orderId: codOrderId });
    const checkQrAssignedRider = await httpRequest(port, 'POST', '/api/orders/check-cod-qr', { Authorization: `Bearer ${riderAToken}` }, { orderId: codOrderId });
    testAssert(checkQrOwnerCust.status === 200 && checkQrAssignedRider.status === 200, '13. Owning customer and assigned rider POST /api/orders/check-cod-qr succeed (200)');

    const cancelNoAuth = await httpRequest(port, 'POST', '/api/orders/cancel-unpaid', {}, { orderId: unpaidOrderId });
    const cancelWrongCust = await httpRequest(port, 'POST', '/api/orders/cancel-unpaid', { Authorization: `Bearer ${custBToken}` }, { orderId: unpaidOrderId });
    const cancelRider = await httpRequest(port, 'POST', '/api/orders/cancel-unpaid', { Authorization: `Bearer ${riderAToken}` }, { orderId: unpaidOrderId });
    const stillExistsAfterBlocked = readDb().orders.some(o => o.orderId === unpaidOrderId);
    testAssert(
      cancelNoAuth.status === 401 && cancelWrongCust.status === 403 && cancelRider.status === 403 && stillExistsAfterBlocked,
      '14. Unauthorized/cross-user POST /api/orders/cancel-unpaid rejected (401/403) and order preserved in DB'
    );

    const cancelOwnCust = await httpRequest(port, 'POST', '/api/orders/cancel-unpaid', { Authorization: `Bearer ${custAToken}` }, { orderId: unpaidOrderId });
    const removedAfterOwner = !readDb().orders.some(o => o.orderId === unpaidOrderId);
    testAssert(cancelOwnCust.status === 200 && removedAfterOwner, '15. Owning customer POST /api/orders/cancel-unpaid succeeds (200) and removes unpaid order');

    // 3. Restaurant Public PII Sanitization
    const piiFields = ['phone', 'ownerEmail', 'ownerName', 'fssaiNumber', 'fssaiDoc', 'userId', 'ownerId', 'commissionPercent', 'approvedBy', 'rejectedBy'];
    const pubRests = await httpRequest(port, 'GET', '/api/restaurants');
    const pubRestA = (pubRests.json.restaurants || []).find(r => r.id === restAId);
    const pubSingleB = await httpRequest(port, 'GET', `/api/restaurants/${restBId}`, { Authorization: `Bearer ${custAToken}` });
    const singleB = pubSingleB.json && pubSingleB.json.restaurant;
    const noPiiInPublicList = pubRestA && piiFields.every(f => pubRestA[f] === undefined) && pubRestA.name === 'Alpha Kitchen' && Array.isArray(pubRestA.menu);
    const noPiiInPublicSingle = singleB && piiFields.every(f => singleB[f] === undefined) && singleB.name === 'Beta Bistro';
    testAssert(
      pubRests.status === 200 && pubSingleB.status === 200 && noPiiInPublicList && noPiiInPublicSingle,
      '16. Public/customer GET /api/restaurants and /api/restaurants/:id strip owner PII, FSSAI & commission while keeping menu/display info'
    );

    const restAListRes = await httpRequest(port, 'GET', '/api/restaurants', { Authorization: `Bearer ${restAToken}` });
    const restASelfView = (restAListRes.json.restaurants || []).find(r => r.id === restAId);
    const restBOtherView = (restAListRes.json.restaurants || []).find(r => r.id === restBId);
    testAssert(
      restAListRes.status === 200 &&
      restASelfView && restASelfView.commissionPercent === 18 && restASelfView.ownerEmail === 'resta@indfood.app' &&
      restBOtherView && piiFields.every(f => restBOtherView[f] === undefined),
      '17. Restaurant owner sees own commission/contact while sibling restaurants remain PII-sanitized'
    );

    // 4. Shift Roster PII
    const shiftsNoAuth = await httpRequest(port, 'GET', `/api/shifts?riderId=${riderAPermId}`);
    const shiftsNoAuthArr = (shiftsNoAuth.json && shiftsNoAuth.json.shifts) || [];
    const shiftsRiderB = await httpRequest(port, 'GET', `/api/shifts?riderId=${riderAPermId}`, { Authorization: `Bearer ${riderBToken}` });
    const shiftsRiderBArr = (shiftsRiderB.json && shiftsRiderB.json.shifts) || [];
    const morningForB = shiftsRiderBArr.find(s => s.id === 'shift_morning');
    const eveningForB = shiftsRiderBArr.find(s => s.id === 'shift_evening');
    const shiftsAdmin = await httpRequest(port, 'GET', '/api/shifts', { Authorization: `Bearer ${adminToken}` });
    const morningAdmin = ((shiftsAdmin.json && shiftsAdmin.json.shifts) || []).find(s => s.id === 'shift_morning');
    testAssert(
      shiftsNoAuth.status === 200 &&
      shiftsNoAuthArr.every(s => s.bookedRiders === undefined && s.isBooked === false && typeof s.availableSlots === 'number') &&
      shiftsRiderB.status === 200 &&
      shiftsRiderBArr.every(s => s.bookedRiders === undefined) &&
      morningForB && morningForB.isBooked === false &&
      eveningForB && eveningForB.isBooked === true &&
      morningAdmin && Array.isArray(morningAdmin.bookedRiders) && morningAdmin.bookedRiders.includes(riderAPermId),
      '18. GET /api/shifts strips bookedRiders for non-admins and ignores spoofed ?riderId query'
    );

    // 5. Settings & Promo Security
    const pubSettingsRes = await httpRequest(port, 'GET', '/api/settings', { Authorization: `Bearer ${riderAToken}` });
    const pubSettings = pubSettingsRes.json && pubSettingsRes.json.settings;
    const adminSettingsUnauth = await httpRequest(port, 'GET', '/api/admin/settings');
    const adminSettingsAuth = await httpRequest(port, 'GET', '/api/admin/settings', { Authorization: `Bearer ${adminToken}` });
    testAssert(
      pubSettingsRes.status === 200 &&
      pubSettings &&
      pubSettings.riderPerKmRate === 12 &&
      pubSettings.customerBaseDeliveryFee === 30 &&
      pubSettings.businessUpiId === undefined &&
      pubSettings.defaultRestaurantCommission === undefined &&
      adminSettingsUnauth.status === 401 &&
      adminSettingsAuth.status === 200 &&
      adminSettingsAuth.json.settings.businessUpiId === 'secretmerchant@upi',
      '19. GET /api/settings exposes only customer/rider-safe fields while /api/admin/settings remains admin-gated'
    );

    const activePromosRes = await httpRequest(port, 'GET', '/api/promocodes/active');
    const activePromo = ((activePromosRes.json && activePromosRes.json.promocodes) || []).find(p => p.code === 'S2SAVE50');
    testAssert(
      activePromosRes.status === 200 && activePromo && activePromo.usedBy === undefined,
      '20. GET /api/promocodes/active strips usedBy customer identifier list'
    );

    const promoUnauthProbe = await httpRequest(port, 'POST', '/api/promocodes/apply', {}, {
      code: 'S2SAVE50',
      customerPhone: custAPhone,
      cartTotal: 500
    });
    const promoCrossCustProbe = await httpRequest(port, 'POST', '/api/promocodes/apply', { Authorization: `Bearer ${custBToken}` }, {
      code: 'S2SAVE50',
      customerPhone: custAPhone,
      cartTotal: 500
    });
    const promoSelfAlreadyUsed = await httpRequest(port, 'POST', '/api/promocodes/apply', { Authorization: `Bearer ${custAToken}` }, {
      code: 'S2SAVE50',
      cartTotal: 500
    });
    const promoValidNewCust = await httpRequest(port, 'POST', '/api/promocodes/apply', { Authorization: `Bearer ${custBToken}` }, {
      code: 'S2SAVE50',
      cartTotal: 500
    });
    testAssert(
      promoUnauthProbe.status === 200 && !String(promoUnauthProbe.json.message || '').includes('pehle hi 1 baar') &&
      promoCrossCustProbe.status === 403 &&
      promoSelfAlreadyUsed.status === 400 && String(promoSelfAlreadyUsed.json.message || '').includes('pehle hi 1 baar') &&
      promoValidNewCust.status === 200 && promoValidNewCust.json.discount === 50,
      '21. POST /api/promocodes/apply blocks cross-customer probing and binds single-use check strictly to authenticated customer'
    );

    // 6. Secondary Boundary Checks: verifyPayment caller-binding & getOrderDetails PII projection
    const keySecret = process.env.RAZORPAY_KEY_SECRET;
    const mockPayId = 'pay_s2_valid_1';
    const validSig = crypto.createHmac('sha256', keySecret).update(`${rzpOrderId}|${mockPayId}`).digest('hex');
    razorpay.payments.fetch = async () => ({
      id: mockPayId,
      order_id: rzpOrderId,
      amount: 25800,
      currency: 'INR',
      status: 'captured'
    });

    const verifyNoAuth = await httpRequest(port, 'POST', '/api/payment/verify', {}, {
      orderId: onlinePayOrderId,
      razorpay_order_id: rzpOrderId,
      razorpay_payment_id: mockPayId,
      razorpay_signature: validSig
    });
    const verifyCrossCust = await httpRequest(port, 'POST', '/api/payment/verify', { Authorization: `Bearer ${custBToken}` }, {
      orderId: onlinePayOrderId,
      razorpay_order_id: rzpOrderId,
      razorpay_payment_id: mockPayId,
      razorpay_signature: validSig
    });
    const verifyOwnerCust = await httpRequest(port, 'POST', '/api/payment/verify', { Authorization: `Bearer ${custAToken}` }, {
      orderId: onlinePayOrderId,
      razorpay_order_id: rzpOrderId,
      razorpay_payment_id: mockPayId,
      razorpay_signature: validSig
    });
    const vOrder = verifyOwnerCust.json && verifyOwnerCust.json.order;
    testAssert(
      verifyNoAuth.status === 401 &&
      verifyCrossCust.status === 403 &&
      verifyOwnerCust.status === 200 &&
      vOrder && vOrder.paymentStatus === 'PAID' &&
      vOrder.deliveryOtp === undefined &&
      vOrder.payloadFingerprint === undefined &&
      vOrder.idempotencyKey === undefined &&
      vOrder.financials && vOrder.financials.ownerCommission === undefined,
      '22. POST /api/payment/verify enforces caller ownership (401/403) and strips internal secrets/margins on success'
    );

    const custOrderDetails = await httpRequest(port, 'GET', `/api/orders/${codOrderId}`, { Authorization: `Bearer ${custAToken}` });
    const cOrd = custOrderDetails.json && custOrderDetails.json.order;
    const crossCustOrderDetails = await httpRequest(port, 'GET', `/api/orders/${codOrderId}`, { Authorization: `Bearer ${custBToken}` });
    testAssert(
      custOrderDetails.status === 200 &&
      cOrd && cOrd.deliveryOtp === '4321' &&
      cOrd.payloadFingerprint === undefined &&
      cOrd.idempotencyKey === undefined &&
      cOrd.razorpaySignature === undefined &&
      cOrd.riderOfferExpiries === undefined &&
      cOrd.financials && cOrd.financials.ownerCommission === undefined &&
      crossCustOrderDetails.status === 403,
      '23. GET /api/orders/:orderId blocks cross-customer (403) and strips internal secrets/admin margins from customer view'
    );
  } finally {
    razorpay.paymentLink.create = origPlinkCreate;
    razorpay.paymentLink.fetch = origPlinkFetch;
    razorpay.payments.fetch = origPayFetch;
    await new Promise(resolve => server.close(resolve));
  }

  console.log('\n================================================================');
  console.log(`STAGE 2 TEST SUMMARY: ${passed}/${passed + failed} TESTS PASSED`);
  console.log('================================================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runStage2Tests().catch(err => {
  console.error('Stage 2 test uncaught error:', err);
  process.exit(1);
});
