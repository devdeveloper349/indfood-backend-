const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { readDb, writeDb, appendAdminAuditLog } = require('../models/db');
const { getJwtSecret } = require('../config/jwt');
const sessionManager = require('../services/sessionManager');
const {
  isServerAuthorizedAdmin,
  setServerOtp,
  verifyServerOtp,
  normalizePhone10,
  sanitizeUserResponse,
  sendIndFoodEmail,
  generateUserJwt
} = require('./authController');
const { verifyFirebaseIdToken, verifyGoogleIdToken } = require('../utils/authTokenVerifier');

function getDashboardStats(req, res) {
  const db = readDb();
  
  const totalOrders = db.orders.length;
  const completedOrders = db.orders.filter(o => o.orderStatus === 'DELIVERED').length;
  const activeOrders = db.orders.filter(o => !['DELIVERED', 'CANCELLED'].includes(o.orderStatus)).length;
  
  const totalRiders = db.riders.length;
  const approvedRiders = db.riders.filter(r => r.kycStatus === 'APPROVED').length;
  const pendingKycRiders = db.riders.filter(r => r.kycStatus === 'SUBMITTED' || r.kycStatus === 'PENDING').length;
  
  const wallet = db.wallets ? db.wallets.owner : {
    totalRevenue: 0,
    totalCommission: 0,
    totalPlatformFee: 0,
    totalDeliveryMargin: 0,
    netProfit: 0
  };

  return res.json({
    success: true,
    stats: {
      totalOrders,
      completedOrders,
      activeOrders,
      totalRiders,
      approvedRiders,
      pendingKycRiders,
      totalRestaurants: db.restaurants.length,
      wallet,
      settings: db.settings
    },
    settings: db.settings,
    recentOrders: db.orders.slice(-10).reverse(),
    pendingKycList: db.riders.filter(r => r.kycStatus === 'SUBMITTED' || r.kycStatus === 'PENDING')
  });
}

function sanitizePublicSettings(settings = {}) {
  const safe = {
    businessName: settings.businessName || 'INDFood',
    riderPerKmRate: settings.riderPerKmRate,
    riderIncentiveBonus: settings.riderIncentiveBonus,
    riderIncentiveActive: settings.riderIncentiveActive,
    riderMinBasePay: settings.riderMinBasePay,
    defaultPlatformFee: settings.defaultPlatformFee,
    customerBaseDeliveryFee: settings.customerBaseDeliveryFee,
    customerPerKmDeliveryFee: settings.customerPerKmDeliveryFee
  };
  if (settings.maxCustomerDeliveryFee !== undefined) safe.maxCustomerDeliveryFee = settings.maxCustomerDeliveryFee;
  if (settings.maxServiceableRadiusKm !== undefined) safe.maxServiceableRadiusKm = settings.maxServiceableRadiusKm;
  return safe;
}

function getSettings(req, res) {
  const db = readDb();
  const settings = db.settings || {};
  if (req && req.adminUser) {
    return res.json({
      success: true,
      settings
    });
  }
  return res.json({
    success: true,
    settings: sanitizePublicSettings(settings)
  });
}

function updateSettings(req, res) {
  const db = readDb();
  db.settings = db.settings || {};

  const {
    riderPerKmRate,
    riderIncentiveBonus,
    riderIncentiveActive,
    riderMinBasePay,
    businessName,
    businessUpiId,
    defaultRestaurantCommission,
    defaultPlatformFee,
    customerBaseDeliveryFee,
    customerPerKmDeliveryFee,
    maxCustomerDeliveryFee,
    maxServiceableRadiusKm
  } = req.body;

  if (riderPerKmRate !== undefined && !isNaN(parseFloat(riderPerKmRate))) {
    db.settings.riderPerKmRate = Math.max(0.1, parseFloat(riderPerKmRate));
  }
  if (riderIncentiveBonus !== undefined && !isNaN(parseFloat(riderIncentiveBonus))) {
    db.settings.riderIncentiveBonus = Math.max(0, parseFloat(riderIncentiveBonus));
  }
  if (riderIncentiveActive !== undefined) {
    db.settings.riderIncentiveActive = !!riderIncentiveActive;
  }
  if (riderMinBasePay !== undefined && !isNaN(parseFloat(riderMinBasePay))) {
    db.settings.riderMinBasePay = Math.max(0, parseFloat(riderMinBasePay));
  }
  if (businessName && typeof businessName === 'string') {
    db.settings.businessName = businessName.trim();
  }
  if (businessUpiId && typeof businessUpiId === 'string') {
    db.settings.businessUpiId = businessUpiId.trim();
  }
  if (defaultRestaurantCommission !== undefined && !isNaN(parseFloat(defaultRestaurantCommission))) {
    db.settings.defaultRestaurantCommission = Math.max(0, Math.min(100, parseFloat(defaultRestaurantCommission)));
  }
  if (defaultPlatformFee !== undefined && !isNaN(parseFloat(defaultPlatformFee))) {
    db.settings.defaultPlatformFee = Math.max(0, parseFloat(defaultPlatformFee));
  }
  if (customerBaseDeliveryFee !== undefined && !isNaN(parseFloat(customerBaseDeliveryFee))) {
    db.settings.customerBaseDeliveryFee = Math.max(0, parseFloat(customerBaseDeliveryFee));
  }
  if (customerPerKmDeliveryFee !== undefined && !isNaN(parseFloat(customerPerKmDeliveryFee))) {
    db.settings.customerPerKmDeliveryFee = Math.max(0, parseFloat(customerPerKmDeliveryFee));
  }
  if (maxCustomerDeliveryFee !== undefined && !isNaN(parseFloat(maxCustomerDeliveryFee))) {
    db.settings.maxCustomerDeliveryFee = Math.max(0, parseFloat(maxCustomerDeliveryFee));
  }
  if (maxServiceableRadiusKm !== undefined && !isNaN(parseFloat(maxServiceableRadiusKm))) {
    db.settings.maxServiceableRadiusKm = Math.max(0.1, parseFloat(maxServiceableRadiusKm));
  }

  writeDb(db);
  appendAdminAuditLog({
    adminId: (req.adminUser && req.adminUser.id) || 'admin',
    adminUsername: (req.adminUser && (req.adminUser.username || req.adminUser.email)) || 'admin',
    action: 'UPDATE_SETTINGS',
    targetType: 'settings',
    targetId: 'global',
    details: {
      businessName: db.settings.businessName,
      riderPerKmRate: db.settings.riderPerKmRate,
      defaultRestaurantCommission: db.settings.defaultRestaurantCommission
    },
    ip: req.ip || ''
  });

  if (req.io) {
    req.io.to('admin_room').emit('settings_updated', db.settings);
    req.io.to('riders_approved').emit('pricing_updated', {
      riderPerKmRate: db.settings.riderPerKmRate,
      riderIncentiveBonus: db.settings.riderIncentiveBonus,
      riderIncentiveActive: db.settings.riderIncentiveActive,
      riderMinBasePay: db.settings.riderMinBasePay
    });
    req.io.emit('pricing_updated', {
      customerBaseDeliveryFee: db.settings.customerBaseDeliveryFee,
      customerPerKmDeliveryFee: db.settings.customerPerKmDeliveryFee
    });
  }

  return res.json({
    success: true,
    message: 'INDFood admin settings saved successfully!',
    settings: db.settings
  });
}

