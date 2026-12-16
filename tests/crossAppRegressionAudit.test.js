const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const http = require('http');
const express = require('express');
const bcrypt = require('bcryptjs');

require('./testDbIsolation');

const { readDb, writeDb } = require('../src/models/db');
const apiRoutes = require('../src/routes/api');
const { generateUserJwt } = require('../src/controllers/authController');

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

test('Rider KYC: malformed non-digit phone is rejected with 400 and does not collide with restaurant', async () => {
  const db = readDb();
  db.restaurants.push({
    id: 'rest_nondigit_1',
    name: 'Test Kitchen',
    phone: 'N/A',
    ownerEmail: 'nondigit@indfood.app',
    verificationStatus: 'APPROVED',
    isApproved: true
  });
  const riderUser = {
    id: 'usr_rider_nondigit',
    name: 'Valid Rider',
    phone: '9123456780',
    email: 'validrider@indfood.app',
    role: 'rider'
  };
  db.users.push(riderUser);
  writeDb(db);

  const token = generateUserJwt(riderUser);
  const res = await requestJson('POST', '/api/kyc/submit', {
    userId: riderUser.id,
    name: 'Valid Rider',
    phone: 'abcdefghij',
    panNumber: 'ABCDE1234F',
    dob: '1998-05-10',
    bikeNumber: 'RJ14AB1234'
  }, { Authorization: `Bearer ${token}` });

  assert.equal(res.status, 400);
  assert.equal(res.body.success, false);
});

test('Rider KYC: legitimate rider submits KYC successfully while restaurant phone remains protected (403)', async () => {
  const db = readDb();
  const riderUser = {
    id: 'usr_rider_legit_1',
    name: 'Legit Rider',
    phone: '9811112222',
    email: 'legitrider@indfood.app',
    role: 'rider'
  };
  db.users.push(riderUser);
  db.restaurants.push({
    id: 'rest_protected_1',
    name: 'Protected Restaurant',
    phone: '9833334444',
    ownerEmail: 'protectedrest@indfood.app',
    verificationStatus: 'APPROVED',
    isApproved: true
  });
  writeDb(db);

  const riderToken = generateUserJwt(riderUser);

  // 1. Legitimate rider succeeds
  const okRes = await requestJson('POST', '/api/kyc/submit', {
    userId: riderUser.id,
    name: 'Legit Rider',
    phone: '9811112222',
    panNumber: 'ABCDE1234F',
    dob: '1997-01-15',
    bikeNumber: 'RJ14XY9999'
  }, { Authorization: `Bearer ${riderToken}` });

  assert.equal(okRes.status, 200);
  assert.equal(okRes.body.success, true);
  assert.equal(okRes.body.kycStatus, 'PENDING');
  assert.ok(okRes.body.permanentRiderId);

  // 2. Submitting Rider KYC for a restaurant's phone is still blocked (403)
  const blockRes = await requestJson('POST', '/api/kyc/submit', {
    name: 'Attacker Rider',
    phone: '9833334444',
    panNumber: 'ABCDE1234F',
    dob: '1997-01-15',
    bikeNumber: 'RJ14XY0000'
  }, { Authorization: `Bearer ${riderToken}` });

  assert.equal(blockRes.status, 403);
  assert.match(blockRes.body.message, /restaurant/i);
});

test('Auth cross-role guard: login-email blocks rider with restaurant collision and vice versa', async () => {
  const db = readDb();
  const passHash = bcrypt.hashSync('Secret123!', 10);
  db.users.push({
    id: 'usr_cross_1',
    name: 'Cross User',
    phone: '9844445555',
    email: 'crossrest@indfood.app',
    password: passHash,
    role: 'rider'
  });
  db.restaurants.push({
    id: 'rest_cross_1',
    name: 'Cross Kitchen',
    phone: '9844445555',
    ownerEmail: 'crossrest@indfood.app',
    verificationStatus: 'APPROVED',
    isApproved: true
  });
  writeDb(db);

  const res = await requestJson('POST', '/api/auth/login-email', {
    email: 'crossrest@indfood.app',
    password: 'Secret123!',
    role: 'rider'
  });
  assert.equal(res.status, 403);
  assert.match(res.body.message, /restaurant/i);
});

