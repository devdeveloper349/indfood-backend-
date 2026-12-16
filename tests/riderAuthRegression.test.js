const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const http = require('http');
const express = require('express');
const jwt = require('jsonwebtoken');

require('./testDbIsolation');

const { readDb, writeDb } = require('../src/models/db');
const { getJwtSecret } = require('../src/config/jwt');
const { setServerOtp, generateUserJwt } = require('../src/controllers/authController');
const apiRoutes = require('../src/routes/api');

let server;
let baseUrl;

function requestJson(method, urlPath, body = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlPath, baseUrl);
    const payload = body ? JSON.stringify(body) : null;
    const reqHeaders = Object.assign({}, headers);
    if (payload) {
      reqHeaders['Content-Type'] = 'application/json';
      reqHeaders['Content-Length'] = Buffer.byteLength(payload);
    }
    const req = http.request(
      {
        hostname: url.hostname,
        port: url.port,
        path: url.pathname + url.search,
        method,
        headers: reqHeaders
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => { data += chunk; });
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, body: JSON.parse(data) });
          } catch (_) {
            resolve({ status: res.statusCode, body: data });
          }
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

test.before(async () => {
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use('/api', apiRoutes);
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

test.after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Rider Auth: invalid/missing proof rejected (401) and OTP replay rejected after use', async () => {
  const phone = '9810001111';
  const resNoProof = await requestJson('POST', '/api/auth/login', { phone, role: 'rider' });
  assert.equal(resNoProof.status, 401);
  assert.equal(resNoProof.body.success, false);

  const resBadToken = await requestJson('POST', '/api/auth/login', {
    phone,
    role: 'rider',
    firebaseIdToken: 'not.a.valid.jwt'
  });
  assert.equal(resBadToken.status, 401);
  assert.equal(resBadToken.body.success, false);

  // Valid OTP login succeeds once, then replay fails
  setServerOtp(phone, '482910', 5 * 60 * 1000, 'rider_login');
  const resOk = await requestJson('POST', '/api/auth/login', {
    phone,
    name: 'Test Rider One',
    role: 'rider',
    otp: '482910'
  });
  assert.equal(resOk.status, 200);
  assert.equal(resOk.body.success, true);
  assert.ok(resOk.body.token);
  assert.equal(resOk.body.user.role, 'rider');
  assert.equal(resOk.body.rider.kycStatus, 'NOT_SUBMITTED');

  const resReplay = await requestJson('POST', '/api/auth/login', {
    phone,
    role: 'rider',
    otp: '482910'
  });
  assert.equal(resReplay.status, 401);
});

test('Rider Auth: resend OTP supersedes previous OTP and preserves existing KYC status', async () => {
  const db = readDb();
  const phone = '9810002222';
  const userId = 'usr_rider_pending_1';
  db.users.push({ id: userId, name: 'Pending Rider', phone, role: 'rider', permanentRiderId: 'INDF-RD-22221' });
  db.riders.push({
    userId,
    phone,
    name: 'Pending Rider',
    permanentRiderId: 'INDF-RD-22221',
    kycStatus: 'PENDING',
    isOnline: false,
    isBlocked: false
  });
  writeDb(db);

  setServerOtp(phone, '111222', 5 * 60 * 1000, 'rider_login');
  setServerOtp(phone, '333444', 5 * 60 * 1000, 'rider_login');

  const oldRes = await requestJson('POST', '/api/auth/login', { phone, role: 'rider', otp: '111222' });
  assert.equal(oldRes.status, 401);

  const newRes = await requestJson('POST', '/api/auth/login', { phone, role: 'rider', otp: '333444' });
  assert.equal(newRes.status, 200);
  assert.equal(newRes.body.rider.kycStatus, 'PENDING');
  assert.equal(newRes.body.permanentRiderId, 'INDF-RD-22221');
});

