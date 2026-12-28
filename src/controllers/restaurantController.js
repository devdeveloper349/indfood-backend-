const jwt = require('jsonwebtoken');
const { readDb, writeDb } = require('../models/db');
const { v4: uuidv4 } = require('uuid');
const { getJwtSecret } = require('../config/jwt');
const sessionManager = require('../services/sessionManager');
const { verifyAuthProof, isServerAuthorizedAdmin, normalizePhone10 } = require('./authController');

/**
 * Strict Restaurant Ownership & Authorization Validator
 * Ensures that only the authenticated owner of the specific restaurant (or Master Admin)
 * can modify dishes, prices, stock, or online/offline status.
 * Rejects unauthorized cross-restaurant manipulation with HTTP 403 Forbidden.
 */
function verifyRestaurantOwnership(req, targetRestaurantId, db) {
  if (!targetRestaurantId) {
    return {
      authorized: false,
      status: 400,
      message: 'restaurantId is required to verify ownership.'
    };
  }

  const rest = (db.restaurants || []).find(r => r && r.id === targetRestaurantId);
  if (!rest) {
    return {
      authorized: false,
      status: 404,
      message: 'Restaurant not found.'
    };
  }

  const authHeader = (req.headers && (req.headers['authorization'] || req.headers['x-auth-token'] || req.headers['x-session-token'] || req.headers['x-admin-token'] || req.headers['x-admin-key'])) || '';
  let token = '';
  if (authHeader) {
    if (authHeader.toLowerCase().startsWith('bearer ')) {
      token = authHeader.slice(7).trim();
    } else {
      token = authHeader.trim();
    }
  }
  if (!token && req.body && req.body.token) token = String(req.body.token).trim();
  if (!token && req.query && req.query.token) token = String(req.query.token).trim();

  const ADMIN_SECRET = process.env.ADMIN_SECRET_KEY;

  // 1. Master Admin authorization (Server-to-server)
  if (ADMIN_SECRET && token && token === ADMIN_SECRET) {
    return { authorized: true, isAdmin: true, restaurant: rest };
  }

  // 2. Strict Verified HMAC-SHA256 Signed JWT
  if (token) {
    try {
      const decoded = jwt.verify(token, getJwtSecret());
      if (sessionManager.isTokenRevoked(token, decoded)) {
        return {
          authorized: false,
          status: 401,
          message: 'Unauthorized: Session token has been revoked or logged out.'
        };
      }
      if (decoded) {
        if (decoded.role === 'admin') {
          return { authorized: true, isAdmin: true, restaurant: rest, user: decoded };
        }

        const cleanDecodedPhone = decoded.phone ? String(decoded.phone).replace(/\D/g, '').slice(-10) : '';
        const cleanRestPhone = rest.phone ? String(rest.phone).replace(/\D/g, '').slice(-10) : '';
        const emailMatch = Boolean(decoded.email && rest.ownerEmail && rest.ownerEmail.toLowerCase() === decoded.email.toLowerCase());
        const phoneMatch = Boolean(cleanDecodedPhone && cleanRestPhone && cleanDecodedPhone === cleanRestPhone);
        const idMatch = Boolean(
          (decoded.restaurantId && decoded.restaurantId === targetRestaurantId) ||
          (rest.ownerId && decoded.id && rest.ownerId === decoded.id) ||
          (rest.userId && decoded.id && rest.userId === decoded.id)
        );

        const isOwner = Boolean(idMatch || phoneMatch || emailMatch);

        if (decoded.role === 'restaurant' || isOwner) {
          if (isOwner) {
            if (!rest.userId && decoded.id) rest.userId = decoded.id;
            if (!rest.ownerId && decoded.id) rest.ownerId = decoded.id;
            return { authorized: true, isAdmin: false, restaurant: rest, user: decoded };
          }
          return {
            authorized: false,
            status: 403,
            message: 'Forbidden: You do not have permission to modify this restaurant. Cross-restaurant ownership violation.'
          };
        }
        return {
          authorized: false,
          status: 403,
          message: 'Forbidden: Restaurant or Admin role required.'
        };
      }
    } catch (e) {
      // Cryptographic signature verification failed or token expired
    }
  }

  // Unsigned, dummy, forged, expired or missing token
  return {
    authorized: false,
    status: 401,
    message: 'Unauthorized: Valid signed restaurant authentication token required.'
  };
}

