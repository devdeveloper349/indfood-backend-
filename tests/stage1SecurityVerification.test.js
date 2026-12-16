require('./testDbIsolation');
const assert = require('assert');
const path = require('path');
const jwt = require('jsonwebtoken');

// Load environment for JWT secret
require('dotenv').config({ path: path.join(__dirname, '../.env') });
const { getJwtSecret } = require('../src/config/jwt');
const { readDb, writeDb } = require('../src/models/db');
const authController = require('../src/controllers/authController');
const kycController = require('../src/controllers/kycController');
const orderController = require('../src/controllers/orderController');
const adminController = require('../src/controllers/adminController');
const { generateUserJwt } = authController;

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
    send(data) {
      responseData = data;
      return this;
    },
    getStatusCode: () => statusCode,
    getResponse: () => responseData,
    getBody: () => responseData
  };

  return { req, res };
}

async function runStage1SecurityVerification() {
  console.log('====================================================');
  console.log('  INDFOOD STAGE 1 COMPREHENSIVE SECURITY VERIFICATION');
  console.log('====================================================\n');

  let passed = 0;
  let failed = 0;

  function testAssert(condition, testName, evidence = '') {
    if (condition) {
      passed++;
      console.log(`[PASS] ${passed + failed}. ${testName}`);
      if (evidence) console.log(`       Evidence: ${evidence}`);
    } else {
      failed++;
      console.error(`[FAIL] ${passed + failed}. ${testName}`);
      if (evidence) console.error(`       Evidence: ${evidence}`);
    }
  }

  const db = readDb();
  db.riders = db.riders || [];
  db.users = db.users || [];
  db.orders = db.orders || [];

  // =========================================================================
  // TASK 1: BLOCKED RIDER ENFORCEMENT
  // =========================================================================
  console.log('--- TASK 1: BLOCKED RIDER ENFORCEMENT ---');

  // Setup Rider Test Accounts:
  // 1. Blocked Rider (blockedRider)
  // 2. Unblocked Approved Rider (normalRider)
  const blockedRiderPhone = '9826070001';
  const normalRiderPhone = '9826070002';

  db.riders = db.riders.filter(r => r.phone !== blockedRiderPhone && r.phone !== normalRiderPhone);
  db.users = db.users.filter(u => u.phone !== blockedRiderPhone && u.phone !== normalRiderPhone);

  const blockedRider = {
    userId: 'usr_rd_blocked_1',
    phone: blockedRiderPhone,
    name: 'Blocked Rider Partner',
    email: 'blocked_rider@indfood.app',
    permanentRiderId: 'INDF-RD-BLOCK1',
    kycStatus: 'APPROVED',
    isBlocked: true,
    isOnline: false,
    walletBalance: 100,
    completedTrips: 10
  };

  const normalRider = {
    userId: 'usr_rd_normal_1',
    phone: normalRiderPhone,
    name: 'Normal Active Rider',
    email: 'normal_rider@indfood.app',
    permanentRiderId: 'INDF-RD-NORM01',
    kycStatus: 'APPROVED',
    isBlocked: false,
    isOnline: false,
    walletBalance: 200,
    completedTrips: 15
  };

  db.riders.push(blockedRider, normalRider);
  db.users.push(
    { id: blockedRider.userId, phone: blockedRider.phone, role: 'rider', permanentRiderId: blockedRider.permanentRiderId },
    { id: normalRider.userId, phone: normalRider.phone, role: 'rider', permanentRiderId: normalRider.permanentRiderId }
  );
  writeDb(db);

  const blockedRiderToken = generateUserJwt({
    id: blockedRider.userId,
    phone: blockedRider.phone,
    role: 'rider',
    permanentRiderId: blockedRider.permanentRiderId
  });

  const normalRiderToken = generateUserJwt({
    id: normalRider.userId,
    phone: normalRider.phone,
    role: 'rider',
    permanentRiderId: normalRider.permanentRiderId
  });

  // Entry Point 1: toggleRiderOnlineStatus
  // 1a. Blocked rider attempting to toggle online is strictly rejected with 403
  const { req: reqBlockToggle, res: resBlockToggle } = mockReqRes({
    body: { isOnline: true },
    headers: { authorization: `Bearer ${blockedRiderToken}` }
  });
  kycController.toggleRiderOnlineStatus(reqBlockToggle, resBlockToggle);
  const dbAfterBlockToggle = readDb();
  const riderStillOffline = dbAfterBlockToggle.riders.find(r => r.userId === blockedRider.userId);
  testAssert(
    resBlockToggle.getStatusCode() === 403 &&
    resBlockToggle.getResponse()?.success === false &&
    riderStillOffline?.isOnline === false,
    'Blocked Rider cannot toggle Online via toggleRiderOnlineStatus (403 Forbidden)',
    `Status: ${resBlockToggle.getStatusCode()}, Message: ${resBlockToggle.getResponse()?.message}, isOnline: ${riderStillOffline?.isOnline}`
  );

  // 1b. Normal unblocked rider can toggle Online successfully (200 OK)
  const { req: reqNormToggle, res: resNormToggle } = mockReqRes({
    body: { isOnline: true },
    headers: { authorization: `Bearer ${normalRiderToken}` }
  });
  kycController.toggleRiderOnlineStatus(reqNormToggle, resNormToggle);
  const dbAfterNormToggle = readDb();
  const normalRiderOnline = dbAfterNormToggle.riders.find(r => r.userId === normalRider.userId);
  testAssert(
    resNormToggle.getStatusCode() === 200 &&
    resNormToggle.getResponse()?.isOnline === true &&
    normalRiderOnline?.isOnline === true,
    'Normal unblocked Rider can toggle Online successfully (200 OK)',
    `Status: ${resNormToggle.getStatusCode()}, isOnline: ${normalRiderOnline?.isOnline}`
  );

  // Entry Point 2: dispatchRadarRider
  // 2a. Radar dispatch excludes blocked rider even if marked online in memory, selecting only unblocked rider
  const testRadarOrder = {
    orderId: 'ORD-RADAR-SEC-1',
    orderStatus: 'PREPARING',
    assignedRider: null,
    rejectedRiderIds: [],
    financials: { foodTotal: 250, distanceKm: 2.5, riderPayout: 45 }
  };
  // Ensure normal rider is online, blocked rider is blocked
  const rBlock = { ...blockedRider, isOnline: true, isBlocked: true };
  const rNorm = { ...normalRider, isOnline: true, isBlocked: false };
  const dbForRadar = {
    riders: [rBlock, rNorm],
    orders: [testRadarOrder]
  };

  orderController.dispatchRadarRider(testRadarOrder, dbForRadar);
  testAssert(
    testRadarOrder.targetedRiderPermanentId === normalRider.permanentRiderId &&
    testRadarOrder.targetedRiderPermanentId !== blockedRider.permanentRiderId,
    'Radar dispatch selects unblocked online rider and strictly excludes blocked rider',
    `Targeted: ${testRadarOrder.targetedRiderPermanentId} (${testRadarOrder.targetedRiderName}), Blocked excluded: true`
  );

  // 2b. If only blocked riders exist in network, radar dispatch will NOT offer to blocked rider
  const testSoloBlockedOrder = {
    orderId: 'ORD-RADAR-SOLO-BLOCK',
    orderStatus: 'PREPARING',
    assignedRider: null,
    rejectedRiderIds: []
  };
  const dbSoloBlocked = {
    orders: [testSoloBlockedOrder],
    riders: [rBlock] // Only blocked rider available
  };
  orderController.dispatchRadarRider(testSoloBlockedOrder, dbSoloBlocked);
  testAssert(
    testSoloBlockedOrder.targetedRiderId === null &&
    testSoloBlockedOrder.targetedRiderPermanentId === undefined,
    'Radar dispatch offers NO orders when only blocked riders are present in network',
    `Targeted Rider: ${testSoloBlockedOrder.targetedRiderId || 'null'}`
  );

  // Entry Point 3: riderAcceptOrder
  // 3a. Blocked rider attempting to accept an order is strictly rejected with 403 Forbidden
  const testAcceptOrderId = 'ORD-ACCEPT-BLOCK-' + Math.floor(100000 + Math.random() * 900000);
  const testAcceptOrder = {
    orderId: testAcceptOrderId,
    displayOrderId: '99' + Math.floor(1000000000 + Math.random() * 9000000000),
    orderStatus: 'PREPARING',
    assignedRider: null,
    restaurantLat: 22.7196,
    restaurantLng: 75.8577,
    customerLat: 22.7250,
    customerLng: 75.8650,
    distanceKm: 2.0,
    deliveryOtp: '6789',
    financials: { foodTotal: 200, deliveryFee: 30, riderPayout: 40 }
  };
  const dbBeforeAccept = readDb();
  dbBeforeAccept.orders = (dbBeforeAccept.orders || []).filter(o => o.orderId !== testAcceptOrderId);
  dbBeforeAccept.orders.push(testAcceptOrder);
  writeDb(dbBeforeAccept);

  const { req: reqBlockAccept, res: resBlockAccept } = mockReqRes({
    body: { orderId: testAcceptOrderId },
    headers: { authorization: `Bearer ${blockedRiderToken}` }
  });
  orderController.riderAcceptOrder(reqBlockAccept, resBlockAccept);
  const dbAfterBlockAccept = readDb();
  const orderAfterBlockAccept = dbAfterBlockAccept.orders.find(o => o.orderId === testAcceptOrderId);
  testAssert(
    resBlockAccept.getStatusCode() === 403 &&
    resBlockAccept.getResponse()?.success === false &&
    orderAfterBlockAccept.assignedRider === null,
    'Blocked Rider cannot accept order via riderAcceptOrder even with existing JWT (403 Forbidden)',
    `Status: ${resBlockAccept.getStatusCode()}, Message: ${resBlockAccept.getResponse()?.message}`
  );

  // 3b. Normal unblocked rider can accept order successfully (200 OK)
  const { req: reqNormAccept, res: resNormAccept } = mockReqRes({
    body: { orderId: testAcceptOrderId },
    headers: { authorization: `Bearer ${normalRiderToken}` }
  });
  orderController.riderAcceptOrder(reqNormAccept, resNormAccept);
  const dbAfterNormAccept = readDb();
  const orderAfterNormAccept = dbAfterNormAccept.orders.find(o => o.orderId === testAcceptOrderId);
  testAssert(
    resNormAccept.getStatusCode() === 200 &&
    orderAfterNormAccept.assignedRider?.permanentRiderId === normalRider.permanentRiderId &&
    orderAfterNormAccept.orderStatus === 'ACCEPTED_BY_RIDER',
    'Normal unblocked Rider accepts order successfully (200 OK)',
    `Status: ${resNormAccept.getStatusCode()}, Assigned: ${orderAfterNormAccept.assignedRider?.permanentRiderId}, OrderStatus: ${orderAfterNormAccept.orderStatus}`
  );

  // Active-Delivery Safety:
  // 3c. Order already assigned and in-progress when rider gets blocked can safely complete delivery
  const inProgressOrderId = 'ORD-ACTIVE-DELIV-' + Math.floor(100000 + Math.random() * 900000);
  const inProgressOrder = {
    orderId: inProgressOrderId,
    orderStatus: 'OUT_FOR_DELIVERY',
    deliveryOtp: '4321',
    assignedRider: {
      userId: blockedRider.userId,
      permanentRiderId: blockedRider.permanentRiderId,
      name: blockedRider.name,
      phone: blockedRider.phone
    },
    financials: { foodTotal: 300, distanceKm: 3.5, riderPayout: 55 }
  };
  const dbActiveDeliv = readDb();
  dbActiveDeliv.orders = (dbActiveDeliv.orders || []).filter(o => o.orderId !== inProgressOrderId);
  dbActiveDeliv.orders.push(inProgressOrder);
  writeDb(dbActiveDeliv);

  const { req: reqCompleteDeliv, res: resCompleteDeliv } = mockReqRes({
    body: {
      orderId: inProgressOrderId,
      deliveryOtp: '4321',
      riderUserId: blockedRider.userId,
      permanentRiderId: blockedRider.permanentRiderId
    },
    headers: { authorization: `Bearer ${blockedRiderToken}` }
  });
  orderController.completeDelivery(reqCompleteDeliv, resCompleteDeliv);
  const dbAfterComplete = readDb();
  const completedOrder = dbAfterComplete.orders.find(o => o.orderId === inProgressOrderId);
  testAssert(
    resCompleteDeliv.getStatusCode() === 200 &&
    completedOrder.orderStatus === 'DELIVERED',
    'Active-delivery safety preserved: In-progress trip completes successfully without stranding food',
    `Status: ${resCompleteDeliv.getStatusCode()}, OrderStatus: ${completedOrder.orderStatus}`
  );

  // =========================================================================
  // TASK 2: GENUINE ADMIN RIDER KYC APPROVAL
  // =========================================================================
  console.log('\n--- TASK 2: GENUINE ADMIN RIDER KYC APPROVAL ---');

  const adminJwt = generateUserJwt({ id: 'usr_admin_stage1', role: 'admin', name: 'Stage 1 Admin', phone: '9999999999' });
  const pendingRiderPhone = '9826070003';
  const dbCleanPending = readDb();
  dbCleanPending.riders = dbCleanPending.riders.filter(r => r.phone !== pendingRiderPhone);
  dbCleanPending.users = dbCleanPending.users.filter(u => u.phone !== pendingRiderPhone);
  writeDb(dbCleanPending);

  // 4a. New KYC submission remains PENDING (not auto-approved) and isOnline is false
  const pendingKycOtp = '946321';
  authController.setServerOtp(pendingRiderPhone, pendingKycOtp, 10 * 60 * 1000, 'kyc');
  const { req: reqKycSub, res: resKycSub } = mockReqRes({
    body: {
      name: 'Pending Delivery Partner',
      mobileNumber: pendingRiderPhone,
      panNumber: 'ABCDE9876Z',
      dob: '2000-01-01',
      bikeNumber: 'MP-09-ZZ-9876',
      otp: pendingKycOtp
    }
  });
  await kycController.submitKyc(reqKycSub, resKycSub);
  const pendingToken = resKycSub.getResponse()?.token;
  const pendingPermId = resKycSub.getResponse()?.permanentRiderId;
  const dbAfterSub = readDb();
  const pendingRiderInDb = dbAfterSub.riders.find(r => r.phone === pendingRiderPhone);

  testAssert(
    resKycSub.getStatusCode() === 200 &&
    pendingRiderInDb &&
    pendingRiderInDb.kycStatus === 'PENDING' &&
    pendingRiderInDb.isOnline === false &&
    pendingPermId &&
    pendingRiderInDb.permanentRiderId === pendingPermId,
    'New KYC submission creates rider with status PENDING, isOnline: false, and valid permanentRiderId',
    `Status: 200, KYC: ${pendingRiderInDb?.kycStatus}, Online: ${pendingRiderInDb?.isOnline}, PermId: ${pendingPermId}`
  );

  // 4b. Pending Rider with existing permanentRiderId appears in Admin pending queue
  const { req: reqPendingList, res: resPendingList } = mockReqRes({
    headers: { authorization: `Bearer ${adminJwt}` }
  });
  kycController.getPendingKycList(reqPendingList, resPendingList);
  const pendingList = resPendingList.getResponse()?.pending || [];
  const foundInQueue = pendingList.some(r => r.phone === pendingRiderPhone && r.permanentRiderId === pendingPermId);
  testAssert(
    resPendingList.getStatusCode() === 200 && foundInQueue,
    'Pending Rider with Permanent ID appears in Admin pending queue (getPendingKycList)',
    `Pending queue count: ${pendingList.length}, Found rider: ${foundInQueue}`
  );

  // 4c. getRiderStatus returns isApproved: false for pending rider
  const { req: reqRiderStatus, res: resRiderStatus } = mockReqRes({
    query: { phone: pendingRiderPhone }
  });
  kycController.getRiderStatus(reqRiderStatus, resRiderStatus);
  testAssert(
    resRiderStatus.getStatusCode() === 200 &&
    resRiderStatus.getResponse()?.isApproved === false &&
    resRiderStatus.getResponse()?.permanentRiderId === pendingPermId,
    'getRiderStatus returns isApproved: false for pending rider despite having permanentRiderId',
    `isApproved: ${resRiderStatus.getResponse()?.isApproved}, PermId: ${resRiderStatus.getResponse()?.permanentRiderId}`
  );

  // 4d. Pending rider cannot go online (403 Forbidden)
  const { req: reqPendingOnline, res: resPendingOnline } = mockReqRes({
    body: { isOnline: true },
    headers: { authorization: `Bearer ${pendingToken}` }
  });
  kycController.toggleRiderOnlineStatus(reqPendingOnline, resPendingOnline);
  testAssert(
    resPendingOnline.getStatusCode() === 403 &&
    resPendingOnline.getResponse()?.success === false,
    'Pending Rider cannot go Online via toggleRiderOnlineStatus (403 Forbidden)',
    `Status: ${resPendingOnline.getStatusCode()}, Message: ${resPendingOnline.getResponse()?.message}`
  );

  // 4e. Pending rider cannot accept orders (403 Forbidden)
  const testPendingOrderId = 'ORD-PENDING-ACCEPT-' + Math.floor(100000 + Math.random() * 900000);
  const testPendingOrder = {
    orderId: testPendingOrderId,
    displayOrderId: '88' + Math.floor(1000000000 + Math.random() * 9000000000),
    orderStatus: 'PREPARING',
    assignedRider: null,
    financials: { foodTotal: 150, riderPayout: 35 }
  };
  const dbPendingOrder = readDb();
  dbPendingOrder.orders = (dbPendingOrder.orders || []).filter(o => o.orderId !== testPendingOrderId);
  dbPendingOrder.orders.push(testPendingOrder);
  writeDb(dbPendingOrder);

  const { req: reqPendingAccept, res: resPendingAccept } = mockReqRes({
    body: { orderId: testPendingOrderId },
    headers: { authorization: `Bearer ${pendingToken}` }
  });
  orderController.riderAcceptOrder(reqPendingAccept, resPendingAccept);
  testAssert(
    resPendingAccept.getStatusCode() === 403 &&
    resPendingAccept.getResponse()?.success === false,
    'Pending Rider cannot accept orders via riderAcceptOrder (403 Forbidden)',
    `Status: ${resPendingAccept.getStatusCode()}, Message: ${resPendingAccept.getResponse()?.message}`
  );

  // 4f. Pending rider status is NOT mutated to APPROVED by findOrEnsureRider order lookup
  const dbCheckLookup = readDb();
  orderController.findOrEnsureRider(dbCheckLookup, { riderPhone: pendingRiderPhone });
  const dbAfterLookup = readDb();
  const riderAfterLookup = dbAfterLookup.riders.find(r => r.phone === pendingRiderPhone);
  testAssert(
    riderAfterLookup?.kycStatus === 'PENDING',
    'Order lookup via findOrEnsureRider does NOT promote Pending rider to APPROVED',
    `Rider KYC status after lookup: ${riderAfterLookup?.kycStatus}`
  );

  // 4g. Unauthorized user cannot approve or reject KYC (401 Unauthorized)
  const { req: reqUnauthApprove, res: resUnauthApprove } = mockReqRes({
    body: { phone: pendingRiderPhone },
    headers: { authorization: `Bearer ${pendingToken}` } // Rider token, not admin
  });
  let unauthApprovePassed = false;
  adminController.requireAdmin(reqUnauthApprove, resUnauthApprove, () => { unauthApprovePassed = true; });
  testAssert(
    unauthApprovePassed === false && resUnauthApprove.getStatusCode() === 401,
    'Non-admin caller cannot approve Rider KYC (401 Unauthorized)',
    `requireAdmin passed: ${unauthApprovePassed}, Status: ${resUnauthApprove.getStatusCode()}`
  );

  // 4h. Authorized Admin approves KYC -> status transitions to APPROVED
  const { req: reqAdminApproveKyc, res: resAdminApproveKyc } = mockReqRes({
    body: { phone: pendingRiderPhone },
    headers: { authorization: `Bearer ${adminJwt}` }
  });
  kycController.approveKyc(reqAdminApproveKyc, resAdminApproveKyc);
  const dbAfterApproveKyc = readDb();
  const riderAfterApproveKyc = dbAfterApproveKyc.riders.find(r => r.phone === pendingRiderPhone);
  testAssert(
    resAdminApproveKyc.getStatusCode() === 200 &&
    riderAfterApproveKyc?.kycStatus === 'APPROVED',
    'Authorized Admin successfully approves Rider KYC (status becomes APPROVED)',
    `Status: ${resAdminApproveKyc.getStatusCode()}, KYC Status: ${riderAfterApproveKyc?.kycStatus}`
  );

  // 4i. Newly approved rider can now go online and accept orders
  const { req: reqNowOnline, res: resNowOnline } = mockReqRes({
    body: { isOnline: true },
    headers: { authorization: `Bearer ${pendingToken}` }
  });
  kycController.toggleRiderOnlineStatus(reqNowOnline, resNowOnline);
  testAssert(
    resNowOnline.getStatusCode() === 200 &&
    resNowOnline.getResponse()?.isOnline === true,
    'Newly Approved Rider can now toggle Online (200 OK)',
    `Status: ${resNowOnline.getStatusCode()}, isOnline: ${resNowOnline.getResponse()?.isOnline}`
  );

  // 4j. Admin rejects a Rider KYC -> status becomes REJECTED and rider taken offline
  const rejectedRiderPhone = '9826070004';
  const dbRejectSetup = readDb();
  dbRejectSetup.riders = dbRejectSetup.riders.filter(r => r.phone !== rejectedRiderPhone);
  dbRejectSetup.users = dbRejectSetup.users.filter(u => u.phone !== rejectedRiderPhone);
  dbRejectSetup.riders.push({
    userId: 'usr_rd_reject_1',
    phone: rejectedRiderPhone,
    name: 'Fraudulent Rider Applicant',
    permanentRiderId: 'INDF-RD-FRAUD1',
    kycStatus: 'PENDING',
    isOnline: true
  });
  writeDb(dbRejectSetup);

  const { req: reqAdminReject, res: resAdminReject } = mockReqRes({
    body: { phone: rejectedRiderPhone, reason: 'PAN card blurred and unreadable' },
    headers: { authorization: `Bearer ${adminJwt}` }
  });
  kycController.rejectKyc(reqAdminReject, resAdminReject);
  const dbAfterReject = readDb();
  const riderAfterReject = dbAfterReject.riders.find(r => r.phone === rejectedRiderPhone);
  testAssert(
    resAdminReject.getStatusCode() === 200 &&
    riderAfterReject?.kycStatus === 'REJECTED' &&
    riderAfterReject?.isOnline === false,
    'Admin successfully rejects Rider KYC -> status becomes REJECTED and rider is taken OFFLINE',
    `KYC: ${riderAfterReject?.kycStatus}, Online: ${riderAfterReject?.isOnline}, Reason: ${riderAfterReject?.rejectionReason}`
  );

  // 4k. Rejected rider cannot go online or accept orders
  const rejectToken = generateUserJwt({
    id: riderAfterReject.userId,
    phone: riderAfterReject.phone,
    role: 'rider',
    permanentRiderId: riderAfterReject.permanentRiderId
  });
  const { req: reqRejectOnline, res: resRejectOnline } = mockReqRes({
    body: { isOnline: true },
    headers: { authorization: `Bearer ${rejectToken}` }
  });
  kycController.toggleRiderOnlineStatus(reqRejectOnline, resRejectOnline);
  testAssert(
    resRejectOnline.getStatusCode() === 403,
    'Rejected Rider cannot go Online via toggleRiderOnlineStatus (403 Forbidden)',
    `Status: ${resRejectOnline.getStatusCode()}, Message: ${resRejectOnline.getResponse()?.message}`
  );

  // 4l. Existing approved riders continue working correctly across lookups and re-submissions
  const dbApprovedCheck = readDb();
  const existingApprovedRider = dbApprovedCheck.riders.find(r => r.kycStatus === 'APPROVED' && !r.isBlocked);
  assert(existingApprovedRider, 'Must have at least one approved unblocked rider');
  const { req: reqStatusCheck, res: resStatusCheck } = mockReqRes({
    query: { phone: existingApprovedRider.phone }
  });
  kycController.getRiderStatus(reqStatusCheck, resStatusCheck);
  testAssert(
    resStatusCheck.getStatusCode() === 200 &&
    resStatusCheck.getResponse()?.isApproved === true,
    'Existing Approved Riders continue working correctly (isApproved: true)',
    `Rider: ${existingApprovedRider.name}, isApproved: ${resStatusCheck.getResponse()?.isApproved}`
  );

  // =========================================================================
  // TASK 3: LOGIN OTP EXPOSURE REMOVAL & VERIFICATION
  // =========================================================================
  console.log('\n--- TASK 3: LOGIN OTP EXPOSURE ---');

  // 5a. POST /api/auth/send-otp response strictly does NOT contain OTP
  const testEmail = 'production_cust_test@indfood.app';
  const { req: reqSendOtp, res: resSendOtp } = mockReqRes({
    body: { email: testEmail }
  });
  await authController.sendEmailOtp(reqSendOtp, resSendOtp);
  const otpInSendResponse = resSendOtp.getResponse()?.otp;
  const storedOtpData = authController.otpStore.get(testEmail);
  const storedOtp = storedOtpData?.otp;

  testAssert(
    resSendOtp.getStatusCode() === 200 &&
    otpInSendResponse === undefined &&
    storedOtpData &&
    /^\d{6}$/.test(storedOtp),
    'POST /api/auth/send-otp response does NOT leak OTP; OTP is generated securely in RAM',
    `Status: 200, Leaked in response: ${otpInSendResponse !== undefined}, RAM OTP valid: ${/^\d{6}$/.test(storedOtp)}`
  );

  // 5b. Correct OTP verification succeeds with 200
  const { req: reqVerifyValid, res: resVerifyValid } = mockReqRes({
    body: { email: testEmail, otp: storedOtp }
  });
  authController.verifyOtp(reqVerifyValid, resVerifyValid);
  testAssert(
    resVerifyValid.getStatusCode() === 200 &&
    resVerifyValid.getResponse()?.success === true,
    'Correct OTP verification succeeds with 200 OK',
    `Status: ${resVerifyValid.getStatusCode()}, Success: ${resVerifyValid.getResponse()?.success}`
  );

  // 5c. Wrong OTP is strictly rejected with 400
  authController.otpStore.set('wrong_otp_test@indfood.app', { otp: '654321', expiresAt: Date.now() + 600000 });
  const { req: reqVerifyWrong, res: resVerifyWrong } = mockReqRes({
    body: { email: 'wrong_otp_test@indfood.app', otp: '111111' }
  });
  authController.verifyOtp(reqVerifyWrong, resVerifyWrong);
  testAssert(
    resVerifyWrong.getStatusCode() === 400 &&
    resVerifyWrong.getResponse()?.success === false,
    'Wrong OTP input is strictly rejected with 400 Bad Request',
    `Status: ${resVerifyWrong.getStatusCode()}, Message: ${resVerifyWrong.getResponse()?.message}`
  );

  // 5d. Expired OTP is strictly rejected with 400 and deleted
  authController.otpStore.set('expired_otp_test@indfood.app', { otp: '888888', expiresAt: Date.now() - 5000 });
  const { req: reqVerifyExpired, res: resVerifyExpired } = mockReqRes({
    body: { email: 'expired_otp_test@indfood.app', otp: '888888' }
  });
  authController.verifyOtp(reqVerifyExpired, resVerifyExpired);
  testAssert(
    resVerifyExpired.getStatusCode() === 400 &&
    !authController.otpStore.has('expired_otp_test@indfood.app'),
    'Expired OTP is strictly rejected with 400 and removed from RAM',
    `Status: ${resVerifyExpired.getStatusCode()}, Removed: ${!authController.otpStore.has('expired_otp_test@indfood.app')}`
  );

  // 5e. Single-use replay protection: Already-verified OTP cannot be used again
  const { req: reqVerifyReplay, res: resVerifyReplay } = mockReqRes({
    body: { email: testEmail, otp: storedOtp }
  });
  authController.verifyOtp(reqVerifyReplay, resVerifyReplay);
  testAssert(
    resVerifyReplay.getStatusCode() === 400 &&
    resVerifyReplay.getResponse()?.success === false,
    'Single-use replay attack strictly rejected with 400',
    `Status: ${resVerifyReplay.getStatusCode()}, Message: ${resVerifyReplay.getResponse()?.message}`
  );

  // 5f. POST /api/auth/forgot-password response strictly does NOT contain OTP
  const forgotEmail = 'forgot_sec_test@indfood.app';
  const dbForgot = readDb();
  dbForgot.users = dbForgot.users.filter(u => u.email !== forgotEmail);
  dbForgot.users.push({
    id: 'usr_forgot_1',
    name: 'Forgot User',
    email: forgotEmail,
    phone: '9826079999',
    role: 'customer'
  });
  writeDb(dbForgot);

  const { req: reqForgot, res: resForgot } = mockReqRes({
    body: { email: forgotEmail }
  });
  authController.forgotPassword(reqForgot, resForgot);
  const otpInForgotResponse = resForgot.getResponse()?.otp;
  const storedForgotOtp = authController.otpStore.get(forgotEmail)?.otp;

  testAssert(
    resForgot.getStatusCode() === 200 &&
    otpInForgotResponse === undefined &&
    /^\d{6}$/.test(storedForgotOtp),
    'POST /api/auth/forgot-password response does NOT leak OTP; generated securely in RAM',
    `Status: 200, Leaked in response: ${otpInForgotResponse !== undefined}, RAM OTP valid: ${/^\d{6}$/.test(storedForgotOtp)}`
  );

  console.log('\n====================================================');
  console.log(`TEST SUMMARY: ${passed}/${passed + failed} TESTS PASSED`);
  console.log('====================================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runStage1SecurityVerification().catch(err => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
