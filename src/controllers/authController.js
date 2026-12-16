const { v4: uuidv4 } = require('uuid');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const nodemailer = require('nodemailer');
const { readDb, writeDb } = require('../models/db');
const { generatePermanentRiderId } = require('../utils/idGenerator');
const { getJwtSecret } = require('../config/jwt');
const sessionManager = require('../services/sessionManager');
const { verifyFirebaseIdToken, verifyGoogleIdToken } = require('../utils/authTokenVerifier');

function generateUserJwt(user) {
  const cleanPhone = user.phone ? String(user.phone).replace(/\D/g, '').slice(-10) : '';
  let restId = user.restaurantId || null;
  if (!restId && user.role === 'restaurant') {
    try {
      const db = readDb();
      const foundRest = (db.restaurants || []).find(r =>
        (r.userId && r.userId === user.id) ||
        (r.ownerId && r.ownerId === user.id) ||
        (cleanPhone && r.phone && String(r.phone).replace(/\D/g, '').slice(-10) === cleanPhone) ||
        (user.email && r.ownerEmail && r.ownerEmail.toLowerCase() === user.email.toLowerCase())
      );
      if (foundRest) restId = foundRest.id;
    } catch (_) {}
  }

  return jwt.sign(
    {
      id: user.id,
      phone: cleanPhone,
      email: user.email || '',
      role: user.role || 'customer',
      name: user.name || '',
      restaurantId: restId,
      permanentRiderId: user.permanentRiderId || null
    },
    getJwtSecret(),
    { expiresIn: '30d' }
  );
}

/**
 * Server-side authorization check for admin role
 * Verifies against configured master admin phone, email, or database record.
 * Fails closed when server configuration is missing.
 */
function isServerAuthorizedAdmin(phone, email) {
  const cleanPhone = phone ? String(phone).replace(/\D/g, '').slice(-10) : '';
  const cleanEmail = email ? String(email).toLowerCase().trim() : '';

  const configuredAdminPhone = process.env.ADMIN_PHONE ? String(process.env.ADMIN_PHONE).replace(/\D/g, '').slice(-10) : '';
  const configuredAdminEmail = process.env.ADMIN_EMAIL ? String(process.env.ADMIN_EMAIL).toLowerCase().trim() : '';

  // Fail closed when server configuration is missing
  if (!configuredAdminPhone && !configuredAdminEmail) {
    return false;
  }

  if (configuredAdminPhone && cleanPhone && cleanPhone === configuredAdminPhone) return true;
  if (configuredAdminEmail && cleanEmail && cleanEmail === configuredAdminEmail) return true;
  return false;
}

// In-memory OTP storage with 10-minute expiry (key: phone/email, value: { otp, expiresAt, purpose, attempts })
const otpStore = new Map();
const MAX_OTP_ATTEMPTS = 5;
const PUBLIC_AUTH_ROLES = new Set(['customer', 'rider', 'restaurant']);

function normalizePhone10(phone) {
  if (phone === undefined || phone === null) return '';
  const digits = String(phone).trim().replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : '';
}

function sanitizeUserResponse(user) {
  if (!user) return null;
  return {
    id: user.id,
    name: user.name,
    phone: user.phone,
    email: user.email,
    role: user.role,
    restaurantId: user.restaurantId || null,
    permanentRiderId: user.permanentRiderId || null
  };
}

/**
 * Sets a server-side OTP bound to an identifier (phone or email).
 * Default expiry: 10 minutes (600,000 ms).
 */
function setServerOtp(identifier, otp, ttlMs = 10 * 60 * 1000, purpose = 'verification') {
  if (!identifier || !otp) return;
  const cleanId = String(identifier).includes('@')
    ? String(identifier).toLowerCase().trim()
    : String(identifier).replace(/\D/g, '').slice(-10);
  otpStore.set(cleanId, {
    otp: String(otp).trim(),
    expiresAt: Date.now() + ttlMs,
    purpose,
    attempts: 0
  });
}

/**
 * Strictly verifies server-side OTP against otpStore.
 * Enforces:
 * 1. Matching identifier (phone or email).
 * 2. Exact OTP match.
 * 3. Not expired.
 * 4. Retry limit (max 5 failed attempts invalidates OTP).
 * 5. Single-use: atomically deleted upon verification to prevent replay attacks.
 */
function verifyServerOtp(identifier, otpInput) {
  if (!identifier || !otpInput) return false;
  const cleanId = String(identifier).includes('@')
    ? String(identifier).toLowerCase().trim()
    : String(identifier).replace(/\D/g, '').slice(-10);
  const stored = otpStore.get(cleanId);
  if (!stored) return false;

  if (Date.now() > stored.expiresAt) {
    otpStore.delete(cleanId);
    return false;
  }

  if (stored.otp !== String(otpInput).trim()) {
    stored.attempts = (stored.attempts || 0) + 1;
    if (stored.attempts >= MAX_OTP_ATTEMPTS) {
      otpStore.delete(cleanId);
    }
    return false;
  }

  // Atomically delete upon successful verification (single-use guarantee)
  otpStore.delete(cleanId);
  return true;
}

/**
 * Verifies genuine server-side identity proof (OTP or cryptographically verified Firebase/Google ID token).
 * Never trusts unsigned tokens, raw firebaseUid, or client-supplied email/phone alone.
 */