/**
 * Robust restaurant finder with auto-healing
 */
function findOrEnsureRestaurant(db, params = {}) {
  const { restaurantId, id, phone, ownerPhone, ownerEmail, email, name, restaurantName } = params;
  const rawId = String(restaurantId || id || '').trim();
  const rawPhone = String(phone || ownerPhone || (rawId.replace(/\D/g, '').length >= 10 ? rawId : '')).trim();
  const cleanPhone = rawPhone.replace(/\D/g, '').slice(-10);
  const rawEmail = String(ownerEmail || email || '').trim().toLowerCase();

  db.restaurants = db.restaurants || [];
  let rest = db.restaurants.find(r => {
    if (!r) return false;
    if (rawId && r.id === rawId) return true;
    if (cleanPhone && cleanPhone.length === 10 && r.phone && r.phone.replace(/\D/g, '').slice(-10) === cleanPhone) return true;
    if (rawEmail && r.ownerEmail && r.ownerEmail.toLowerCase() === rawEmail) return true;
    return false;
  });

  if (rest) {
    if (!Array.isArray(rest.menu)) rest.menu = [];
    if (rest.isActive === undefined) rest.isActive = true;
    if (rest.isOpen === undefined) rest.isOpen = true;
    return rest;
  }

  // Check in db.users for restaurant role
  db.users = db.users || [];
  const user = db.users.find(u => {
    if (!u) return false;
    if (rawId && (u.id === rawId || u.restaurantId === rawId)) return true;
    if (cleanPhone && cleanPhone.length === 10 && u.phone && u.phone.replace(/\D/g, '').slice(-10) === cleanPhone) return true;
    if (rawEmail && u.email && u.email.toLowerCase() === rawEmail) return true;
    return false;
  });

  if (rawId || cleanPhone || user) {
    const restName = name || restaurantName || (user ? (user.restaurantName || user.name) : 'Kitchen');
    const restPhone = cleanPhone || (user ? user.phone : '9174782706');
    const restEmail = rawEmail || (user ? user.email : '');
    const newRestId = rawId && rawId.startsWith('rest_') ? rawId : `rest_${Date.now().toString(36)}`;

    rest = {
      id: newRestId,
      name: restName,
      phone: restPhone,
      ownerEmail: restEmail,
      address: (user && user.restaurantAddress) ? user.restaurantAddress : 'Main Market, City Center',
      cuisine: 'North Indian, Snacks, Thali',
      latitude: (user && user.latitude) ? parseFloat(user.latitude) : 23.9857,
      longitude: (user && user.longitude) ? parseFloat(user.longitude) : 75.1918,
      commissionPercent: (db.settings && db.settings.defaultRestaurantCommission !== undefined) ? db.settings.defaultRestaurantCommission : 15,
      isActive: true,
      isOpen: true,
      menu: [],
      createdAt: new Date().toISOString()
    };
    db.restaurants.push(rest);
    writeDb(db);
    return rest;
  }

  return null;
}

function sanitizeRestaurantForPublic(rest) {
  if (!rest || typeof rest !== 'object') return rest;
  const clone = { ...rest };
  delete clone.phone;
  delete clone.ownerEmail;
  delete clone.ownerName;
  delete clone.fssaiNumber;
  delete clone.fssaiDoc;
  delete clone.userId;
  delete clone.ownerId;
  delete clone.commissionPercent;
  delete clone.rejectionReason;
  delete clone.approvedBy;
  delete clone.rejectedBy;
  delete clone.approvedAt;
  delete clone.rejectedAt;
  return clone;
}

function resolveOptionalRestaurantCaller(req) {
  const authHeader = (req.headers && (req.headers['authorization'] || req.headers['x-auth-token'] || req.headers['x-session-token'] || req.headers['x-admin-token'] || req.headers['x-admin-key'])) || '';
  let token = '';
  if (authHeader) {
    token = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : authHeader.trim();
  }
  if (!token) return null;

  const ADMIN_SECRET = process.env.ADMIN_SECRET_KEY;
  if (ADMIN_SECRET && token === ADMIN_SECRET) {
    return { role: 'admin', id: 'usr_admin_master' };
  }

  try {
    const decoded = jwt.verify(token, getJwtSecret());
    if (!decoded || sessionManager.isTokenRevoked(token, decoded)) {
      return null;
    }
    return decoded;
  } catch (_) {
    return null;
  }
}

