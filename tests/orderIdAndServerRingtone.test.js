/**
 * INDFOOD 12-DIGIT ORDER ID & SERVER-HOSTED RINGTONE VERIFICATION SUITE
 */
const { testDbFile } = require('./testDbIsolation');
const assert = require('assert');
const crypto = require('crypto');
const express = require('express');
const fs = require('fs');
const http = require('http');
const path = require('path');
const jwt = require('jsonwebtoken');
const vm = require('vm');

require('dotenv').config({ path: path.join(__dirname, '../.env') });
const apiRoutes = require('../src/routes/api');
const { getJwtSecret } = require('../src/config/jwt');
const { readDb, writeDb } = require('../src/models/db');
const { RINGTONE_FILE_PATH } = require('../src/controllers/mediaController');

let totalTests = 0;
let passedTests = 0;
let failedTests = 0;

function pass(name, evidence = '') {
  totalTests++;
  passedTests++;
  console.log(`[PASS] ${totalTests}. ${name}`);
  if (evidence) console.log(`       Evidence: ${evidence}`);
}

function check(cond, name, evidence = '') {
  if (cond) {
    pass(name, evidence);
  } else {
    totalTests++;
    failedTests++;
    console.error(`[FAIL] ${totalTests}. ${name}`);
    if (evidence) console.error(`       Evidence: ${evidence}`);
  }
}

function makeToken(payload) {
  return jwt.sign(payload, getJwtSecret(), { expiresIn: '2h' });
}

function httpReq(port, method, reqPath, headers = {}, bodyObj = null) {
  return new Promise((resolve, reject) => {
    const bodyStr = bodyObj ? JSON.stringify(bodyObj) : null;
    const reqHeaders = { ...headers };
    if (bodyStr) {
      reqHeaders['Content-Type'] = 'application/json';
      reqHeaders['Content-Length'] = Buffer.byteLength(bodyStr);
    }
    const req = http.request({ hostname: '127.0.0.1', port, path: reqPath, method, headers: reqHeaders }, (res) => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        let json = null;
        try { json = JSON.parse(buf.toString('utf8')); } catch (_) {}
        resolve({ status: res.statusCode, headers: res.headers, body: buf, json });
      });
    });
    req.on('error', reject);
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

function extractJsFunction(code, fnName) {
  const start = code.indexOf(`    function ${fnName}(`);
  if (start === -1) return null;
  const end = code.indexOf('\n    }', start);
  if (end === -1) return null;
  return code.slice(start, end + 6);
}

function extractFrontendOrderHelpers(htmlPath) {
  const html = fs.readFileSync(htmlPath, 'utf8');
  const escName = html.includes('function escapeOrderHtml(') ? 'escapeOrderHtml' : 'escapeOtpHtml';
  const escFn = extractJsFunction(html, escName);
  const canFn = extractJsFunction(html, 'getCanonicalOrderId');
  const fmtFn = extractJsFunction(html, 'formatIndOrderIdParts');
  assert(escFn && canFn && fmtFn, `Order ID helper functions missing in ${htmlPath}`);
  const ctx = {};
  const needsAlias = escName !== 'escapeOrderHtml';
  const code = needsAlias
    ? `${escFn}\nconst escapeOrderHtml = ${escName};\n${canFn}\n${fmtFn}`
    : `${escFn}\n${canFn}\n${fmtFn}`;
  vm.runInNewContext(code, ctx);
  return ctx;
}