async function verifyAuthProof({ phone = '', email = '', otp = '', firebaseIdToken = '', googleIdToken = '' }) {
  const cleanPhone = normalizePhone10(phone);
  const cleanEmail = email ? String(email).toLowerCase().trim() : '';

  if (firebaseIdToken) {
    const fbRes = await verifyFirebaseIdToken(firebaseIdToken);
    if (!fbRes.valid) {
      return { valid: false, reason: fbRes.reason || 'Invalid Firebase ID token.' };
    }
    if (cleanPhone) {
      if (fbRes.phoneNumber && fbRes.phoneNumber === cleanPhone) {
        return { valid: true, method: 'firebase_phone', claims: fbRes };
      }
      if (!fbRes.phoneNumber && cleanEmail && fbRes.email && fbRes.emailVerified && fbRes.email === cleanEmail) {
        return { valid: true, method: 'firebase_email', claims: fbRes };
      }
      return { valid: false, reason: 'Firebase ID token does not match the provided phone number.' };
    }
    if (cleanEmail) {
      if (fbRes.email && fbRes.emailVerified && fbRes.email === cleanEmail) {
        return { valid: true, method: 'firebase_email', claims: fbRes };
      }
      return { valid: false, reason: 'Firebase ID token email does not match or is unverified.' };
    }
    return { valid: true, method: 'firebase', claims: fbRes };
  }

  if (googleIdToken) {
    const gRes = await verifyGoogleIdToken(googleIdToken);
    if (!gRes.valid) {
      return { valid: false, reason: gRes.reason || 'Invalid Google ID token.' };
    }
    if (cleanEmail && gRes.email !== cleanEmail) {
      return { valid: false, reason: 'Google ID token email does not match the provided email.' };
    }
    return { valid: true, method: 'google', claims: gRes };
  }

  if (otp) {
    if (cleanPhone && verifyServerOtp(cleanPhone, otp)) {
      return { valid: true, method: 'otp_phone' };
    }
    if (cleanEmail && verifyServerOtp(cleanEmail, otp)) {
      return { valid: true, method: 'otp_email' };
    }
    return { valid: false, reason: 'Invalid or expired OTP.' };
  }

  return { valid: false, reason: 'Verification proof required (valid OTP or verified Firebase/Google ID token).' };
}

// Google Gmail SMTP Real Transporter
const emailUser = process.env.EMAIL_USER || 'devrajparmar349@gmail.com';
const emailPass = (process.env.EMAIL_PASS || 'kpqhdkfoqjypncay').replace(/\s+/g, '');
const mailTransporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: emailUser,
    pass: emailPass
  }
});

/**
 * Send branded HTML email from "IND food"
 */
async function sendIndFoodEmail({ to, subject, html, text }) {
  try {
    const info = await mailTransporter.sendMail({
      from: `"IND food" <${emailUser}>`,
      to,
      subject,
      text,
      html
    });
    console.log(`✅ [Real Gmail SMTP] Email delivered to ${to} (MessageId: ${info.messageId})`);
    return { success: true, messageId: info.messageId };
  } catch (err) {
    console.error(`⚠️ [Gmail SMTP Error] Could not send to ${to}:`, err.message);
    return { success: false, error: err.message };
  }
}

/**
 * Send Email OTP under "IND food" Brand
 */
async function sendEmailOtp(req, res) {
  try {
    const { email, purpose = 'register' } = req.body;
    if (!email || !email.includes('@')) {
      return res.status(400).json({ success: false, message: 'Valid Google / Email ID zaroori hai!' });
    }

    const cleanEmail = email.toLowerCase().trim();
    // Generate 6-digit OTP
    const otp = Math.floor(100000 + Math.random() * 900000).toString();
    setServerOtp(cleanEmail, otp, 10 * 60 * 1000, purpose);

    console.log(`\n======================================================`);
    console.log(`📩 [IND food Brand Email Service]`);
    console.log(`To: ${cleanEmail}`);
    console.log(`Brand: IND food`);
    console.log(`Subject: Your IND food Verification Code`);
    console.log(`Message: Your 6-digit verification code has been dispatched [ REDACTED ]`);
    console.log(`Expires in: 10 minutes`);
    console.log(`======================================================\n`);

    const htmlContent = `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <style>
        body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; margin: 0; padding: 20px; background-color: #F8FAFC; }
        .card { max-width: 480px; margin: 0 auto; background: #FFFFFF; border-radius: 20px; overflow: hidden; box-shadow: 0 10px 30px rgba(0,0,0,0.08); border: 2px solid #F97316; }
        .header { background: linear-gradient(135deg, #FF6B00 0%, #EA580C 100%); padding: 30px 20px; text-align: center; color: white; }
        .content { padding: 30px 24px; text-align: center; color: #1E293B; }
        .otp-box { background: #FFF7ED; border: 2px dashed #F97316; border-radius: 14px; padding: 18px 24px; font-size: 36px; font-weight: 900; letter-spacing: 8px; color: #EA580C; margin: 24px 0; display: inline-block; }
        .footer { font-size: 12px; color: #94A3B8; text-align: center; padding: 0 20px 24px; }
      </style>
    </head>
    <body>
      <div class="card">
        <div class="header">
          <h1 style="margin: 0; font-size: 26px; font-weight: 900; letter-spacing: -0.5px;">IND food</h1>
          <p style="margin: 6px 0 0; font-size: 13px; font-weight: 700; opacity: 0.95;">Official Verification Service</p>
        </div>
        <div class="content">
          <h2 style="margin: 0 0 10px; font-size: 20px; font-weight: 800; color: #0F172A;">Your Verification Code</h2>
          <p style="margin: 0; font-size: 14px; color: #64748B;">Enter this 6-digit code in the IND food application to verify your account:</p>
          <div class="otp-box">${otp}</div>
          <p style="margin: 0; font-size: 13px; font-weight: 700; color: #DC2626;">Valid for 10 minutes only. Do not share this OTP with anyone.</p>
        </div>
        <div class="footer">
          <p style="margin: 0;">Sent by IND food • Bringing delicious meals right to your doorstep</p>
        </div>
      </div>
    </body>
    </html>
    `;

    // Asynchronously dispatch real email (does not block client)
    sendIndFoodEmail({
      to: cleanEmail,
      subject: `[IND food] ${otp} is your verification code`,
      text: `Your IND food verification code is: ${otp}. Valid for 10 minutes.`,
      html: htmlContent
    }).catch(err => console.error('SMTP async error:', err));

    return res.json({
      success: true,
      message: `IND food ki taraf se verification code ${cleanEmail} par bhej diya gaya hai!`,
      brand: 'IND food'
    });
  } catch (err) {
    console.error('Send OTP error:', err);
    return res.status(500).json({ success: false, message: err.message || 'OTP send karne me dikkat aayi' });
  }
}

/**
 * Verify OTP
 */