function isCallerRestaurantOwner(caller, rest) {
  if (!caller || !rest) return false;
  if (caller.role === 'admin') return true;
  if (caller.role !== 'restaurant') return false;
  const cleanCallerPhone = normalizePhone10(caller.phone);
  const cleanRestPhone = normalizePhone10(rest.phone);
  const emailMatch = Boolean(caller.email && rest.ownerEmail && rest.ownerEmail.toLowerCase() === String(caller.email).toLowerCase());
  const phoneMatch = Boolean(cleanCallerPhone && cleanRestPhone && cleanCallerPhone === cleanRestPhone);
  const idMatch = Boolean(
    (caller.restaurantId && caller.restaurantId === rest.id) ||
    (caller.id && ((rest.ownerId && rest.ownerId === caller.id) || (rest.userId && rest.userId === caller.id)))
  );
  return Boolean(idMatch || phoneMatch || emailMatch);
}

function getAllRestaurants(req, res) {
  const db = readDb();
  db.restaurants = db.restaurants || [];
  const caller = resolveOptionalRestaurantCaller(req);

  const sanitized = db.restaurants.map(r => {
    if (r.isActive === undefined) r.isActive = true;
    if (r.isOpen === undefined) r.isOpen = true;
    if (!Array.isArray(r.menu)) r.menu = [];
    if (caller && (caller.role === 'admin' || isCallerRestaurantOwner(caller, r))) {
      return { ...r };
    }
    return sanitizeRestaurantForPublic(r);
  });

  return res.json({ success: true, restaurants: sanitized });
}

function getRestaurantById(req, res) {
  const { id } = req.params;
  const db = readDb();
  const rest = (db.restaurants || []).find(r => r && r.id === id);
  if (!rest) {
    return res.status(404).json({ success: false, message: 'Restaurant not found' });
  }
  const caller = resolveOptionalRestaurantCaller(req);
  const payload = (caller && (caller.role === 'admin' || isCallerRestaurantOwner(caller, rest)))
    ? { ...rest }
    : sanitizeRestaurantForPublic(rest);
  return res.json({ success: true, restaurant: payload });
}

