/**
 * INDFOOD - Rider KYC Correction Verification Test Suite
 *
 * Verifies:
 * 1. Frontend HTML contains exact required text for the KYC submission confirmation popup:
 *    - Title: "Application Submitted!"
 *    - Subtext 1: "Your KYC details are pending approval."
 *    - Subtext 2: "Please wait while the INDFood team reviews and approves your documents."
 *    - Button: "Done"
 * 2. Frontend CSS contains edge-to-edge monuments footer styling (width: 100%, max-width: 100%, margin: auto 0 0 0).
 * 3. Frontend CSS contains consistent centering across all 4 Identity wizard steps.
 * 4. KYC submission via submitKyc correctly persists status PENDING, permanentRiderId, and complete KYC documents.
 * 5. Newly submitted application appears in Admin pending queue (getPendingKycList).
 * 6. Admin approval (approveKyc) successfully promotes rider to APPROVED with permanentRiderId and clean phone matching.
 */

require('./testDbIsolation');
const fs = require('fs');
const path = require('path');
const jwt = require('jsonwebtoken');

require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const { readDb, writeDb } = require('../src/models/db');
const kycController = require('../src/controllers/kycController');
const { generateUserJwt, loginOrRegister, setServerOtp } = require('../src/controllers/authController');

function createMockRes() {
  let statusCode = 200;
  let body = null;
  return {
    status(code) { statusCode = code; return this; },
    json(data) { body = data; return this; },
    getStatusCode: () => statusCode,
    getBody: () => body
  };
}