function getAdminRestaurants(req, res) {
  const db = readDb();
  const defaultComm = (db.settings && db.settings.defaultRestaurantCommission) !== undefined
    ? db.settings.defaultRestaurantCommission
    : 15;

  const statusFilter = (req.query && req.query.status) ? req.query.status.toUpperCase() : null;

  const restaurants = (db.restaurants || []).map(r => {
    const isApproved = (r.verificationStatus === undefined || r.verificationStatus === 'APPROVED') && r.isApproved !== false;
    const vStatus = r.verificationStatus || (isApproved ? 'APPROVED' : 'PENDING_APPROVAL');

    return {
      id: r.id,
      name: r.name || 'Unnamed Restaurant',
      ownerName: r.ownerName || '',
      phone: r.phone || '',
      ownerEmail: r.ownerEmail || '',
      address: r.address || 'Address not set',
      city: r.city || '',
      pincode: r.pincode || '',
      cuisine: r.cuisine || '',
      latitude: r.latitude !== undefined ? r.latitude : 23.9857,
      longitude: r.longitude !== undefined ? r.longitude : 75.1918,
      fssaiNumber: r.fssaiNumber || '',
      fssaiDoc: r.fssaiDoc || '',
      hasFssaiDoc: Boolean(r.fssaiDoc),
      verificationStatus: vStatus,
      isApproved: isApproved,
      rejectionReason: r.rejectionReason || null,
      commissionPercent: (r.commissionPercent !== undefined && !isNaN(parseFloat(r.commissionPercent)))
        ? parseFloat(r.commissionPercent)
        : defaultComm,
      isActive: r.isActive !== false,
      isOpen: r.isOpen !== false,
      menuItemCount: (r.menu || []).length,
      submittedAt: r.submittedAt || r.createdAt || '',
      approvedAt: r.approvedAt || null,
      rejectedAt: r.rejectedAt || null,
      createdAt: r.createdAt || ''
    };
  }).filter(r => {
    if (!statusFilter || statusFilter === 'ALL') return true;
    if (statusFilter === 'PENDING') return r.verificationStatus === 'PENDING_APPROVAL';
    return r.verificationStatus === statusFilter;
  });

  return res.json({
    success: true,
    defaultCommission: defaultComm,
    total: restaurants.length,
    restaurants
  });
}

function approveRestaurant(req, res) {
  const { restaurantId } = req.body;
  if (!restaurantId) {
    return res.status(400).json({ success: false, message: 'Restaurant ID is required' });
  }

  const db = readDb();
  const rest = (db.restaurants || []).find(r => r.id === restaurantId);
  if (!rest) {
    return res.status(404).json({ success: false, message: 'Restaurant not found' });
  }

  rest.verificationStatus = 'APPROVED';
  rest.isApproved = true;
  rest.approvedAt = new Date().toISOString();
  rest.rejectionReason = null;
  rest.isActive = true;
  // Operating availability (isOpen) remains independent as required

  writeDb(db);
  appendAdminAuditLog({
    adminId: (req.adminUser && req.adminUser.id) || 'admin',
    adminUsername: (req.adminUser && (req.adminUser.username || req.adminUser.email)) || 'admin',
    action: 'APPROVE_RESTAURANT',
    targetType: 'restaurant',
    targetId: rest.id,
    details: { name: rest.name || '', phone: rest.phone || '', verificationStatus: rest.verificationStatus },
    ip: req.ip || ''
  });

  if (req.io) {
    const eventPayload = {
      restaurantId: rest.id,
      name: rest.name,
      verificationStatus: 'APPROVED',
      isApproved: true,
      restaurant: rest
    };
    req.io.to('admin_room').emit('restaurant_verification_changed', eventPayload);
    req.io.to(`restaurant_${rest.id}`).emit('restaurant_verification_changed', eventPayload);
  }

  return res.json({
    success: true,
    message: `Restaurant '${rest.name}' approved successfully!`,
    restaurant: rest
  });
}

function rejectRestaurant(req, res) {
  const { restaurantId, reason, rejectionReason } = req.body;
  if (!restaurantId) {
    return res.status(400).json({ success: false, message: 'Restaurant ID is required' });
  }

  const actualReason = (rejectionReason || reason || 'Application documents or details invalid').trim();
  const db = readDb();
  const rest = (db.restaurants || []).find(r => r.id === restaurantId);
  if (!rest) {
    return res.status(404).json({ success: false, message: 'Restaurant not found' });
  }

  rest.verificationStatus = 'REJECTED';
  rest.isApproved = false;
  rest.rejectionReason = actualReason;
  rest.rejectedAt = new Date().toISOString();
  rest.isOpen = false;

  writeDb(db);
  appendAdminAuditLog({
    adminId: (req.adminUser && req.adminUser.id) || 'admin',
    adminUsername: (req.adminUser && (req.adminUser.username || req.adminUser.email)) || 'admin',
    action: 'REJECT_RESTAURANT',
    targetType: 'restaurant',
    targetId: rest.id,
    details: { name: rest.name || '', reason: rest.rejectionReason || '' },
    ip: req.ip || ''
  });

  if (req.io) {
    const eventPayload = {
      restaurantId: rest.id,
      name: rest.name,
      verificationStatus: 'REJECTED',
      isApproved: false,
      rejectionReason: actualReason,
      restaurant: rest
    };
    req.io.to('admin_room').emit('restaurant_verification_changed', eventPayload);
    req.io.to(`restaurant_${rest.id}`).emit('restaurant_verification_changed', eventPayload);
  }

  return res.json({
    success: true,
    message: `Restaurant '${rest.name}' application rejected.`,
    restaurant: rest
  });
}