async function registerRestaurant(req, res) {
  const {
    name,
    phone,
    address,
    cuisine = 'North Indian, Snacks',
    latitude,
    longitude,
    ownerEmail,
    fssaiNumber,
    fssaiDoc,
    ownerName,
    city,
    pincode,
    otp = '',
    firebaseIdToken = '',
    googleIdToken = '',
    idToken = ''
  } = req.body;
  if (!name || !phone) {
    return res.status(400).json({ success: false, message: 'Restaurant name and phone are required' });
  }

  const cleanPhone = normalizePhone10(phone);
  if (!cleanPhone || cleanPhone.length < 10) {
    return res.status(400).json({ success: false, message: 'Valid 10-digit restaurant phone number is required' });
  }
  const cleanEmail = ownerEmail ? String(ownerEmail).trim().toLowerCase() : '';
  const db = readDb();
  db.users = db.users || [];
  db.riders = db.riders || [];
  db.restaurants = db.restaurants || [];

  // Prevent takeover of existing admin, customer, or rider accounts
  if (isServerAuthorizedAdmin(cleanPhone, cleanEmail)) {
    return res.status(403).json({
      success: false,
      message: 'Security Violation: Admin identity cannot be registered as a restaurant.'
    });
  }

  const existingUserPre = db.users.find(u =>
    (cleanPhone && normalizePhone10(u.phone) === cleanPhone) ||
    (cleanEmail && u.email && u.email.toLowerCase().trim() === cleanEmail)
  );
  if (existingUserPre && ['admin', 'customer', 'rider'].includes(existingUserPre.role)) {
    return res.status(403).json({
      success: false,
      message: `Security Violation: Account is registered as ${existingUserPre.role}, not as a restaurant.`
    });
  }
  const existingRiderPre = db.riders.find(r =>
    (cleanPhone && normalizePhone10(r.phone) === cleanPhone) ||
    (cleanEmail && r.email && r.email.toLowerCase().trim() === cleanEmail)
  );
  if (existingRiderPre) {
    return res.status(403).json({
      success: false,
      message: 'Security Violation: Phone or email belongs to an existing delivery partner.'
    });
  }

  const existingRestPre = db.restaurants.find(r =>
    (cleanPhone && normalizePhone10(r.phone) === cleanPhone) ||
    (cleanEmail && r.ownerEmail && r.ownerEmail.toLowerCase().trim() === cleanEmail)
  );

  // Enforce genuine authentication: valid session JWT (admin or matching restaurant owner) OR OTP/Firebase/Google proof
  let isVerifiedCaller = false;
  let callerJwt = null;
  const authHeader = (req.headers && (req.headers['authorization'] || req.headers['x-auth-token'] || req.headers['x-session-token'] || req.headers['x-admin-token'] || req.headers['x-admin-key'])) || '';
  const rawAuthToken = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : authHeader.trim();
  const ADMIN_SECRET = process.env.ADMIN_SECRET_KEY;

  if (ADMIN_SECRET && rawAuthToken && rawAuthToken === ADMIN_SECRET) {
    isVerifiedCaller = true;
    callerJwt = { role: 'admin' };
  } else if (rawAuthToken) {
    try {
      const decoded = jwt.verify(rawAuthToken, getJwtSecret());
      if (decoded && !sessionManager.isTokenRevoked(rawAuthToken, decoded)) {
        if (decoded.role === 'admin') {
          isVerifiedCaller = true;
          callerJwt = decoded;
        } else if (decoded.role === 'restaurant') {
          const jwtPhone = normalizePhone10(decoded.phone);
          const jwtEmail = decoded.email ? String(decoded.email).toLowerCase().trim() : '';
          const matchesTarget = Boolean(
            (jwtPhone && jwtPhone === cleanPhone) ||
            (cleanEmail && jwtEmail && jwtEmail === cleanEmail) ||
            (existingRestPre && ((decoded.restaurantId && decoded.restaurantId === existingRestPre.id) || (decoded.id && (decoded.id === existingRestPre.userId || decoded.id === existingRestPre.ownerId))))
          );
          if (!matchesTarget) {
            return res.status(403).json({
              success: false,
              message: 'Forbidden: Authenticated restaurant session does not match target phone/email.'
            });
          }
          isVerifiedCaller = true;
          callerJwt = decoded;
        }
      }
    } catch (_) {
      // Invalid JWT; fall through to OTP / Firebase / Google verification
    }
  }

  if (!isVerifiedCaller) {
    const proof = await verifyAuthProof({
      phone: cleanPhone,
      email: cleanEmail,
      otp,
      firebaseIdToken: firebaseIdToken || '',
      googleIdToken: googleIdToken || idToken || ''
    });
    if (!proof.valid) {
      // Login-free application mode: nayi ya pending/rejected application
      // bhej sakta hai (restaurant sirf PENDING_APPROVAL banegi, Admin approve karega).
      // APPROVED restaurant ko badalne ke liye hamesha proof/JWT lazmi rahega.
      const existingStatus = existingRestPre ? (existingRestPre.verificationStatus || '').toUpperCase() : '';
      const isApplication = !existingRestPre || ['PENDING_APPROVAL', 'PENDING', 'REJECTED'].includes(existingStatus);
      if (!isApplication) {
        return res.status(401).json({
          success: false,
          message: proof.reason || 'Verification required: Valid OTP, Firebase/Google ID token, or authenticated restaurant session is required.'
        });
      }
    } else {
      if (existingRestPre) {
        const provedPhone = proof.method === 'otp_phone' || proof.method === 'firebase_phone';
        const matchesRestEmail = Boolean(existingRestPre.ownerEmail && cleanEmail && existingRestPre.ownerEmail.toLowerCase().trim() === cleanEmail);
        if (!provedPhone && !matchesRestEmail) {
          return res.status(403).json({
            success: false,
            message: 'Forbidden: Proof does not match the registered restaurant owner phone or email.'
          });
        }
      }
      isVerifiedCaller = true;
    }
  }

  let rest = findOrEnsureRestaurant(db, { name, phone: cleanPhone, address, cuisine, latitude, longitude, ownerEmail: cleanEmail, ownerName, city, pincode });
  
  const hasValidLat = latitude !== undefined && latitude !== null && !isNaN(parseFloat(latitude));
  const hasValidLng = longitude !== undefined && longitude !== null && !isNaN(parseFloat(longitude));
  const lat = hasValidLat ? parseFloat(latitude) : 23.9857;
  const lng = hasValidLng ? parseFloat(longitude) : 75.1918;

  let token = null;
  let user = null;

  if (rest) {
    rest.name = name.trim();
    if (ownerName) rest.ownerName = ownerName.trim();
    if (address) rest.address = address.trim();
    if (city) rest.city = city.trim();
    if (pincode) rest.pincode = pincode.trim();
    if (hasValidLat) rest.latitude = lat;
    if (hasValidLng) rest.longitude = lng;
    if (cuisine) rest.cuisine = cuisine.trim();
    if (cleanEmail) rest.ownerEmail = cleanEmail;
    if (fssaiNumber) rest.fssaiNumber = fssaiNumber.trim();
    if (fssaiDoc) rest.fssaiDoc = fssaiDoc;
    rest.isActive = true;

    // Find or create matching user in db.users
    db.users = db.users || [];
    user = db.users.find(u => {
      if (!u) return false;
      if (u.restaurantId && u.restaurantId === rest.id) return true;
      if (rest.userId && u.id === rest.userId) return true;
      if (cleanPhone && cleanPhone.length === 10 && u.phone && String(u.phone).replace(/\D/g, '').slice(-10) === cleanPhone) return true;
      if (cleanEmail && u.email && u.email.toLowerCase() === cleanEmail) return true;
      return false;
    });

    if (!user) {
      user = {
        id: rest.userId || `usr_rest_${uuidv4().substring(0, 8)}`,
        name: ownerName ? ownerName.trim() : name.trim(),
        phone: cleanPhone,
        email: cleanEmail || `${cleanPhone}@indfood.app`,
        role: 'restaurant',
        restaurantId: rest.id,
        createdAt: new Date().toISOString()
      };
      db.users.push(user);
    } else {
      if (user.role !== 'admin' && user.role !== 'rider') {
        user.role = 'restaurant';
      }
      user.restaurantId = rest.id;
    }

    rest.userId = user.id;
    rest.ownerId = user.id;

    // Restaurant Verification Workflow: New or unverified restaurants require Admin approval
    if (rest.verificationStatus !== 'APPROVED') {
      rest.verificationStatus = 'PENDING_APPROVAL';
      rest.isApproved = false;
      rest.isOpen = false;
      rest.submittedAt = new Date().toISOString();
      rest.rejectionReason = null;
    }

    writeDb(db);

    token = jwt.sign(
      {
        id: user.id,
        phone: cleanPhone,
        email: cleanEmail || user.email || '',
        role: 'restaurant',
        name: rest.name,
        restaurantId: rest.id
      },
      getJwtSecret(),
      { expiresIn: '30d' }
    );

    if (req.io) {
      const eventPayload = {
        restaurantId: rest.id,
        name: rest.name,
        phone: rest.phone,
        ownerEmail: rest.ownerEmail,
        verificationStatus: rest.verificationStatus,
        isApproved: rest.isApproved,
        submittedAt: rest.submittedAt,
        restaurant: rest
      };
      req.io.to('admin_room').emit('admin_restaurant_submitted', eventPayload);
      req.io.to('admin_room').emit('restaurant_verification_changed', eventPayload);
      req.io.to(`restaurant_${rest.id}`).emit('restaurant_verification_changed', eventPayload);
    }
  }

  const msg = rest && rest.verificationStatus === 'APPROVED'
    ? 'Restaurant registered successfully!'
    : 'Restaurant registration application submitted! Verification is PENDING Admin approval.';

  return res.json({
    success: true,
    message: msg,
    verificationStatus: rest ? rest.verificationStatus : 'PENDING_APPROVAL',
    restaurant: rest,
    user: user ? {
      id: user.id,
      name: user.name,
      phone: user.phone,
      email: user.email,
      role: 'restaurant',
      restaurantId: rest ? rest.id : null
    } : null,
    token
  });
}

