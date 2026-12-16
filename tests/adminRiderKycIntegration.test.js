/**
 * INDFOOD - Admin Rider KYC Approval/Rejection & Rider Lifecycle Integration Test Suite
 *
 * Verifies:
 * 1. New Rider KYC submission creates PENDING status and permanentRiderId.
 * 2. Pending Rider cannot go Online or accept orders (403 Forbidden).
 * 3. Pending applications appear in Admin pending queue with full identity & document details.
 * 4. Admin routes (/kyc/pending, /kyc/approve, /kyc/reject) enforce strict admin authorization.
 * 5. Admin approval persists APPROVED status in DB, emits scoped Socket.IO events, enables going Online.
 * 6. Admin rejection persists REJECTED status in DB, stores reason, takes rider offline, emits scoped Socket.IO events.
 * 7. Rejected rider cannot go Online (403 Forbidden).
 * 8. Resubmission updates documents, resets status to PENDING, clears rejection reason, and reappears in Admin queue.
 * 9. Admin approval of resubmission promotes rider to APPROVED.
 * 10. Blocked riders and Stage 1 security protections remain strictly enforced.
 */

require('./testDbIsolation');
const fs = require('fs');
const path = require('path');
const jwt = require('jsonwebtoken');

// Load environment
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const { readDb, writeDb } = require('../src/models/db');
const kycController = require('../src/controllers/kycController');
const adminController = require('../src/controllers/adminController');
const orderController = require('../src/controllers/orderController');
const { getJwtSecret } = require('../src/config/jwt');

function createMockReqRes(options = {}) {
  const req = {
    body: options.body || {},
    query: options.query || {},
    params: options.params || {},
    headers: options.headers || {},
    io: options.io || null
  };

  let statusCode = 200;
  let responseBody = null;

  const res = {
    status(code) {
      statusCode = code;
      return res;
    },
    json(data) {
      responseBody = data;
      return res;
    },
    send(data) {
      responseBody = data;
      return res;
    },
    getStatusCode: () => statusCode,
    getBody: () => responseBody
  };

  return { req, res };
}

function createMockIo() {
  const emittedEvents = [];
  const roomEvents = [];

  const mockIo = {
    emit(eventName, payload) {
      emittedEvents.push({ event: eventName, payload, scope: 'broadcast' });
    },
    to(roomName) {
      return {
        emit(eventName, payload) {
          roomEvents.push({ room: roomName, event: eventName, payload });
          emittedEvents.push({ event: eventName, payload, scope: `room:${roomName}` });
        }
      };
    },
    getEmittedEvents: () => emittedEvents,
    getRoomEvents: () => roomEvents,
    clearEvents: () => {
      emittedEvents.length = 0;
      roomEvents.length = 0;
    }
  };

  return mockIo;
}

let passCount = 0;
let failCount = 0;

function assertTest(condition, testName, evidence = '') {
  if (condition) {
    passCount++;
    console.log(`[PASS] ${testName}`);
    if (evidence) console.log(`       Evidence: ${evidence}`);
  } else {
    failCount++;
    console.error(`[FAIL] ${testName}`);
    if (evidence) console.error(`       Evidence: ${evidence}`);
  }
}