function updateRestaurantCommission(req, res) {
  const { restaurantId, commissionPercent } = req.body;
  if (commissionPercent === undefined || isNaN(parseFloat(commissionPercent))) {
    return res.status(400).json({ success: false, message: 'Valid commission percentage is required' });
  }

  const cleanPercent = Math.max(0, Math.min(100, parseFloat(commissionPercent)));
  const db = readDb();
  
  if (restaurantId) {
    const rest = db.restaurants.find(r => r.id === restaurantId);
    if (!rest) {
      return res.status(404).json({ success: false, message: 'Restaurant not found with ID: ' + restaurantId });
    }
    rest.commissionPercent = cleanPercent;
    writeDb(db);
    appendAdminAuditLog({
      adminId: (req.adminUser && req.adminUser.id) || 'admin',
      adminUsername: (req.adminUser && (req.adminUser.username || req.adminUser.email)) || 'admin',
      action: 'UPDATE_RESTAURANT_COMMISSION',
      targetType: 'restaurant',
      targetId: rest.id,
      details: { name: rest.name || '', commissionPercent: cleanPercent },
      ip: req.ip || ''
    });
    if (req.io) {
      req.io.to(`restaurant_${restaurantId}`).emit('restaurant_commission_updated', { restaurantId, commissionPercent: cleanPercent });
      req.io.to('admin_room').emit('restaurant_commission_updated', { restaurantId, commissionPercent: cleanPercent, settings: db.settings });
    }
    return res.json({
      success: true,
      message: `Commission updated to ${cleanPercent}% for "${rest.name}"`,
      restaurant: {
        id: rest.id,
        name: rest.name,
        commissionPercent: rest.commissionPercent
      }
    });
  } else {
    // Update default for all and update settings
    db.settings = db.settings || {};
    db.settings.defaultRestaurantCommission = cleanPercent;
    (db.restaurants || []).forEach(r => {
      r.commissionPercent = cleanPercent;
    });
    writeDb(db);
    appendAdminAuditLog({
      adminId: (req.adminUser && req.adminUser.id) || 'admin',
      adminUsername: (req.adminUser && (req.adminUser.username || req.adminUser.email)) || 'admin',
      action: 'UPDATE_GLOBAL_COMMISSION',
      targetType: 'settings',
      targetId: 'defaultRestaurantCommission',
      details: { defaultCommission: cleanPercent, restaurantsUpdated: (db.restaurants || []).length },
      ip: req.ip || ''
    });
    if (req.io) {
      req.io.to('admin_room').emit('restaurant_commission_updated', { commissionPercent: cleanPercent, settings: db.settings });
      (db.restaurants || []).forEach(r => {
        req.io.to(`restaurant_${r.id}`).emit('restaurant_commission_updated', { restaurantId: r.id, commissionPercent: cleanPercent });
      });
    }
    return res.json({
      success: true,
      message: `Global default commission updated to ${cleanPercent}% for all restaurants`,
      defaultCommission: cleanPercent
    });
  }
}

const ADMIN_MAX_FAILED_ATTEMPTS = 3;
const ADMIN_LOCKOUT_MS = 15 * 60 * 1000;
const DUMMY_BCRYPT_HASH = '$2b$10$CwTycUXWue0Thq9StjUM0uJ8cI5F5nXJkG6y1Z2O4X6nI8U0fF2jG';