function updateRestaurantLocation(req, res) {
  const { restaurantId, latitude, longitude, address } = req.body;
  const db = readDb();
  const authCheck = verifyRestaurantOwnership(req, restaurantId, db);
  if (!authCheck.authorized) {
    return res.status(authCheck.status).json({ success: false, message: authCheck.message });
  }
  const rest = authCheck.restaurant;

  if (latitude !== undefined && latitude !== null && !isNaN(parseFloat(latitude))) {
    rest.latitude = parseFloat(latitude);
  }
  if (longitude !== undefined && longitude !== null && !isNaN(parseFloat(longitude))) {
    rest.longitude = parseFloat(longitude);
  }
  if (address) {
    rest.address = address;
  }
  writeDb(db);

  return res.json({ success: true, message: 'Restaurant location updated successfully!', restaurant: rest });
}

function addMenuItem(req, res) {
  const { restaurantId, name, description = '', price, rating = 4.5, isVeg = true, category = 'Main Course', image = '' } = req.body;
  if (!name || price === undefined || price === null || price === '') {
    return res.status(400).json({ success: false, message: 'Restaurant ID, item name, and price are required' });
  }

  const db = readDb();
  const authCheck = verifyRestaurantOwnership(req, restaurantId, db);
  if (!authCheck.authorized) {
    return res.status(authCheck.status).json({ success: false, message: authCheck.message });
  }
  const rest = authCheck.restaurant;

  if (!Array.isArray(rest.menu)) {
    rest.menu = [];
  }

  const newItem = {
    id: `m_${Date.now().toString(36)}`,
    name: String(name).trim(),
    description: String(description || '').trim(),
    price: parseFloat(price) || 0,
    rating: parseFloat(rating) || 4.5,
    isVeg: Boolean(isVeg),
    category: category || 'Main Course',
    image: image || '',
    isAvailable: true
  };

  rest.menu.push(newItem);
  writeDb(db);

  if (req.io) {
    req.io.emit('restaurant_menu_updated', { restaurantId: rest.id, item: newItem, menu: rest.menu });
  }

  return res.json({ success: true, message: 'Menu item added successfully', item: newItem, menu: rest.menu, restaurant: rest });
}