function verifyAlertGuardInHtml(htmlPath) {
  const html = fs.readFileSync(htmlPath, 'utf8');
  const start = html.indexOf('let universalAudioCtx = null;');
  const stopEnd = html.indexOf('window.playGlobalAlertSound = playGlobalAlertSound;', start);
  assert(start !== -1 && stopEnd !== -1, `Alert sound functions missing in ${htmlPath}`);
  const block = html.slice(start, stopEnd);
  let bridgePlayCalls = 0;
  let audioPlayCalls = 0;
  let oscCalls = 0;
  const fakeAudio = {
    id: 'ringtone-audio',
    src: '',
    currentTime: 0,
    pause() {},
    play() {
      audioPlayCalls++;
      return Promise.resolve();
    }
  };
  const ctx = {
    API_BASE: 'https://indfood-backend-la4k.onrender.com/api',
    setTimeout: () => 1,
    clearTimeout: () => {},
    setInterval: () => 2,
    clearInterval: () => {},
    document: {
      getElementById: (id) => (id === 'ringtone-audio' ? fakeAudio : null),
      createElement: () => fakeAudio,
      body: { appendChild: () => {} }
    },
    window: {
      INDFoodBridge: {
        configureAlertRingtone: () => {},
        playLoudSiren: () => { bridgePlayCalls++; },
        stopSiren: () => {}
      },
      AudioContext: function () {
        oscCalls++;
        return { state: 'running', resume() {}, createOscillator() { return {}; }, createGain() { return {}; } };
      }
    }
  };
  vm.runInNewContext(block, ctx);
  ctx.playGlobalAlertSound(30000);
  ctx.playGlobalAlertSound(30000);
  assert.strictEqual(bridgePlayCalls, 1, `Duplicate playGlobalAlertSound overlapped bridge in ${htmlPath}`);
  assert.strictEqual(audioPlayCalls, 0, `HTML5 audio overlapped native bridge in ${htmlPath}`);
  assert.strictEqual(oscCalls, 0, `WebAudio oscillator overlapped native bridge in ${htmlPath}`);
  ctx.stopGlobalAlertSound();
  ctx.playGlobalAlertSound(30000);
  assert.strictEqual(bridgePlayCalls, 2, `stopGlobalAlertSound did not reset guard in ${htmlPath}`);
}

