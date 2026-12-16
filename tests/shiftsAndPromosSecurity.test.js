/**
 * INDFOOD - Shift & Promo Routes Security Verification Suite
 * 
 * Verifies:
 * 1. Shifts:
 *    - POST /api/shifts/slots is strictly Admin-only (requireAdmin guard).
 *    - POST /api/shifts/book requires authenticated Rider JWT.
 *    - Blocked riders cannot book shifts (403 Forbidden).
 *    - Pending KYC riders cannot book shifts (403 Forbidden).
 *    - Cross-rider booking spoofing is strictly rejected (403 Forbidden).
 *    - Legitimate approved rider books successfully (200 OK).
 *    - Duplicate shift booking is rejected (400 Bad Request).
 *    - POST /api/shifts/cancel requires authenticated Rider JWT and prevents spoofing.
 * 2. Promocodes:
 *    - POST /api/promocodes/broadcast is strictly Admin-only.
 *    - GET /api/promocodes/admin is strictly Admin-only.
 *    - POST /api/promocodes/toggle is strictly Admin-only.
 *    - Customer applyPromoCode works with single-use & min-order checks.
 */

require('./testDbIsolation');
const assert = require('assert');
const path = require('path');
const jwt = require('jsonwebtoken');

require('dotenv').config({ path: path.join(__dirname, '../.env') });
const { getJwtSecret } = require('../src/config/jwt');
const { readDb, writeDb } = require('../src/models/db');
const shiftController = require('../src/controllers/shiftController');
const promoController = require('../src/controllers/promoController');
const adminController = require('../src/controllers/adminController');
const sessionManager = require('../src/services/sessionManager');

const SECRET = getJwtSecret();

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
    getStatusCode() {
      return statusCode;
    },
    getResponse() {
      return responseData;
    }
  };

  return { req, res };
}

let passCount = 0;
let failCount = 0;