test('Rider Session & Revocation: logout revokes JWT and blocks subsequent status/toggle calls', async () => {
  const db = readDb();
  const phone = '9810003333';
  const user = { id: 'usr_rider_approved_1', name: 'Approved Rider', phone, role: 'rider', permanentRiderId: 'INDF-RD-33331' };
  db.users.push(user);
  db.riders.push({
    userId: user.id,
    phone,
    name: user.name,
    permanentRiderId: user.permanentRiderId,
    panNumber: 'ABCDE1234F',
    kycStatus: 'APPROVED',
    isOnline: false,
    isBlocked: false
  });
  writeDb(db);

  const token = generateUserJwt(user);
  const statusOk = await requestJson('GET', `/api/kyc/status?phone=${phone}&userId=${user.id}`, null, {
    Authorization: `Bearer ${token}`
  });
  assert.equal(statusOk.status, 200);
  assert.equal(statusOk.body.rider.kycStatus, 'APPROVED');
  assert.equal(statusOk.body.rider.panNumber, 'ABCDE1234F');

  const dashOk = await requestJson('GET', `/api/rider/dashboard-stats?userId=${user.id}&phone=${phone}`, null, {
    Authorization: `Bearer ${token}`
  });
  assert.equal(dashOk.status, 200);

  const logoutRes = await requestJson('POST', '/api/auth/logout', { token }, {
    Authorization: `Bearer ${token}`
  });
  assert.equal(logoutRes.status, 200);

  const statusAfterLogout = await requestJson('GET', `/api/kyc/status?phone=${phone}&userId=${user.id}`, null, {
    Authorization: `Bearer ${token}`
  });
  assert.equal(statusAfterLogout.status, 200);
  assert.equal(statusAfterLogout.body.rider.panNumber, undefined);

  const dashAfterLogout = await requestJson('GET', `/api/rider/dashboard-stats?userId=${user.id}&phone=${phone}`, null, {
    Authorization: `Bearer ${token}`
  });
  assert.equal(dashAfterLogout.status, 401);

  const toggleAfterLogout = await requestJson('POST', '/api/rider/toggle-status', {
    userId: user.id,
    phone,
    isOnline: true
  }, { Authorization: `Bearer ${token}` });
  assert.equal(toggleAfterLogout.status, 401);
});