function safeSecretEquals(provided, expected) {
  if (!provided || !expected || typeof provided !== 'string' || typeof expected !== 'string') return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function safeDigestEquals(provided, expected) {
  if (!provided || !expected || typeof provided !== 'string' || typeof expected !== 'string') return false;
  const a = crypto.createHash('sha256').update(provided).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

function getAdminPasswordAuthConfig() {
  const username = (process.env.ADMIN_USERNAME || '').trim();
  const passwordHash = (process.env.ADMIN_PASSWORD_HASH || '').trim();
  if (!username || !passwordHash || !/^\$2[aby]\$\d{2}\$.{53}$/.test(passwordHash)) {
    return { configured: false, username: '', passwordHash: '' };
  }
  return { configured: true, username, passwordHash };
}

function getClientSourceKey(req) {
  // Rely strictly on Express req.ip (which ignores X-Forwarded-For unless trust proxy is explicitly configured)
  const raw = (req && (req.ip || (req.socket && req.socket.remoteAddress))) || 'unknown';
  const normalized = String(raw).trim().replace(/^::ffff:/, '');
  return normalized.slice(0, 64) || 'unknown';
}

function ensureAdminAuthSecurity(db) {
  if (!db.adminAuthSecurity || typeof db.adminAuthSecurity !== 'object') {
    db.adminAuthSecurity = {};
  }
  if (!db.adminAuthSecurity.account || typeof db.adminAuthSecurity.account !== 'object') {
    db.adminAuthSecurity.account = { failedAttempts: 0, lockUntil: 0, lastFailedAt: 0, lastSuccessAt: 0 };
  }
  if (!db.adminAuthSecurity.sources || typeof db.adminAuthSecurity.sources !== 'object') {
    db.adminAuthSecurity.sources = {};
  }
  return db.adminAuthSecurity;
}

function checkAdminLoginLockout(req, now = Date.now()) {
  const db = readDb();
  const sec = ensureAdminAuthSecurity(db);
  const sourceKey = getClientSourceKey(req);
  const src = sec.sources[sourceKey];

  const srcLockUntil = src && Number(src.lockUntil) > now ? Number(src.lockUntil) : 0;

  if (srcLockUntil > now) {
    return {
      locked: true,
      retryAfterSeconds: Math.max(1, Math.ceil((srcLockUntil - now) / 1000))
    };
  }
  return { locked: false, retryAfterSeconds: 0 };
}

function recordAdminLoginFailure(req, now = Date.now()) {
  const db = readDb();
  const sec = ensureAdminAuthSecurity(db);
  const sourceKey = getClientSourceKey(req);

  if (!sec.sources[sourceKey] || typeof sec.sources[sourceKey] !== 'object') {
    sec.sources[sourceKey] = { failedAttempts: 0, lockUntil: 0, lastFailedAt: 0 };
  }

  const bucket = sec.sources[sourceKey];
  if (Number(bucket.lockUntil || 0) > 0 && Number(bucket.lockUntil) <= now) {
    bucket.failedAttempts = 0;
    bucket.lockUntil = 0;
  }
  bucket.failedAttempts = Number(bucket.failedAttempts || 0) + 1;
  bucket.lastFailedAt = now;
  if (bucket.failedAttempts >= ADMIN_MAX_FAILED_ATTEMPTS) {
    bucket.lockUntil = now + ADMIN_LOCKOUT_MS;
  }

  // Record audit timestamp only; never lock sec.account globally to prevent cross-IP DoS
  sec.account.lastFailedAt = now;

  // Prune expired source entries if map grows large
  const sourceKeys = Object.keys(sec.sources);
  if (sourceKeys.length > 200) {
    for (const k of sourceKeys) {
      if (k !== sourceKey && Number(sec.sources[k].lockUntil || 0) <= now) {
        delete sec.sources[k];
      }
    }
  }

  writeDb(db);
  appendAdminAuditLog({
    adminId: (req && req.adminUser && req.adminUser.id) || 'anonymous',
    adminUsername: (req && req.body && (req.body.username || req.body.email)) || 'unknown',
    action: 'ADMIN_LOGIN_FAILED',
    targetType: 'admin_auth',
    targetId: sourceKey,
    details: { failedAttempts: bucket.failedAttempts, locked: Number(bucket.lockUntil || 0) > now },
    ip: (req && req.ip) || ''
  });
  const lockUntil = Number(bucket.lockUntil || 0);
  return {
    locked: lockUntil > now,
    failedAttempts: bucket.failedAttempts,
    retryAfterSeconds: lockUntil > now ? Math.max(1, Math.ceil((lockUntil - now) / 1000)) : 0
  };
}

function resetAdminLoginFailures(req, now = Date.now()) {
  const db = readDb();
  const sec = ensureAdminAuthSecurity(db);
  const sourceKey = getClientSourceKey(req);
  sec.account.failedAttempts = 0;
  sec.account.lockUntil = 0;
  sec.account.lastSuccessAt = now;
  delete sec.sources[sourceKey];
  writeDb(db);
  appendAdminAuditLog({
    adminId: (req && req.adminUser && req.adminUser.id) || 'admin',
    adminUsername: (req && req.body && (req.body.username || req.body.email)) || 'admin',
    action: 'ADMIN_LOGIN_SUCCESS',
    targetType: 'admin_auth',
    targetId: sourceKey,
    details: { lastSuccessAt: now },
    ip: (req && req.ip) || ''
  });
}

/**
 * Send Admin Login OTP (strictly restricted to server-configured ADMIN_EMAIL)
 */
async function sendAdminOtp(req, res) {
  try {
    const email = (req.body && req.body.email) ? String(req.body.email).toLowerCase().trim() : '';
    if (!email || !email.includes('@')) {
      return res.status(400).json({ success: false, message: 'Valid admin email is required.' });
    }
    if (!isServerAuthorizedAdmin(null, email)) {
      return res.status(403).json({ success: false, message: 'Forbidden: Email is not authorized for admin access.' });
    }

    const otp = Math.floor(100000 + Math.random() * 900000).toString();
    setServerOtp(`admin:${email}`, otp, 10 * 60 * 1000, 'admin_login');

    sendIndFoodEmail({
      to: email,
      subject: `[IND food Admin] ${otp} is your admin verification code`,
      text: `Your IND food Admin verification code is: ${otp}. Valid for 10 minutes.`,
      html: `<p>Your IND food Admin verification code is: <strong>${otp}</strong>. Valid for 10 minutes.</p>`
    }).catch(err => console.error('Admin OTP SMTP error:', err));

    return res.json({
      success: true,
      message: `Admin verification OTP dispatched to ${email}.`
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message || 'Failed to send admin OTP' });
  }
}

/**
 * Dedicated Isolated Admin Authentication Endpoint
 * Strictly rejects unauthorized identities, client-supplied roles, and passwordless logins.
 * Never uses any hardcoded secret fallback.
 */
async function adminLogin(req, res) {
  try {
    const {
      username = '',
      phone = '',
      email = '',
      password = '',
      otp = '',
      firebaseIdToken = '',
      googleIdToken = '',
      idToken = '',
      credential = '',
      adminSecret = ''
    } = req.body || {};

    const cleanUsername = username ? String(username).trim() : '';
    const cleanPhone = normalizePhone10(phone);
    const cleanEmail = email ? String(email).toLowerCase().trim() : '';
    const configuredSecret = (process.env.ADMIN_SECRET_KEY || '').trim();
    const headerSecret = (req.headers && (req.headers['x-admin-key'] || req.headers['x-admin-token'] || '')) || '';
    const providedSecret = String(adminSecret || headerSecret || '').trim();

    const lockout = checkAdminLoginLockout(req);
    if (lockout.locked) {
      return res.status(429).json({
        success: false,
        message: 'Too many failed login attempts. Please try again later.',
        retryAfterSeconds: lockout.retryAfterSeconds
      });
    }

    let verifiedMethod = null;
    let verifiedPhone = cleanPhone;
    let verifiedEmail = cleanEmail;

    // 1. Server-configured Master Admin Secret (no hardcoded fallback)
    if (providedSecret) {
      if (!configuredSecret || configuredSecret.length < 16 || !safeSecretEquals(providedSecret, configuredSecret)) {
        recordAdminLoginFailure(req);
        return res.status(401).json({ success: false, message: 'Unauthorized: Invalid admin secret key.' });
      }
      verifiedMethod = 'admin_secret';
      verifiedPhone = verifiedPhone || normalizePhone10(process.env.ADMIN_PHONE || '');
      verifiedEmail = verifiedEmail || (process.env.ADMIN_EMAIL ? String(process.env.ADMIN_EMAIL).toLowerCase().trim() : '');
    }

    // 2. Permanent Server-Configured Admin Username + Bcrypt Password
    if (!verifiedMethod && (cleanUsername || (password && !cleanEmail))) {
      const cfg = getAdminPasswordAuthConfig();
      if (!cfg.configured) {
        return res.status(503).json({
          success: false,
          message: 'Admin authentication is not configured on the server.'
        });
      }
      if (!cleanUsername || !password || typeof password !== 'string') {
        recordAdminLoginFailure(req);
        return res.status(401).json({ success: false, message: 'Invalid username or password.' });
      }
      const userMatch = safeDigestEquals(cleanUsername, cfg.username);
      let passMatch = false;
      try {
        passMatch = bcrypt.compareSync(String(password), userMatch ? cfg.passwordHash : DUMMY_BCRYPT_HASH);
      } catch (_) {
        passMatch = false;
      }
      if (!userMatch || !passMatch) {
        recordAdminLoginFailure(req);
        return res.status(401).json({ success: false, message: 'Invalid username or password.' });
      }
      verifiedMethod = 'username_password';
      verifiedPhone = verifiedPhone || normalizePhone10(process.env.ADMIN_PHONE || '');
      verifiedEmail = verifiedEmail || (process.env.ADMIN_EMAIL ? String(process.env.ADMIN_EMAIL).toLowerCase().trim() : '');
    }

    // 3. Cryptographically verified Firebase Phone/Email ID Token
    if (!verifiedMethod && firebaseIdToken) {
      const fbRes = await verifyFirebaseIdToken(firebaseIdToken);
      if (!fbRes.valid) {
        return res.status(401).json({ success: false, message: fbRes.reason || 'Invalid Firebase ID token.' });
      }
      if (!isServerAuthorizedAdmin(fbRes.phoneNumber, fbRes.emailVerified ? fbRes.email : '')) {
        return res.status(403).json({ success: false, message: 'Forbidden: Identity is not authorized for Admin access.' });
      }
      verifiedMethod = 'firebase';
      verifiedPhone = fbRes.phoneNumber || cleanPhone;
      verifiedEmail = (fbRes.emailVerified && fbRes.email) ? fbRes.email : cleanEmail;
    }

    // 4. Cryptographically verified Google OAuth2 / Firebase Google ID Token
    const rawGoogleToken = googleIdToken || idToken || credential;
    if (!verifiedMethod && rawGoogleToken) {
      const gRes = await verifyGoogleIdToken(rawGoogleToken);
      if (!gRes.valid || !gRes.email) {
        return res.status(401).json({ success: false, message: gRes.reason || 'Invalid Google ID token.' });
      }
      if (cleanEmail && cleanEmail !== gRes.email) {
        return res.status(401).json({ success: false, message: 'Google token email mismatch.' });
      }
      if (!isServerAuthorizedAdmin(null, gRes.email)) {
        return res.status(403).json({ success: false, message: 'Forbidden: Google account is not authorized for Admin access.' });
      }
      verifiedMethod = 'google';
      verifiedEmail = gRes.email;
    }

    // 5. Isolated Admin OTP (namespaced under admin:<identifier>)
    if (!verifiedMethod && otp) {
      if (!isServerAuthorizedAdmin(cleanPhone, cleanEmail)) {
        return res.status(403).json({ success: false, message: 'Forbidden: Identity is not authorized for Admin access.' });
      }
      const otpValid = Boolean(
        (cleanEmail && verifyServerOtp(`admin:${cleanEmail}`, otp)) ||
        (cleanPhone && verifyServerOtp(`admin:${cleanPhone}`, otp))
      );
      if (!otpValid) {
        recordAdminLoginFailure(req);
        return res.status(401).json({ success: false, message: 'Unauthorized: Invalid or expired Admin OTP.' });
      }
      verifiedMethod = 'admin_otp';
    }

    // 6. Admin Email + Strict Bcrypt Password
    if (!verifiedMethod && password) {
      if (!cleanEmail || !isServerAuthorizedAdmin(cleanPhone, cleanEmail)) {
        recordAdminLoginFailure(req);
        return res.status(403).json({ success: false, message: 'Forbidden: Identity is not authorized for Admin access.' });
      }
      const dbCheck = readDb();
      const adminRecord = (dbCheck.users || []).find(u =>
        u && u.role === 'admin' &&
        ((u.email && u.email.toLowerCase().trim() === cleanEmail) || (cleanPhone && normalizePhone10(u.phone) === cleanPhone))
      );
      if (!adminRecord || !adminRecord.password || typeof adminRecord.password !== 'string') {
        recordAdminLoginFailure(req);
        return res.status(401).json({ success: false, message: 'Unauthorized: Password login is not enabled for this admin account.' });
      }
      let passMatch = false;
      try {
        passMatch = bcrypt.compareSync(String(password), adminRecord.password);
      } catch (_) {
        passMatch = false;
      }
      if (!passMatch) {
        recordAdminLoginFailure(req);
        return res.status(401).json({ success: false, message: 'Unauthorized: Invalid admin credentials.' });
      }
      verifiedMethod = 'password';
    }

    if (!verifiedMethod) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized: Genuine server-side verification proof is required for Admin login.'
      });
    }

    resetAdminLoginFailures(req);

    const db = readDb();
    db.users = db.users || [];
    let adminUser = db.users.find(u =>
      u && u.role === 'admin' && (
        (verifiedEmail && u.email && u.email.toLowerCase().trim() === verifiedEmail) ||
        (verifiedPhone && normalizePhone10(u.phone) === verifiedPhone) ||
        u.id === 'usr_admin_1'
      )
    );

    if (!adminUser) {
      adminUser = {
        id: 'usr_admin_1',
        name: 'INDFood Master Admin',
        phone: verifiedPhone || normalizePhone10(process.env.ADMIN_PHONE || ''),
        email: verifiedEmail || (process.env.ADMIN_EMAIL ? String(process.env.ADMIN_EMAIL).toLowerCase().trim() : ''),
        role: 'admin',
        createdAt: new Date().toISOString()
      };
      db.users.push(adminUser);
      writeDb(db);
      appendAdminAuditLog({
        adminId: adminUser.id,
        adminUsername: adminUser.email || adminUser.name || 'admin',
        action: 'CREATE_ADMIN_USER',
        targetType: 'admin_user',
        targetId: adminUser.id,
        details: { email: adminUser.email || '', phone: adminUser.phone || '' },
        ip: req.ip || ''
      });
    } else if (verifiedEmail && !adminUser.email) {
      adminUser.email = verifiedEmail;
      writeDb(db);
      appendAdminAuditLog({
        adminId: adminUser.id,
        adminUsername: adminUser.email || adminUser.name || 'admin',
        action: 'UPDATE_ADMIN_EMAIL',
        targetType: 'admin_user',
        targetId: adminUser.id,
        details: { email: adminUser.email },
        ip: req.ip || ''
      });
    }

    const token = generateUserJwt({
      id: adminUser.id,
      phone: adminUser.phone || verifiedPhone,
      email: adminUser.email || verifiedEmail,
      role: 'admin',
      name: adminUser.name || 'INDFood Master Admin'
    });

    return res.json({
      success: true,
      message: 'Admin authentication successful.',
      authMethod: verifiedMethod,
      user: sanitizeUserResponse(adminUser),
      token
    });
  } catch (err) {
    console.error('Admin login error:', err);
    return res.status(500).json({ success: false, message: err.message || 'Admin login failed' });
  }
}