function testAssert(condition, testName, evidence = '') {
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

async function runSuite() {
  console.log('========================================================================');
  console.log('  INDFOOD SHIFT & PROMO ROUTES SECURITY VERIFICATION SUITE              ');
  console.log('========================================================================\n');

  // Generate tokens
  const tokenAdmin = jwt.sign({ id: 'usr_sec_admin', role: 'admin', name: 'Security Admin' }, SECRET, { expiresIn: '2h' });
  const tokenCust = jwt.sign({ id: 'usr_sec_cust', phone: '9826071111', role: 'customer' }, SECRET, { expiresIn: '2h' });
  const tokenRest = jwt.sign({ id: 'usr_sec_rest', role: 'restaurant', restaurantId: 'rest_sec_1' }, SECRET, { expiresIn: '2h' });

  const riderApprovedA = {
    userId: 'usr_sec_rd_a',
    permanentRiderId: 'INDF-RD-SECA',
    phone: '9826072222',
    name: 'Shift Rider A',
    kycStatus: 'APPROVED',
    isBlocked: false,
    isOnline: true
  };

  const riderApprovedB = {
    userId: 'usr_sec_rd_b',
    permanentRiderId: 'INDF-RD-SECB',
    phone: '9826073333',
    name: 'Shift Rider B',
    kycStatus: 'APPROVED',
    isBlocked: false,
    isOnline: true
  };

  const riderPending = {
    userId: 'usr_sec_rd_pending',
    permanentRiderId: 'INDF-RD-SECPEND',
    phone: '9826074444',
    name: 'Shift Rider Pending',
    kycStatus: 'PENDING',
    isBlocked: false,
    isOnline: false
  };

  const riderBlocked = {
    userId: 'usr_sec_rd_blocked',
    permanentRiderId: 'INDF-RD-SECBLK',
    phone: '9826075555',
    name: 'Shift Rider Blocked',
    kycStatus: 'APPROVED',
    isBlocked: true,
    isOnline: false
  };

  const tokenRiderA = jwt.sign({ id: riderApprovedA.userId, permanentRiderId: riderApprovedA.permanentRiderId, phone: riderApprovedA.phone, role: 'rider' }, SECRET, { expiresIn: '2h' });
  const tokenRiderB = jwt.sign({ id: riderApprovedB.userId, permanentRiderId: riderApprovedB.permanentRiderId, phone: riderApprovedB.phone, role: 'rider' }, SECRET, { expiresIn: '2h' });
  const tokenRiderPending = jwt.sign({ id: riderPending.userId, permanentRiderId: riderPending.permanentRiderId, phone: riderPending.phone, role: 'rider' }, SECRET, { expiresIn: '2h' });
  const tokenRiderBlocked = jwt.sign({ id: riderBlocked.userId, permanentRiderId: riderBlocked.permanentRiderId, phone: riderBlocked.phone, role: 'rider' }, SECRET, { expiresIn: '2h' });

  // Prepare DB state with test shifts and riders
  const db = readDb();
  db.riders = db.riders || [];
  db.riders = db.riders.filter(r => !['usr_sec_rd_a', 'usr_sec_rd_b', 'usr_sec_rd_pending', 'usr_sec_rd_blocked'].includes(r.userId));
  db.riders.push(riderApprovedA, riderApprovedB, riderPending, riderBlocked);

  db.shifts = db.shifts || [];
  const testShiftId = 'shift_security_test_1';
  db.shifts = db.shifts.filter(s => s.id !== testShiftId);
  db.shifts.push({
    id: testShiftId,
    name: 'Security Test Dinner Rush',
    time: '07:00 PM - 11:00 PM',
    maxSlots: 2,
    bookedRiders: []
  });
  writeDb(db);

  // -------------------------------------------------------------------------
  // GROUP 1: ADMIN-ONLY SHIFT SLOTS CAPACITY
  // -------------------------------------------------------------------------
  console.log('--- TEST GROUP 1: ADMIN-ONLY SHIFT SLOTS CONFIGURATION ---');

  // 1. Unauthenticated request to /shifts/slots is rejected with 401
  const { req: reqSlotsUnauth, res: resSlotsUnauth } = mockReqRes({ body: { shiftId: testShiftId, maxSlots: 5 } });
  adminController.requireAdmin(reqSlotsUnauth, resSlotsUnauth, () => shiftController.updateShiftSlots(reqSlotsUnauth, resSlotsUnauth));
  testAssert(resSlotsUnauth.getStatusCode() === 401, '1. Unauthenticated POST /api/shifts/slots strictly rejected with 401 Unauthorized', `Status: ${resSlotsUnauth.getStatusCode()}`);

  // 2. Customer token attempting /shifts/slots is rejected with 401
  const { req: reqSlotsCust, res: resSlotsCust } = mockReqRes({
    headers: { authorization: `Bearer ${tokenCust}` },
    body: { shiftId: testShiftId, maxSlots: 5 }
  });
  adminController.requireAdmin(reqSlotsCust, resSlotsCust, () => shiftController.updateShiftSlots(reqSlotsCust, resSlotsCust));
  testAssert(resSlotsCust.getStatusCode() === 401, '2. Customer token attempting POST /api/shifts/slots strictly rejected with 401', `Status: ${resSlotsCust.getStatusCode()}`);

  // 3. Rider token attempting /shifts/slots is rejected with 401
  const { req: reqSlotsRider, res: resSlotsRider } = mockReqRes({
    headers: { authorization: `Bearer ${tokenRiderA}` },
    body: { shiftId: testShiftId, maxSlots: 5 }
  });
  adminController.requireAdmin(reqSlotsRider, resSlotsRider, () => shiftController.updateShiftSlots(reqSlotsRider, resSlotsRider));
  testAssert(resSlotsRider.getStatusCode() === 401, '3. Rider token attempting POST /api/shifts/slots strictly rejected with 401', `Status: ${resSlotsRider.getStatusCode()}`);

  // 4. Authorized Admin token successfully updates shift slots capacity
  const { req: reqSlotsAdmin, res: resSlotsAdmin } = mockReqRes({
    headers: { authorization: `Bearer ${tokenAdmin}` },
    body: { shiftId: testShiftId, maxSlots: 5 }
  });
  adminController.requireAdmin(reqSlotsAdmin, resSlotsAdmin, () => shiftController.updateShiftSlots(reqSlotsAdmin, resSlotsAdmin));
  const updatedShiftInDb = readDb().shifts.find(s => s.id === testShiftId);
  testAssert(
    resSlotsAdmin.getStatusCode() === 200 && updatedShiftInDb?.maxSlots === 5,
    '4. Authorized Admin token successfully updates shift slots capacity (200 OK)',
    `Status: ${resSlotsAdmin.getStatusCode()}, MaxSlots: ${updatedShiftInDb?.maxSlots}`
  );

  // -------------------------------------------------------------------------
  // GROUP 2: AUTHENTICATED RIDER-ONLY SHIFT BOOKING & SPOOFING PROTECTION
  // -------------------------------------------------------------------------
  console.log('\n--- TEST GROUP 2: AUTHENTICATED RIDER SHIFT BOOKING & ACCESS GUARDS ---');

  // 5. Unauthenticated shift booking is rejected with 401
  const { req: reqBookUnauth, res: resBookUnauth } = mockReqRes({ body: { shiftId: testShiftId } });
  shiftController.bookShift(reqBookUnauth, resBookUnauth);
  testAssert(resBookUnauth.getStatusCode() === 401, '5. Unauthenticated POST /api/shifts/book strictly rejected with 401 Unauthorized', `Status: ${resBookUnauth.getStatusCode()}`);

  // 6. Customer token attempting shift booking is rejected with 403
  const { req: reqBookCust, res: resBookCust } = mockReqRes({
    headers: { authorization: `Bearer ${tokenCust}` },
    body: { shiftId: testShiftId }
  });
  shiftController.bookShift(reqBookCust, resBookCust);
  testAssert(resBookCust.getStatusCode() === 403, '6. Customer token attempting to book shift strictly rejected with 403 Forbidden', `Status: ${resBookCust.getStatusCode()}`);

  // 7. Restaurant token attempting shift booking is rejected with 403
  const { req: reqBookRest, res: resBookRest } = mockReqRes({
    headers: { authorization: `Bearer ${tokenRest}` },
    body: { shiftId: testShiftId }
  });
  shiftController.bookShift(reqBookRest, resBookRest);
  testAssert(resBookRest.getStatusCode() === 403, '7. Restaurant token attempting to book shift strictly rejected with 403 Forbidden', `Status: ${resBookRest.getStatusCode()}`);

  // 8. Pending KYC rider cannot book shift (403 Forbidden)
  const { req: reqBookPending, res: resBookPending } = mockReqRes({
    headers: { authorization: `Bearer ${tokenRiderPending}` },
    body: { shiftId: testShiftId }
  });
  shiftController.bookShift(reqBookPending, resBookPending);
  testAssert(
    resBookPending.getStatusCode() === 403 && resBookPending.getResponse()?.message?.includes('KYC approval is required'),
    '8. Pending KYC Delivery Partner cannot book shifts (403 Forbidden)',
    `Status: ${resBookPending.getStatusCode()}, Message: ${resBookPending.getResponse()?.message}`
  );

  // 9. Blocked rider cannot book shift (403 Forbidden)
  const { req: reqBookBlocked, res: resBookBlocked } = mockReqRes({
    headers: { authorization: `Bearer ${tokenRiderBlocked}` },
    body: { shiftId: testShiftId }
  });
  shiftController.bookShift(reqBookBlocked, resBookBlocked);
  testAssert(
    resBookBlocked.getStatusCode() === 403 && resBookBlocked.getResponse()?.message?.includes('Blocked delivery partners cannot book shifts'),
    '9. Blocked Delivery Partner cannot book shifts (403 Forbidden)',
    `Status: ${resBookBlocked.getStatusCode()}, Message: ${resBookBlocked.getResponse()?.message}`
  );

  // 10. Cross-Rider booking spoofing: Rider A attempts to book shift for Rider B
  const { req: reqBookSpoof, res: resBookSpoof } = mockReqRes({
    headers: { authorization: `Bearer ${tokenRiderA}` },
    body: { shiftId: testShiftId, userId: riderApprovedB.userId, riderId: riderApprovedB.permanentRiderId }
  });
  shiftController.bookShift(reqBookSpoof, resBookSpoof);
  testAssert(
    resBookSpoof.getStatusCode() === 403 && resBookSpoof.getResponse()?.message?.includes('only book shifts for your own'),
    '10. Cross-Rider shift booking spoofing strictly rejected (403 Forbidden)',
    `Status: ${resBookSpoof.getStatusCode()}, Message: ${resBookSpoof.getResponse()?.message}`
  );

  // 11. Legitimate approved Rider A books own shift (200 OK)
  const { req: reqBookLegitA, res: resBookLegitA } = mockReqRes({
    headers: { authorization: `Bearer ${tokenRiderA}` },
    body: { shiftId: testShiftId }
  });
  shiftController.bookShift(reqBookLegitA, resBookLegitA);
  const shiftAfterBookA = readDb().shifts.find(s => s.id === testShiftId);
  testAssert(
    resBookLegitA.getStatusCode() === 200 &&
    shiftAfterBookA?.bookedRiders.includes(riderApprovedA.permanentRiderId),
    '11. Legitimate approved Delivery Partner successfully books shift (200 OK)',
    `Status: ${resBookLegitA.getStatusCode()}, Booked Riders: ${shiftAfterBookA?.bookedRiders}`
  );

  // 12. Duplicate booking attempt by same rider is rejected with 400
  const { req: reqBookDupA, res: resBookDupA } = mockReqRes({
    headers: { authorization: `Bearer ${tokenRiderA}` },
    body: { shiftId: testShiftId }
  });
  shiftController.bookShift(reqBookDupA, resBookDupA);
  testAssert(
    resBookDupA.getStatusCode() === 400 && resBookDupA.getResponse()?.message?.includes('already booked'),
    '12. Duplicate shift booking attempt by same rider rejected with 400 Bad Request',
    `Status: ${resBookDupA.getStatusCode()}, Message: ${resBookDupA.getResponse()?.message}`
  );

  // -------------------------------------------------------------------------
  // GROUP 3: AUTHENTICATED RIDER SHIFT CANCELLATION & SPOOFING PROTECTION
  // -------------------------------------------------------------------------
  console.log('\n--- TEST GROUP 3: AUTHENTICATED RIDER SHIFT CANCELLATION ---');

  // 13. Cross-Rider cancellation spoofing: Rider B attempts to cancel Rider A's shift
  const { req: reqCancelSpoof, res: resCancelSpoof } = mockReqRes({
    headers: { authorization: `Bearer ${tokenRiderB}` },
    body: { shiftId: testShiftId, userId: riderApprovedA.userId }
  });
  shiftController.cancelShift(reqCancelSpoof, resCancelSpoof);
  testAssert(
    resCancelSpoof.getStatusCode() === 403,
    '13. Cross-Rider cancellation spoofing strictly rejected (403 Forbidden)',
    `Status: ${resCancelSpoof.getStatusCode()}`
  );

  // 14. Legitimate Rider A cancels own booked shift (200 OK)
  const { req: reqCancelLegitA, res: resCancelLegitA } = mockReqRes({
    headers: { authorization: `Bearer ${tokenRiderA}` },
    body: { shiftId: testShiftId }
  });
  shiftController.cancelShift(reqCancelLegitA, resCancelLegitA);
  const shiftAfterCancelA = readDb().shifts.find(s => s.id === testShiftId);
  testAssert(
    resCancelLegitA.getStatusCode() === 200 &&
    !shiftAfterCancelA?.bookedRiders.includes(riderApprovedA.permanentRiderId),
    '14. Legitimate Delivery Partner successfully cancels own booked shift (200 OK)',
    `Status: ${resCancelLegitA.getStatusCode()}, Booked Count: ${shiftAfterCancelA?.bookedRiders.length}`
  );

  // -------------------------------------------------------------------------
  // GROUP 4: ADMIN-ONLY PROMO CODE MANAGEMENT & BROADCAST
  // -------------------------------------------------------------------------
  console.log('\n--- TEST GROUP 4: ADMIN-ONLY PROMO CODE MANAGEMENT ---');

  const testPromoCode = 'SECPROMO50';

  // 15. Unauthenticated POST /api/promocodes/broadcast is rejected with 401
  const { req: reqPromoBcUnauth, res: resPromoBcUnauth } = mockReqRes({
    body: { code: testPromoCode, discount: 50, minOrder: 199 }
  });
  adminController.requireAdmin(reqPromoBcUnauth, resPromoBcUnauth, () => promoController.broadcastPromoCode(reqPromoBcUnauth, resPromoBcUnauth));
  testAssert(resPromoBcUnauth.getStatusCode() === 401, '15. Unauthenticated POST /api/promocodes/broadcast strictly rejected with 401', `Status: ${resPromoBcUnauth.getStatusCode()}`);

  // 16. Customer token attempting /promocodes/broadcast is rejected with 401
  const { req: reqPromoBcCust, res: resPromoBcCust } = mockReqRes({
    headers: { authorization: `Bearer ${tokenCust}` },
    body: { code: testPromoCode, discount: 50, minOrder: 199 }
  });
  adminController.requireAdmin(reqPromoBcCust, resPromoBcCust, () => promoController.broadcastPromoCode(reqPromoBcCust, resPromoBcCust));
  testAssert(resPromoBcCust.getStatusCode() === 401, '16. Customer token attempting /promocodes/broadcast strictly rejected with 401', `Status: ${resPromoBcCust.getStatusCode()}`);

  // 17. Rider token attempting /promocodes/broadcast is rejected with 401
  const { req: reqPromoBcRider, res: resPromoBcRider } = mockReqRes({
    headers: { authorization: `Bearer ${tokenRiderA}` },
    body: { code: testPromoCode, discount: 50, minOrder: 199 }
  });
  adminController.requireAdmin(reqPromoBcRider, resPromoBcRider, () => promoController.broadcastPromoCode(reqPromoBcRider, resPromoBcRider));
  testAssert(resPromoBcRider.getStatusCode() === 401, '17. Rider token attempting /promocodes/broadcast strictly rejected with 401', `Status: ${resPromoBcRider.getStatusCode()}`);

  // 18. Authorized Admin broadcasts promo code successfully (200 OK)
  const { req: reqPromoBcAdmin, res: resPromoBcAdmin } = mockReqRes({
    headers: { authorization: `Bearer ${tokenAdmin}` },
    body: { code: testPromoCode, discount: 50, minOrder: 199, title: 'Flat ₹50 Security Discount' }
  });
  adminController.requireAdmin(reqPromoBcAdmin, resPromoBcAdmin, () => promoController.broadcastPromoCode(reqPromoBcAdmin, resPromoBcAdmin));
  const promoInDb = (readDb().promocodes || []).find(p => p.code === testPromoCode);
  testAssert(
    resPromoBcAdmin.getStatusCode() === 200 && promoInDb && promoInDb.discount === 50,
    '18. Authorized Admin broadcasts promo code successfully (200 OK)',
    `Status: ${resPromoBcAdmin.getStatusCode()}, Promo in DB: ${promoInDb?.code}, Discount: ₹${promoInDb?.discount}`
  );

  // 19. Unauthenticated GET /api/promocodes/admin is rejected with 401
  const { req: reqPromoListUnauth, res: resPromoListUnauth } = mockReqRes();
  adminController.requireAdmin(reqPromoListUnauth, resPromoListUnauth, () => promoController.getAllPromoCodesAdmin(reqPromoListUnauth, resPromoListUnauth));
  testAssert(resPromoListUnauth.getStatusCode() === 401, '19. Unauthenticated GET /api/promocodes/admin strictly rejected with 401', `Status: ${resPromoListUnauth.getStatusCode()}`);

  // 20. Authorized Admin GET /api/promocodes/admin returns all promocodes
  const { req: reqPromoListAdmin, res: resPromoListAdmin } = mockReqRes({
    headers: { authorization: `Bearer ${tokenAdmin}` }
  });
  adminController.requireAdmin(reqPromoListAdmin, resPromoListAdmin, () => promoController.getAllPromoCodesAdmin(reqPromoListAdmin, resPromoListAdmin));
  const adminPromoList = resPromoListAdmin.getResponse()?.promocodes || [];
  testAssert(
    resPromoListAdmin.getStatusCode() === 200 && adminPromoList.some(p => p.code === testPromoCode),
    '20. Authorized Admin GET /api/promocodes/admin succeeds with full promo list',
    `Status: ${resPromoListAdmin.getStatusCode()}, Total Promos: ${adminPromoList.length}`
  );

  // 21. Non-admin attempting POST /api/promocodes/toggle is rejected with 401
  const { req: reqPromoToggleCust, res: resPromoToggleCust } = mockReqRes({
    headers: { authorization: `Bearer ${tokenCust}` },
    body: { promoId: promoInDb?.id }
  });
  adminController.requireAdmin(reqPromoToggleCust, resPromoToggleCust, () => promoController.togglePromoStatus(reqPromoToggleCust, resPromoToggleCust));
  testAssert(resPromoToggleCust.getStatusCode() === 401, '21. Customer attempting POST /api/promocodes/toggle strictly rejected with 401', `Status: ${resPromoToggleCust.getStatusCode()}`);

  // 22. Authorized Admin toggles promo status (deactivate/activate)
  const { req: reqPromoToggleAdmin, res: resPromoToggleAdmin } = mockReqRes({
    headers: { authorization: `Bearer ${tokenAdmin}` },
    body: { promoId: promoInDb?.id }
  });
  adminController.requireAdmin(reqPromoToggleAdmin, resPromoToggleAdmin, () => promoController.togglePromoStatus(reqPromoToggleAdmin, resPromoToggleAdmin));
  const promoToggledInDb = (readDb().promocodes || []).find(p => p.id === promoInDb?.id);
  testAssert(
    resPromoToggleAdmin.getStatusCode() === 200 && promoToggledInDb?.active === false,
    '22. Authorized Admin toggles promo status to Deactivated (200 OK)',
    `Status: ${resPromoToggleAdmin.getStatusCode()}, Active: ${promoToggledInDb?.active}`
  );

  // 23. Customer applying deactivated promo code is rejected with 404
  const { req: reqApplyInactive, res: resApplyInactive } = mockReqRes({
    body: { code: testPromoCode, cartTotal: 250, customerPhone: '9826071111' }
  });
  promoController.applyPromoCode(reqApplyInactive, resApplyInactive);
  testAssert(
    resApplyInactive.getStatusCode() === 404,
    '23. Customer applying deactivated promo code is rejected with 404 Not Found',
    `Status: ${resApplyInactive.getStatusCode()}`
  );

  // Reactivate promo for positive customer test
  promoInDb.active = true;
  writeDb(readDb());

  // 24. Customer applying active promo with cart meeting minimum order succeeds
  const { req: reqApplyActive, res: resApplyActive } = mockReqRes({
    body: { code: testPromoCode, cartTotal: 250, customerPhone: '9826071111' }
  });
  promoController.applyPromoCode(reqApplyActive, resApplyActive);
  testAssert(
    resApplyActive.getStatusCode() === 200 && resApplyActive.getResponse()?.discount === 50,
    '24. Customer applying active promo with valid cart total succeeds (200 OK, ₹50 discount)',
    `Status: ${resApplyActive.getStatusCode()}, Discount: ₹${resApplyActive.getResponse()?.discount}`
  );

  // 25. Customer applying active promo below minimum order is rejected with 400
  const { req: reqApplyBelowMin, res: resApplyBelowMin } = mockReqRes({
    body: { code: testPromoCode, cartTotal: 100, customerPhone: '9826071111' }
  });
  promoController.applyPromoCode(reqApplyBelowMin, resApplyBelowMin);
  testAssert(
    resApplyBelowMin.getStatusCode() === 400 && resApplyBelowMin.getResponse()?.message?.includes('minimum ₹199'),
    '25. Customer applying promo below minOrder threshold rejected with 400 Bad Request',
    `Status: ${resApplyBelowMin.getStatusCode()}, Message: ${resApplyBelowMin.getResponse()?.message}`
  );

  console.log('\n========================================================================');
  console.log(`TEST SUMMARY: ${passCount}/${passCount + failCount} TESTS PASSED`);
  console.log('========================================================================\n');

  if (failCount > 0) {
    process.exit(1);
  }
}

runSuite().catch(err => {
  console.error('Test suite uncaught error:', err);
  process.exit(1);
});