test('Rider Security: expired JWT, wrong-role tokens, unapproved KYC, and blocked riders cannot go online or login', async () => {
  const db = readDb();
  const approvedPhone = '9810004444';
  const approvedUser = { id: 'usr_rider_appr_2', name: 'Approved Two', phone: approvedPhone, role: 'rider', permanentRiderId: 'INDF-RD-44441' };
  const pendingUser = { id: 'usr_rider_pend_2', name: 'Pending Two', phone: '9810005555', role: 'rider', permanentRiderId: 'INDF-RD-55551' };
  const blockedUser = { id: 'usr_rider_blk_2', name: 'Blocked Two', phone: '9810006666', role: 'rider', permanentRiderId: 'INDF-RD-66661' };
  const custUser = { id: 'usr_cust_1', name: 'Cust One', phone: '9810007777', role: 'customer' };

  db.users.push(approvedUser, pendingUser, blockedUser, custUser);
  db.riders.push(
    { userId: approvedUser.id, phone: approvedPhone, name: approvedUser.name, permanentRiderId: approvedUser.permanentRiderId, kycStatus: 'APPROVED', isOnline: false, isBlocked: false },
    { userId: pendingUser.id, phone: pendingUser.phone, name: pendingUser.name, permanentRiderId: pendingUser.permanentRiderId, kycStatus: 'PENDING', isOnline: false, isBlocked: false },
    { userId: blockedUser.id, phone: blockedUser.phone, name: blockedUser.name, permanentRiderId: blockedUser.permanentRiderId, kycStatus: 'APPROVED', isOnline: false, isBlocked: true }
  );
  writeDb(db);

  // Expired JWT rejected on authenticated Rider endpoints
  const expiredToken = jwt.sign({ id: approvedUser.id, role: 'rider', phone: approvedPhone }, getJwtSecret(), { expiresIn: -10 });
  const expRes = await requestJson('GET', `/api/rider/dashboard-stats?userId=${approvedUser.id}&phone=${approvedPhone}`, null, { Authorization: `Bearer ${expiredToken}` });
  assert.equal(expRes.status, 401);

  // Wrong-role token
  const custToken = generateUserJwt(custUser);
  const wrongRoleRes = await requestJson('POST', '/api/rider/toggle-status', { userId: approvedUser.id, isOnline: true }, { Authorization: `Bearer ${custToken}` });
  assert.equal(wrongRoleRes.status, 403);

  // Customer phone cannot log in as rider
  setServerOtp(custUser.phone, '555666', 5 * 60 * 1000, 'rider_login');
  const crossRoleLogin = await requestJson('POST', '/api/auth/login', { phone: custUser.phone, role: 'rider', otp: '555666' });
  assert.equal(crossRoleLogin.status, 403);

  // Pending rider cannot go online
  const pendingToken = generateUserJwt(pendingUser);
  const pendToggle = await requestJson('POST', '/api/rider/toggle-status', { userId: pendingUser.id, phone: pendingUser.phone, isOnline: true }, { Authorization: `Bearer ${pendingToken}` });
  assert.equal(pendToggle.status, 403);

  // Blocked rider cannot log in or go online
  setServerOtp(blockedUser.phone, '777888', 5 * 60 * 1000, 'rider_login');
  const blockedLogin = await requestJson('POST', '/api/auth/login', { phone: blockedUser.phone, role: 'rider', otp: '777888' });
  assert.equal(blockedLogin.status, 403);

  const blockedToken = generateUserJwt(blockedUser);
  const blockedToggle = await requestJson('POST', '/api/rider/toggle-status', { userId: blockedUser.id, phone: blockedUser.phone, isOnline: true }, { Authorization: `Bearer ${blockedToken}` });
  assert.equal(blockedToggle.status, 403);

  // Approved unblocked rider CAN go online
  const apprToken = generateUserJwt(approvedUser);
  const apprToggle = await requestJson('POST', '/api/rider/toggle-status', { userId: approvedUser.id, phone: approvedPhone, isOnline: true }, { Authorization: `Bearer ${apprToken}` });
  assert.equal(apprToggle.status, 200);
  assert.equal(apprToggle.body.isOnline, true);
});

test('Rider Frontend & WebView: reCAPTCHA lifecycle, re-entrancy guards, error messages, JWT decode & 401 purge', () => {
  const html = fs.readFileSync(path.join(__dirname, '../../apps/indfood-rider/assets/index.html'), 'utf8');
  const mainActivity = fs.readFileSync(path.join(__dirname, '../../apps/indfood-rider/src/com/indfood/rider/MainActivity.java'), 'utf8');

  assert.equal(html.includes('Kripya Email/Password ya Google Login use karein'), false, 'Misleading fallback message must be removed');
  assert.equal(html.includes('id="recaptcha-container" style="display:none;"'), false, 'reCAPTCHA container must not use display:none');
  assert.ok(html.includes('function resetRiderRecaptcha()'));
  assert.ok(html.includes('function ensureRiderRecaptcha()'));
  assert.ok(html.includes('isRiderSendingOtp'));
  assert.ok(html.includes('isRiderVerifyingOtp'));
  assert.ok(html.includes('function decodeJwtPayloadSafe(token)'));
  assert.ok(html.includes('kycData._status === 401'));
  assert.ok(mainActivity.includes('setAcceptCookie(true)'));
  assert.ok(mainActivity.includes('setAcceptThirdPartyCookies(mWebView, true)'));
  assert.ok(mainActivity.includes('setJavaScriptCanOpenWindowsAutomatically(false)'));
  assert.equal(mainActivity.includes('setJavaScriptCanOpenWindowsAutomatically(true)'), false);
  assert.ok(mainActivity.includes('MIXED_CONTENT_NEVER_ALLOW'));
  assert.equal(mainActivity.includes('MIXED_CONTENT_COMPATIBILITY_MODE'), false);
  assert.ok(mainActivity.includes('isForMainFrame()'));
  assert.ok(mainActivity.includes('isTrustedBridgeOrigin()'));
  assert.ok(mainActivity.includes('url.startsWith("http://localhost:8888/")'));
});