/**
 * Strict Admin Authentication & Authorization Middleware
 * Gating all /api/admin/* and /api/kyc/approve endpoints
 */
function requireAdmin(req, res, next) {
  const authHeader = (req.headers && (req.headers['authorization'] || req.headers['x-admin-token'] || req.headers['x-admin-key'])) || '';
  let token = '';
  if (authHeader) {
    if (authHeader.toLowerCase().startsWith('bearer ')) {
      token = authHeader.slice(7).trim();
    } else {
      token = authHeader.trim();
    }
  }

  const ADMIN_SECRET = (process.env.ADMIN_SECRET_KEY || '').trim();

  // 1. Direct Master Admin Secret Key match (Server-to-server, strictly env-configured, no hardcoded fallback)
  if (ADMIN_SECRET && ADMIN_SECRET.length >= 16 && token && safeSecretEquals(token, ADMIN_SECRET)) {
    req.adminUser = { id: 'usr_admin_master', role: 'admin', name: 'Master Admin' };
    return next();
  }

  // 2. Verified Admin HMAC-SHA256 Signed JWT
  if (token) {
    try {
      const decoded = jwt.verify(token, getJwtSecret());
      if (decoded && decoded.role === 'admin') {
        if (sessionManager.isTokenRevoked(token, decoded)) {
          return res.status(401).json({
            success: false,
            message: 'Unauthorized: Admin session revoked or logged out.'
          });
        }
        // Verify against DB if user record exists (fail closed if demoted)
        if (decoded.id) {
          const db = readDb();
          const dbUser = (db.users || []).find(u => u && u.id === decoded.id);
          if (dbUser && dbUser.role !== 'admin') {
            return res.status(403).json({
              success: false,
              message: 'Forbidden: Account does not hold admin privileges.'
            });
          }
        }
        req.adminUser = decoded;
        return next();
      }
    } catch (e) {
      // Signature verification failed or token expired
    }
  }

  return res.status(401).json({
    success: false,
    message: 'Unauthorized: Admin authentication and role authorization required.'
  });
}