test('Restaurant auth & onboarding: pending state preserved, unauthenticated register rejected (401), cross-role blocked', async () => {
  const db = readDb();
  const passHash = bcrypt.hashSync('RestPass123!', 10);
  const restUser = {
    id: 'usr_rest_pending_1',
    name: 'Pending Owner',
    phone: '9855556666',
    email: 'pendingrest@indfood.app',
    password: passHash,
    role: 'restaurant',
    restaurantId: 'rest_pending_1'
  };
  db.users.push(restUser);
  db.restaurants.push({
    id: 'rest_pending_1',
    name: 'Pending Kitchen',
    phone: '9855556666',
    ownerEmail: 'pendingrest@indfood.app',
    userId: restUser.id,
    ownerId: restUser.id,
    verificationStatus: 'PENDING_APPROVAL',
    isApproved: false,
    isOpen: false,
    menu: []
  });
  writeDb(db);

  // 1. Login returns PENDING_APPROVAL state
  const loginRes = await requestJson('POST', '/api/auth/login-email', {
    email: 'pendingrest@indfood.app',
    password: 'RestPass123!',
    role: 'restaurant'
  });
  assert.equal(loginRes.status, 200);
  assert.equal(loginRes.body.restaurant.verificationStatus, 'PENDING_APPROVAL');
  assert.equal(loginRes.body.restaurant.isApproved, false);

  // 2. Unauthenticated register fails closed (401)
  const unauthReg = await requestJson('POST', '/api/restaurants/register', {
    name: 'Unauth Kitchen',
    phone: '9866667777',
    ownerEmail: 'unauth@indfood.app'
  });
  assert.equal(unauthReg.status, 401);

  // 3. Cross-role login as rider fails (403)
  const crossLogin = await requestJson('POST', '/api/auth/login-email', {
    email: 'pendingrest@indfood.app',
    password: 'RestPass123!',
    role: 'rider'
  });
  assert.equal(crossLogin.status, 403);
});

test('Admin Google auth: backend fails closed for missing/invalid/unauthorized Google token', async () => {
  const missingRes = await requestJson('POST', '/api/admin/login', {});
  assert.equal(missingRes.status, 401);

  const invalidGoogleRes = await requestJson('POST', '/api/admin/login', {
    idToken: 'invalid.google.token'
  });
  assert.equal(invalidGoogleRes.status, 401);
});

test('Frontend HTML regression checks for Restaurant and Admin WebView fixes', () => {
  const restHtml = fs.readFileSync(path.join(__dirname, '../../apps/indfood-restaurant/assets/index.html'), 'utf8');
  assert.ok(restHtml.includes('isRestaurantApproved(myRestaurant)'), 'Restaurant applyAuthSuccess must check isRestaurantApproved');
  assert.ok(restHtml.includes('isRestaurantApproved(data.restaurant || myRestaurant)'), 'Restaurant login paths must check isRestaurantApproved before congrats');
  assert.ok(restHtml.includes('recaptchaVerifier.clear'), 'Restaurant startFirebasePhoneOtp must reset recaptchaVerifier on error');
  assert.ok(restHtml.includes('Kripya pehle Phone OTP ya Email se verify/login karein'), 'Restaurant onboarding must prompt login before unauthenticated register');

  const adminHtml = fs.readFileSync(path.join(__dirname, '../../apps/indfood-admin/assets/index.html'), 'utf8');
  assert.ok(adminHtml.includes('missing-initial-state'), 'Admin Google auth must handle missing-initial-state WebView error gracefully');
});