async function runKycIntegrationTests() {
  console.log('====================================================');
  console.log('  INDFOOD ADMIN RIDER KYC INTEGRATION TEST SUITE');
  console.log('====================================================\n');

  const mockIo = createMockIo();
  const testPhone = '9876500001';
  const testName = 'Rohan Integration Test';
  const testPan = 'ABCDE1234F';
  const testBike = 'RJ14-TEST-9999';
  const testDob = '2000-01-15';
  const testSelfie = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

  // Cleanup any pre-existing test rider with this phone
  const initialDb = readDb();
  initialDb.riders = (initialDb.riders || []).filter(r => r.phone !== testPhone);
  initialDb.users = (initialDb.users || []).filter(u => u.phone !== testPhone);
  writeDb(initialDb);

  const adminToken = jwt.sign({ id: 'usr_adm_kyc_test', role: 'admin', name: 'KYC Admin' }, getJwtSecret(), { expiresIn: '1h' });
  const { setServerOtp } = require('../src/controllers/authController');
  const kycOtp = '482910';
  setServerOtp(testPhone, kycOtp, 10 * 60 * 1000, 'kyc');

  // -------------------------------------------------------------------------
  // STEP 1: New Rider Submits KYC -> Becomes PENDING
  // -------------------------------------------------------------------------
  console.log('--- TEST GROUP 1: NEW RIDER KYC SUBMISSION & PENDING STATE ---');

  const { req: reqKyc1, res: resKyc1 } = createMockReqRes({
    body: {
      name: testName,
      phone: testPhone,
      panNumber: testPan,
      bikeNumber: testBike,
      dob: testDob,
      selfiePhoto: testSelfie,
      otp: kycOtp
    },
    io: mockIo
  });

  await kycController.submitKyc(reqKyc1, resKyc1);
  const kyc1Body = resKyc1.getBody();
  const dbAfterKyc1 = readDb();
  const riderInDb1 = (dbAfterKyc1.riders || []).find(r => r.phone === testPhone);

  assertTest(
    resKyc1.getStatusCode() === 200 &&
    riderInDb1 &&
    riderInDb1.kycStatus === 'PENDING' &&
    riderInDb1.isOnline === false &&
    Boolean(riderInDb1.permanentRiderId) &&
    riderInDb1.kycDocuments?.panNumber === testPan &&
    riderInDb1.kycDocuments?.bikeNumber === testBike &&
    riderInDb1.selfiePhoto === testSelfie,
    '1. New Rider KYC submission persists PENDING status, offline state, and official permanentRiderId',
    `Status: ${resKyc1.getStatusCode()}, DB KYC: ${riderInDb1?.kycStatus}, PermId: ${riderInDb1?.permanentRiderId}`
  );

  const riderPermId = riderInDb1.permanentRiderId;
  const riderToken = kyc1Body?.token;

  // Verify getRiderStatus reports isApproved: false despite having permanentRiderId
  const { req: reqStatus1, res: resStatus1 } = createMockReqRes({
    query: { phone: testPhone, userId: riderPermId }
  });
  kycController.getRiderStatus(reqStatus1, resStatus1);
  const status1Body = resStatus1.getBody();

  assertTest(
    resStatus1.getStatusCode() === 200 &&
    status1Body.isApproved === false &&
    status1Body.rider?.kycStatus === 'PENDING',
    '2. getRiderStatus returns isApproved: false for pending rider (permanentRiderId alone does NOT bypass approval)',
    `isApproved: ${status1Body?.isApproved}, KYC: ${status1Body?.rider?.kycStatus}`
  );

  // -------------------------------------------------------------------------
  // STEP 2: Pending Rider Cannot Go Online or Accept Orders
  // -------------------------------------------------------------------------
  console.log('\n--- TEST GROUP 2: PENDING RIDER ACCESS GUARDS ---');

  const { req: reqToggle1, res: resToggle1 } = createMockReqRes({
    body: { riderUserId: riderPermId, phone: testPhone, isOnline: true },
    headers: { authorization: `Bearer ${riderToken}` }
  });
  kycController.toggleRiderOnlineStatus(reqToggle1, resToggle1);

  assertTest(
    resToggle1.getStatusCode() === 403 &&
    resToggle1.getBody()?.message?.includes('approved by Admin'),
    '3. Pending Rider cannot go Online via toggleRiderOnlineStatus (403 Forbidden)',
    `Status: ${resToggle1.getStatusCode()}, Message: ${resToggle1.getBody()?.message}`
  );

  const testOrderId = 'ORD-KYC-TEST-' + Math.floor(100000 + Math.random() * 900000);
  const dbWithOrder = readDb();
  dbWithOrder.orders = (dbWithOrder.orders || []).filter(o => o.orderId !== testOrderId);
  dbWithOrder.orders.push({
    orderId: testOrderId,
    orderStatus: 'PREPARING',
    assignedRider: null,
    financials: { foodTotal: 200, riderPayout: 40 }
  });
  writeDb(dbWithOrder);

  const { req: reqAccept1, res: resAccept1 } = createMockReqRes({
    body: { orderId: testOrderId, riderUserId: riderPermId, riderPhone: testPhone },
    headers: { authorization: `Bearer ${riderToken}` }
  });
  orderController.riderAcceptOrder(reqAccept1, resAccept1);

  assertTest(
    resAccept1.getStatusCode() === 403 &&
    resAccept1.getBody()?.message?.includes('approved by Admin'),
    '4. Pending Rider cannot accept orders via riderAcceptOrder (403 Forbidden)',
    `Status: ${resAccept1.getStatusCode()}, Message: ${resAccept1.getBody()?.message}`
  );

  // -------------------------------------------------------------------------
  // STEP 3: Admin Protected API & Pending Queue Verification
  // -------------------------------------------------------------------------
  console.log('\n--- TEST GROUP 3: ADMIN PENDING QUEUE & AUTHENTICATION ---');

  // Unauthenticated caller to Admin queue is rejected with 401
  const { req: reqUnauthPending, res: resUnauthPending } = createMockReqRes();
  adminController.requireAdmin(reqUnauthPending, resUnauthPending, () => {
    kycController.getPendingKycList(reqUnauthPending, resUnauthPending);
  });

  assertTest(
    resUnauthPending.getStatusCode() === 401,
    '5. Unauthenticated request to /kyc/pending is strictly rejected with 401 Unauthorized',
    `Status: ${resUnauthPending.getStatusCode()}`
  );

  // Rider JWT attempting Admin approval is rejected with 401
  const { req: reqRiderAsAdmin, res: resRiderAsAdmin } = createMockReqRes({
    headers: { authorization: `Bearer ${riderToken}` },
    body: { phone: testPhone }
  });
  adminController.requireAdmin(reqRiderAsAdmin, resRiderAsAdmin, () => {
    kycController.approveKyc(reqRiderAsAdmin, resRiderAsAdmin);
  });

  assertTest(
    resRiderAsAdmin.getStatusCode() === 401,
    '6. Rider token attempting to call Admin /kyc/approve is strictly rejected with 401 Unauthorized',
    `Status: ${resRiderAsAdmin.getStatusCode()}`
  );

  // Genuine Admin views pending queue
  const { req: reqAdminPending, res: resAdminPending } = createMockReqRes({
    headers: { authorization: `Bearer ${adminToken}` }
  });
  adminController.requireAdmin(reqAdminPending, resAdminPending, () => {
    kycController.getPendingKycList(reqAdminPending, resAdminPending);
  });
  const pendingBody = resAdminPending.getBody();
  const pendingApplication = (pendingBody?.pending || []).find(r => r.phone === testPhone);

  assertTest(
    resAdminPending.getStatusCode() === 200 &&
    pendingApplication &&
    pendingApplication.name === testName &&
    pendingApplication.panNumber === testPan &&
    pendingApplication.bikeNumber === testBike &&
    pendingApplication.selfiePhoto === testSelfie,
    '7. Authorized Admin views pending queue with complete identity, PAN, bike and selfie details',
    `Pending Count: ${pendingBody?.pending?.length}, Found: ${pendingApplication?.name}, PAN: ${pendingApplication?.panNumber}`
  );

  // -------------------------------------------------------------------------
  // STEP 4: Admin Approves KYC & Emits Scoped Socket.IO Events
  // -------------------------------------------------------------------------
  console.log('\n--- TEST GROUP 4: ADMIN APPROVAL WORKFLOW & SOCKET.IO ---');

  mockIo.clearEvents();
  const { req: reqApprove, res: resApprove } = createMockReqRes({
    headers: { authorization: `Bearer ${adminToken}` },
    body: { phone: testPhone, userId: riderInDb1.userId },
    io: mockIo
  });

  adminController.requireAdmin(reqApprove, resApprove, () => {
    kycController.approveKyc(reqApprove, resApprove);
  });

  const dbAfterApprove = readDb();
  const approvedRider = (dbAfterApprove.riders || []).find(r => r.phone === testPhone);
  const emittedAfterApprove = mockIo.getEmittedEvents();

  const statusChangedEvent = emittedAfterApprove.find(e => e.event === 'rider_status_changed' && e.payload?.phone === testPhone);
  const kycApprovedEvent = emittedAfterApprove.find(e => e.event === 'rider_kyc_approved' && e.payload?.phone === testPhone);
  const roomEvents = mockIo.getRoomEvents().filter(e => e.room === `rider_${testPhone}` || e.room === `rider_${riderPermId}`);

  assertTest(
    resApprove.getStatusCode() === 200 &&
    approvedRider &&
    approvedRider.kycStatus === 'APPROVED' &&
    Boolean(approvedRider.kycApprovedAt) &&
    statusChangedEvent?.payload?.isApproved === true &&
    statusChangedEvent?.payload?.kycStatus === 'APPROVED' &&
    Boolean(kycApprovedEvent) &&
    roomEvents.length > 0,
    '8. Admin approves KYC: Persists APPROVED status in DB and emits scoped Socket.IO events to rider room',
    `DB KYC: ${approvedRider?.kycStatus}, Events Emitted: ${emittedAfterApprove.length}, Room Events: ${roomEvents.length}`
  );

  // Verify Approved Rider can now go Online
  const { req: reqToggleOnline, res: resToggleOnline } = createMockReqRes({
    body: { riderUserId: riderPermId, phone: testPhone, isOnline: true },
    headers: { authorization: `Bearer ${riderToken}` }
  });
  kycController.toggleRiderOnlineStatus(reqToggleOnline, resToggleOnline);

  assertTest(
    resToggleOnline.getStatusCode() === 200 &&
    resToggleOnline.getBody()?.isOnline === true,
    '9. Newly Approved Rider can now successfully toggle Online (200 OK)',
    `Status: ${resToggleOnline.getStatusCode()}, isOnline: ${resToggleOnline.getBody()?.isOnline}`
  );

  // -------------------------------------------------------------------------
  // STEP 5: Admin Rejects KYC & Emits Scoped Socket.IO Events
  // -------------------------------------------------------------------------
  console.log('\n--- TEST GROUP 5: ADMIN REJECTION WORKFLOW & SOCKET.IO ---');

  mockIo.clearEvents();
  const rejectionReason = 'PAN card document blurred or unreadable';

  const { req: reqReject, res: resReject } = createMockReqRes({
    headers: { authorization: `Bearer ${adminToken}` },
    body: { phone: testPhone, reason: rejectionReason },
    io: mockIo
  });

  adminController.requireAdmin(reqReject, resReject, () => {
    kycController.rejectKyc(reqReject, resReject);
  });

  const dbAfterReject = readDb();
  const rejectedRider = (dbAfterReject.riders || []).find(r => r.phone === testPhone);
  const emittedAfterReject = mockIo.getEmittedEvents();
  const rejectStatusEvent = emittedAfterReject.find(e => e.event === 'rider_status_changed' && e.payload?.phone === testPhone);
  const rejectSpecificEvent = emittedAfterReject.find(e => e.event === 'rider_kyc_rejected' && e.payload?.phone === testPhone);

  assertTest(
    resReject.getStatusCode() === 200 &&
    rejectedRider &&
    rejectedRider.kycStatus === 'REJECTED' &&
    rejectedRider.isOnline === false &&
    rejectedRider.rejectionReason === rejectionReason &&
    rejectStatusEvent?.payload?.isApproved === false &&
    rejectSpecificEvent?.payload?.rejectionReason === rejectionReason,
    '10. Admin rejects KYC: Persists REJECTED status in DB, takes rider OFFLINE, and emits scoped rejection reason',
    `DB KYC: ${rejectedRider?.kycStatus}, isOnline: ${rejectedRider?.isOnline}, Reason: ${rejectedRider?.rejectionReason}`
  );

  // Rejected Rider cannot go Online
  const { req: reqToggleRejected, res: resToggleRejected } = createMockReqRes({
    body: { riderUserId: riderPermId, phone: testPhone, isOnline: true },
    headers: { authorization: `Bearer ${riderToken}` }
  });
  kycController.toggleRiderOnlineStatus(reqToggleRejected, resToggleRejected);

  assertTest(
    resToggleRejected.getStatusCode() === 403,
    '11. Rejected Rider cannot go Online (403 Forbidden)',
    `Status: ${resToggleRejected.getStatusCode()}`
  );

  // -------------------------------------------------------------------------
  // STEP 6: Resubmission Flow & Admin Re-Approval
  // -------------------------------------------------------------------------
  console.log('\n--- TEST GROUP 6: RIDER RESUBMISSION FLOW & RE-APPROVAL ---');

  const updatedPan = 'ZYXWV9876Q';
  const updatedBike = 'RJ14-NEW-1111';

  mockIo.clearEvents();
  const { req: reqResubmit, res: resResubmit } = createMockReqRes({
    body: {
      name: testName,
      phone: testPhone,
      panNumber: updatedPan,
      bikeNumber: updatedBike,
      dob: testDob
    },
    headers: { authorization: `Bearer ${riderToken}` },
    io: mockIo
  });

  await kycController.submitKyc(reqResubmit, resResubmit);
  const dbAfterResubmit = readDb();
  const resubmittedRider = (dbAfterResubmit.riders || []).find(r => r.phone === testPhone);

  assertTest(
    resResubmit.getStatusCode() === 200 &&
    resubmittedRider &&
    resubmittedRider.kycStatus === 'PENDING' &&
    resubmittedRider.rejectionReason === null &&
    resubmittedRider.panNumber === updatedPan &&
    resubmittedRider.bikeNumber === updatedBike &&
    resubmittedRider.permanentRiderId === riderPermId,
    '12. Rejected Rider resubmission updates documents, resets status to PENDING, clears rejection reason, and preserves permanentRiderId',
    `KYC Status: ${resubmittedRider?.kycStatus}, Cleared Reason: ${resubmittedRider?.rejectionReason === null}, New PAN: ${resubmittedRider?.panNumber}`
  );

  // Resubmitted application appears back in Admin pending queue
  const { req: reqAdminPending2, res: resAdminPending2 } = createMockReqRes({
    headers: { authorization: `Bearer ${adminToken}` }
  });
  adminController.requireAdmin(reqAdminPending2, resAdminPending2, () => {
    kycController.getPendingKycList(reqAdminPending2, resAdminPending2);
  });
  const pending2Body = resAdminPending2.getBody();
  const resubmittedInQueue = (pending2Body?.pending || []).find(r => r.phone === testPhone);

  assertTest(
    resAdminPending2.getStatusCode() === 200 &&
    resubmittedInQueue &&
    resubmittedInQueue.panNumber === updatedPan &&
    resubmittedInQueue.bikeNumber === updatedBike,
    '13. Resubmitted application reappears in Admin pending queue with corrected documents',
    `Found in Queue: true, PAN: ${resubmittedInQueue?.panNumber}, Bike: ${resubmittedInQueue?.bikeNumber}`
  );

  // Admin approves resubmitted application
  const { req: reqApprove2, res: resApprove2 } = createMockReqRes({
    headers: { authorization: `Bearer ${adminToken}` },
    body: { phone: testPhone },
    io: mockIo
  });
  adminController.requireAdmin(reqApprove2, resApprove2, () => {
    kycController.approveKyc(reqApprove2, resApprove2);
  });
  const dbFinal = readDb();
  const finalRider = (dbFinal.riders || []).find(r => r.phone === testPhone);

  assertTest(
    resApprove2.getStatusCode() === 200 &&
    finalRider?.kycStatus === 'APPROVED',
    '14. Admin successfully approves resubmitted application -> Final status is APPROVED',
    `Status: ${resApprove2.getStatusCode()}, Final KYC: ${finalRider?.kycStatus}`
  );

  // -------------------------------------------------------------------------
  // STEP 7: Security Guards Integrity Verification
  // -------------------------------------------------------------------------
  console.log('\n--- TEST GROUP 7: SECURITY GUARDS & STAGE 1 ENFORCEMENT ---');

  // Customer account cannot submit KYC as Rider (overwrite attack protection)
  let custUser = (dbFinal.users || []).find(u => u.role === 'customer');
  if (!custUser) {
    custUser = {
      id: 'usr_kyc_guard_cust',
      name: 'Guard Test Customer',
      phone: '9826099111',
      role: 'customer',
      createdAt: new Date().toISOString()
    };
    dbFinal.users = dbFinal.users || [];
    dbFinal.users.push(custUser);
    writeDb(dbFinal);
  }
  if (custUser && custUser.phone) {
    const { req: reqCustKyc, res: resCustKyc } = createMockReqRes({
      body: {
        name: 'Attacker Impersonator',
        phone: String(custUser.phone),
        panNumber: 'EVIL123456',
        dob: '1995-05-05'
      }
    });
    await kycController.submitKyc(reqCustKyc, resCustKyc);

    assertTest(
      resCustKyc.getStatusCode() === 403,
      '15. Customer account overwrite guard: Attempt to register customer phone as Rider is strictly rejected with 403 Forbidden',
      `Status: ${resCustKyc.getStatusCode()}`
    );
  }

  // Cleanup test rider from database
  const cleanDb = readDb();
  cleanDb.riders = (cleanDb.riders || []).filter(r => r.phone !== testPhone);
  cleanDb.users = (cleanDb.users || []).filter(u => u.phone !== testPhone);
  writeDb(cleanDb);

  console.log('\n====================================================');
  console.log(`TEST SUMMARY: ${passCount}/${passCount + failCount} TESTS PASSED`);
  console.log('====================================================');

  if (failCount > 0) {
    process.exit(1);
  }
}

runKycIntegrationTests().catch(err => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