function resetDatabase(req, res) {
  // 1. Completely disable in production environment
  if (process.env.NODE_ENV === 'production' || process.env.RENDER || process.env.RENDER_EXTERNAL_URL) {
    return res.status(403).json({
      success: false,
      message: 'Security Violation: Database reset is permanently disabled in production environment.'
    });
  }

  // 2. Require strict Admin authorization even in dev/test
  const authHeader = req.headers['authorization'] || '';
  const token = authHeader.startsWith('Bearer ')
    ? authHeader.slice(7).trim()
    : (req.headers['x-admin-token'] || req.headers['x-admin-key'] || '');
  const ADMIN_SECRET = process.env.ADMIN_SECRET_KEY;

  let isAdminJwt = false;
  if (token) {
    try {
      const decoded = jwt.verify(token, getJwtSecret());
      if (decoded && decoded.role === 'admin' && !sessionManager.isTokenRevoked(token, decoded)) {
        isAdminJwt = true;
      }
    } catch (e) {
      // Signature failed or expired
    }
  }

  const isAuthorized = token === ADMIN_SECRET || isAdminJwt;

  if (!isAuthorized) {
    return res.status(403).json({
      success: false,
      message: 'Unauthorized: Admin authentication is strictly required to reset test database.'
    });
  }

  const cleanData = {
    users: [
      {
        id: 'usr_admin_1',
        name: 'INDFood Master Admin',
        phone: '9999999999',
        role: 'admin',
        createdAt: new Date().toISOString()
      }
    ],
    riders: [],
    restaurants: [],
    shifts: [
      { id: 'shift_1', name: 'Morning Breakfast', time: '07:30 AM - 11:00 AM', maxSlots: 15, bookedRiders: [] },
      { id: 'shift_2', name: 'Lunch Peak Rush', time: '12:00 PM - 03:30 PM', maxSlots: 30, bookedRiders: [] },
      { id: 'shift_3', name: 'Evening Snacks', time: '04:00 PM - 07:00 PM', maxSlots: 20, bookedRiders: [] },
      { id: 'shift_4', name: 'Dinner Super Peak', time: '07:30 PM - 11:30 PM', maxSlots: 40, bookedRiders: [] },
      { id: 'shift_5', name: 'Late Night Cravings', time: '11:30 PM - 03:00 AM', maxSlots: 10, bookedRiders: [] }
    ],
    orders: [],
    promocodes: [],
    settings: {
      businessName: 'INDFood',
      businessUpiId: process.env.BUSINESS_UPI_ID || '9174782706@ybl',
      riderPerKmRate: 12.00,
      riderIncentiveBonus: 15.00,
      riderIncentiveActive: true,
      riderMinBasePay: 0.00,
      defaultRestaurantCommission: 15.00,
      defaultPlatformFee: 8.00,
      customerBaseDeliveryFee: 30.00,
      customerPerKmDeliveryFee: 12.50
    },
    wallets: {
      owner: {
        totalRevenue: 0,
        totalCommission: 0,
        totalPlatformFee: 0,
        totalDeliveryMargin: 0,
        netProfit: 0
      }
    }
  };

  writeDb(cleanData);
  return res.json({ success: true, message: 'All INDfood application data cleared successfully!' });
}