function verifyOtp(req, res) {
  try {
    const { email, otp } = req.body;
    if (!email || !otp) {
      return res.status(400).json({ success: false, message: 'Email aur OTP dono zaroori hain!' });
    }

    const cleanEmail = email.toLowerCase().trim();
    const cleanOtp = otp.toString().trim();
    const stored = otpStore.get(cleanEmail);

    if (!stored) {
      return res.status(400).json({ success: false, message: 'OTP expired ho gaya hai ya bhejha nahi gaya. Dobara OTP mangwayein!' });
    }

    if (Date.now() > stored.expiresAt) {
      otpStore.delete(cleanEmail);
      return res.status(400).json({ success: false, message: 'OTP expire ho chuka hai. Kripya naya OTP generate karein.' });
    }

    if (stored.otp !== cleanOtp) {
      stored.attempts = (stored.attempts || 0) + 1;
      if (stored.attempts >= MAX_OTP_ATTEMPTS) {
        otpStore.delete(cleanEmail);
        return res.status(400).json({ success: false, message: 'Zyada galat koshishon ke karan OTP cancel kar diya gaya hai. Naya OTP mangwayein.' });
      }
      return res.status(400).json({ success: false, message: 'Galat OTP enter kiya hai! Kripya sahi OTP dalein.' });
    }

    // OTP verified (single-use)
    otpStore.delete(cleanEmail);
    return res.json({
      success: true,
      message: 'Email safaltapoorvak verify ho gaya!'
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}

/**
 * Real Register with Name, Mobile, Email, Password + Server-Side Verification
 */
async function registerUser(req, res) {
  try {
    const {
      name,
      phone,
      email,
      password,
      role = 'customer',
      otp = '',
      firebaseIdToken = '',
      googleIdToken = '',
      idToken = ''
    } = req.body;

    const requestedRole = String(role || 'customer').trim().toLowerCase();
    if (requestedRole === 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Security Violation: Admin accounts cannot be registered or accessed via public registration.'
      });
    }
    if (!PUBLIC_AUTH_ROLES.has(requestedRole)) {
      return res.status(400).json({ success: false, message: 'Invalid role specified.' });
    }

    if (!name || !name.trim()) {
      return res.status(400).json({ success: false, message: 'Aapka Naam bharna zaroori hai!' });
    }
    const cleanPhone = normalizePhone10(phone);
    if (!cleanPhone || cleanPhone.length < 10) {
      return res.status(400).json({ success: false, message: 'Valid 10-digit mobile number zaroori hai!' });
    }
    if (!email || !String(email).includes('@')) {
      return res.status(400).json({ success: false, message: 'Valid Google / Email ID zaroori hai!' });
    }
    if (!password || typeof password !== 'string' || password.trim().length < 4) {
      return res.status(400).json({ success: false, message: 'Kam se kam 4 characters ka Password zaroori hai!' });
    }

    const cleanEmail = String(email).toLowerCase().trim();
    const cleanName = name.trim();

    // Enforce genuine server-side verification (OTP or Firebase/Google ID token)
    const proof = await verifyAuthProof({
      phone: cleanPhone,
      email: cleanEmail,
      otp,
      firebaseIdToken: firebaseIdToken || '',
      googleIdToken: googleIdToken || idToken || ''
    });
    if (!proof.valid) {
      return res.status(401).json({
        success: false,
        message: proof.reason || 'Verification required: Valid OTP or verified Firebase ID token required.'
      });
    }

    const db = readDb();
    db.users = db.users || [];
    db.riders = db.riders || [];
    db.restaurants = db.restaurants || [];

    // Prevent existing account overwrite / admin takeover / cross-role hijack
    const existingUser = db.users.find(u =>
      (u.email && u.email.toLowerCase().trim() === cleanEmail) ||
      (cleanPhone && normalizePhone10(u.phone) === cleanPhone)
    );
    if (existingUser) {
      if (existingUser.role === 'admin' || isServerAuthorizedAdmin(existingUser.phone, existingUser.email)) {
        return res.status(403).json({
          success: false,
          message: 'Security Violation: Admin accounts cannot be overwritten or accessed via public registration.'
        });
      }
      return res.status(409).json({
        success: false,
        message: 'Yeh Email ya Mobile Number pehle se registered hai! Kripya Login karein.'
      });
    }

    if (isServerAuthorizedAdmin(cleanPhone, cleanEmail)) {
      return res.status(403).json({
        success: false,
        message: 'Security Violation: Reserved admin identity cannot be registered through public signup.'
      });
    }

    const existingRiderByPhone = db.riders.find(r =>
      (cleanPhone && normalizePhone10(r.phone) === cleanPhone) ||
      (r.email && r.email.toLowerCase().trim() === cleanEmail)
    );
    const existingRestByPhone = db.restaurants.find(r =>
      (cleanPhone && normalizePhone10(r.phone) === cleanPhone) ||
      (r.ownerEmail && r.ownerEmail.toLowerCase().trim() === cleanEmail)
    );

    if (requestedRole === 'rider' && existingRestByPhone) {
      return res.status(403).json({
        success: false,
        message: 'Security Violation: Account is registered as a restaurant, not as a rider.'
      });
    }
    if (requestedRole === 'rider' && existingRiderByPhone) {
      const provedPhone = proof.method === 'otp_phone' || proof.method === 'firebase_phone';
      const matchesRiderEmail = Boolean(existingRiderByPhone.email && existingRiderByPhone.email.toLowerCase().trim() === cleanEmail);
      if (!provedPhone && !matchesRiderEmail) {
        return res.status(403).json({
          success: false,
          message: 'Security Violation: Phone number belongs to an existing rider account and requires phone verification.'
        });
      }
    }
    if (requestedRole === 'restaurant' && existingRiderByPhone) {
      return res.status(403).json({
        success: false,
        message: 'Security Violation: Account is registered as a rider, not as a restaurant.'
      });
    }

    const salt = bcrypt.genSaltSync(10);
    const hashedPassword = bcrypt.hashSync(password, salt);

    const user = {
      id: `usr_${uuidv4().substring(0, 8)}`,
      name: cleanName,
      phone: cleanPhone,
      email: cleanEmail,
      password: hashedPassword,
      role: requestedRole,
      createdAt: new Date().toISOString()
    };
    db.users.push(user);

    // Role-specific setup
    let rider = null;
    let restaurant = null;

    if (requestedRole === 'rider') {
      rider = existingRiderByPhone;
      if (!rider) {
        let permId = generatePermanentRiderId(cleanName);
        while (db.riders.some(r => r.permanentRiderId === permId)) {
          permId = generatePermanentRiderId(cleanName);
        }
        rider = {
          userId: user.id,
          phone: cleanPhone,
          email: cleanEmail,
          name: cleanName,
          permanentRiderId: permId,
          kycStatus: 'NOT_SUBMITTED',
          isOnline: false,
          walletBalance: 0,
          completedTrips: 0,
          bikeNumber: 'BIKE-REG',
          createdAt: new Date().toISOString()
        };
        db.riders.push(rider);
      } else {
        rider.userId = user.id;
        rider.phone = cleanPhone;
        rider.email = cleanEmail;
        rider.name = cleanName;
        if (!rider.kycStatus) rider.kycStatus = 'NOT_SUBMITTED';
        if (!rider.permanentRiderId) rider.permanentRiderId = generatePermanentRiderId(cleanName);
      }
      user.permanentRiderId = rider.permanentRiderId;
    } else if (requestedRole === 'restaurant') {
      restaurant = existingRestByPhone;
      if (!restaurant) {
        restaurant = {
          id: `rest_${Date.now().toString(36)}`,
          name: req.body.restaurantName || cleanName,
          phone: cleanPhone,
          ownerEmail: cleanEmail,
          address: req.body.restaurantAddress || 'Main Market, City Center',
          cuisine: 'North Indian, Snacks, Thali',
          latitude: (req.body.latitude && !isNaN(parseFloat(req.body.latitude))) ? parseFloat(req.body.latitude) : 23.9857,
          longitude: (req.body.longitude && !isNaN(parseFloat(req.body.longitude))) ? parseFloat(req.body.longitude) : 75.1918,
          commissionPercent: (db.settings && db.settings.defaultRestaurantCommission !== undefined) ? db.settings.defaultRestaurantCommission : 15,
          verificationStatus: 'PENDING_APPROVAL',
          isApproved: false,
          isActive: true,
          isOpen: false,
          menu: [],
          createdAt: new Date().toISOString()
        };
        db.restaurants.push(restaurant);
      }
      user.restaurantId = restaurant.id;
      restaurant.userId = user.id;
      restaurant.ownerId = user.id;
    }

    if (requestedRole === 'customer') {
      if (req.body.address) user.address = req.body.address;
      if (req.body.latitude) user.latitude = req.body.latitude;
      if (req.body.longitude) user.longitude = req.body.longitude;
    }

    writeDb(db);

    return res.json({
      success: true,
      message: requestedRole === 'rider'
        ? `Swagat hai ${user.name}! Unique Partner ID: ${rider?.permanentRiderId}`
        : `Swagat hai ${user.name}! Registration safal raha.`,
      user: sanitizeUserResponse(user),
      rider,
      permanentRiderId: rider ? rider.permanentRiderId : null,
      restaurant,
      token: generateUserJwt(user)
    });
  } catch (err) {
    console.error('Register error:', err);
    return res.status(500).json({ success: false, message: err.message || 'Registration failed' });
  }
}

/**
 * Real Login with Email & Password
 */
function loginEmail(req, res) {
  try {
    const { email, password, role = 'customer' } = req.body;
    const requestedRole = String(role || 'customer').trim().toLowerCase();

    if (requestedRole === 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Security Violation: Admin accounts must authenticate via dedicated /api/admin/login endpoint.'
      });
    }
    if (!PUBLIC_AUTH_ROLES.has(requestedRole)) {
      return res.status(400).json({ success: false, message: 'Invalid role specified.' });
    }

    if (!email || !String(email).trim()) {
      return res.status(400).json({ success: false, message: 'Google / Email ID bharna zaroori hai!' });
    }
    if (!password || typeof password !== 'string') {
      return res.status(400).json({ success: false, message: 'Password bharna zaroori hai!' });
    }

    const cleanIdentifier = String(email).toLowerCase().trim();
    const cleanPhoneLookup = normalizePhone10(email);
    const db = readDb();
    db.users = db.users || [];
    db.riders = db.riders || [];
    db.restaurants = db.restaurants || [];

    // Strictly look up existing registered user in db.users (never synthesize unverified accounts)
    const user = db.users.find(u =>
      (u.email && u.email.toLowerCase().trim() === cleanIdentifier) ||
      (cleanPhoneLookup && normalizePhone10(u.phone) === cleanPhoneLookup)
    );

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'Yeh Email ID registered nahi hai! Kripya pehle Register karein.'
      });
    }

    // Isolate Admin accounts from public login endpoint
    if (user.role === 'admin' || isServerAuthorizedAdmin(user.phone, user.email)) {
      return res.status(403).json({
        success: false,
        message: 'Security Violation: Admin accounts must authenticate via /api/admin/login.'
      });
    }

    // Reject passwordless / Google-only accounts from password login
    if (!user.password || typeof user.password !== 'string' || !user.password.trim()) {
      return res.status(401).json({
        success: false,
        message: 'Is account par Password set nahi hai! Kripya verified Google/OTP se login karein ya Forgot Password use karein.'
      });
    }

    // Strict bcrypt password verification (zero plaintext bypass)
    let isMatch = false;
    try {
      isMatch = bcrypt.compareSync(password, user.password);
    } catch (_) {
      isMatch = false;
    }
    if (!isMatch) {
      return res.status(401).json({ success: false, message: 'Galat Password! Kripya sahi password dalein ya Forgot Password par click karein.' });
    }

    // Enforce strict role isolation (prevent cross-role takeover)
    const effectiveRole = user.role || 'customer';
    if (requestedRole && effectiveRole !== requestedRole) {
      return res.status(403).json({
        success: false,
        message: `Security Violation: Account is registered as ${effectiveRole}, not ${requestedRole}.`
      });
    }

    let rider = null;
    let restaurant = null;

    if (effectiveRole === 'rider') {
      const crossRest = db.restaurants.find(r =>
        (user.phone && normalizePhone10(user.phone).length === 10 && normalizePhone10(r.phone) === normalizePhone10(user.phone)) ||
        (user.email && r.ownerEmail && r.ownerEmail.toLowerCase().trim() === user.email.toLowerCase().trim())
      );
      if (crossRest) {
        return res.status(403).json({
          success: false,
          message: 'Security Violation: Account is registered as a restaurant, not as a rider.'
        });
      }
      rider = db.riders.find(r => r.userId === user.id || (user.phone && normalizePhone10(r.phone) === normalizePhone10(user.phone)) || (user.email && r.email && r.email.toLowerCase().trim() === user.email.toLowerCase().trim()));
      if (!rider) {
        let permId = generatePermanentRiderId(user.name);
        rider = {
          userId: user.id,
          phone: user.phone,
          email: user.email,
          name: user.name,
          permanentRiderId: permId,
          kycStatus: 'NOT_SUBMITTED',
          isOnline: false,
          walletBalance: 0,
          completedTrips: 0,
          bikeNumber: 'BIKE-REG',
          createdAt: new Date().toISOString()
        };
        db.riders.push(rider);
        writeDb(db);
      } else if (!rider.permanentRiderId) {
        rider.permanentRiderId = generatePermanentRiderId(rider.name || user.name);
        writeDb(db);
      }
      if (rider.isBlocked) {
        return res.status(403).json({ success: false, message: 'Aapka Delivery Partner account suspend hai. Support se baat karein.' });
      }
    } else if (effectiveRole === 'restaurant') {
      const crossRider = db.riders.find(r =>
        (user.phone && normalizePhone10(user.phone).length === 10 && normalizePhone10(r.phone) === normalizePhone10(user.phone)) ||
        (user.email && r.email && r.email.toLowerCase().trim() === user.email.toLowerCase().trim())
      );
      if (crossRider) {
        return res.status(403).json({
          success: false,
          message: 'Security Violation: Account is registered as a rider, not as a restaurant.'
        });
      }
      restaurant = db.restaurants.find(r =>
        (user.restaurantId && r.id === user.restaurantId) ||
        (user.phone && normalizePhone10(r.phone) === normalizePhone10(user.phone)) ||
        (user.email && r.ownerEmail && r.ownerEmail.toLowerCase().trim() === user.email.toLowerCase().trim())
      );
      if (!restaurant) {
        restaurant = {
          id: `rest_${Date.now().toString(36)}`,
          name: user.name,
          phone: user.phone,
          ownerEmail: user.email,
          address: 'Main Market, City Center',
          cuisine: 'North Indian, Snacks, Thali',
          latitude: null,
          longitude: null,
          commissionPercent: (db.settings && db.settings.defaultRestaurantCommission !== undefined) ? db.settings.defaultRestaurantCommission : 15,
          verificationStatus: 'PENDING_APPROVAL',
          isApproved: false,
          isActive: true,
          isOpen: false,
          menu: [],
          createdAt: new Date().toISOString()
        };
        db.restaurants.push(restaurant);
        user.restaurantId = restaurant.id;
        restaurant.userId = user.id;
        restaurant.ownerId = user.id;
        writeDb(db);
      }
    }

    return res.json({
      success: true,
      message: `Swagat hai ${user.name}! Login safal raha.`,
      user: sanitizeUserResponse(user),
      rider,
      restaurant,
      permanentRiderId: rider ? rider.permanentRiderId : null,
      token: generateUserJwt(user)
    });
  } catch (err) {
    console.error('Login error:', err);
    return res.status(500).json({ success: false, message: err.message || 'Login failed' });
  }
}