function toggleItemAvailability(req, res) {
  const { restaurantId, itemId } = req.body;
  const db = readDb();
  const authCheck = verifyRestaurantOwnership(req, restaurantId, db);
  if (!authCheck.authorized) {
    return res.status(authCheck.status).json({ success: false, message: authCheck.message });
  }
  const rest = authCheck.restaurant;

  const item = (rest.menu || []).find(m => m.id === itemId);
  if (!item) return res.status(404).json({ success: false, message: 'Item not found' });

  item.isAvailable = item.isAvailable === false ? true : false;
  writeDb(db);

  return res.json({ success: true, message: `Item is now ${item.isAvailable ? 'In Stock' : 'Out of Stock'}`, item, menu: rest.menu });
}

function toggleRestaurantStatus(req, res) {
  const { restaurantId } = req.body;
  const db = readDb();
  const authCheck = verifyRestaurantOwnership(req, restaurantId, db);
  if (!authCheck.authorized) {
    return res.status(authCheck.status).json({ success: false, message: authCheck.message });
  }
  const rest = authCheck.restaurant;

  // Restaurant Verification Guard: Unapproved restaurants cannot open
  const isApproved = (rest.verificationStatus === undefined || rest.verificationStatus === 'APPROVED') && rest.isApproved !== false;
  if (!isApproved) {
    return res.status(403).json({
      success: false,
      message: rest.verificationStatus === 'REJECTED'
        ? 'Access denied: Restaurant application was rejected by Admin.'
        : 'Access denied: Restaurant is pending Admin verification and cannot go online.'
    });
  }

  rest.isOpen = rest.isOpen === false ? true : false;
  writeDb(db);

  return res.json({ success: true, message: `Restaurant is now ${rest.isOpen ? 'ONLINE' : 'OFFLINE'}`, isOpen: rest.isOpen, restaurant: rest });
}

module.exports = {
  verifyRestaurantOwnership,
  getAllRestaurants,
  getRestaurantById,
  registerRestaurant,
  updateRestaurantLocation,
  addMenuItem,
  toggleItemAvailability,
  toggleRestaurantStatus
};