function lookupRider(req, res) {
  const query = (req.query.q || req.query.riderId || '').toString().trim().toLowerCase();
  if (!query) {
    return res.status(400).json({ success: false, message: 'Please provide rider ID, phone or name to search' });
  }

  const db = readDb();
  const rider = db.riders.find(r => 
    (r.permanentRiderId && r.permanentRiderId.toLowerCase() === query) ||
    (r.userId && r.userId.toLowerCase() === query) ||
    (r.phone && r.phone.toLowerCase() === query) ||
    (r.name && r.name.toLowerCase().includes(query)) ||
    (r.panNumber && r.panNumber.toLowerCase() === query)
  );

  if (!rider) {
    return res.status(404).json({ success: false, message: 'No delivery partner found with ID / phone: ' + query });
  }

  const riderOrders = db.orders.filter(o => 
    o.assignedRider && (
      o.assignedRider.permanentRiderId === rider.permanentRiderId ||
      o.assignedRider.userId === rider.userId ||
      o.assignedRider.phone === rider.phone
    )
  ).slice(-10).reverse();

  return res.json({
    success: true,
    rider,
    orders: riderOrders
  });
}

function toggleBlockRider(req, res) {
  const { riderId } = req.body;
  const db = readDb();
  const rider = db.riders.find(r => r.permanentRiderId === riderId || r.userId === riderId || r.phone === riderId);
  if (!rider) {
    return res.status(404).json({ success: false, message: 'Rider not found' });
  }

  rider.isBlocked = !rider.isBlocked;
  if (rider.isBlocked) {
    rider.isOnline = false;
    sessionManager.revokeAllUserSessions(rider.userId, req.io);
    sessionManager.disconnectSocketsForUser(rider.permanentRiderId, req.io);
  }
  writeDb(db);
  appendAdminAuditLog({
    adminId: (req.adminUser && req.adminUser.id) || 'admin',
    adminUsername: (req.adminUser && (req.adminUser.username || req.adminUser.email)) || 'admin',
    action: rider.isBlocked ? 'BLOCK_RIDER' : 'UNBLOCK_RIDER',
    targetType: 'rider',
    targetId: rider.permanentRiderId || rider.userId || rider.phone,
    details: { isBlocked: rider.isBlocked },
    ip: req.ip || ''
  });

  if (req.io) {
    const blockPayload = {
      riderId: rider.permanentRiderId,
      userId: rider.userId,
      phone: rider.phone,
      isBlocked: rider.isBlocked
    };
    req.io.to('admin_room').emit('rider_status_changed', blockPayload);
    if (rider.userId) {
      req.io.to(`rider_${rider.userId}`).emit('rider_status_changed', blockPayload);
    }
    if (rider.permanentRiderId) {
      req.io.to(`rider_${rider.permanentRiderId}`).emit('rider_status_changed', blockPayload);
    }
    if (rider.phone) {
      req.io.to(`rider_${rider.phone}`).emit('rider_status_changed', blockPayload);
    }
  }

  return res.json({
    success: true,
    message: rider.isBlocked ? `Rider ${rider.name} (${rider.permanentRiderId}) has been BLOCKED/SUSPENDED.` : `Rider ${rider.name} has been ACTIVATED.`,
    isBlocked: rider.isBlocked
  });
}

function getManagementRiders(req, res) {
  const db = readDb();
  const page = Math.max(1, parseInt(req.query.page || '1', 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit || '20', 10) || 20));
  const q = String(req.query.q || '').trim().toLowerCase();
  const statusFilter = String(req.query.status || 'ALL').trim().toUpperCase();

  const orders = db.orders || [];
  let list = (db.riders || []).map(r => {
    const kycStatus = r.kycStatus || 'NOT_SUBMITTED';
    const riderIdSet = new Set([r.permanentRiderId, r.userId, r.phone].filter(Boolean));
    const assignedOrdersCount = orders.filter(o =>
      o && o.assignedRider && (
        riderIdSet.has(o.assignedRider.permanentRiderId) ||
        riderIdSet.has(o.assignedRider.userId) ||
        riderIdSet.has(o.assignedRider.phone)
      )
    ).length;

    return {
      id: r.permanentRiderId || r.userId || r.phone,
      userId: r.userId || null,
      permanentRiderId: r.permanentRiderId || null,
      name: r.name || 'Rider Partner',
      phone: r.phone || '',
      city: r.city || '',
      vehicleType: r.vehicleType || 'Bike',
      bikeNumber: r.bikeNumber || r.vehicleNumber || '',
      kycStatus,
      isOnline: Boolean(r.isOnline),
      isBlocked: Boolean(r.isBlocked),
      accountStatus: r.isBlocked ? 'BLOCKED' : (kycStatus === 'APPROVED' ? 'ACTIVE' : kycStatus),
      assignedOrdersCount,
      completedTrips: Number(r.completedTrips || 0),
      walletBalance: Number(r.walletBalance || 0),
      totalEarnings: Number(r.totalEarnings || r.walletBalance || 0),
      hasDocs: Boolean(r.selfiePhoto || r.dlPhoto || r.panNumber || r.drivingLicense),
      rejectionReason: r.rejectionReason || null,
      createdAt: r.createdAt || null
    };
  });

  if (statusFilter !== 'ALL') {
    list = list.filter(r => r.kycStatus === statusFilter);
  }
  if (q) {
    list = list.filter(r =>
      (r.name && r.name.toLowerCase().includes(q)) ||
      (r.phone && r.phone.toLowerCase().includes(q)) ||
      (r.permanentRiderId && r.permanentRiderId.toLowerCase().includes(q)) ||
      (r.city && r.city.toLowerCase().includes(q))
    );
  }

  list.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  const total = list.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const offset = (page - 1) * limit;
  const items = list.slice(offset, offset + limit);

  return res.json({
    success: true,
    items,
    pagination: { page, limit, total, totalPages }
  });
}