/**
 * Cryptographically Verified "Continue with Google" Auth
 * Requires valid signed Google / Firebase Google ID token (never trusts req.body.email alone).
 */
async function googleLogin(req, res) {
  try {
    const {
      idToken = '',
      googleIdToken = '',
      firebaseIdToken = '',
      credential = '',
      email = '',
      name = '',
      role = 'customer',
      phone = '',
      restaurantName = '',
      restaurantAddress = '',
      latitude = null,
      longitude = null
    } = req.body;

    const requestedRole = String(role || 'customer').trim().toLowerCase();
    if (requestedRole === 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Security Violation: Admin accounts must authenticate via dedicated /api/admin/login endpoint.'
      });
    }
    if (!PUBLIC_AUTH_ROLES.has(requestedRole)) {
      return res.status(400).json({ success: false, message: 'Invalid role specified.' });
    }

    const rawToken = idToken || googleIdToken || firebaseIdToken || credential || '';
    const tokenRes = await verifyGoogleIdToken(rawToken);
    if (!tokenRes.valid || !tokenRes.email) {
      return res.status(401).json({
        success: false,
        message: tokenRes.reason || 'Google authentication failed: Valid verified Google ID token is required.'
      });
    }

    const cleanEmail = tokenRes.email;
    if (email && String(email).toLowerCase().trim() !== cleanEmail) {
      return res.status(401).json({
        success: false,
        message: 'Google token email does not match provided email.'
      });
    }

    if (isServerAuthorizedAdmin(null, cleanEmail)) {
      return res.status(403).json({
        success: false,
        message: 'Security Violation: Admin accounts must authenticate via /api/admin/login.'
      });
    }

    const cleanName = (tokenRes.name || name || cleanEmail.split('@')[0]).trim();
    const cleanPhone = normalizePhone10(phone);

    const db = readDb();
    db.users = db.users || [];
    db.riders = db.riders || [];
    db.restaurants = db.restaurants || [];

    let user = db.users.find(u => u.email && u.email.toLowerCase().trim() === cleanEmail);

    if (user && user.role === 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Security Violation: Admin accounts must authenticate via /api/admin/login.'
      });
    }

    if (user && user.role && user.role !== requestedRole) {
      return res.status(403).json({
        success: false,
        message: `Security Violation: Account is registered as ${user.role}, not ${requestedRole}.`
      });
    }

    if (requestedRole === 'rider') {
      const crossRest = db.restaurants.find(r =>
        (r.ownerEmail && r.ownerEmail.toLowerCase().trim() === cleanEmail) ||
        (cleanPhone && normalizePhone10(r.phone) === cleanPhone) ||
        (user && user.phone && normalizePhone10(user.phone).length === 10 && normalizePhone10(r.phone) === normalizePhone10(user.phone))
      );
      if (crossRest) {
        return res.status(403).json({
          success: false,
          message: 'Security Violation: Account is registered as a restaurant, not as a rider.'
        });
      }
    } else if (requestedRole === 'restaurant') {
      const crossRider = db.riders.find(r =>
        (r.email && r.email.toLowerCase().trim() === cleanEmail) ||
        (cleanPhone && normalizePhone10(r.phone) === cleanPhone) ||
        (user && user.phone && normalizePhone10(user.phone).length === 10 && normalizePhone10(r.phone) === normalizePhone10(user.phone))
      );
      if (crossRider) {
        return res.status(403).json({
          success: false,
          message: 'Security Violation: Account is registered as a rider, not as a restaurant.'
        });
      }
    }

    if (!user) {
      // Also prevent phone collision takeover if phone supplied
      if (cleanPhone) {
        const phoneCollision = db.users.find(u => normalizePhone10(u.phone) === cleanPhone);
        if (phoneCollision) {
          return res.status(409).json({
            success: false,
            message: 'Yeh mobile number pehle se kisi aur account se juda hai!'
          });
        }
      }

      user = {
        id: `usr_g_${uuidv4().substring(0, 8)}`,
        name: cleanName,
        phone: cleanPhone || '',
        email: cleanEmail,
        googleAuth: true,
        role: requestedRole,
        createdAt: new Date().toISOString()
      };
      db.users.push(user);
    } else {
      user.name = cleanName;
      if (cleanPhone && !user.phone) user.phone = cleanPhone;
      user.googleAuth = true;
    }

    let rider = null;
    let restaurant = null;

    if (requestedRole === 'rider') {
      rider = db.riders.find(r => r.userId === user.id || (r.email && r.email.toLowerCase().trim() === cleanEmail) || (user.phone && normalizePhone10(r.phone) === normalizePhone10(user.phone)));
      if (!rider) {
        let permId = generatePermanentRiderId(cleanName);
        rider = {
          userId: user.id,
          phone: user.phone,
          email: cleanEmail,
          name: cleanName,
          permanentRiderId: permId,
          kycStatus: 'NOT_SUBMITTED',
          isOnline: false,
          walletBalance: 0,
          completedTrips: 0,
          bikeNumber: 'BIKE-REG',
          createdAt: new Date().toISOString()
        };
        db.riders.push(rider);
      }
      if (rider.isBlocked) {
        return res.status(403).json({ success: false, message: 'Aapka Delivery Partner account suspend hai. Support se baat karein.' });
      }
      user.permanentRiderId = rider.permanentRiderId;
    } else if (requestedRole === 'restaurant') {
      restaurant = db.restaurants.find(r =>
        (user.restaurantId && r.id === user.restaurantId) ||
        (r.ownerEmail && r.ownerEmail.toLowerCase().trim() === cleanEmail) ||
        (user.phone && normalizePhone10(r.phone) === normalizePhone10(user.phone))
      );
      if (!restaurant) {
        restaurant = {
          id: `rest_${Date.now().toString(36)}`,
          name: restaurantName || (cleanName + ' Kitchen'),
          phone: cleanPhone || user.phone || '',
          ownerEmail: cleanEmail,
          address: restaurantAddress || 'Main Market, City Center',
          cuisine: 'North Indian, Snacks, Thali',
          latitude: latitude || null,
          longitude: longitude || null,
          commissionPercent: (db.settings && db.settings.defaultRestaurantCommission !== undefined) ? db.settings.defaultRestaurantCommission : 15,
          verificationStatus: 'PENDING_APPROVAL',
          isApproved: false,
          isActive: true,
          isOpen: false,
          menu: [],
          createdAt: new Date().toISOString()
        };
        db.restaurants.push(restaurant);
      } else {
        if (restaurantName) restaurant.name = restaurantName;
        if (restaurantAddress) restaurant.address = restaurantAddress;
        if (cleanPhone && !restaurant.phone) restaurant.phone = cleanPhone;
        if (latitude) restaurant.latitude = latitude;
        if (longitude) restaurant.longitude = longitude;
      }
      user.restaurantId = restaurant.id;
      restaurant.userId = user.id;
      restaurant.ownerId = user.id;
    }

    writeDb(db);

    return res.json({
      success: true,
      message: `Google Account se Safal Login! Swagat hai ${cleanName}!`,
      user: sanitizeUserResponse(user),
      rider,
      restaurant,
      permanentRiderId: rider ? rider.permanentRiderId : null,
      token: generateUserJwt(user)
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message || 'Google login failed' });
  }
}