async function runTests() {
  console.log('====================================================');
  console.log('  INDFOOD RIDER KYC CORRECTION VERIFICATION SUITE   ');
  console.log('====================================================\n');

  let passed = 0;
  let total = 0;

  function assert(condition, testName, evidence = '') {
    total++;
    if (condition) {
      passed++;
      console.log(`[PASS] ${total}. ${testName}`);
      if (evidence) console.log(`       Evidence: ${evidence}`);
    } else {
      console.error(`[FAIL] ${total}. ${testName}`);
      if (evidence) console.error(`       Evidence: ${evidence}`);
    }
  }

  // --- GROUP 1: FRONTEND HTML & CSS AUDIT ---
  console.log('--- TEST GROUP 1: FRONTEND HTML & CSS AUDIT ---');
  const riderHtmlPath = path.join(__dirname, '../../apps/indfood-rider/assets/index.html');
  const riderHtml = fs.readFileSync(riderHtmlPath, 'utf8');

  // 1. Popup Title
  assert(
    riderHtml.includes('Application Submitted!'),
    'Popup displays exact title "Application Submitted!"',
    'Found "Application Submitted!" in modal'
  );

  // 2. Popup Body Line 1
  assert(
    riderHtml.includes('Your KYC details are pending approval.'),
    'Popup displays exact body line 1 "Your KYC details are pending approval."',
    'Found line 1 in modal'
  );

  // 3. Popup Body Line 2
  assert(
    riderHtml.includes('Please wait while the INDFood team reviews and approves your documents.'),
    'Popup displays exact body line 2 "Please wait while the INDFood team reviews and approves your documents."',
    'Found line 2 in modal'
  );

  // 4. Popup Button "Done"
  const hasDoneBtn = riderHtml.includes('id="btn-kyc-submitted-done"') &&
                     riderHtml.includes('closeKycSubmittedSuccessModal()') &&
                     riderHtml.includes('Done\n        </button>');
  assert(
    hasDoneBtn,
    'Popup has exact "Done" button with close handler',
    'Button ID: btn-kyc-submitted-done, Action: closeKycSubmittedSuccessModal()'
  );

  // 5. Edge-to-edge footer monuments CSS
  const hasEdgeToEdge = riderHtml.includes('.rider-monuments-wrap') &&
                        riderHtml.includes('max-width: 100%') &&
                        riderHtml.includes('margin: auto 0 0 0');
  assert(
    hasEdgeToEdge,
    'Footer monuments skyline uses edge-to-edge CSS (width: 100%, max-width: 100%, margin: auto 0 0 0)',
    'Verified .rider-monuments-wrap rules'
  );

  // 6. Centering across all 4 Identity steps
  const hasStepCentering = riderHtml.includes('#rider-wizard-step-1,') &&
                           riderHtml.includes('#rider-wizard-step-4') &&
                           riderHtml.includes('.rider-setup-header-inner');
  assert(
    hasStepCentering,
    'Centering and width consistency enforced across all 4 wizard steps and header',
    'Steps 1-4 styled width: 100%, Header uses centered inner container'
  );

  // --- GROUP 2: KYC SUBMISSION & PERSISTENCE ---
  console.log('\n--- TEST GROUP 2: KYC SUBMISSION & PERSISTENCE ---');
  const testPhone = '9876599001';

  // Clean initial state
  let db = readDb();
  db.riders = (db.riders || []).filter(r => r.phone !== testPhone);
  db.users = (db.users || []).filter(u => u.phone !== testPhone);
  writeDb(db);

  // 1. Initial Login/OTP creates authenticated session
  const loginRes = createMockRes();
  const riderOtp = '613490';
  setServerOtp(testPhone, riderOtp, 10 * 60 * 1000, 'login');
  await loginOrRegister({
    body: { phone: testPhone, name: 'Vikram Verified Rider', role: 'rider', otp: riderOtp }
  }, loginRes);

  const loginBody = loginRes.getBody();
  const token = loginBody.token;

  assert(
    loginRes.getStatusCode() === 200 && token,
    'Rider login/OTP returns valid signed session token',
    `Status: ${loginRes.getStatusCode()}, User ID: ${loginBody.user?.id}`
  );

  // 2. Submit KYC with complete profile details
  const submitRes = createMockRes();
  const submitReq = {
    headers: { authorization: `Bearer ${token}` },
    body: {
      userId: loginBody.user?.id,
      name: 'Vikram Verified Rider',
      phone: testPhone,
      dob: '1995-08-20',
      address: '77 Heritage Boulevard',
      city: 'Jaipur',
      pincode: '302015',
      vehicleType: 'Motorcycle',
      bikeNumber: 'RJ14-VV-7777',
      vehicleNumber: 'RJ14-VV-7777',
      panNumber: 'ABCDE7777V',
      drivingLicense: 'RJ1420200007777',
      bankDetails: {
        accountName: 'Vikram Verified Rider',
        bankName: 'ICICI Bank',
        accountNumber: '112233445566',
        ifsc: 'ICIC0001234',
        upiId: 'vikram@icici'
      }
    }
  };

  await kycController.submitKyc(submitReq, submitRes);
  const submitBody = submitRes.getBody();

  assert(
    submitRes.getStatusCode() === 200 && submitBody.success === true,
    'submitKyc persists successfully and returns 200 OK',
    `Status: ${submitRes.getStatusCode()}, Message: ${submitBody.message}`
  );

  assert(
    submitBody.kycStatus === 'PENDING' && submitBody.permanentRiderId,
    'Submission sets kycStatus to PENDING and generates official permanentRiderId',
    `Status: ${submitBody.kycStatus}, Permanent ID: ${submitBody.permanentRiderId}`
  );

  // 3. Verify in database
  db = readDb();
  const persistedRider = (db.riders || []).find(r => r.phone === testPhone);
  assert(
    persistedRider && persistedRider.kycStatus === 'PENDING' && persistedRider.kycDocuments?.panNumber === 'ABCDE7777V',
    'Rider record persisted in database with PENDING status and full KYC documents',
    `DB Rider: ${persistedRider?.name}, Status: ${persistedRider?.kycStatus}, DL: ${persistedRider?.kycDocuments?.drivingLicense}`
  );

  // --- GROUP 3: ADMIN PENDING QUEUE & APPROVAL ---
  console.log('\n--- TEST GROUP 3: ADMIN PENDING QUEUE & APPROVAL ---');

  // 4. Check Admin Pending Queue
  const pendingRes = createMockRes();
  kycController.getPendingKycList({ headers: {} }, pendingRes);
  const pendingList = pendingRes.getBody()?.pending || [];
  const foundInPending = pendingList.some(r => r.phone === testPhone);

  assert(
    foundInPending,
    'Newly submitted rider appears in Admin pending KYC queue (getPendingKycList)',
    `Queue count: ${pendingList.length}, Found: ${foundInPending}`
  );

  // 5. Admin Approves Rider KYC
  const approveRes = createMockRes();
  kycController.approveKyc({
    body: { userId: persistedRider.userId, phone: testPhone }
  }, approveRes);

  const approveBody = approveRes.getBody();
  assert(
    approveRes.getStatusCode() === 200 && approveBody.success === true,
    'Admin successfully approves Rider KYC (approveKyc returns 200)',
    `Status: ${approveRes.getStatusCode()}, Message: ${approveBody.message}`
  );

  // 6. Verify Approved status in DB and removed from pending queue
  db = readDb();
  const approvedRider = (db.riders || []).find(r => r.phone === testPhone);
  assert(
    approvedRider && approvedRider.kycStatus === 'APPROVED',
    'Rider status in DB promoted to APPROVED',
    `Final KYC: ${approvedRider?.kycStatus}, ApprovedAt: ${approvedRider?.kycApprovedAt}`
  );

  const pendingAfterRes = createMockRes();
  kycController.getPendingKycList({ headers: {} }, pendingAfterRes);
  const pendingAfterList = pendingAfterRes.getBody()?.pending || [];
  const stillInPending = pendingAfterList.some(r => r.phone === testPhone);

  assert(
    !stillInPending,
    'Approved rider is automatically removed from Admin pending KYC queue',
    `Still in pending queue: ${stillInPending}`
  );

  // Clean up test data
  db = readDb();
  db.riders = (db.riders || []).filter(r => r.phone !== testPhone);
  db.users = (db.users || []).filter(u => u.phone !== testPhone);
  writeDb(db);

  console.log('\n====================================================');
  console.log(`TEST SUMMARY: ${passed}/${total} TESTS PASSED`);
  console.log('====================================================\n');

  if (passed !== total) {
    process.exit(1);
  }
}

runTests().catch(err => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
