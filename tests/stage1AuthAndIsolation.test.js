const { testDbFile } = require('./testDbIsolation');
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');

require('dotenv').config({ path: path.join(__dirname, '../.env') });

const { readDb, writeDb } = require('../src/models/db');
const { getJwtSecret } = require('../src/config/jwt');
const authController = require('../src/controllers/authController');
const kycController = require('../src/controllers/kycController');
const orderController = require('../src/controllers/orderController');
const restaurantController = require('../src/controllers/restaurantController');
const adminController = require('../src/controllers/adminController');
const sessionManager = require('../src/services/sessionManager');
const { verifyFirebaseIdToken, verifyGoogleIdToken } = require('../src/utils/authTokenVerifier');

function mockReqRes(options = {}) {
  let statusCode = 200;
  let responseData = null;

  const req = {
    body: options.body || {},
    query: options.query || {},
    params: options.params || {},
    headers: options.headers || {},
    io: options.io || null
  };

  const res = {
    status(code) {
      statusCode = code;
      return this;
    },
    json(data) {
      responseData = data;
      return this;
    },
    getStatusCode: () => statusCode,
    getResponse: () => responseData
  };

  return { req, res };
}

function generateTestCertPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  });
  return { publicKey, privateKey };
}

async function runStage1AuthAndIsolationTests() {
  console.log('================================================================');
  console.log('  INDFOOD STAGE 1 AUTHENTICATION & ISOLATION VERIFICATION SUITE');
  console.log('================================================================\n');

  let passed = 0;
  let failed = 0;

  function testAssert(cond, title, evidence = '') {
    if (cond) {
      passed++;
      console.log(`[PASS] ${passed + failed}. ${title}`);
      if (evidence) console.log(`       Evidence: ${evidence}`);
    } else {
      failed++;
      console.error(`[FAIL] ${passed + failed}. ${title}`);
      if (evidence) console.error(`       Evidence: ${evidence}`);
    }
  }

  const dbBackup = readDb();

  try {
    // -----------------------------------------------------------------------
    // Setup isolated test entities
    // -----------------------------------------------------------------------
    const custPhone = '9810000101';
    const custEmail = 's1_cust@indfood.app';
    const custPass = 'Cust@1234';
    const custId = 'usr_s1_cust_1';

    const custBPhone = '9810000102';
    const custBEmail = 's1_cust_b@indfood.app';
    const custBId = 'usr_s1_cust_b';

    const riderPhone = '9810000201';
    const riderEmail = 's1_rider@indfood.app';
    const riderId = 'usr_s1_rider_1';

    const riderBPhone = '9810000202';
    const riderBId = 'usr_s1_rider_b';

    const restPhone = '9810000301';
    const restEmail = 's1_rest@indfood.app';
    const restId = 'rest_s1_1';
    const restUserId = 'usr_s1_rest_1';

    const googleOnlyEmail = 's1_google_only@indfood.app';
    const googleOnlyId = 'usr_s1_google_1';

    const adminEmail = (process.env.ADMIN_EMAIL || 'admin_s1@indfood.app').toLowerCase().trim();
    const adminPhone = (process.env.ADMIN_PHONE || '9999999999').replace(/\D/g, '').slice(-10);

    const db = readDb();
    db.users = (db.users || []).filter(u => ![custId, custBId, riderId, riderBId, restUserId, googleOnlyId].includes(u.id) && u.phone !== '9810000999');
    if (adminEmail && !db.users.some(u => u.email && u.email.toLowerCase().trim() === adminEmail)) {
      db.users.push({
        id: 'usr_s1_admin',
        name: 'Master Admin',
        phone: adminPhone,
        email: adminEmail,
        role: 'admin',
        createdAt: new Date().toISOString()
      });
    }
    db.riders = (db.riders || []).filter(r => ![riderId, riderBId].includes(r.userId) && r.phone !== '9810000999');
    db.restaurants = (db.restaurants || []).filter(r => r.id !== restId && r.phone !== '9810000888');

    const salt = bcrypt.genSaltSync(10);
    db.users.push(
      {
        id: custId,
        name: 'Stage1 Customer A',
        phone: custPhone,
        email: custEmail,
        password: bcrypt.hashSync(custPass, salt),
        role: 'customer',
        createdAt: new Date().toISOString()
      },
      {
        id: custBId,
        name: 'Stage1 Customer B',
        phone: custBPhone,
        email: custBEmail,
        password: bcrypt.hashSync(custPass, salt),
        role: 'customer',
        createdAt: new Date().toISOString()
      },
      {
        id: googleOnlyId,
        name: 'Google Only User',
        phone: '9810000103',
        email: googleOnlyEmail,
        googleAuth: true,
        role: 'customer',
        createdAt: new Date().toISOString()
      },
      {
        id: riderId,
        name: 'Stage1 Rider A',
        phone: riderPhone,
        email: riderEmail,
        password: bcrypt.hashSync(custPass, salt),
        role: 'rider',
        permanentRiderId: 'S1RD10000001',
        createdAt: new Date().toISOString()
      },
      {
        id: riderBId,
        name: 'Stage1 Rider B',
        phone: riderBPhone,
        email: 's1_rider_b@indfood.app',
        role: 'rider',
        permanentRiderId: 'S1RD10000002',
        createdAt: new Date().toISOString()
      },
      {
        id: restUserId,
        name: 'Stage1 Rest Owner',
        phone: restPhone,
        email: restEmail,
        password: bcrypt.hashSync(custPass, salt),
        role: 'restaurant',
        restaurantId: restId,
        createdAt: new Date().toISOString()
      }
    );

    db.riders.push(
      {
        userId: riderId,
        phone: riderPhone,
        email: riderEmail,
        name: 'Stage1 Rider A',
        permanentRiderId: 'S1RD10000001',
        kycStatus: 'APPROVED',
        isOnline: false,
        panNumber: 'ABCDE1111F',
        bankDetails: { accountNumber: '999988887777', ifsc: 'SBIN0001111' },
        createdAt: new Date().toISOString()
      },
      {
        userId: riderBId,
        phone: riderBPhone,
        email: 's1_rider_b@indfood.app',
        name: 'Stage1 Rider B',
        permanentRiderId: 'S1RD10000002',
        kycStatus: 'PENDING',
        isOnline: false,
        createdAt: new Date().toISOString()
      }
    );

    db.restaurants.push({
      id: restId,
      name: 'Stage1 Kitchen',
      phone: restPhone,
      ownerEmail: restEmail,
      userId: restUserId,
      ownerId: restUserId,
      verificationStatus: 'APPROVED',
      isApproved: true,
      isActive: true,
      isOpen: true,
      latitude: 22.7196,
      longitude: 75.8577,
      menu: [{ id: 's1_dish_1', name: 'Thali', price: 180 }]
    });
    writeDb(db);

    const custToken = authController.generateUserJwt({ id: custId, phone: custPhone, email: custEmail, role: 'customer', name: 'Stage1 Customer A' });
    const riderToken = authController.generateUserJwt({ id: riderId, phone: riderPhone, email: riderEmail, role: 'rider', permanentRiderId: 'S1RD10000001', name: 'Stage1 Rider A' });
    const riderBToken = authController.generateUserJwt({ id: riderBId, phone: riderBPhone, role: 'rider', permanentRiderId: 'S1RD10000002', name: 'Stage1 Rider B' });
    const adminToken = authController.generateUserJwt({ id: 'usr_admin_1', phone: adminPhone, email: adminEmail, role: 'admin', name: 'Master Admin' });

    // -----------------------------------------------------------------------
    // 1. Firebase & Google ID Token Verification (Cryptographic RS256)
    // -----------------------------------------------------------------------
    console.log('--- 1. Firebase & Google ID Token Verification ---');
    const { publicKey, privateKey } = generateTestCertPair();
    const projectId = (process.env.FIREBASE_PROJECT_ID || 'indfood-5f510').trim();
    const kid = 'test-key-1';
    const mockCertFetcher = async () => ({ [kid]: publicKey });

    const validFbToken = jwt.sign(
      {
        sub: 'fb_uid_123',
        phone_number: `+91${custPhone}`,
        email: custEmail,
        email_verified: true,
        firebase: { sign_in_provider: 'phone' }
      },
      privateKey,
      {
        algorithm: 'RS256',
        keyid: kid,
        audience: projectId,
        issuer: `https://securetoken.google.com/${projectId}`,
        expiresIn: '5m'
      }
    );
    const fbOk = await verifyFirebaseIdToken(validFbToken, mockCertFetcher);
    testAssert(
      fbOk.valid === true && fbOk.phoneNumber === custPhone && fbOk.uid === 'fb_uid_123',
      'Valid RS256 Firebase ID token passes cryptographic verification',
      `Valid: ${fbOk.valid}, Phone: ${fbOk.phoneNumber}`
    );

    const wrongIssFbToken = jwt.sign(
      { sub: 'fb_uid_123', phone_number: `+91${custPhone}` },
      privateKey,
      { algorithm: 'RS256', keyid: kid, audience: projectId, issuer: 'https://evil.example.com', expiresIn: '5m' }
    );
    const fbWrongIss = await verifyFirebaseIdToken(wrongIssFbToken, mockCertFetcher);
    testAssert(!fbWrongIss.valid, 'Firebase ID token with wrong issuer is rejected', fbWrongIss.reason);

    const unverifiedGoogleFbToken = jwt.sign(
      { sub: 'fb_uid_g1', email: custEmail, email_verified: false },
      privateKey,
      { algorithm: 'RS256', keyid: kid, audience: projectId, issuer: `https://securetoken.google.com/${projectId}`, expiresIn: '5m' }
    );
    const gUnverified = await verifyGoogleIdToken(unverifiedGoogleFbToken, mockCertFetcher);
    testAssert(!gUnverified.valid, 'Google/Firebase token with email_verified=false is rejected', gUnverified.reason);

    const directGoogleToken = jwt.sign(
      { sub: 'g_sub_1', email: custEmail, email_verified: true },
      privateKey,
      { algorithm: 'RS256', keyid: kid, audience: 'test-client-id.apps.googleusercontent.com', issuer: 'https://accounts.google.com', expiresIn: '5m' }
    );
    const savedClientId = process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_ID;
    const gNoConfig = await verifyGoogleIdToken(directGoogleToken, mockCertFetcher);
    testAssert(!gNoConfig.valid, 'Direct Google OAuth2 token fails closed when GOOGLE_CLIENT_ID is unset', gNoConfig.reason);

    process.env.GOOGLE_CLIENT_ID = 'test-client-id.apps.googleusercontent.com';
    const gWithConfig = await verifyGoogleIdToken(directGoogleToken, mockCertFetcher);
    if (savedClientId === undefined) delete process.env.GOOGLE_CLIENT_ID;
    else process.env.GOOGLE_CLIENT_ID = savedClientId;
    testAssert(gWithConfig.valid && gWithConfig.email === custEmail, 'Direct Google OAuth2 token succeeds when GOOGLE_CLIENT_ID matches', gWithConfig.email);

    // -----------------------------------------------------------------------
    // 2. Passwordless Bypass, Unverified Account Creation & OTP Replay
    // -----------------------------------------------------------------------
    console.log('\n--- 2. Unverified Account Creation, Passwordless Bypass & OTP Handling ---');

    {
      const { req, res } = mockReqRes({ body: { email: googleOnlyEmail, password: 'any', role: 'customer' } });
      authController.loginEmail(req, res);
      testAssert(res.getStatusCode() === 401, 'Passwordless/Google-only account cannot log in via password endpoint', `Status: ${res.getStatusCode()}`);
    }

    {
      const { req, res } = mockReqRes({ body: { email: 'nonexistent_s1@indfood.app', password: 'pass', role: 'customer' } });
      authController.loginEmail(req, res);
      testAssert(res.getStatusCode() === 404, 'Non-existent email login returns 404 without synthesizing account', `Status: ${res.getStatusCode()}`);
    }

    {
      const { req, res } = mockReqRes({ body: { phone: '9810000999', name: 'Fake', role: 'customer', firebaseUid: 'raw_uid_bypass' } });
      await authController.loginOrRegister(req, res);
      testAssert(res.getStatusCode() === 401, 'Raw firebaseUid without signed Firebase ID token is rejected (401)', `Status: ${res.getStatusCode()}`);
    }

    {
      const { req, res } = mockReqRes({ body: { email: custEmail, role: 'customer' } });
      await authController.googleLogin(req, res);
      testAssert(res.getStatusCode() === 401, 'Google login with raw email only (no signed token) is rejected (401)', `Status: ${res.getStatusCode()}`);
    }

    {
      const { req, res } = mockReqRes({
        body: { name: 'Unverified User', phone: '9810000999', email: 'unverified_s1@indfood.app', password: 'Password1', role: 'customer' }
      });
      await authController.registerUser(req, res);
      testAssert(res.getStatusCode() === 401, 'Register without verified OTP/Firebase proof is rejected (401)', `Status: ${res.getStatusCode()}`);
    }

    {
      const { req, res } = mockReqRes({ body: { phone: riderPhone } });
      await kycController.riderLogin(req, res);
      testAssert(res.getStatusCode() === 401, 'Rider login without OTP/Firebase proof is rejected (401)', `Status: ${res.getStatusCode()}`);
    }

    {
      const { req, res } = mockReqRes({ body: { name: 'Unauth Kitchen', phone: '9810000888', ownerEmail: 'unauth_rest@indfood.app' } });
      await restaurantController.registerRestaurant(req, res);
      testAssert(res.getStatusCode() === 401, 'Restaurant registration without proof/session is rejected (401)', `Status: ${res.getStatusCode()}`);
    }

    // OTP single-use replay & 5-attempt lockout & reset-password session revocation
    {
      const replayEmail = 's1_otp_replay@indfood.app';
      authController.setServerOtp(replayEmail, '654321', 60000, 'verification');
      const { req: r1, res: res1 } = mockReqRes({ body: { email: replayEmail, otp: '654321' } });
      authController.verifyOtp(r1, res1);
      const { req: r2, res: res2 } = mockReqRes({ body: { email: replayEmail, otp: '654321' } });
      authController.verifyOtp(r2, res2);
      testAssert(
        res1.getStatusCode() === 200 && res2.getStatusCode() === 400,
        'OTP verification is strictly single-use (replay fails with 400)',
        `First: ${res1.getStatusCode()}, Replay: ${res2.getStatusCode()}`
      );

      authController.setServerOtp(replayEmail, '112233', 60000, 'verification');
      for (let i = 0; i < 5; i++) {
        const { req: rw, res: resw } = mockReqRes({ body: { email: replayEmail, otp: '000000' } });
        authController.verifyOtp(rw, resw);
      }
      const { req: rAfterLock, res: resAfterLock } = mockReqRes({ body: { email: replayEmail, otp: '112233' } });
      authController.verifyOtp(rAfterLock, resAfterLock);
      testAssert(
        resAfterLock.getStatusCode() === 400,
        'OTP is invalidated after 5 failed attempts (brute-force lockout)',
        `Post-lockout status: ${resAfterLock.getStatusCode()}`
      );
    }

    {
      const resetTestToken = authController.generateUserJwt({ id: custBId, phone: custBPhone, email: custBEmail, role: 'customer' });
      authController.setServerOtp(custBEmail, '778899', 60000, 'reset_password');
      const { req, res } = mockReqRes({ body: { email: custBEmail, otp: '778899', newPassword: 'NewPass@99' } });
      authController.resetPassword(req, res);
      const decodedResetTok = jwt.verify(resetTestToken, getJwtSecret());
      testAssert(
        res.getStatusCode() === 200 && sessionManager.isTokenRevoked(resetTestToken, decodedResetTok),
        'Password reset succeeds with valid OTP and revokes prior user sessions',
        `Status: ${res.getStatusCode()}, Revoked: ${sessionManager.isTokenRevoked(resetTestToken, decodedResetTok)}`
      );
    }

    // -----------------------------------------------------------------------
    // 3. Role Escalation, Account Takeover & Admin Isolation
    // -----------------------------------------------------------------------
    console.log('\n--- 3. Role Escalation, Account Overwrite & Admin Isolation ---');

    {
      authController.setServerOtp('9810000999', '334455', 60000, 'register');
      const { req, res } = mockReqRes({
        body: { name: 'Fake Admin', phone: '9810000999', email: 'fake_adm@indfood.app', password: 'Password1', role: 'admin', otp: '334455' }
      });
      await authController.registerUser(req, res);
      testAssert(res.getStatusCode() === 403, 'Public registration with role=admin is blocked (403)', `Status: ${res.getStatusCode()}`);
    }

    {
      const { req, res } = mockReqRes({ body: { email: custEmail, password: custPass, role: 'rider' } });
      authController.loginEmail(req, res);
      testAssert(res.getStatusCode() === 403, 'Customer logging in as role=rider is blocked (403)', `Status: ${res.getStatusCode()}`);
    }

    {
      // Attacker uses their own email OTP trying to claim existing restaurant phone
      const attackerEmail = 'attacker_s1@indfood.app';
      authController.setServerOtp(attackerEmail, '556677', 60000, 'register');
      const { req, res } = mockReqRes({
        body: { name: 'Hijacked Rest', phone: restPhone, ownerEmail: attackerEmail, otp: '556677' }
      });
      await restaurantController.registerRestaurant(req, res);
      testAssert(res.getStatusCode() === 403, 'Attacker cannot hijack existing restaurant phone using own email OTP (403)', `Status: ${res.getStatusCode()}`);
    }

    {
      // Admin public forgot-password & reset-password blocked
      const { req: reqFp, res: resFp } = mockReqRes({ body: { email: adminEmail } });
      authController.forgotPassword(reqFp, resFp);
      const { req: reqRp, res: resRp } = mockReqRes({ body: { email: adminEmail, otp: '123456', newPassword: 'hackedpassword' } });
      authController.resetPassword(reqRp, resRp);
      testAssert(
        resFp.getStatusCode() === 403 && resRp.getStatusCode() === 403,
        'Admin forgot-password and reset-password via public endpoints are blocked (403)',
        `Forgot: ${resFp.getStatusCode()}, Reset: ${resRp.getStatusCode()}`
      );
    }

    {
      // Admin login isolation
      const { req: reqNonAdm, res: resNonAdm } = mockReqRes({ body: { email: custEmail, password: custPass } });
      await adminController.adminLogin(reqNonAdm, resNonAdm);
      testAssert(resNonAdm.getStatusCode() === 403, 'Non-admin identity rejected at /api/admin/login (403)', `Status: ${resNonAdm.getStatusCode()}`);

      const { req: reqBadSec, res: resBadSec } = mockReqRes({ body: { adminSecret: 'wrong_secret_key_value' } });
      await adminController.adminLogin(reqBadSec, resBadSec);
      testAssert(resBadSec.getStatusCode() === 401, 'Invalid adminSecret rejected at /api/admin/login (401)', `Status: ${resBadSec.getStatusCode()}`);

      if (adminEmail) {
        const { req: reqOtpSend, res: resOtpSend } = mockReqRes({ body: { email: adminEmail } });
        await adminController.sendAdminOtp(reqOtpSend, resOtpSend);
        testAssert(resOtpSend.getStatusCode() === 200 && resOtpSend.getResponse()?.otp === undefined, 'Admin send-otp succeeds for configured ADMIN_EMAIL without leaking OTP', `Status: ${resOtpSend.getStatusCode()}`);
      }
    }

    // -----------------------------------------------------------------------
    // 4. Unauthenticated Order Creation, Profile Ownership & Rider KYC Ownership
    // -----------------------------------------------------------------------
    console.log('\n--- 4. Order Token Minting, Profile Ownership & Rider KYC Ownership ---');

    {
      const { req, res } = mockReqRes({
        body: {
          customerId: 'cust_' + custPhone,
          customerName: 'Unauth',
          customerPhone: custPhone,
          restaurantId: restId,
          items: [{ id: 's1_dish_1', name: 'Thali', price: 180, quantity: 1 }],
          paymentMethod: 'COD'
        }
      });
      await orderController.createOrder(req, res);
      testAssert(
        res.getStatusCode() === 401 && !res.getResponse()?.token && !res.getResponse()?.customerToken,
        'Unauthenticated order creation is rejected (401) and cannot mint tokens',
        `Status: ${res.getStatusCode()}`
      );
    }

    {
      const { req, res } = mockReqRes({
        headers: { authorization: `Bearer ${custToken}` },
        body: {
          customerId: custBId,
          customerName: 'Spoofed',
          customerPhone: custBPhone,
          restaurantId: restId,
          items: [{ id: 's1_dish_1', name: 'Thali', price: 180, quantity: 1 }],
          paymentMethod: 'COD'
        }
      });
      await orderController.createOrder(req, res);
      testAssert(res.getStatusCode() === 403, 'Customer A cannot create order spoofing Customer B phone/id (403)', `Status: ${res.getStatusCode()}`);
    }

    {
      const { req, res } = mockReqRes({
        headers: { authorization: `Bearer ${custToken}` },
        body: {
          customerId: custId,
          customerName: 'Stage1 Customer A',
          customerPhone: custPhone,
          restaurantId: restId,
          items: [{ id: 's1_dish_1', name: 'Thali', price: 180, quantity: 1 }],
          paymentMethod: 'COD'
        }
      });
      await orderController.createOrder(req, res);
      const body = res.getResponse();
      testAssert(
        res.getStatusCode() === 200 && body.success && !body.token && !body.customerToken,
        'Authenticated customer creates order (200) without minting extra tokens',
        `Status: ${res.getStatusCode()}, OrderId: ${body.order?.orderId}`
      );
    }

    // Profile ownership
    {
      const { req: reqNoTok, res: resNoTok } = mockReqRes({ params: { userId: custId } });
      authController.getUserProfile(reqNoTok, resNoTok);
      testAssert(resNoTok.getStatusCode() === 401, 'GET /api/auth/profile/:userId rejects unauthenticated request (401)', `Status: ${resNoTok.getStatusCode()}`);

      const { req: reqOther, res: resOther } = mockReqRes({
        params: { userId: custBId },
        headers: { authorization: `Bearer ${custToken}` }
      });
      authController.getUserProfile(reqOther, resOther);
      testAssert(resOther.getStatusCode() === 403, 'Customer A cannot read Customer B profile (403)', `Status: ${resOther.getStatusCode()}`);

      const { req: reqSelf, res: resSelf } = mockReqRes({
        params: { userId: custId },
        headers: { authorization: `Bearer ${custToken}` }
      });
      authController.getUserProfile(reqSelf, resSelf);
      testAssert(resSelf.getStatusCode() === 200 && resSelf.getResponse()?.user?.id === custId && !resSelf.getResponse()?.user?.password, 'Customer A reads own sanitized profile (200)', `Status: ${resSelf.getStatusCode()}`);

      const { req: reqAdmProf, res: resAdmProf } = mockReqRes({
        params: { userId: custBId },
        headers: { authorization: `Bearer ${adminToken}` }
      });
      authController.getUserProfile(reqAdmProf, resAdmProf);
      testAssert(resAdmProf.getStatusCode() === 200, 'Admin reads target profile (200)', `Status: ${resAdmProf.getStatusCode()}`);
    }

    // Rider KYC authentication, ownership & PII sanitization
    {
      const { req: reqUnauthKyc, res: resUnauthKyc } = mockReqRes({
        body: { name: 'Anon Rider', phone: '9810000999', panNumber: 'ABCDE1234F', dob: '1998-01-01', bikeNumber: 'RJ14-0001' }
      });
      await kycController.submitKyc(reqUnauthKyc, resUnauthKyc);
      testAssert(resUnauthKyc.getStatusCode() === 401, 'Unauthenticated KYC submission rejected (401)', `Status: ${resUnauthKyc.getStatusCode()}`);

      const { req: reqCrossRiderKyc, res: resCrossRiderKyc } = mockReqRes({
        headers: { authorization: `Bearer ${riderToken}` },
        body: { name: 'Hijack Rider B', phone: riderBPhone, panNumber: 'ABCDE9999F', dob: '1998-01-01', bikeNumber: 'RJ14-9999' }
      });
      await kycController.submitKyc(reqCrossRiderKyc, resCrossRiderKyc);
      testAssert(resCrossRiderKyc.getStatusCode() === 401, 'Rider A cannot submit/overwrite Rider B KYC (401)', `Status: ${resCrossRiderKyc.getStatusCode()}`);

      const { req: reqCustKycTok, res: resCustKycTok } = mockReqRes({
        headers: { authorization: `Bearer ${custToken}` },
        body: { name: 'Escalate', phone: '9810000999', panNumber: 'ABCDE1234F', dob: '1998-01-01', bikeNumber: 'RJ14-0002' }
      });
      await kycController.submitKyc(reqCustKycTok, resCustKycTok);
      testAssert(resCustKycTok.getStatusCode() === 401, 'Customer JWT cannot be used to submit Rider KYC (401)', `Status: ${resCustKycTok.getStatusCode()}`);

      const { req: reqOwnKyc, res: resOwnKyc } = mockReqRes({
        headers: { authorization: `Bearer ${riderBToken}` },
        body: { name: 'Stage1 Rider B Updated', phone: riderBPhone, panNumber: 'ABCDE2222F', dob: '1998-01-01', bikeNumber: 'RJ14-2222' }
      });
      await kycController.submitKyc(reqOwnKyc, resOwnKyc);
      testAssert(resOwnKyc.getStatusCode() === 200 && resOwnKyc.getResponse()?.kycStatus === 'PENDING', 'Authenticated Rider B updates own KYC (200)', `Status: ${resOwnKyc.getStatusCode()}`);

      const { req: reqStatNoAuth, res: resStatNoAuth } = mockReqRes({ query: { phone: riderPhone } });
      kycController.getRiderStatus(reqStatNoAuth, resStatNoAuth);
      const rNoAuth = resStatNoAuth.getResponse()?.rider;
      testAssert(
        resStatNoAuth.getStatusCode() === 200 && !rNoAuth?.panNumber && !rNoAuth?.bankDetails,
        'Unauthenticated GET /kyc/status strips PAN & bankDetails PII',
        `Status: ${resStatNoAuth.getStatusCode()}, panNumber exposed: ${Boolean(rNoAuth?.panNumber)}`
      );

      const { req: reqStatAuth, res: resStatAuth } = mockReqRes({
        query: { phone: riderPhone },
        headers: { authorization: `Bearer ${riderToken}` }
      });
      kycController.getRiderStatus(reqStatAuth, resStatAuth);
      const rAuth = resStatAuth.getResponse()?.rider;
      testAssert(
        resStatAuth.getStatusCode() === 200 && rAuth?.panNumber === 'ABCDE1111F',
        'Authenticated Rider A receives full KYC status on GET /kyc/status',
        `Status: ${resStatAuth.getStatusCode()}, panNumber present: ${Boolean(rAuth?.panNumber)}`
      );
    }

    // -----------------------------------------------------------------------
    // 5. Frontend Remediation Integrity (All 4 Apps)
    // -----------------------------------------------------------------------
    console.log('\n--- 5. Frontend Auth Proof & Demo OTP Cleanup Verification ---');
    const apps = ['indfood-customer', 'indfood-rider', 'indfood-restaurant', 'indfood-admin'];
    for (const app of apps) {
      const html = fs.readFileSync(path.join(__dirname, `../../apps/${app}/assets/index.html`), 'utf8');
      const noDemoOtp = !html.includes("fallbackOtp: '123456'") && !html.includes('Auto/Demo OTP: 123456');
      const sendsFbToken = html.includes('firebaseIdToken');
      const failsClosedOnSmsErr = html.includes('if (!firebaseSuccess)');
      testAssert(
        noDemoOtp && sendsFbToken && failsClosedOnSmsErr,
        `${app}: Demo OTP fallbacks removed, Firebase token sent, SMS failure fails closed`,
        `noDemoOtp=${noDemoOtp}, sendsFbToken=${sendsFbToken}, failsClosed=${failsClosedOnSmsErr}`
      );
    }
  } finally {
    writeDb(dbBackup);
  }

  console.log('\n================================================================');
  console.log(`TEST SUMMARY: ${passed}/${passed + failed} TESTS PASSED`);
  console.log('================================================================');
  if (failed > 0) process.exit(1);
}

runStage1AuthAndIsolationTests().catch(err => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