/**
 * Forgot Password - Send OTP
 */
function forgotPassword(req, res) {
  try {
    const { email } = req.body;
    if (!email || !email.includes('@')) {
      return res.status(400).json({ success: false, message: 'Apna registered Google / Email ID dalein!' });
    }

    const cleanEmail = email.toLowerCase().trim();
    const db = readDb();
    const user = (db.users || []).find(u => u.email && u.email.toLowerCase().trim() === cleanEmail);

    if (!user) {
      return res.status(404).json({ success: false, message: 'Yeh email ID IND food me registered nahi hai!' });
    }

    if (user.role === 'admin' || isServerAuthorizedAdmin(user.phone, user.email)) {
      return res.status(403).json({
        success: false,
        message: 'Security Violation: Admin accounts cannot reset credentials via public endpoint.'
      });
    }

    const otp = Math.floor(100000 + Math.random() * 900000).toString();
    setServerOtp(cleanEmail, otp, 10 * 60 * 1000, 'reset_password');

    console.log(`\n======================================================`);
    console.log(`📩 [IND food Password Reset Service]`);
    console.log(`To: ${cleanEmail}`);
    console.log(`Subject: IND food Password Reset Code`);
    console.log(`Reset Code: [ REDACTED ]`);
    console.log(`======================================================\n`);

    const resetHtml = `
    <!DOCTYPE html>
    <html>
    <head><meta charset="utf-8"></head>
    <body style="font-family:sans-serif; margin:0; padding:20px; background:#F8FAFC;">
      <div style="max-width:480px; margin:0 auto; background:white; border-radius:20px; overflow:hidden; border:2px solid #EA580C; box-shadow:0 10px 30px rgba(0,0,0,0.08);">
        <div style="background:linear-gradient(135deg, #FF6B00 0%, #EA580C 100%); padding:25px; text-align:center; color:white;">
          <h1 style="margin:0; font-size:24px; font-weight:900;">IND food</h1>
          <p style="margin:4px 0 0; font-size:12px; font-weight:700;">Password Reset Request</p>
        </div>
        <div style="padding:25px; text-align:center;">
          <h2 style="margin:0 0 10px; font-size:18px;">Password Reset Code</h2>
          <p style="margin:0; font-size:13px; color:#64748B;">Use this OTP code to set a new password on IND food:</p>
          <div style="background:#FFF7ED; border:2px dashed #EA580C; border-radius:12px; padding:16px; font-size:32px; font-weight:900; letter-spacing:6px; color:#EA580C; margin:20px 0; display:inline-block;">${otp}</div>
          <p style="margin:0; font-size:12px; color:#DC2626; font-weight:700;">Valid for 10 minutes. If you did not request this, please ignore.</p>
        </div>
      </div>
    </body>
    </html>
    `;

    sendIndFoodEmail({
      to: cleanEmail,
      subject: `[IND food] ${otp} is your password reset code`,
      text: `Your IND food password reset code is: ${otp}`,
      html: resetHtml
    }).catch(err => console.error('Reset SMTP async error:', err));

    return res.json({
      success: true,
      message: `Password reset OTP ${cleanEmail} par bhej diya gaya hai!`,
      brand: 'IND food'
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}

/**
 * Reset Password with OTP
 */
function resetPassword(req, res) {
  try {
    const { email, otp, newPassword } = req.body;
    if (!email || !otp || !newPassword) {
      return res.status(400).json({ success: false, message: 'Email, OTP aur Naya Password sabhi zaroori hain!' });
    }
    if (typeof newPassword !== 'string' || newPassword.trim().length < 4) {
      return res.status(400).json({ success: false, message: 'Kam se kam 4 characters ka Naya Password zaroori hai!' });
    }

    const cleanEmail = email.toLowerCase().trim();
    const db = readDb();
    const user = (db.users || []).find(u => u.email && u.email.toLowerCase().trim() === cleanEmail);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    if (user.role === 'admin' || isServerAuthorizedAdmin(user.phone, user.email)) {
      return res.status(403).json({
        success: false,
        message: 'Security Violation: Admin accounts cannot reset credentials via public endpoint.'
      });
    }

    if (!verifyServerOtp(cleanEmail, otp)) {
      return res.status(400).json({ success: false, message: 'Invalid ya Expired OTP! Dobara koshish karein.' });
    }

    const salt = bcrypt.genSaltSync(10);
    user.password = bcrypt.hashSync(newPassword, salt);
    user.updatedAt = new Date().toISOString();
    writeDb(db);

    if (user.id) {
      sessionManager.revokeAllUserSessions(user.id, req.io);
    }

    return res.json({
      success: true,
      message: 'Password safalta se badal gaya! Ab naye password se Login karein.'
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}

// Verified phone OTP / Firebase Phone login or registration (strictly isolated from Admin)
async function loginOrRegister(req, res) {
  try {
    const {
      phone,
      name,
      role = 'customer',
      otp = '',
      firebaseIdToken = '',
      googleIdToken = '',
      idToken = ''
    } = req.body;

    const requestedRole = String(role || 'customer').trim().toLowerCase();
    if (requestedRole === 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Security Violation: Admin accounts must authenticate via dedicated /api/admin/login endpoint.'
      });
    }
    if (!PUBLIC_AUTH_ROLES.has(requestedRole)) {
      return res.status(400).json({ success: false, message: 'Invalid role specified.' });
    }

    const cleanPhone = normalizePhone10(phone);
    if (!cleanPhone || cleanPhone.length < 10) {
      return res.status(400).json({ success: false, message: 'Valid 10-digit phone number is required' });
    }

    // Require genuine server-side verification proof (never trust raw phone or firebaseUid)
    const proof = await verifyAuthProof({
      phone: cleanPhone,
      otp,
      firebaseIdToken: firebaseIdToken || idToken || '',
      googleIdToken
    });
    if (!proof.valid) {
      return res.status(401).json({
        success: false,
        message: proof.reason || 'Authentication required: Valid Firebase Phone ID token or server-verified OTP is required.'
      });
    }

    const db = readDb();
    db.users = db.users || [];
    db.riders = db.riders || [];
    db.restaurants = db.restaurants || [];
    db.orders = db.orders || [];

    let user = db.users.find(u => normalizePhone10(u.phone) === cleanPhone);

    // Isolate Admin accounts from public login
    if ((user && user.role === 'admin') || isServerAuthorizedAdmin(cleanPhone, user ? user.email : null)) {
      return res.status(403).json({
        success: false,
        message: 'Security Violation: Admin accounts must authenticate via /api/admin/login.'
      });
    }

    // Prevent cross-role takeover
    if (user && user.role && user.role !== requestedRole) {
      return res.status(403).json({
        success: false,
        message: `Security Violation: Account is registered as ${user.role}, not ${requestedRole}.`
      });
    }

    const existingRider = db.riders.find(r => normalizePhone10(r.phone) === cleanPhone);
    const existingRest = db.restaurants.find(r => normalizePhone10(r.phone) === cleanPhone);
    const existingCustomerOrder = db.orders.find(o => normalizePhone10(o.customerPhone) === cleanPhone);

    if (requestedRole === 'rider' && ((!user && !existingRider && existingCustomerOrder) || existingRest)) {
      return res.status(403).json({
        success: false,
        message: 'Security Violation: Phone number belongs to another role and cannot log in as rider.'
      });
    }
    if (requestedRole === 'restaurant' && existingRider && (!user || user.role !== 'restaurant')) {
      return res.status(403).json({
        success: false,
        message: 'Security Violation: Phone number belongs to a rider account.'
      });
    }

    if (!user) {
      user = {
        id: `usr_${uuidv4().substring(0, 8)}`,
        name: name || (requestedRole === 'rider' ? 'New Rider' : (requestedRole === 'restaurant' ? 'Restaurant Partner' : 'Valued Customer')),
        phone: cleanPhone,
        email: `${cleanPhone}@indfood.app`,
        role: requestedRole,
        createdAt: new Date().toISOString()
      };
      db.users.push(user);
      writeDb(db);
    }

    let riderInfo = db.riders.find(r => r.userId === user.id || normalizePhone10(r.phone) === cleanPhone);
    if (requestedRole === 'rider') {
      if (!riderInfo) {
        riderInfo = {
          userId: user.id,
          phone: cleanPhone,
          email: user.email,
          name: user.name,
          permanentRiderId: generatePermanentRiderId(user.name),
          kycStatus: 'NOT_SUBMITTED',
          isOnline: false,
          walletBalance: 0,
          completedTrips: 0,
          bikeNumber: 'BIKE-REG',
          createdAt: new Date().toISOString()
        };
        db.riders.push(riderInfo);
        if (!user.permanentRiderId) {
          user.permanentRiderId = riderInfo.permanentRiderId;
        }
        writeDb(db);
      } else {
        if (riderInfo.isBlocked) {
          return res.status(403).json({
            success: false,
            message: 'Aapka account block kar diya gaya hai. Kripya INDFood Support/Admin se sampark karein.'
          });
        }
        let updated = false;
        if (!riderInfo.kycStatus) {
          riderInfo.kycStatus = 'NOT_SUBMITTED';
          updated = true;
        }
        if (!user.permanentRiderId && riderInfo.permanentRiderId) {
          user.permanentRiderId = riderInfo.permanentRiderId;
          updated = true;
        }
        if (updated) {
          writeDb(db);
        }
      }
    }

    let restaurant = null;
    if (requestedRole === 'restaurant') {
      restaurant = db.restaurants.find(r =>
        (user.restaurantId && r.id === user.restaurantId) ||
        normalizePhone10(r.phone) === cleanPhone ||
        (r.ownerEmail && r.ownerEmail === user.email)
      );
      if (!restaurant) {
        restaurant = {
          id: `rest_${Date.now().toString(36)}`,
          name: req.body.restaurantName || name || `${user.name || 'My'} Restaurant`,
          phone: cleanPhone,
          ownerEmail: user.email,
          address: req.body.restaurantAddress || 'Main Market, City Center',
          cuisine: 'North Indian, Fast Food',
          latitude: req.body.latitude || null,
          longitude: req.body.longitude || null,
          commissionPercent: (db.settings && db.settings.defaultRestaurantCommission !== undefined) ? db.settings.defaultRestaurantCommission : 15,
          verificationStatus: 'PENDING_APPROVAL',
          isApproved: false,
          isActive: true,
          isOpen: false,
          menu: [],
          createdAt: new Date().toISOString()
        };
        db.restaurants.push(restaurant);
      }
      user.restaurantId = restaurant.id;
      restaurant.userId = user.id;
      restaurant.ownerId = user.id;
      writeDb(db);
    }

    const safeUser = sanitizeUserResponse(user);
    return res.json({
      success: true,
      message: 'Login successful',
      user: safeUser,
      riderInfo,
      rider: riderInfo,
      permanentRiderId: riderInfo ? riderInfo.permanentRiderId : null,
      restaurant,
      token: generateUserJwt(user)
    });
  } catch (err) {
    console.error('loginOrRegister error:', err);
    return res.status(500).json({ success: false, message: err.message || 'Login failed' });
  }
}

function getUserProfile(req, res) {
  const authHeader = (req.headers && (req.headers['authorization'] || req.headers['x-auth-token'] || req.headers['x-session-token'])) || '';
  const token = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : authHeader.trim();
  if (!token) {
    return res.status(401).json({ success: false, message: 'Authentication required to access profile.' });
  }

  let decoded = null;
  try {
    decoded = jwt.verify(token, getJwtSecret());
    if (!decoded || sessionManager.isTokenRevoked(token, decoded)) {
      return res.status(401).json({ success: false, message: 'Invalid or revoked authentication token.' });
    }
  } catch (_) {
    return res.status(401).json({ success: false, message: 'Invalid or expired authentication token.' });
  }

  const { userId } = req.params;
  const db = readDb();
  const user = (db.users || []).find(u => u.id === userId || u.phone === userId || u.email === userId);
  const riderInfo = (db.riders || []).find(r => r.userId === userId || r.phone === userId || r.email === userId);

  if (!user && !riderInfo) {
    return res.status(404).json({ success: false, message: 'User not found' });
  }

  const targetPhone = normalizePhone10((user && user.phone) || (riderInfo && riderInfo.phone));
  const decodedPhone = normalizePhone10(decoded.phone);
  const isSelf = Boolean(
    (decoded.id && ((user && decoded.id === user.id) || (riderInfo && decoded.id === riderInfo.userId))) ||
    (decodedPhone && targetPhone && decodedPhone === targetPhone) ||
    (decoded.email && user && user.email && decoded.email.toLowerCase() === user.email.toLowerCase())
  );

  if (decoded.role !== 'admin' && !isSelf) {
    return res.status(403).json({ success: false, message: 'Forbidden: Cannot access another user profile.' });
  }

  res.json({
    success: true,
    user: user ? sanitizeUserResponse(user) : { id: userId, name: riderInfo ? riderInfo.name : 'Rider', phone: riderInfo ? riderInfo.phone : '', role: 'rider' },
    riderInfo: riderInfo || null
  });
}

function logout(req, res) {
  const authHeader = req.headers['authorization'] || '';
  const token = authHeader.startsWith('Bearer ')
    ? authHeader.slice(7).trim()
    : (req.headers['x-auth-token'] || req.body?.token || '');

  if (!token) {
    return res.status(400).json({
      success: false,
      message: 'No authorization token provided for logout.'
    });
  }

  const result = sessionManager.revokeToken(token, req.io);
  return res.json({
    success: true,
    message: 'User logged out successfully. Session token revoked.',
    disconnectedSockets: result.disconnectedSockets || 0
  });
}

module.exports = {
  sendEmailOtp,
  verifyOtp,
  setServerOtp,
  verifyServerOtp,
  verifyAuthProof,
  isServerAuthorizedAdmin,
  normalizePhone10,
  sanitizeUserResponse,
  sendIndFoodEmail,
  otpStore,
  registerUser,
  loginEmail,
  googleLogin,
  forgotPassword,
  resetPassword,
  loginOrRegister,
  getUserProfile,
  generateUserJwt,
  logout
};