async function main() {
  const dbPath = testDbFile;
  const dbBackup = fs.readFileSync(dbPath, 'utf8');
  let server = null;

  try {
    console.log('==================================================================');
    console.log('  INDFOOD ORDER ID (12-DIGIT) & SERVER RINGTONE VERIFICATION SUITE');
    console.log('==================================================================\n');

    // Seed isolated test entities inside temporary DB snapshot (restored in finally)
    const db = readDb();
    db.users = db.users || [];
    db.restaurants = db.restaurants || [];
    db.riders = db.riders || [];
    db.orders = db.orders || [];

    const restId = 'rest_verify_12d';
    const ownerId = 'usr_owner_12d';
    const custPhone = '9111222333';
    const custId = `cust_${custPhone}`;
    const riderId = 'usr_rider_12d';
    const riderPermId = 'rider123456';
    const riderPhone = '9222333444';

    db.restaurants.push({
      id: restId,
      ownerId,
      userId: ownerId,
      name: 'Verification Spice Hub',
      address: '100 Test Market',
      phone: '9000011111',
      status: 'APPROVED',
      isOpen: true,
      latitude: 28.6139,
      longitude: 77.2090,
      commissionPercent: 15,
      menu: [{ id: 'dish_1', name: 'Paneer Tikka', price: 220, isAvailable: true }]
    });
    db.riders.push({
      userId: riderId,
      permanentRiderId: riderPermId,
      phone: riderPhone,
      name: 'Verify Rider',
      kycStatus: 'APPROVED',
      isOnline: true,
      isBlocked: false
    });
    writeDb(db);

    const app = express();
    app.use(express.json());
    app.use('/api', apiRoutes);
    await new Promise(res => { server = app.listen(0, '127.0.0.1', res); });
    const port = server.address().port;

    const custToken = makeToken({ id: custId, phone: custPhone, role: 'customer', name: 'Verify Cust' });
    const restToken = makeToken({ id: ownerId, phone: '9000011111', role: 'restaurant', restaurantId: restId, name: 'Verify Owner' });
    const riderToken = makeToken({ id: riderId, phone: riderPhone, role: 'rider', permanentRiderId: riderPermId, name: 'Verify Rider' });

    // 1. Order Creation & 12-Digit ID Generation
    const createRes = await httpReq(port, 'POST', '/api/orders', { Authorization: `Bearer ${custToken}` }, {
      customerId: custId,
      customerName: 'Verify Cust',
      customerPhone: custPhone,
      restaurantId: restId,
      items: [{ id: 'dish_1', name: 'Paneer Tikka', price: 220, quantity: 1 }],
      deliveryAddress: '200 Drop Lane',
      customerLat: 28.6200,
      customerLng: 77.2150,
      paymentMethod: 'COD'
    });
    const createdOrder = createRes.json && createRes.json.order;
    check(
      createRes.status === 200 && createdOrder && /^\d{12}$/.test(createdOrder.displayOrderId) && createdOrder.indOrderId === `IND${createdOrder.displayOrderId}`,
      'Backend createOrder generates 12-digit displayOrderId & IND-prefixed indOrderId',
      `orderId=${createdOrder && createdOrder.orderId}, indOrderId=${createdOrder && createdOrder.indOrderId}`
    );

    // 2. Lookup by orderId, displayOrderId, and indOrderId
    const byOrd = await httpReq(port, 'GET', `/api/orders/${createdOrder.orderId}`, { Authorization: `Bearer ${custToken}` });
    const byDisp = await httpReq(port, 'GET', `/api/orders/${createdOrder.displayOrderId}`, { Authorization: `Bearer ${custToken}` });
    const byInd = await httpReq(port, 'GET', `/api/orders/${createdOrder.indOrderId}`, { Authorization: `Bearer ${custToken}` });
    check(
      byOrd.status === 200 && byDisp.status === 200 && byInd.status === 200 &&
      byOrd.json.order.indOrderId === createdOrder.indOrderId &&
      byDisp.json.order.indOrderId === createdOrder.indOrderId &&
      byInd.json.order.indOrderId === createdOrder.indOrderId,
      'Order lookup preserves canonical mapping across orderId, 12-digit displayOrderId, and indOrderId',
      `Canonical=${createdOrder.indOrderId}`
    );

    // 3. Restaurant Accept + Ready + Rider Pre-Arrival Privacy -> Arrive at Shop Unlock
    const restAccept = await httpReq(port, 'POST', '/api/orders/status', { Authorization: `Bearer ${restToken}` }, {
      orderId: createdOrder.orderId,
      status: 'ACCEPTED'
    });
    const restReady = await httpReq(port, 'POST', '/api/orders/status', { Authorization: `Bearer ${restToken}` }, {
      orderId: createdOrder.orderId,
      status: 'READY_FOR_PICKUP'
    });

    // 3a. Available feed for rider MUST withhold public Order ID and customer items/details
    const availFeed = await httpReq(port, 'GET', `/api/orders?availableForRider=true&riderUserId=${riderPermId}`, { Authorization: `Bearer ${riderToken}` });
    const availOrder = (availFeed.json && availFeed.json.availableOrders || []).find(o => o.orderId === createdOrder.orderId);
    check(
      availFeed.status === 200 && Boolean(availOrder) &&
      availOrder.indOrderId === undefined &&
      availOrder.displayOrderId === undefined &&
      availOrder.pickupCode === undefined &&
      availOrder.items === undefined &&
      availOrder.customerName === undefined &&
      availOrder.customerPhone === undefined &&
      availOrder.preArrivalPrivacyActive === true &&
      availOrder.restaurantName === 'Verification Spice Hub' &&
      availOrder.financials?.riderPayout > 0,
      'Available rider offer feed withholds public Order ID & customer food items while keeping restaurant/trip info',
      `availOrder=${Boolean(availOrder)}, indOrderId=${availOrder?.indOrderId}, items=${availOrder?.items}, payout=${availOrder?.financials?.riderPayout}`
    );

    // 3b. Rider Accept Order + pre-arrival GET endpoints MUST still withhold public Order ID and items
    const riderAccept = await httpReq(port, 'POST', '/api/orders/accept-rider', { Authorization: `Bearer ${riderToken}` }, {
      orderId: createdOrder.orderId,
      riderUserId: riderPermId,
      riderLat: 28.615,
      riderLng: 77.210
    });
    const preArrivalActiveFeed = await httpReq(port, 'GET', `/api/orders?availableForRider=true&riderUserId=${riderPermId}`, { Authorization: `Bearer ${riderToken}` });
    const preArrivalActiveOrder = preArrivalActiveFeed.json && preArrivalActiveFeed.json.activeOrderForRider;
    const preArrivalOrderGet = await httpReq(port, 'GET', `/api/orders/${createdOrder.orderId}`, { Authorization: `Bearer ${riderToken}` });
    check(
      restAccept.status === 200 && restReady.status === 200 &&
      riderAccept.status === 200 &&
      riderAccept.json.order.orderStatus === 'ACCEPTED_BY_RIDER' &&
      riderAccept.json.order.indOrderId === undefined &&
      riderAccept.json.order.displayOrderId === undefined &&
      riderAccept.json.order.pickupCode === undefined &&
      riderAccept.json.order.items === undefined &&
      preArrivalActiveOrder && preArrivalActiveOrder.indOrderId === undefined && preArrivalActiveOrder.items === undefined &&
      preArrivalOrderGet.status === 200 && preArrivalOrderGet.json.order.indOrderId === undefined && preArrivalOrderGet.json.order.items === undefined,
      'Pre-arrival Rider accept, feed, and order-detail responses withhold public Order ID and customer items',
      `AcceptStatus=${riderAccept.json?.order?.orderStatus}, preArrivalPrivacy=${riderAccept.json?.order?.preArrivalPrivacyActive}`
    );

    // 3c. Arrive at Shop unlocks public Order ID and customer items/details (while deliveryOtp stays stripped)
    const riderArrive = await httpReq(port, 'POST', '/api/orders/arrive-restaurant', { Authorization: `Bearer ${riderToken}` }, {
      orderId: createdOrder.orderId,
      riderUserId: riderPermId
    });
    const postArrivalOrderGet = await httpReq(port, 'GET', `/api/orders/${createdOrder.orderId}`, { Authorization: `Bearer ${riderToken}` });
    check(
      riderArrive.status === 200 &&
      riderArrive.json.order.orderStatus === 'AT_RESTAURANT' &&
      riderArrive.json.order.indOrderId === createdOrder.indOrderId &&
      riderArrive.json.order.displayOrderId === createdOrder.displayOrderId &&
      Array.isArray(riderArrive.json.order.items) &&
      riderArrive.json.order.items.length === 1 &&
      riderArrive.json.order.items[0].name === 'Paneer Tikka' &&
      riderArrive.json.order.deliveryOtp === undefined &&
      postArrivalOrderGet.status === 200 &&
      postArrivalOrderGet.json.order.indOrderId === createdOrder.indOrderId &&
      Array.isArray(postArrivalOrderGet.json.order.items),
      'Arrive at Shop unlocks canonical 12-digit indOrderId and customer order items while keeping deliveryOtp stripped',
      `Arrive=${riderArrive.json?.order?.indOrderId}, Status=${riderArrive.json?.order?.orderStatus}, Items=${riderArrive.json?.order?.items?.length}`
    );

    // 4. Customer, Rider, Restaurant listOrders consistency (while active at shop)
    const custList = await httpReq(port, 'GET', '/api/orders', { Authorization: `Bearer ${custToken}` });
    const restList = await httpReq(port, 'GET', `/api/orders?restaurantId=${restId}`, { Authorization: `Bearer ${restToken}` });
    const riderList = await httpReq(port, 'GET', `/api/orders?availableForRider=true&riderUserId=${riderPermId}`, { Authorization: `Bearer ${riderToken}` });
    const cOrder = (custList.json.orders || []).find(o => o.orderId === createdOrder.orderId);
    const rOrder = (restList.json.orders || []).find(o => o.orderId === createdOrder.orderId);
    const dOrder = riderList.json && riderList.json.activeOrderForRider;
    check(
      cOrder && rOrder && dOrder &&
      cOrder.indOrderId === createdOrder.indOrderId &&
      rOrder.indOrderId === createdOrder.indOrderId &&
      dOrder.indOrderId === createdOrder.indOrderId,
      'Customer, Restaurant, and Rider listOrders return identical real backend 12-digit identifier',
      `Customer=${cOrder && cOrder.indOrderId}, Restaurant=${rOrder && rOrder.indOrderId}, Rider=${dOrder && dOrder.indOrderId}`
    );

    // 4b. Handover -> Pickup -> OTP Verification & Delivery preserve same 12-digit ID
    const handoverRes = await httpReq(port, 'POST', '/api/orders/handover', { Authorization: `Bearer ${restToken}` }, {
      orderId: createdOrder.orderId
    });
    const pickupRes = await httpReq(port, 'POST', '/api/orders/pickup', { Authorization: `Bearer ${riderToken}` }, {
      orderId: createdOrder.orderId,
      riderUserId: riderPermId
    });
    const custAfterPickup = await httpReq(port, 'GET', `/api/orders/${createdOrder.orderId}`, { Authorization: `Bearer ${custToken}` });
    const deliveryOtp = custAfterPickup.json && custAfterPickup.json.order && custAfterPickup.json.order.deliveryOtp;
    const otpVerifyRes = await httpReq(port, 'POST', '/api/orders/verify-otp', { Authorization: `Bearer ${riderToken}` }, {
      orderId: createdOrder.orderId,
      riderUserId: riderPermId,
      otp: deliveryOtp
    });
    check(
      handoverRes.status === 200 && handoverRes.json.order.orderStatus === 'HANDED_OVER' && handoverRes.json.order.indOrderId === createdOrder.indOrderId &&
      pickupRes.status === 200 && pickupRes.json.order.orderStatus === 'ON_THE_WAY' && pickupRes.json.order.indOrderId === createdOrder.indOrderId &&
      otpVerifyRes.status === 200 && otpVerifyRes.json.order.orderStatus === 'DELIVERED' && otpVerifyRes.json.order.indOrderId === createdOrder.indOrderId,
      'Handover, Pickup, and Delivery OTP verification preserve identical 12-digit indOrderId',
      `Handover=${handoverRes.json && handoverRes.json.order && handoverRes.json.order.indOrderId}, Pickup=${pickupRes.json && pickupRes.json.order && pickupRes.json.order.indOrderId}, Delivered=${otpVerifyRes.json && otpVerifyRes.json.order && otpVerifyRes.json.order.indOrderId}`
    );

    // 5. Frontend 3-App Formatting Check (Customer, Rider, Restaurant)
    const custHelpers = extractFrontendOrderHelpers(path.join(__dirname, '../../apps/indfood-customer/assets/index.html'));
    const riderHelpers = extractFrontendOrderHelpers(path.join(__dirname, '../../apps/indfood-rider/assets/index.html'));
    const restHelpers = extractFrontendOrderHelpers(path.join(__dirname, '../../apps/indfood-restaurant/assets/index.html'));

    const cParts = custHelpers.formatIndOrderIdParts(createdOrder);
    const rParts = riderHelpers.formatIndOrderIdParts(createdOrder);
    const sParts = restHelpers.formatIndOrderIdParts(createdOrder);
    const expectedFirst8 = createdOrder.displayOrderId.slice(0, 8);
    const expectedLast4 = createdOrder.displayOrderId.slice(8, 12);

    const styleValid = (p) =>
      p.full === createdOrder.indOrderId &&
      p.first8 === expectedFirst8 &&
      p.last4 === expectedLast4 &&
      p.html.includes('>IND</span>') &&
      p.html.includes('#F36B45') &&
      !p.html.includes(`#F36B45;">IND${expectedFirst8}`) &&
      p.html.includes(`>${expectedFirst8}</span>`) &&
      p.html.includes('#334155') &&
      p.html.includes('opacity:0.82') &&
      p.html.includes(`>${expectedLast4}</span>`) &&
      p.html.includes('#000000') &&
      p.html.includes('font-weight:900') &&
      p.html.includes('1.15em');

    check(
      styleValid(cParts) && styleValid(rParts) && styleValid(sParts),
      'Customer, Rider, and Restaurant formatters output orange IND, muted dark charcoal first 8 digits, and pure black/bold/larger last 4 digits',
      `Full=${cParts.full}, First8=${expectedFirst8}, Last4=${expectedLast4}`
    );

    // 5b. Legacy Order Graceful Handling (no synthetic 12-digit ID invented)
    const legacyOrder = { orderId: 'ORD-LEGACY-99' };
    const lc = custHelpers.formatIndOrderIdParts(legacyOrder);
    const lr = riderHelpers.formatIndOrderIdParts(legacyOrder);
    const ls = restHelpers.formatIndOrderIdParts(legacyOrder);
    check(
      lc.full === 'ORD-LEGACY-99' && lr.full === 'ORD-LEGACY-99' && ls.full === 'ORD-LEGACY-99' &&
      !lc.html.includes('#F36B45') && !lr.html.includes('#F36B45') && !ls.html.includes('#F36B45') &&
      !/IND\d{12}/.test(lc.full) && !/IND\d{12}/.test(lr.full) && !/IND\d{12}/.test(ls.full),
      'Legacy orders render existing orderId gracefully without inventing synthetic 12-digit IDs',
      `Legacy=${lc.full}`
    );

    // 5c. Rider Frontend Pre-Arrival vs Post-Arrival Rendering Check
    const riderHtmlPath = path.join(__dirname, '../../apps/indfood-rider/assets/index.html');
    const riderHtml = fs.readFileSync(riderHtmlPath, 'utf8');
    const isArrivedFn = extractJsFunction(riderHtml, 'isRiderArrivedAtShop');
    assert(isArrivedFn, 'isRiderArrivedAtShop missing in rider index.html');
    const riderUiCtx = {};
    vm.runInNewContext(isArrivedFn, riderUiCtx);
    check(
      riderUiCtx.isRiderArrivedAtShop(preArrivalActiveOrder) === false &&
      riderUiCtx.isRiderArrivedAtShop(postArrivalOrderGet.json.order) === true &&
      riderHtml.includes('Order ID &amp; customer order details unlock after you tap <b>Arrived at Shop</b>') &&
      riderHtml.includes('Order Details (') &&
      !riderHtml.includes("formatIndOrderIdParts(o).html}</span>\n              </div>\n              <div style=\"font-size:12px; color:#64748B; margin-top:2px;\">📍 Pickup:"),
      'Rider frontend distinguishes pre-arrival vs post-arrival and hides Order ID on offer/pre-arrival views'
    );

    // 5d. Alert Sound Single-Playback / Non-Overlap Guard ONLY in Rider & Restaurant; Removed from Customer & Admin
    ['indfood-rider', 'indfood-restaurant'].forEach(appId => {
      verifyAlertGuardInHtml(path.join(__dirname, '../../apps', appId, 'assets/index.html'));
    });
    const custHtml = fs.readFileSync(path.join(__dirname, '../../apps/indfood-customer/assets/index.html'), 'utf8');
    const adminHtml = fs.readFileSync(path.join(__dirname, '../../apps/indfood-admin/assets/index.html'), 'utf8');
    const noRingtoneInHtml = (h) =>
      !h.includes('playGlobalAlertSound') &&
      !h.includes('stopGlobalAlertSound') &&
      !h.includes('/api/media/order-ringtone') &&
      !h.includes('ringtone-audio') &&
      !h.includes('indfood-siren-audio') &&
      !h.includes('playLoudSiren');
    check(
      noRingtoneInHtml(custHtml) && noRingtoneInHtml(adminHtml),
      'Customer and Admin HTML have zero ringtone/alert sound integration while Rider and Restaurant prevent overlapping playback'
    );

    // 5e. Inline JS Syntax Check across all 4 apps
    ['indfood-customer', 'indfood-rider', 'indfood-restaurant', 'indfood-admin'].forEach(appId => {
      const h = fs.readFileSync(path.join(__dirname, '../../apps', appId, 'assets/index.html'), 'utf8');
      const scripts = [...h.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
      assert(scripts.length > 0, `No <script> tags found in ${appId}`);
      for (const m of scripts) {
        if (m[1] && m[1].trim()) new vm.Script(m[1]);
      }
    });
    pass('All 4 apps inline <script> blocks parse with valid JavaScript syntax');

    // 6. Server-Hosted Exact Download Ringtone Delivery & Caching Verification
    check(fs.existsSync(RINGTONE_FILE_PATH), 'Extracted Download ringtone file exists in backend/assets/media', RINGTONE_FILE_PATH);
    const expectedBuf = fs.readFileSync(RINGTONE_FILE_PATH);
    const expectedSha = crypto.createHash('sha256').update(expectedBuf).digest('hex');
    const dlSrcPath = '/storage/emulated/0/Download/savefromins.com Best aura ringtone ☠️📞__#ringtone #trendingaudio #viral #fyp #explorepage 0 1080P.mp3';
    if (fs.existsSync(dlSrcPath)) {
      const srcSha = crypto.createHash('sha256').update(fs.readFileSync(dlSrcPath)).digest('hex');
      check(
        srcSha === '1226d391b3a69308f8833f5a3e712068d90ddd6941c70fc76c9a3c103448f58e' &&
        expectedSha === '6c8a718f7276e71e77e72127beff2d667c8b9e461d792f9eb1ee850aad81baa9',
        'Download source file preserved untouched and extracted server MP3 matches exact un-filtered audio hash',
        `srcSha=${srcSha.slice(0, 12)}, extractedSha=${expectedSha.slice(0, 12)}`
      );
    }

    const mediaGet = await httpReq(port, 'GET', '/api/media/order-ringtone');
    check(
      mediaGet.status === 200 &&
      mediaGet.headers['content-type'] === 'audio/mpeg' &&
      Number(mediaGet.headers['content-length']) === expectedBuf.length &&
      mediaGet.headers['x-content-sha256'] === expectedSha &&
      mediaGet.body.equals(expectedBuf),
      'GET /api/media/order-ringtone streams exact extracted MP3 bytes with audio/mpeg & SHA256 header',
      `Bytes=${mediaGet.body.length}, ETag=${mediaGet.headers.etag}`
    );

    const media304 = await httpReq(port, 'GET', '/api/media/order-ringtone', { 'If-None-Match': mediaGet.headers.etag });
    const mediaRange = await httpReq(port, 'GET', '/api/media/order-ringtone', { Range: 'bytes=0-1023' });
    const mediaHead = await httpReq(port, 'HEAD', '/api/media/order-ringtone');
    check(
      media304.status === 304 &&
      mediaRange.status === 206 &&
      mediaRange.body.length === 1024 &&
      mediaRange.body.equals(expectedBuf.subarray(0, 1024)) &&
      mediaHead.status === 200 &&
      Number(mediaHead.headers['content-length']) === expectedBuf.length,
      'Ringtone endpoint supports ETag/304 caching, HTTP Range 206 streaming, and HEAD requests',
      `304=${media304.status}, Range206=${mediaRange.body.length}B, HEAD=${mediaHead.status}`
    );

    // 7. Verify Zero Bundled Ringtone Dependency in Apps & Build Script
    const appDirs = ['indfood-customer', 'indfood-rider', 'indfood-restaurant', 'indfood-admin'];
    const bundledFilesExist = appDirs.filter(id => fs.existsSync(path.join(__dirname, '../../apps', id, 'assets/alert.mp3')));
    const htmlAlertRefs = appDirs.filter(id => fs.readFileSync(path.join(__dirname, '../../apps', id, 'assets/index.html'), 'utf8').includes('alert.mp3'));
    const riderJava = fs.readFileSync(path.join(__dirname, '../../assets_shared/rider_src/MainActivity.java'), 'utf8');
    const buildPy = fs.readFileSync(path.join(__dirname, '../../scripts/build_all_indfood_apps.py'), 'utf8');

    check(
      bundledFilesExist.length === 0 &&
      htmlAlertRefs.length === 0 &&
      !riderJava.includes('openFd("alert.mp3")') &&
      !riderJava.includes('open("alert.mp3")') &&
      riderJava.includes('/api/media/order-ringtone') &&
      !buildPy.includes('openFd("alert.mp3")') &&
      !buildPy.includes('open("alert.mp3")') &&
      !buildPy.includes('shutil.copy(alert_ringtone_src') &&
      buildPy.includes('/api/media/order-ringtone'),
      'All apps, Java bridge, and build script have zero bundled alert.mp3 dependency and use server-hosted ringtone',
      `BundledFiles=${bundledFilesExist.length}, HtmlRefs=${htmlAlertRefs.length}`
    );

    console.log('\n==================================================================');
    console.log(`TEST SUMMARY: ${passedTests}/${totalTests} PASSED (${failedTests} FAILED)`);
    console.log('==================================================================');
    if (failedTests > 0) process.exitCode = 1;
  } finally {
    if (server) {
      await new Promise(res => server.close(res));
    }
    writeDb(JSON.parse(dbBackup));
    fs.writeFileSync(dbPath, dbBackup, 'utf8');
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
