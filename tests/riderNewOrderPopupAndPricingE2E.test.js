/**
 * INDFOOD RIDER NEW ORDER OFFER POPUP, SERVER PRICING & 45s EXPIRY E2E TEST SUITE
 */

require('./testDbIsolation');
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
  console.log('  INDFOOD RIDER NEW ORDER OFFER POPUP & PRICING E2E SUITE');
  console.log('================================================================\n');

  const app = express();
  app.use(express.json());
  app.use('/api', apiRoutes);
  const server = app.listen(0);
  const port = server.address().port;

  const dbBackup = readDb();

  const testRest = {
    id: 'rest_offer_e2e',
    name: 'Shree Kripa Restaurant',
    phone: '9811100011',
    ownerEmail: 'kripa@indfood.app',
    userId: 'usr_rest_offer_e2e',
    address: '123 Main Market, Indore, MP',
    latitude: 22.7196,
    longitude: 75.8577,
    verificationStatus: 'APPROVED',
    isApproved: true,
    menu: [{ id: 'dish_offer_1', name: 'Paneer Combo', price: 200 }]
  };

  const riderApproved = {
    userId: 'usr_rider_offer_a',
    phone: '9811122233',
    email: 'offer_rider_a@indfood.app',
    name: 'Offer Rider Alpha',
    permanentRiderId: 'offeralp101',
    kycStatus: 'APPROVED',
    isBlocked: false,
    isOnline: true,
    walletBalance: 0,
    completedTrips: 0
  };

  const riderSecond = {
    userId: 'usr_rider_offer_b',
    phone: '9811144455',
    email: 'offer_rider_b@indfood.app',
    name: 'Offer Rider Beta',
    permanentRiderId: 'offerbet202',
    kycStatus: 'APPROVED',
    isBlocked: false,
    isOnline: true,
    walletBalance: 0,
    completedTrips: 0
  };

  const riderPending = {
    userId: 'usr_rider_offer_pend',
    phone: '9811166677',
    email: 'offer_rider_pend@indfood.app',
    name: 'Pending Offer Rider',
    permanentRiderId: 'offerpend303',
    kycStatus: 'PENDING',
    isBlocked: false,
    isOnline: true
  };

  try {
    const db = readDb();
    db.restaurants = (db.restaurants || []).filter(r => r.id !== testRest.id);
    db.restaurants.push(testRest);
    db.riders = (db.riders || []).filter(r =>
      ![riderApproved.userId, riderSecond.userId, riderPending.userId].includes(r.userId)
    );
    db.riders.push({ ...riderApproved }, { ...riderSecond }, { ...riderPending });
    db.settings = {
      ...(db.settings || {}),
      riderPerKmRate: 12.0,
      riderIncentiveBonus: 15.0,
      riderIncentiveActive: true
    };
    writeDb(db);

    const tokenRest = jwt.sign({ id: testRest.userId, phone: testRest.phone, restaurantId: testRest.id, role: 'restaurant', name: testRest.name }, getJwtSecret(), { expiresIn: '1h' });
    const tokenRiderA = jwt.sign({ id: riderApproved.userId, phone: riderApproved.phone, permanentRiderId: riderApproved.permanentRiderId, role: 'rider', name: riderApproved.name }, getJwtSecret(), { expiresIn: '1h' });
    const tokenRiderB = jwt.sign({ id: riderSecond.userId, phone: riderSecond.phone, permanentRiderId: riderSecond.permanentRiderId, role: 'rider', name: riderSecond.name }, getJwtSecret(), { expiresIn: '1h' });
    const tokenPending = jwt.sign({ id: riderPending.userId, phone: riderPending.phone, permanentRiderId: riderPending.permanentRiderId, role: 'rider', name: riderPending.name }, getJwtSecret(), { expiresIn: '1h' });
    const tokenCust = jwt.sign({ id: 'cust_offer_1', phone: '9811199900', role: 'customer', name: 'Offer Customer' }, getJwtSecret(), { expiresIn: '1h' });

    const createRes = await httpJson(port, 'POST', '/orders', {
      customerId: 'cust_offer_1',
      customerName: 'Aarav Sharma',
      customerPhone: '9811199900',
      restaurantId: testRest.id,
      items: [{ id: 'dish_offer_1', name: 'Paneer Combo', price: 200, quantity: 1 }],
      deliveryAddress: 'Vijay Nagar, Indore',
      customerLat: 22.7440,
      customerLng: 75.8930,
      paymentMethod: 'COD'
    }, { Authorization: `Bearer ${tokenCust}` });
    const orderId = createRes.body.order.orderId;
    await httpJson(port, 'POST', '/orders/status', { orderId, status: 'READY_FOR_PICKUP' }, { Authorization: `Bearer ${tokenRest}` });

    // 1. Unauthenticated rider feed rejected (401)
    const unauthFeed = await httpJson(port, 'GET', `/orders?availableForRider=true&riderUserId=${riderApproved.permanentRiderId}`);
    check(unauthFeed.status === 401, '1. Unauthenticated GET /orders?availableForRider=true is rejected with 401', `Status: ${unauthFeed.status}`);

    // 2. Non-rider role rejected (403)
    const custFeed = await httpJson(port, 'GET', `/orders?availableForRider=true`, null, { Authorization: `Bearer ${tokenCust}` });
    check(custFeed.status === 403, '2. Customer token calling rider feed is rejected with 403', `Status: ${custFeed.status}`);

    // 3. Pending KYC rider rejected (403)
    const pendFeed = await httpJson(port, 'GET', `/orders?availableForRider=true`, null, { Authorization: `Bearer ${tokenPending}` });
    check(pendFeed.status === 403, '3. Pending KYC rider calling rider feed is rejected with 403', `Status: ${pendFeed.status}`);

    // 4. Spoofed query params mismatched against rider JWT rejected (403)
    const spoofFeed = await httpJson(port, 'GET', `/orders?availableForRider=true&riderUserId=${riderSecond.permanentRiderId}`, null, { Authorization: `Bearer ${tokenRiderA}` });
    check(spoofFeed.status === 403, '4. Spoofed riderUserId query parameter mismatched with JWT is rejected with 403', `Status: ${spoofFeed.status}`);

    // 5. Authenticated approved rider receives server-computed distances, payout, 45s offer timer, and stripped customer fees/OTP
    const riderLat = 22.7100;
    const riderLng = 75.8500;
    const feedRes1 = await httpJson(port, 'GET', `/orders?availableForRider=true&riderLat=${riderLat}&riderLng=${riderLng}`, null, { Authorization: `Bearer ${tokenRiderA}` });
    const sample1 = (feedRes1.body.availableOrders || []).find(o => o.orderId === orderId);
    check(
      feedRes1.status === 200 &&
      Boolean(sample1) &&
      sample1.deliveryOtp === undefined &&
      sample1.customerPhone === undefined &&
      sample1.financials?.deliveryFee === undefined &&
      sample1.financials?.pickupDistanceKm > 0 &&
      sample1.financials?.deliveryDistanceKm > 0 &&
      sample1.financials?.riderPayout > 0 &&
      typeof sample1.offerExpiresAt === 'number' &&
      typeof sample1.offerServerTime === 'number' &&
      sample1.offerRemainingSec > 0 &&
      sample1.offerRemainingSec <= 45,
      '5. Approved rider receives server-derived distances/payout, 45s offer sync metadata, and stripped PII/fees/OTP',
      `Pickup: ${sample1?.financials?.pickupDistanceKm}km, Drop: ${sample1?.financials?.deliveryDistanceKm}km, Payout: ₹${sample1?.financials?.riderPayout}, Remaining: ${sample1?.offerRemainingSec}s`
    );

    // 6. Refreshing feed preserves persistent offerExpiresAt instead of resetting 45s countdown
    const feedRes2 = await httpJson(port, 'GET', `/orders?availableForRider=true&riderLat=${riderLat}&riderLng=${riderLng}`, null, { Authorization: `Bearer ${tokenRiderA}` });
    const sample2 = (feedRes2.body.availableOrders || []).find(o => o.orderId === orderId);
    check(
      sample2 && sample2.offerExpiresAt === sample1.offerExpiresAt,
      '6. Refreshing rider feed preserves persistent offerExpiresAt without resetting 45s timer',
      `ExpiresAt 1: ${sample1?.offerExpiresAt}, ExpiresAt 2: ${sample2?.offerExpiresAt}`
    );

    // 7. Rejecting order returns 200, second reject is idempotent, and hides order from Rider A
    const rej1 = await httpJson(port, 'POST', '/orders/reject-rider', { orderId }, { Authorization: `Bearer ${tokenRiderA}` });
    const rej2 = await httpJson(port, 'POST', '/orders/reject-rider', { orderId }, { Authorization: `Bearer ${tokenRiderA}` });
    const feedAfterReject = await httpJson(port, 'GET', `/orders?availableForRider=true`, null, { Authorization: `Bearer ${tokenRiderA}` });
    const stillVisibleToA = (feedAfterReject.body.availableOrders || []).some(o => o.orderId === orderId);
    check(
      rej1.status === 200 && rej2.status === 200 && rej2.body.isDuplicate === true && !stillVisibleToA,
      '7. Rider rejection is idempotent and removes rejected order from Rider A feed',
      `rej1: ${rej1.status}, rej2 isDuplicate: ${rej2.body.isDuplicate}, hidden from A: ${!stillVisibleToA}`
    );

    // 8. Expired 45-second offer for Rider B is filtered from feed and rejected on accept with OFFER_EXPIRED
    const feedB1 = await httpJson(port, 'GET', `/orders?availableForRider=true&riderLat=${riderLat}&riderLng=${riderLng}`, null, { Authorization: `Bearer ${tokenRiderB}` });
    const sampleB1 = (feedB1.body.availableOrders || []).find(o => o.orderId === orderId);
    {
      const d = readDb();
      const ord = d.orders.find(x => x.orderId === orderId);
      ord.riderOfferExpiries[riderSecond.permanentRiderId] = Date.now() - 2000;
      writeDb(d);
    }
    const feedBExpired = await httpJson(port, 'GET', `/orders?availableForRider=true`, null, { Authorization: `Bearer ${tokenRiderB}` });
    const acceptBExpired = await httpJson(port, 'POST', '/orders/accept-rider', { orderId, riderLat, riderLng }, { Authorization: `Bearer ${tokenRiderB}` });
    check(
      Boolean(sampleB1) &&
      !(feedBExpired.body.availableOrders || []).some(o => o.orderId === orderId) &&
      acceptBExpired.status === 409 &&
      acceptBExpired.body.code === 'OFFER_EXPIRED',
      '8. Expired 45s offer is excluded from feed and blocked on accept with 409 OFFER_EXPIRED',
      `Accept status: ${acceptBExpired.status}, code: ${acceptBExpired.body.code}`
    );

    // 9. Client-tampered pickupDistanceKm / deliveryDistanceKm / riderPayout are ignored in riderAcceptOrder
    const createRes2 = await httpJson(port, 'POST', '/orders', {
      customerId: 'cust_offer_1',
      customerName: 'Aarav Sharma',
      customerPhone: '9811199900',
      restaurantId: testRest.id,
      items: [{ id: 'dish_offer_1', name: 'Paneer Combo', price: 200, quantity: 1 }],
      deliveryAddress: 'Vijay Nagar, Indore',
      customerLat: 22.7440,
      customerLng: 75.8930,
      paymentMethod: 'COD'
    }, { Authorization: `Bearer ${tokenCust}` });
    const orderId2 = createRes2.body.order.orderId;
    await httpJson(port, 'POST', '/orders/status', { orderId: orderId2, status: 'READY_FOR_PICKUP' }, { Authorization: `Bearer ${tokenRest}` });

    const spoofAcceptRes = await httpJson(port, 'POST', '/orders/accept-rider', {
      orderId: orderId2,
      riderLat,
      riderLng,
      pickupDistanceKm: 999,
      deliveryDistanceKm: 999,
      riderPayout: 99999
    }, { Authorization: `Bearer ${tokenRiderA}` });
    check(
      spoofAcceptRes.status === 200 &&
      spoofAcceptRes.body.order?.financials?.totalDistanceKm < 20 &&
      spoofAcceptRes.body.order?.financials?.riderPayout < 500,
      '9. Server ignores spoofed pickupDistanceKm/deliveryDistanceKm/riderPayout and computes Haversine payout',
      `Server totalKm: ${spoofAcceptRes.body.order?.financials?.totalDistanceKm}km, Server payout: ₹${spoofAcceptRes.body.order?.financials?.riderPayout}`
    );

    // 10. Rejecting an already-assigned order returns 409 Conflict
    const rejectAssignedRes = await httpJson(port, 'POST', '/orders/reject-rider', { orderId: orderId2 }, { Authorization: `Bearer ${tokenRiderB}` });
    check(
      rejectAssignedRes.status === 409,
      '10. Attempting to reject an already-assigned order returns 409 Conflict',
      `Status: ${rejectAssignedRes.status}`
    );

    // 11. Rider Frontend HTML/CSS/JS verification
    const riderHtmlPath = path.join(__dirname, '../../apps/indfood-rider/assets/index.html');
    const riderHtml = fs.readFileSync(riderHtmlPath, 'utf8');
    const scriptMatches = [...riderHtml.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
    let parseOk = scriptMatches.length > 0;
    for (const m of scriptMatches) {
      if (m[1] && m[1].trim()) {
        new vm.Script(m[1]);
      }
    }
    check(
      parseOk &&
      riderHtml.includes('id="rider-new-order-modal" style="display:none; position:fixed; left:0; right:0;') &&
      riderHtml.includes('NEW ORDER') &&
      riderHtml.includes('Your Estimated Earning') &&
      riderHtml.includes('इस Order को पूरा करने पर अनुमानित Rider Payout') &&
      riderHtml.includes('Total Delivery Distance') &&
      riderHtml.includes('Order expires in') &&
      riderHtml.includes('id="rider-popup-countdown"') &&
      riderHtml.includes('SWIPE RIGHT TO ACCEPT') &&
      riderHtml.includes('Reject Order') &&
      riderHtml.includes('syncRiderOfferBounds') &&
      riderHtml.includes('startRiderOfferCountdown') &&
      !riderHtml.includes('RADAR ORDER ALERT!'),
      '11. Rider frontend parses cleanly and renders new inline offer card between header & bottom-nav with bilingual copy, timer, and swipe pill'
    );
  } finally {
    writeDb(dbBackup);
    server.close();
  }

  console.log('\n================================================================');
  console.log(`RIDER NEW ORDER POPUP & PRICING E2E SUMMARY: ${passed}/${total} TESTS PASSED`);
  console.log('================================================================');
  if (failed > 0) process.exit(1);
}

runSuite().catch((err) => {
  console.error('Fatal suite error:', err);
  process.exit(1);
});