function getManagementRiderKyc(req, res) {
  const { riderId } = req.params;
  const db = readDb();
  const rider = (db.riders || []).find(r =>
    r.permanentRiderId === riderId || r.userId === riderId || r.phone === riderId
  );
  if (!rider) {
    return res.status(404).json({ success: false, message: 'Rider not found' });
  }

  appendAdminAuditLog({
    adminId: (req.adminUser && req.adminUser.id) || 'admin',
    adminUsername: (req.adminUser && (req.adminUser.username || req.adminUser.email)) || 'admin',
    action: 'VIEW_RIDER_KYC_DOCS',
    targetType: 'rider',
    targetId: rider.permanentRiderId || rider.userId || rider.phone,
    details: { kycStatus: rider.kycStatus || 'NOT_SUBMITTED' },
    ip: req.ip || ''
  });

  return res.json({
    success: true,
    rider: {
      ...rider,
      kycStatus: rider.kycStatus || 'NOT_SUBMITTED'
    }
  });
}

function getManagementRestaurants(req, res) {
  const db = readDb();
  const page = Math.max(1, parseInt(req.query.page || '1', 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit || '20', 10) || 20));
  const q = String(req.query.q || '').trim().toLowerCase();
  const statusFilter = String(req.query.status || 'ALL').trim().toUpperCase();

  const orders = db.orders || [];
  let list = (db.restaurants || []).map(r => {
    const verificationStatus = r.verificationStatus || (r.isApproved === false ? 'PENDING_APPROVAL' : 'APPROVED');
    const restOrders = orders.filter(o => o && o.restaurantId === r.id);
    const totalEarnings = restOrders
      .filter(o => (o.orderStatus || o.status) === 'DELIVERED')
      .reduce((sum, o) => sum + Number((o.financials && o.financials.restaurantNetPayout) || o.foodTotal || 0), 0);

    return {
      id: r.id,
      ownerId: r.ownerId || r.userId || null,
      name: r.name || 'Restaurant Partner',
      ownerName: r.ownerName || '',
      phone: r.phone || '',
      ownerEmail: r.ownerEmail || '',
      address: r.address || '',
      cuisine: r.cuisine || '',
      verificationStatus,
      isActive: r.isActive !== false,
      isOpen: r.isOpen !== false,
      menuCount: Array.isArray(r.menu) ? r.menu.length : 0,
      ordersCount: restOrders.length,
      totalEarnings: Math.round(totalEarnings * 100) / 100,
      walletBalance: Number(r.walletBalance || 0),
      commissionPercent: Number(r.commissionPercent || 15),
      hasFssaiDoc: Boolean(r.fssaiDoc || r.fssaiNumber),
      rejectionReason: r.rejectionReason || null,
      createdAt: r.createdAt || null
    };
  });

  if (statusFilter !== 'ALL') {
    list = list.filter(r => r.verificationStatus === statusFilter);
  }
  if (q) {
    list = list.filter(r =>
      (r.name && r.name.toLowerCase().includes(q)) ||
      (r.ownerName && r.ownerName.toLowerCase().includes(q)) ||
      (r.phone && r.phone.toLowerCase().includes(q)) ||
      (r.address && r.address.toLowerCase().includes(q)) ||
      (r.id && r.id.toLowerCase().includes(q))
    );
  }

  list.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  const total = list.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const offset = (page - 1) * limit;
  const items = list.slice(offset, offset + limit);

  return res.json({
    success: true,
    items,
    pagination: { page, limit, total, totalPages }
  });
}

function getManagementRestaurantDetail(req, res) {
  const { restaurantId } = req.params;
  const db = readDb();
  const rest = (db.restaurants || []).find(r => r.id === restaurantId);
  if (!rest) {
    return res.status(404).json({ success: false, message: 'Restaurant not found' });
  }

  appendAdminAuditLog({
    adminId: (req.adminUser && req.adminUser.id) || 'admin',
    adminUsername: (req.adminUser && (req.adminUser.username || req.adminUser.email)) || 'admin',
    action: 'VIEW_RESTAURANT_DETAILS',
    targetType: 'restaurant',
    targetId: rest.id,
    details: { verificationStatus: rest.verificationStatus || 'APPROVED' },
    ip: req.ip || ''
  });

  return res.json({
    success: true,
    restaurant: rest
  });
}

function getAuditLogs(req, res) {
  const db = readDb();
  const page = Math.max(1, parseInt(req.query.page || '1', 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit || '30', 10) || 30));
  const logs = Array.isArray(db.adminAuditLogs) ? db.adminAuditLogs : [];
  const total = logs.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const offset = (page - 1) * limit;

  return res.json({
    success: true,
    items: logs.slice(offset, offset + limit),
    pagination: { page, limit, total, totalPages }
  });
}

module.exports = {
  sendAdminOtp,
  adminLogin,
  requireAdmin,
  getDashboardStats,
  getSettings,
  updateSettings,
  getAdminRestaurants,
  approveRestaurant,
  rejectRestaurant,
  updateRestaurantCommission,
  updatePlatformCommission: updateRestaurantCommission,
  resetDatabase,
  lookupRider,
  toggleBlockRider,
  getManagementRiders,
  getManagementRiderKyc,
  getManagementRestaurants,
  getManagementRestaurantDetail,
  getAuditLogs
};
