/**
 * INDFOOD CUSTOMER DELIVERY OTP VERIFICATION E2E TEST SUITE
 *
 * Tests end-to-end backend security, payment lifecycles (COD + Razorpay),
 * customer OTP visibility/isolation, and Rider/Customer frontend syntax & UI guards.
 */

require('./testDbIsolation');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');
const vm = require('vm');
const express = require('express');
const jwt = require('jsonwebtoken');

require('dotenv').config({ path: path.join(__dirname, '../.env') });

const apiRoutes = require('../src/routes/api');
const { readDb, writeDb } = require('../src/models/db');
const { getJwtSecret } = require('../src/config/jwt');

let total = 0;
let passed = 0;
let failed = 0;

function check(cond, name, evidence = '') {
  total++;
  if (cond) {
    passed++;
    console.log(`[PASS] ${total}. ${name}`);
    if (evidence) console.log(`       Evidence: ${evidence}`);
  } else {
    failed++;
    console.error(`[FAIL] ${total}. ${name}`);
    if (evidence) console.error(`       Evidence: ${evidence}`);
  }
}

function httpJson(port, method, urlPath, body = null, headers = {}) {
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
      path: '/api' + urlPath,
      method,
      headers: reqHeaders
    }, (res) => {
      let raw = '';
      res.on('data', (c) => { raw += c; });
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, body: JSON.parse(raw) });
        } catch (_) {
          resolve({ status: res.statusCode, body: raw });
        }
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function runSuite() {
  console.log('================================================================');
  console.log('  INDFOOD DELIVERY OTP VERIFICATION E2E TEST SUITE');
  console.log('================================================================\n');

  const app = express();
  app.use(express.json());
  app.use('/api', apiRoutes);
  const server = app.listen(0);
  const port = server.address().port;

  const dbBackup = readDb();
  const createdOrderIds = [];
  const testRestId = 'rest_otp_e2e_1';
  const testRiderA = {
    userId: 'usr_rider_otp_e2e_a',
    phone: '9800011122',
    email: 'rider_otp_a@indfood.app',
    name: 'OTP Rider Alpha',
    permanentRiderId: 'otpalp101010',
    kycStatus: 'APPROVED',
    isOnline: true,
    walletBalance: 500,
    completedTrips: 0
  };
  const testRiderB = {
    userId: 'usr_rider_otp_e2e_b',
    phone: '9800033344',
    email: 'rider_otp_b@indfood.app',
    name: 'OTP Rider Beta',
    permanentRiderId: 'otpbet202020',
    kycStatus: 'APPROVED',
    isOnline: true,
    walletBalance: 100,
    completedTrips: 0
  };

  try {
    const db = readDb();
    db.restaurants = db.restaurants || [];
    db.riders = db.riders || [];
    db.orders = db.orders || [];

    db.restaurants = db.restaurants.filter(r => r.id !== testRestId);
    db.restaurants.push({
      id: testRestId,
      name: 'OTP Test Kitchen',
      phone: '9800055566',
      ownerEmail: 'otpkitchen@indfood.app',
      userId: 'usr_rest_otp_e2e',
      address: 'MG Road, Indore',
      latitude: 22.7196,
      longitude: 75.8577,
      verificationStatus: 'APPROVED',
      isApproved: true,
      menu: [{ id: 'dish_otp_1', name: 'Special Thali', price: 250 }]
    });

    db.riders = db.riders.filter(r => r.userId !== testRiderA.userId && r.userId !== testRiderB.userId);
    db.riders.push({ ...testRiderA }, { ...testRiderB });
    writeDb(db);

    const tokenRest = jwt.sign({ id: 'usr_rest_otp_e2e', phone: '9800055566', restaurantId: testRestId, role: 'restaurant', name: 'OTP Test Kitchen' }, getJwtSecret(), { expiresIn: '1h' });
    const tokenRiderA = jwt.sign({ id: testRiderA.userId, phone: testRiderA.phone, permanentRiderId: testRiderA.permanentRiderId, role: 'rider', name: testRiderA.name }, getJwtSecret(), { expiresIn: '1h' });
    const tokenRiderB = jwt.sign({ id: testRiderB.userId, phone: testRiderB.phone, permanentRiderId: testRiderB.permanentRiderId, role: 'rider', name: testRiderB.name }, getJwtSecret(), { expiresIn: '1h' });

    // =========================================================================
    // 1. COD ORDER FULL E2E FLOW + NEGATIVE SECURITY CHECKS
    // =========================================================================
    console.log('--- 1. COD Order Full Flow & Security Boundaries ---');

    const tokenCust = jwt.sign({ id: 'cust_otp_e2e_1', phone: '9800077788', role: 'customer', name: 'Devraj Customer' }, getJwtSecret(), { expiresIn: '1h' });
    const tokenCust2 = jwt.sign({ id: 'cust_otp_e2e_2', phone: '9800099900', role: 'customer', name: 'Online Customer' }, getJwtSecret(), { expiresIn: '1h' });

    const createCodRes = await httpJson(port, 'POST', '/orders', {
      customerId: 'cust_otp_e2e_1',
      customerName: 'Devraj Customer',
      customerPhone: '9800077788',
      restaurantId: testRestId,
      items: [{ id: 'dish_otp_1', name: 'Special Thali', price: 250, quantity: 1 }],
      deliveryAddress: 'Flat 203, Silver Palace, Indore',
      customerLat: 22.7250,
      customerLng: 75.8650,
      paymentMethod: 'COD'
    }, { Authorization: `Bearer ${tokenCust}` });
    check(
      createCodRes.status === 200 && createCodRes.body.success && /^\d{4}$/.test(createCodRes.body.order?.deliveryOtp) && !createCodRes.body.customerToken,
      'COD order creation generates 4-digit deliveryOtp without minting customerToken',
      `OrderId: ${createCodRes.body.order?.orderId}, OTP length: ${createCodRes.body.order?.deliveryOtp?.length}, customerToken minted: ${Boolean(createCodRes.body.customerToken)}`
    );

    const codOrderId = createCodRes.body.order.orderId;
    const codOtp = createCodRes.body.order.deliveryOtp;
    createdOrderIds.push(codOrderId);

    // Customer fetches order -> receives exact deliveryOtp
    const custViewRes = await httpJson(port, 'GET', `/orders/${codOrderId}`, null, {
      Authorization: `Bearer ${tokenCust}`
    });
    check(
      custViewRes.status === 200 && custViewRes.body.order?.deliveryOtp === codOtp,
      'Authenticated customer sees their valid 4-digit deliveryOtp',
      `Customer OTP: ${custViewRes.body.order?.deliveryOtp}`
    );

    // Restaurant accepts & readies; Rider accepts & picks up
    await httpJson(port, 'POST', '/orders/status', { orderId: codOrderId, status: 'READY_FOR_PICKUP' }, { Authorization: `Bearer ${tokenRest}` });
    const riderListRes = await httpJson(port, 'GET', `/orders?availableForRider=true&riderUserId=${testRiderA.permanentRiderId}&riderPhone=${testRiderA.phone}`, null, {
      Authorization: `Bearer ${tokenRiderA}`
    });
    const availableSample = (riderListRes.body.availableOrders || []).find(o => o.orderId === codOrderId);
    check(
      Boolean(availableSample) && availableSample.deliveryOtp === undefined,
      'Rider order feed never exposes customer deliveryOtp',
      `Found order in feed: ${Boolean(availableSample)}, deliveryOtp exposed: ${availableSample?.deliveryOtp !== undefined}`
    );

    const accRes = await httpJson(port, 'POST', '/orders/accept-rider', { orderId: codOrderId }, { Authorization: `Bearer ${tokenRiderA}` });
    check(
      accRes.status === 200 && accRes.body.order?.deliveryOtp === undefined,
      'Rider accept response strips deliveryOtp',
      `Status: ${accRes.status}`
    );

    await httpJson(port, 'POST', '/orders/arrive-restaurant', { orderId: codOrderId }, { Authorization: `Bearer ${tokenRiderA}` });
    await httpJson(port, 'POST', '/orders/handover', { orderId: codOrderId }, { Authorization: `Bearer ${tokenRest}` });
    await httpJson(port, 'POST', '/orders/pickup', { orderId: codOrderId }, { Authorization: `Bearer ${tokenRiderA}` });

    // Rider fetches active order -> deliveryOtp must still be stripped
    const riderViewRes = await httpJson(port, 'GET', `/orders/${codOrderId}`, null, { Authorization: `Bearer ${tokenRiderA}` });
    check(
      riderViewRes.status === 200 && riderViewRes.body.order?.deliveryOtp === undefined,
      'Assigned rider GET /orders/:orderId strips deliveryOtp',
      `deliveryOtp exposed: ${riderViewRes.body.order?.deliveryOtp !== undefined}`
    );

    // Empty OTP
    const emptyOtpRes = await httpJson(port, 'POST', '/orders/verify-otp', { orderId: codOrderId, otp: '', paymentType: 'CASH' }, { Authorization: `Bearer ${tokenRiderA}` });
    check(emptyOtpRes.status === 400 && !emptyOtpRes.body.success, 'Empty OTP rejected with 400', emptyOtpRes.body.message);

    // Incomplete OTP
    const shortOtpRes = await httpJson(port, 'POST', '/orders/verify-otp', { orderId: codOrderId, otp: '12', paymentType: 'CASH' }, { Authorization: `Bearer ${tokenRiderA}` });
    check(shortOtpRes.status === 400 && !shortOtpRes.body.success, 'Incomplete OTP ("12") rejected with 400', shortOtpRes.body.message);

    // Unauthenticated rider
    const unauthRes = await httpJson(port, 'POST', '/orders/verify-otp', { orderId: codOrderId, otp: codOtp, paymentType: 'CASH' });
    check(unauthRes.status === 401, 'Unauthenticated verify-otp rejected with 401', unauthRes.body.message);

    // Unauthorized rider B
    const wrongRiderRes = await httpJson(port, 'POST', '/orders/verify-otp', { orderId: codOrderId, otp: codOtp, paymentType: 'CASH' }, { Authorization: `Bearer ${tokenRiderB}` });
    check(wrongRiderRes.status === 403, 'Unassigned Rider B rejected with 403', wrongRiderRes.body.message);

    // Customer trying to self-verify OTP
    const custAttemptRes = await httpJson(port, 'POST', '/orders/verify-otp', { orderId: codOrderId, otp: codOtp, paymentType: 'CASH' }, { Authorization: `Bearer ${tokenCust}` });
    check(custAttemptRes.status === 403, 'Customer role attempting verify-otp rejected with 403', custAttemptRes.body.message);

    // Wrong OTP
    const wrongOtp = codOtp === '0000' ? '9999' : '0000';
    const wrongOtpRes = await httpJson(port, 'POST', '/orders/verify-otp', { orderId: codOrderId, otp: wrongOtp, paymentType: 'CASH' }, { Authorization: `Bearer ${tokenRiderA}` });
    check(
      wrongOtpRes.status === 400 && wrongOtpRes.body.attemptsRemaining === 4,
      'Wrong OTP rejected with 400 and decrements remaining attempts (4 left)',
      wrongOtpRes.body.message
    );

    // COD order attempting ONLINE_QR without QR payment confirmation must be rejected (even with valid OTP)
    const fakeQrRes = await httpJson(port, 'POST', '/orders/verify-otp', { orderId: codOrderId, otp: codOtp, paymentType: 'ONLINE_QR' }, { Authorization: `Bearer ${tokenRiderA}` });
    check(
      fakeQrRes.status === 400 && !fakeQrRes.body.success,
      'COD order cannot fake ONLINE_QR settlement without backend QR payment confirmation',
      fakeQrRes.body.message
    );

    // Valid COD cash completion with exact customer OTP
    const codCompleteRes = await httpJson(port, 'POST', '/orders/verify-otp', { orderId: codOrderId, otp: codOtp, paymentType: 'CASH' }, { Authorization: `Bearer ${tokenRiderA}` });
    const dbAfterCod = readDb();
    const codOrderAfter = dbAfterCod.orders.find(o => o.orderId === codOrderId);
    const riderAfterCod = dbAfterCod.riders.find(r => r.userId === testRiderA.userId);
    const totalPaidCod = codOrderAfter.financials.customerTotalPaid;
    const payoutCod = codOrderAfter.financials.riderPayout;
    const expectedWalletAfterCod = Math.round((500 - totalPaidCod + payoutCod) * 100) / 100;
    check(
      codCompleteRes.status === 200 &&
      codCompleteRes.body.success === true &&
      codOrderAfter.orderStatus === 'DELIVERED' &&
      codOrderAfter.paymentStatus === 'PAID_CASH' &&
      codOrderAfter.otpVerified === true &&
      codCompleteRes.body.order?.deliveryOtp === undefined &&
      riderAfterCod.walletBalance === expectedWalletAfterCod,
      'COD order completes cleanly with valid OTP -> DELIVERED, PAID_CASH, wallet updated, OTP stripped',
      `Status: ${codOrderAfter.orderStatus}, PayStatus: ${codOrderAfter.paymentStatus}, Wallet: ₹${riderAfterCod.walletBalance}`
    );

    // Replay on already DELIVERED order
    const replayRes = await httpJson(port, 'POST', '/orders/verify-otp', { orderId: codOrderId, otp: codOtp, paymentType: 'CASH' }, { Authorization: `Bearer ${tokenRiderA}` });
    check(replayRes.status === 409, 'Already DELIVERED order rejects replay OTP verification with 409', replayRes.body.message);

    // =========================================================================
    // 2. RAZORPAY ONLINE ORDER + COD QR PAYMENT FLOW + BRUTE-FORCE LOCKOUT
    // =========================================================================
    console.log('\n--- 2. Razorpay Order, COD QR Flow & Brute-Force Lockout ---');

    const createOnlineRes = await httpJson(port, 'POST', '/orders', {
      customerId: 'cust_otp_e2e_2',
      customerName: 'Online Customer',
      customerPhone: '9800099900',
      restaurantId: testRestId,
      items: [{ id: 'dish_otp_1', name: 'Special Thali', price: 250, quantity: 1 }],
      deliveryAddress: 'Vijay Nagar, Indore',
      paymentMethod: 'ONLINE'
    }, { Authorization: `Bearer ${tokenCust2}` });
    const onlineOrderId = createOnlineRes.body.order.orderId;
    const onlineOtp = createOnlineRes.body.order.deliveryOtp;
    createdOrderIds.push(onlineOrderId);

    // Unpaid PENDING_PAYMENT online order cannot complete delivery
    const unpaidOnlineRes = await httpJson(port, 'POST', '/orders/verify-otp', { orderId: onlineOrderId, otp: onlineOtp, paymentType: 'PREPAID' }, { Authorization: `Bearer ${tokenRiderA}` });
    check(unpaidOnlineRes.status === 400, 'PENDING_PAYMENT online order cannot complete delivery via OTP', unpaidOnlineRes.body.message);

    // Simulate verified Razorpay payment state (PAID + PLACED) -> rider delivers
    {
      const d = readDb();
      const o = d.orders.find(x => x.orderId === onlineOrderId);
      o.paymentStatus = 'PAID';
      o.orderStatus = 'ON_THE_WAY';
      o.assignedRider = {
        userId: testRiderA.userId,
        permanentRiderId: testRiderA.permanentRiderId,
        phone: testRiderA.phone,
        name: testRiderA.name
      };
      o.financials.riderPayout = 60;
      writeDb(d);
    }

    const walletBeforeOnline = readDb().riders.find(r => r.userId === testRiderA.userId).walletBalance;
    const onlineCompleteRes = await httpJson(port, 'POST', '/orders/verify-otp', { orderId: onlineOrderId, otp: onlineOtp, paymentType: 'PREPAID' }, { Authorization: `Bearer ${tokenRiderA}` });
    const walletAfterOnline = readDb().riders.find(r => r.userId === testRiderA.userId).walletBalance;
    check(
      onlineCompleteRes.status === 200 &&
      onlineCompleteRes.body.order?.orderStatus === 'DELIVERED' &&
      onlineCompleteRes.body.order?.paymentStatus === 'PAID_ONLINE_QR' &&
      walletAfterOnline === Math.round((walletBeforeOnline + 60) * 100) / 100,
      'Razorpay prepaid order completes with OTP -> DELIVERED & credits full payout (+₹60)',
      `Wallet: ₹${walletBeforeOnline} -> ₹${walletAfterOnline}`
    );

    // Cross-order OTP reuse check + 5-attempt brute-force lockout
    const lockOrderId = 'ORD-OTP-LOCK-' + Date.now();
    createdOrderIds.push(lockOrderId);
    {
      const d = readDb();
      d.orders.push({
        orderId: lockOrderId,
        customerId: 'cust_lock_1',
        customerPhone: '9800012345',
        restaurantId: testRestId,
        restaurantName: 'OTP Test Kitchen',
        paymentMethod: 'COD',
        paymentStatus: 'PAID_ONLINE_COD', // COD order paid via Razorpay QR!
        orderStatus: 'ON_THE_WAY',
        deliveryOtp: '5824',
        assignedRider: {
          userId: testRiderA.userId,
          permanentRiderId: testRiderA.permanentRiderId,
          phone: testRiderA.phone,
          name: testRiderA.name
        },
        financials: { customerTotalPaid: 300, riderPayout: 55 },
        createdAt: new Date().toISOString()
      });
      writeDb(d);
    }

    // Try reusing previous order's OTP on lockOrderId (assuming not equal to 5824)
    const crossOrderOtp = onlineOtp === '5824' ? '1111' : onlineOtp;
    let fifthAttemptRes = null;
    for (let attempt = 1; attempt <= 5; attempt++) {
      const r = await httpJson(port, 'POST', '/orders/verify-otp', { orderId: lockOrderId, otp: crossOrderOtp, paymentType: 'ONLINE_QR' }, { Authorization: `Bearer ${tokenRiderA}` });
      assert.strictEqual(r.status, 400);
      if (attempt === 5) fifthAttemptRes = r;
    }

    const fifthDeltaMs = Number(fifthAttemptRes.body.otpLockUntil) - Number(fifthAttemptRes.body.serverTime);
    check(
      fifthAttemptRes.body.isLocked === true &&
      fifthAttemptRes.body.lockoutDurationSeconds === 60 &&
      fifthAttemptRes.body.retryAfterSeconds === 60 &&
      fifthAttemptRes.body.attemptsRemaining === 0 &&
      fifthDeltaMs >= 59000 && fifthDeltaMs <= 61000 &&
      fifthAttemptRes.body.message.includes('60 seconds') &&
      !fifthAttemptRes.body.message.includes('15 minutes'),
      '5th wrong OTP attempt triggers exact 60-second lockout (not 15 minutes) with sync metadata',
      `Delta: ${fifthDeltaMs}ms, retryAfter: ${fifthAttemptRes.body.retryAfterSeconds}s, msg: ${fifthAttemptRes.body.message}`
    );

    const lockedRes = await httpJson(port, 'POST', '/orders/verify-otp', { orderId: lockOrderId, otp: '5824', paymentType: 'ONLINE_QR' }, { Authorization: `Bearer ${tokenRiderA}` });
    check(
      lockedRes.status === 429 &&
      lockedRes.body.isLocked === true &&
      lockedRes.body.lockoutDurationSeconds === 60 &&
      lockedRes.body.retryAfterSeconds > 0 &&
      lockedRes.body.retryAfterSeconds <= 60 &&
      typeof lockedRes.body.otpLockUntil === 'number' &&
      typeof lockedRes.body.serverTime === 'number',
      'Attempts during 60-second lockout are rejected with 429 (even with valid OTP) and return expiry metadata',
      `Status: ${lockedRes.status}, retryAfter: ${lockedRes.body.retryAfterSeconds}s`
    );

    // Rider fetching order & active trips receives lockout state for refresh/reopen persistence without exposing deliveryOtp
    const lockedOrderGetRes = await httpJson(port, 'GET', `/orders/${lockOrderId}`, null, { Authorization: `Bearer ${tokenRiderA}` });
    const lockedFeedRes = await httpJson(port, 'GET', `/orders?availableForRider=true&riderUserId=${testRiderA.permanentRiderId}&riderPhone=${testRiderA.phone}`, null, { Authorization: `Bearer ${tokenRiderA}` });
    const activeFromFeed = lockedFeedRes.body.activeOrderForRider;
    check(
      lockedOrderGetRes.status === 200 &&
      lockedOrderGetRes.body.order?.isOtpLocked === true &&
      lockedOrderGetRes.body.order?.otpLockRemainingSec > 0 &&
      lockedOrderGetRes.body.order?.otpLockRemainingSec <= 60 &&
      typeof lockedOrderGetRes.body.order?.otpLockUntil === 'number' &&
      lockedOrderGetRes.body.order?.deliveryOtp === undefined &&
      activeFromFeed?.orderId === lockOrderId &&
      activeFromFeed?.isOtpLocked === true &&
      activeFromFeed?.otpLockRemainingSec > 0 &&
      activeFromFeed?.deliveryOtp === undefined,
      'Rider GET /orders/:id and active trip feed expose lockout expiry metadata for persistence while keeping deliveryOtp stripped',
      `GET remainingSec: ${lockedOrderGetRes.body.order?.otpLockRemainingSec}s, Feed remainingSec: ${activeFromFeed?.otpLockRemainingSec}s`
    );

    // Simulate 60 seconds passing (lock expiry) -> wrong attempt resets window cleanly & right OTP unlocks and completes delivery
    {
      const d = readDb();
      const o = d.orders.find(x => x.orderId === lockOrderId);
      o.otpLockUntil = Date.now() - 1000;
      writeDb(d);
    }
    const postExpiryWrongRes = await httpJson(port, 'POST', '/orders/verify-otp', { orderId: lockOrderId, otp: crossOrderOtp, paymentType: 'ONLINE_QR' }, { Authorization: `Bearer ${tokenRiderA}` });
    check(
      postExpiryWrongRes.status === 400 &&
      postExpiryWrongRes.body.isLocked === false &&
      postExpiryWrongRes.body.attemptsRemaining === 4,
      'After 60-second lockout expires, attempt window resets cleanly instead of staying permanently locked',
      `attemptsRemaining: ${postExpiryWrongRes.body.attemptsRemaining}`
    );

    const walletBeforeCodQr = readDb().riders.find(r => r.userId === testRiderA.userId).walletBalance;
    const codQrCompleteRes = await httpJson(port, 'POST', '/orders/verify-otp', { orderId: lockOrderId, otp: '5824', paymentType: 'ONLINE_QR' }, { Authorization: `Bearer ${tokenRiderA}` });
    const walletAfterCodQr = readDb().riders.find(r => r.userId === testRiderA.userId).walletBalance;
    const lockOrderAfter = readDb().orders.find(x => x.orderId === lockOrderId);
    check(
      codQrCompleteRes.status === 200 &&
      codQrCompleteRes.body.order?.paymentStatus === 'PAID_ONLINE_QR' &&
      lockOrderAfter.otpLockUntil === null &&
      lockOrderAfter.otpFailedAttempts === 0 &&
      walletAfterCodQr === Math.round((walletBeforeCodQr + 55) * 100) / 100,
      'After unlock, COD order paid via Razorpay QR completes with OTP, clears lockout fields, and credits +₹55 payout without cash deduction',
      `Wallet: ₹${walletBeforeCodQr} -> ₹${walletAfterCodQr}`
    );

    // =========================================================================
    // 3. FRONTEND SYNTAX, UI & SECURITY AUDIT (RIDER & CUSTOMER APPS)
    // =========================================================================
    console.log('\n--- 3. Frontend JavaScript Syntax & OTP Flow Verification ---');

    const riderHtmlPath = path.join(__dirname, '../../apps/indfood-rider/assets/index.html');
    const customerHtmlPath = path.join(__dirname, '../../apps/indfood-customer/assets/index.html');
    const riderHtml = fs.readFileSync(riderHtmlPath, 'utf8');
    const customerHtml = fs.readFileSync(customerHtmlPath, 'utf8');

    function validateHtmlScripts(html, label) {
      const scriptRegex = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
      let match;
      let count = 0;
      while ((match = scriptRegex.exec(html)) !== null) {
        const code = match[1].trim();
        if (!code) continue;
        count++;
        new vm.Script(code, { filename: `${label}-script-${count}.js` });
      }
      return count;
    }

    const riderScriptsCount = validateHtmlScripts(riderHtml, 'rider');
    const customerScriptsCount = validateHtmlScripts(customerHtml, 'customer');
    check(riderScriptsCount > 0 && customerScriptsCount > 0, 'Rider and Customer inline JavaScript parse cleanly without syntax errors', `Rider scripts: ${riderScriptsCount}, Customer scripts: ${customerScriptsCount}`);

    // Verify Rider UI elements & security invariants
    const deliveryOtpBoxes = riderHtml.match(/class="delivery-otp-box"/g) || [];
    check(
      riderHtml.includes('id="btn-verify-delivery-otp"') &&
      riderHtml.includes('VERIFY DELIVERY OTP') &&
      riderHtml.includes('VERIFY CUSTOMER DELIVERY OTP') &&
      deliveryOtpBoxes.length === 4,
      'Rider UI contains VERIFY DELIVERY OTP button, modal heading, and exactly 4 OTP digit boxes',
      `Boxes count: ${deliveryOtpBoxes.length}`
    );

    check(
      riderHtml.includes('id="delivery-otp-canvas"') &&
      riderHtml.includes('id="delivery-otp-error"') &&
      riderHtml.includes('id="delivery-otp-success-view"') &&
      riderHtml.includes('id="delivery-otp-lockout-panel"') &&
      riderHtml.includes('id="delivery-otp-countdown-sec"') &&
      riderHtml.includes('id="delivery-otp-ring-progress"') &&
      riderHtml.includes('id="delivery-otp-lockout-bar"') &&
      riderHtml.includes('id="delivery-otp-attempts-pill"') &&
      riderHtml.includes('#F36B45') &&
      riderHtml.includes('setupDeliveryOtpBoxes') &&
      riderHtml.includes('openDeliveryOtpModal') &&
      riderHtml.includes('submitDeliveryOtp') &&
      riderHtml.includes('saveDeliveryOtpLockFromServer') &&
      riderHtml.includes('syncOrderLockoutMetadata') &&
      riderHtml.includes('applyDeliveryOtpLockoutState') &&
      riderHtml.includes('unlockDeliveryOtpModalUi'),
      'Rider UI includes INDFood #F36B45 styling, 60s countdown ring/bar, error/success states, and backend lockout sync handlers'
    );

    // Behavioral VM verification of Rider frontend 60s lockout, persistence, sync, and auto-unlock
    const otpFlowStart = riderHtml.indexOf('// ================= CUSTOMER 4-DIGIT DELIVERY OTP VERIFICATION FLOW =================');
    const otpFlowEnd = riderHtml.indexOf('let currentPopupRiderOrder = null;', otpFlowStart);
    const otpFlowCode = otpFlowStart !== -1 && otpFlowEnd !== -1 ? riderHtml.slice(otpFlowStart, otpFlowEnd) : '';
    assert.ok(otpFlowCode.length > 500, 'Extracted Rider OTP JS flow cleanly');

    const storageMap = new Map();
    const makeEl = (id, cls = '') => ({
      id,
      value: '',
      disabled: false,
      innerText: '',
      innerHTML: '',
      style: {},
      dataset: {},
      classList: {
        _set: new Set(cls ? [cls] : []),
        add(...xs) { xs.forEach(x => this._set.add(x)); },
        remove(...xs) { xs.forEach(x => this._set.delete(x)); },
        contains(x) { return this._set.has(x); }
      },
      addEventListener() {},
      focus() {},
      select() {},
      scrollIntoView() {},
      querySelectorAll() { return []; }
    });
    const mockBoxes = [0, 1, 2, 3].map(i => makeEl(`box-${i}`, 'delivery-otp-box'));
    const mockElements = {
      'delivery-otp-modal': makeEl('delivery-otp-modal'),
      'delivery-otp-entry-view': makeEl('delivery-otp-entry-view'),
      'delivery-otp-success-view': makeEl('delivery-otp-success-view'),
      'delivery-otp-order-id': makeEl('delivery-otp-order-id'),
      'delivery-otp-customer-info': makeEl('delivery-otp-customer-info'),
      'delivery-otp-proof-chip': makeEl('delivery-otp-proof-chip'),
      'delivery-otp-payment-badge': makeEl('delivery-otp-payment-badge'),
      'btn-switch-cod-qr': makeEl('btn-switch-cod-qr'),
      'delivery-otp-attempts-pill': makeEl('delivery-otp-attempts-pill'),
      'delivery-otp-lockout-panel': makeEl('delivery-otp-lockout-panel'),
      'delivery-otp-countdown-sec': makeEl('delivery-otp-countdown-sec'),
      'delivery-otp-lockout-sub': makeEl('delivery-otp-lockout-sub'),
      'delivery-otp-ring-progress': makeEl('delivery-otp-ring-progress'),
      'delivery-otp-lockout-bar': makeEl('delivery-otp-lockout-bar'),
      'delivery-otp-error': makeEl('delivery-otp-error'),
      'btn-submit-delivery-otp': makeEl('btn-submit-delivery-otp'),
      'delivery-otp-boxes-container': {
        ...makeEl('delivery-otp-boxes-container'),
        querySelectorAll(sel) { return sel.includes('delivery-otp-box') ? mockBoxes : []; }
      },
      'delivery-otp-canvas': null
    };
    mockElements['delivery-otp-modal'].classList.add('open');

    let fakeNow = 1700000000000;
    const intervals = new Map();
    let nextTimerId = 1;
    const sandbox = {
      Date: { now: () => fakeNow },
      Math,
      Number,
      String,
      Boolean,
      Array,
      JSON,
      localStorage: {
        getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
        setItem: (k, v) => storageMap.set(k, String(v)),
        removeItem: (k) => storageMap.delete(k)
      },
      document: {
        getElementById: (id) => mockElements[id] || null,
        querySelector: (sel) => sel.includes('delivery-otp-box') ? mockBoxes[0] : null,
        querySelectorAll: (sel) => sel.includes('delivery-otp-box') ? mockBoxes : []
      },
      window: {},
      requestAnimationFrame: () => 0,
      cancelAnimationFrame: () => {},
      setTimeout: (fn) => 0,
      clearTimeout: () => {},
      setInterval: (fn) => { const id = nextTimerId++; intervals.set(id, fn); return id; },
      clearInterval: (id) => { intervals.delete(id); },
      API_BASE: 'http://localhost:0/api',
      currentActiveOrder: { orderId: 'ORD-UI-LOCK-1', paymentMethod: 'COD', financials: { customerTotalPaid: 250 } },
      capturedDeliveryPhotos: {},
      myPermanentId: 'RDR-1',
      myUserId: 'usr-1',
      myPhone: '9800000001',
      safeFetchJson: async () => null,
      renderActiveTrip: () => {},
      toast: () => {},
      loadRiderTrips: async () => {},
      loadRiderDashboard: async () => {},
      loadEarningTab: async () => {}
    };
    vm.createContext(sandbox);
    vm.runInContext(otpFlowCode, sandbox);

    // 1) Sync lockout from backend (with simulated +120s device clock skew)
    sandbox.saveDeliveryOtpLockFromServer('ORD-UI-LOCK-1', {
      otpLockUntil: fakeNow + 120000 + 60000,
      serverTime: fakeNow + 120000,
      retryAfterSeconds: 60,
      lockoutDurationSeconds: 60
    });
    sandbox.openDeliveryOtpModal('ORD-UI-LOCK-1', 'CASH');
    const isLockedNow = sandbox.getActiveDeliveryOtpLockRemainingSec('ORD-UI-LOCK-1') === 60;
    check(
      isLockedNow === true &&
      mockElements['delivery-otp-countdown-sec'].innerText === '60s' &&
      mockBoxes.every(b => b.disabled === true && b.classList.contains('locked')) &&
      mockElements['btn-submit-delivery-otp'].disabled === true &&
      mockElements['delivery-otp-lockout-panel'].classList.contains('active'),
      'Rider frontend disables digit boxes & button and displays 60s synced countdown despite device clock skew',
      `Countdown: ${mockElements['delivery-otp-countdown-sec'].innerText}, disabled: ${mockElements['btn-submit-delivery-otp'].disabled}`
    );

    // 2) Advance time second-by-second (60 -> 59 -> 58 -> 57 -> 56 -> ... -> 45) -> countdown & tick animation update every second
    const seqSamples = [];
    for (let s = 1; s <= 4; s++) {
      fakeNow += 1000;
      for (const fn of intervals.values()) fn();
      seqSamples.push(mockElements['delivery-otp-countdown-sec'].innerText);
    }
    const tickTriggered = mockElements['delivery-otp-countdown-sec'].classList.contains('tick');
    fakeNow += 11000;
    for (const fn of intervals.values()) fn();
    check(
      seqSamples.join(',') === '59s,58s,57s,56s' &&
      tickTriggered &&
      mockElements['delivery-otp-countdown-sec'].innerText === '45s' &&
      mockElements['btn-submit-delivery-otp'].innerHTML.includes('45s'),
      'Rider frontend countdown animates and ticks every second (60s -> 59s -> 58s -> 57s -> 56s -> 45s)',
      `Sequence: ${seqSamples.join(' -> ')}, After 15s: ${mockElements['delivery-otp-countdown-sec'].innerText}`
    );

    // 3) Simulate app refresh/reopen with same localStorage -> lockout persists at 45s
    const persistedStorage = new Map(storageMap);
    const sandboxReloaded = {
      ...sandbox,
      localStorage: {
        getItem: (k) => (persistedStorage.has(k) ? persistedStorage.get(k) : null),
        setItem: (k, v) => persistedStorage.set(k, String(v)),
        removeItem: (k) => persistedStorage.delete(k)
      },
      currentActiveOrder: { orderId: 'ORD-UI-LOCK-1', paymentMethod: 'COD', financials: { customerTotalPaid: 250 } }
    };
    vm.createContext(sandboxReloaded);
    vm.runInContext(otpFlowCode, sandboxReloaded);
    sandboxReloaded.openDeliveryOtpModal('ORD-UI-LOCK-1', 'CASH');
    check(
      sandboxReloaded.getActiveDeliveryOtpLockRemainingSec('ORD-UI-LOCK-1') === 45 &&
      mockBoxes.every(b => b.disabled === true) &&
      mockElements['btn-submit-delivery-otp'].disabled === true,
      'Reopening/refreshing Rider app preserves remaining 45s lockout without bypassing',
      `Remaining after reload: ${sandboxReloaded.getActiveDeliveryOtpLockRemainingSec('ORD-UI-LOCK-1')}s`
    );

    // 4) Advance past remaining 45s -> auto-unlocks inputs and verify button
    fakeNow += 46000;
    sandboxReloaded.applyDeliveryOtpLockoutState('ORD-UI-LOCK-1');
    check(
      sandboxReloaded.getActiveDeliveryOtpLockRemainingSec('ORD-UI-LOCK-1') === 0 &&
      mockBoxes.every(b => b.disabled === false && !b.classList.contains('locked')) &&
      mockElements['btn-submit-delivery-otp'].disabled === false &&
      !mockElements['delivery-otp-lockout-panel'].classList.contains('active'),
      'Rider modal automatically unlocks inputs and verify button when 60s countdown expires',
      `Button disabled: ${mockElements['btn-submit-delivery-otp'].disabled}`
    );

    function extractJsFunction(html, signature) {
      const start = html.indexOf(signature);
      if (start === -1) return '';
      const braceStart = html.indexOf('{', start);
      if (braceStart === -1) return '';
      let depth = 0;
      for (let i = braceStart; i < html.length; i++) {
        if (html[i] === '{') depth++;
        else if (html[i] === '}') {
          depth--;
          if (depth === 0) return html.slice(start, i + 1);
        }
      }
      return '';
    }

    // Ensure confirmCashDelivery & finalizeCodQrDelivery do NOT bypass OTP
    const cashFnBody = extractJsFunction(riderHtml, 'function confirmCashDelivery(');
    const qrFnBody = extractJsFunction(riderHtml, 'async function finalizeCodQrDelivery(');
    check(
      Boolean(cashFnBody && cashFnBody.includes('openDeliveryOtpModal') && !cashFnBody.includes('completeDelivery(')) &&
      Boolean(qrFnBody && qrFnBody.includes('openDeliveryOtpModal') && !qrFnBody.includes('completeDelivery(')),
      'Cash Received and Scan & Pay QR buttons route to OTP verification instead of bypassing to DELIVERED'
    );

    // Ensure completeDelivery strictly validates 4-digit OTP and calls /orders/verify-otp
    const completeFnBody = extractJsFunction(riderHtml, 'async function completeDelivery(');
    check(
      Boolean(completeFnBody && completeFnBody.includes('/^\\d{4}$/') && completeFnBody.includes('/orders/verify-otp')),
      'Rider completeDelivery refuses submission without 4-digit OTP and posts to /api/orders/verify-otp'
    );

    // Ensure Customer app no longer falls back to hardcoded fake OTP '8366'
    check(
      !customerHtml.includes("o.deliveryOtp || '8366'") && customerHtml.includes('preservedOtp'),
      'Customer app preserves real deliveryOtp across socket status updates without hardcoded 8366 fallback'
    );

    // 5) Focused animation state tests: success choreography, duplicate-submit guard, and failure rollback
    const createAnimSandbox = (withLayout, fetchHandler) => {
      const sMap = new Map();
      const observedStages = [];
      const animBoxes = [0, 1, 2, 3].map(i => {
        const b = makeEl(`anim-box-${i}`, 'delivery-otp-box');
        if (withLayout) {
          b.getBoundingClientRect = () => ({ left: i * 70, top: 0, width: 58, height: 64 });
        }
        return b;
      });
      const stageEl = makeEl('delivery-otp-stage', 'delivery-otp-stage');
      const tickEl = makeEl('delivery-otp-morph-tick', 'delivery-otp-morph-tick');
      const animEls = {
        'delivery-otp-modal': makeEl('delivery-otp-modal'),
        'delivery-otp-entry-view': makeEl('delivery-otp-entry-view'),
        'delivery-otp-success-view': makeEl('delivery-otp-success-view'),
        'delivery-otp-success-msg': makeEl('delivery-otp-success-msg'),
        'delivery-otp-success-payout': makeEl('delivery-otp-success-payout'),
        'delivery-otp-order-id': makeEl('delivery-otp-order-id'),
        'delivery-otp-customer-info': makeEl('delivery-otp-customer-info'),
        'delivery-otp-proof-chip': makeEl('delivery-otp-proof-chip'),
        'delivery-otp-proof-thumb': makeEl('delivery-otp-proof-thumb'),
        'delivery-otp-payment-badge': makeEl('delivery-otp-payment-badge'),
        'btn-switch-cod-qr': makeEl('btn-switch-cod-qr'),
        'delivery-otp-attempts-pill': makeEl('delivery-otp-attempts-pill'),
        'delivery-otp-lockout-panel': makeEl('delivery-otp-lockout-panel'),
        'delivery-otp-countdown-sec': makeEl('delivery-otp-countdown-sec'),
        'delivery-otp-lockout-sub': makeEl('delivery-otp-lockout-sub'),
        'delivery-otp-ring-progress': makeEl('delivery-otp-ring-progress'),
        'delivery-otp-lockout-bar': makeEl('delivery-otp-lockout-bar'),
        'delivery-otp-error': makeEl('delivery-otp-error'),
        'btn-submit-delivery-otp': makeEl('btn-submit-delivery-otp'),
        'delivery-otp-stage': stageEl,
        'delivery-otp-morph-tick': tickEl,
        'delivery-otp-boxes-container': {
          ...makeEl('delivery-otp-boxes-container'),
          ...(withLayout ? { getBoundingClientRect: () => ({ left: 0, top: 0, width: 280, height: 64 }) } : {}),
          querySelectorAll(sel) { return sel.includes('delivery-otp-box') ? animBoxes : []; }
        },
        'delivery-otp-canvas': null
      };
      animEls['delivery-otp-modal'].classList.add('open');

      let rafSeq = 1;
      let animNow = 1000;
      const animBox = {
        Date,
        Math,
        Number,
        String,
        Boolean,
        Array,
        JSON,
        Promise,
        performance: { now: () => (animNow += 40) },
        localStorage: {
          getItem: (k) => (sMap.has(k) ? sMap.get(k) : null),
          setItem: (k, v) => sMap.set(k, String(v)),
          removeItem: (k) => sMap.delete(k)
        },
        document: {
          getElementById: (id) => animEls[id] || null,
          querySelector: (sel) => sel.includes('delivery-otp-box') ? animBoxes[0] : null,
          querySelectorAll: (sel) => sel.includes('delivery-otp-box') ? animBoxes : []
        },
        window: {},
        requestAnimationFrame: (fn) => {
          const id = rafSeq++;
          if (id <= 3) setTimeout(() => fn(animNow += 40), 5);
          return id;
        },
        cancelAnimationFrame: () => {},
        setTimeout: (fn, ms) => {
          observedStages.push({
            ms,
            verifying: stageEl.classList.contains('verifying'),
            stacked: stageEl.classList.contains('stacked'),
            morphSuccess: stageEl.classList.contains('morph-success'),
            tickVisible: tickEl.classList.contains('visible'),
            boxOrbit: animBoxes.every(b => b.classList.contains('anim-orbit')),
            boxStack: animBoxes.every(b => b.classList.contains('anim-stack')),
            boxMorphOut: animBoxes.every(b => b.classList.contains('anim-morph-out')),
            boxRestore: animBoxes.every(b => b.classList.contains('anim-restore'))
          });
          if (!ms || ms < 2000) fn();
          return 1;
        },
        clearTimeout: () => {},
        setInterval: () => 1,
        clearInterval: () => {},
        API_BASE: 'http://localhost:0/api',
        currentActiveOrder: { orderId: 'ORD-ANIM-1', indOrderId: 'IND123456789012', paymentMethod: 'COD', financials: { customerTotalPaid: 250, riderPayout: 45 } },
        capturedDeliveryPhotos: {},
        myPermanentId: 'RDR-ANIM',
        myUserId: 'usr-anim',
        myPhone: '9800000002',
        escapeOtpHtml: (s) => String(s ?? ''),
        getCanonicalOrderId: (o) => (typeof o === 'string' ? o : (o?.indOrderId || o?.orderId || '')),
        formatIndOrderIdParts: (o) => ({ html: String(o?.indOrderId || o?.orderId || o || '') }),
        safeFetchJson: fetchHandler,
        renderActiveTrip: () => {},
        toast: () => {},
        loadRiderTrips: async () => {},
        loadRiderDashboard: async () => {},
        loadEarningTab: async () => {}
      };
      vm.createContext(animBox);
      vm.runInContext(otpFlowCode, animBox);
      return { animBox, animEls, animBoxes, stageEl, tickEl, observedStages };
    };

    // 5a) Headless zero-layout environment completes without hanging
    let headlessCalls = 0;
    const headlessSim = createAnimSandbox(false, async (url) => {
      if (url.includes('/orders/verify-otp')) {
        headlessCalls++;
        return { success: true, order: { orderId: 'ORD-ANIM-1', financials: { riderPayout: 45 } } };
      }
      return null;
    });
    headlessSim.animBox.openDeliveryOtpModal('ORD-ANIM-1', 'CASH');
    headlessSim.animBoxes.forEach((b, i) => { b.value = String(i + 1); });
    await headlessSim.animBox.submitDeliveryOtp();
    check(
      headlessCalls === 1 &&
      headlessSim.animEls['delivery-otp-success-view'].style.display === 'block' &&
      headlessSim.animEls['delivery-otp-entry-view'].style.display === 'none',
      'Headless environment without DOM layout completes OTP verification cleanly without hanging on animation frames'
    );

    // 5b) Full DOM layout: duplicate-submit prevention, orbit -> stack -> morph -> checkmark -> success view
    let successFetchCount = 0;
    let releaseVerifyFetch = null;
    const successSim = createAnimSandbox(true, (url) => {
      if (url.includes('/orders/verify-otp')) {
        successFetchCount++;
        return new Promise((resolve) => {
          releaseVerifyFetch = () => resolve({
            success: true,
            order: { orderId: 'ORD-ANIM-1', indOrderId: 'IND123456789012', financials: { riderPayout: 45 } }
          });
        });
      }
      return Promise.resolve(null);
    });
    successSim.animBox.openDeliveryOtpModal('ORD-ANIM-1', 'CASH');
    successSim.animBoxes.forEach((b, i) => { b.value = String(i + 1); });
    const firstSubmitProm = successSim.animBox.submitDeliveryOtp();
    const dupSubmitProm = successSim.animBox.submitDeliveryOtp();
    await new Promise(r => setTimeout(r, 20));
    const orbitingWhilePending =
      successFetchCount === 1 &&
      successSim.stageEl.classList.contains('verifying') &&
      successSim.animBoxes.every(b => b.classList.contains('anim-orbit') && b.style.transform.includes('translate3d(')) &&
      successSim.animEls['btn-submit-delivery-otp'].disabled === true &&
      !successSim.tickEl.classList.contains('visible');
    releaseVerifyFetch();
    await Promise.all([firstSubmitProm, dupSubmitProm]);
    const sawStackPhase = successSim.observedStages.some(s => s.stacked && s.boxStack && !s.tickVisible);
    const sawMorphPhase = successSim.observedStages.some(s => s.morphSuccess && s.boxMorphOut && s.tickVisible);
    check(
      orbitingWhilePending &&
      sawStackPhase &&
      sawMorphPhase &&
      successSim.tickEl.classList.contains('visible') &&
      successSim.animEls['delivery-otp-success-view'].style.display === 'block' &&
      successSim.animEls['delivery-otp-entry-view'].style.display === 'none',
      'Rider OTP animation disables duplicates, orbits while pending, converges/stacks, morphs to circle+checkmark, and opens success view',
      `Orbiting=${orbitingWhilePending}, Stack=${sawStackPhase}, Morph=${sawMorphPhase}`
    );

    // 5c) Failed verification: no success tick, reverses boxes, restores inputs & allows retry
    let failAttempts = 0;
    const failSim = createAnimSandbox(true, async (url) => {
      if (url.includes('/orders/verify-otp')) {
        failAttempts++;
        if (failAttempts === 1) {
          return { success: false, message: 'Invalid Delivery OTP! (1/5 attempts used).', attemptsRemaining: 4 };
        }
        return { success: true, order: { orderId: 'ORD-ANIM-1', financials: { riderPayout: 45 } } };
      }
      return null;
    });
    failSim.animBox.openDeliveryOtpModal('ORD-ANIM-1', 'CASH');
    failSim.animBoxes.forEach((b, i) => { b.value = String(i + 1); });
    await failSim.animBox.submitDeliveryOtp();
    const failedCleanly =
      !failSim.tickEl.classList.contains('visible') &&
      !failSim.stageEl.classList.contains('verifying') &&
      !failSim.stageEl.classList.contains('stacked') &&
      !failSim.stageEl.classList.contains('morph-success') &&
      failSim.animBoxes.every(b => !b.classList.contains('anim-orbit') && !b.classList.contains('anim-restore') && b.disabled === false) &&
      failSim.animEls['btn-submit-delivery-otp'].disabled === false &&
      failSim.animEls['delivery-otp-error'].style.display === 'flex' &&
      failSim.animEls['delivery-otp-success-view'].style.display !== 'block';
    // Retry with valid digits succeeds
    failSim.animBoxes.forEach((b, i) => { b.value = String(9 - i); });
    await failSim.animBox.submitDeliveryOtp();
    check(
      failedCleanly &&
      failAttempts === 2 &&
      failSim.animEls['delivery-otp-success-view'].style.display === 'block',
      'Failed OTP verification skips checkmark, reverses animation cleanly, restores inputs with error, and allows retry',
      `FailedCleanly=${failedCleanly}, RetryAttempts=${failAttempts}`
    );
  } finally {
    server.close();
    writeDb(dbBackup);
  }

  console.log('\n================================================================');
  console.log(`DELIVERY OTP E2E SUMMARY: ${passed}/${total} TESTS PASSED`);
  console.log('================================================================');
  if (failed > 0) process.exit(1);
}

runSuite().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
