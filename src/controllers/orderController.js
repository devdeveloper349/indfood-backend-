const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { readDb, writeDb } = require('../models/db');
const { generateOrderId, generateInd12DigitId, generateDeliveryOtp, generatePermanentRiderId } = require('../utils/idGenerator');
const { calculateOrderFinancials, calculateRiderPayout } = require('../utils/pricingEngine');
const { getJwtSecret } = require('../config/jwt');
const razorpay = require('../config/razorpay');
const trackingManager = require('../services/trackingManager');
const sessionManager = require('../services/sessionManager');

function safeEmitToRoom(io, room, event, data) {
  if (!io) return;
  if (typeof io.to === 'function') {
    io.to(room).emit(event, data);
  } else if (typeof io.emit === 'function') {
    io.emit(event, data);
  }
}

/**
 * Authenticates request caller using cryptographically verified JWT or verified user session.
 * Does NOT blindly trust unauthenticated headers or query parameters.
 */
function authenticateCaller(req, db) {
  const authHeader = (req.headers && (req.headers['authorization'] || req.headers['x-auth-token'] || req.headers['x-session-token'] || (req.cookies && req.cookies.token))) || '';
  let token = '';
  if (authHeader) {
    if (authHeader.toLowerCase().startsWith('bearer ')) {
      token = authHeader.slice(7).trim();
    } else {
      token = authHeader.trim();
    }
  }

  if (!token) return null;

  // 1. Verify standard HMAC-SHA256 signed JWT
  try {
    const decoded = jwt.verify(token, getJwtSecret());
    if (sessionManager.isTokenRevoked(token, decoded)) {
      return null;
    }
    const validRoles = ['customer', 'rider', 'restaurant', 'admin'];
    if (decoded && (decoded.id || decoded.phone)) {
      // Missing or invalid role is strictly rejected; NEVER default to 'customer'
      if (!decoded.role || !validRoles.includes(decoded.role)) {
        return null;
      }

      let restId = decoded.restaurantId || null;
      if (!restId && decoded.role === 'restaurant' && db) {
        const cleanDecodedPhone = decoded.phone ? String(decoded.phone).replace(/\D/g, '').slice(-10) : '';
        const foundRest = (db.restaurants || []).find(r =>
          (r.userId && decoded.id && r.userId === decoded.id) ||
          (r.ownerId && decoded.id && r.ownerId === decoded.id) ||
          (cleanDecodedPhone && r.phone && String(r.phone).replace(/\D/g, '').slice(-10) === cleanDecodedPhone) ||
          (decoded.email && r.ownerEmail && r.ownerEmail.toLowerCase() === decoded.email.toLowerCase())
        );
        if (foundRest) restId = foundRest.id;
      }

      return {
        userId: decoded.id || null,
        phone: decoded.phone ? String(decoded.phone).replace(/\D/g, '').slice(-10) : '',
        email: decoded.email || '',
        role: decoded.role,
        name: decoded.name || '',
        restaurantId: restId,
        permanentRiderId: decoded.permanentRiderId || null
      };
    }
  } catch (err) {
    // Cryptographic signature verification failed or token expired
  }

  // 2. Admin master secret (Server-to-server)
  const ADMIN_SECRET = process.env.ADMIN_SECRET_KEY;
  if (ADMIN_SECRET && token === ADMIN_SECRET) {
    return {
      userId: 'usr_admin_master',
      phone: '',
      role: 'admin',
      name: 'Master Admin',
      restaurantId: null
    };
  }

  return null;
}

function isCustomerOwnerOfOrder(auth, order) {
  if (!auth || !order) return false;
  if (auth.role === 'admin') return true;
  if (auth.role !== 'customer') return false;
  const orderCustPhone = order.customerPhone ? String(order.customerPhone).replace(/\D/g, '').slice(-10) : '';
  const phoneMatch = Boolean(auth.phone && orderCustPhone && auth.phone === orderCustPhone);
  const idMatch = Boolean(
    auth.userId && order.customerId && (
      order.customerId === auth.userId ||
      (auth.phone && order.customerId === ('cust_' + auth.phone))
    )
  );
  return Boolean(phoneMatch || idMatch);
}

function isAssignedRiderForOrder(auth, order, db) {
  if (!auth || !order) return false;
  if (auth.role === 'admin') return true;
  if (auth.role !== 'rider' || !order.assignedRider) return false;
  const riders = (db && db.riders) || [];
  const riderRecord = riders.find(r =>
    (auth.userId && r.userId === auth.userId) ||
    (auth.phone && r.phone && String(r.phone).replace(/\D/g, '').slice(-10) === auth.phone) ||
    (auth.email && r.email && r.email.toLowerCase() === auth.email.toLowerCase())
  );
  const riderUserId = auth.userId || (riderRecord ? riderRecord.userId : null);
  const riderPermId = auth.permanentRiderId || (riderRecord ? riderRecord.permanentRiderId : null);
  const riderPhone = auth.phone || (riderRecord && riderRecord.phone ? String(riderRecord.phone).replace(/\D/g, '').slice(-10) : null);

  return Boolean(
    (riderUserId && (order.assignedRider.userId === riderUserId || order.assignedRider.permanentRiderId === riderUserId)) ||
    (riderPermId && (order.assignedRider.permanentRiderId === riderPermId || order.assignedRider.userId === riderPermId)) ||
    (riderPhone && order.assignedRider.phone && String(order.assignedRider.phone).replace(/\D/g, '').slice(-10) === riderPhone)
  );
}

function resolveAuthorizedRestaurantId(auth, db) {
  if (!auth || auth.role !== 'restaurant') return null;
  const users = (db && db.users) || [];
  const restaurants = (db && db.restaurants) || [];
  const user = users.find(u => u.id === auth.userId);
  const verifiedRest = restaurants.find(r =>
    (auth.restaurantId && r.id === auth.restaurantId) ||
    (user && user.restaurantId && r.id === user.restaurantId) ||
    (r.userId && auth.userId && r.userId === auth.userId) ||
    (r.ownerId && auth.userId && r.ownerId === auth.userId) ||
    (auth.phone && r.phone && String(r.phone).replace(/\D/g, '').slice(-10) === auth.phone) ||
    (auth.email && r.ownerEmail && r.ownerEmail.toLowerCase() === auth.email.toLowerCase())
  );
  return verifiedRest ? verifiedRest.id : (auth.restaurantId || (user ? user.restaurantId : null));
}

function sanitizeOrderForCustomer(order) {
  if (!order || typeof order !== 'object') return order;
  const clone = { ...order };
  ensureOrderDisplayId(clone);
  delete clone.payloadFingerprint;
  delete clone.idempotencyKey;
  delete clone.razorpaySignature;
  delete clone.riderOfferExpiries;
  if (clone.financials && typeof clone.financials === 'object') {
    const finClone = { ...clone.financials };
    delete finClone.ownerCommission;
    delete finClone.deliveryMargin;
    delete finClone.ownerNetProfit;
    clone.financials = finClone;
  }
  return clone;
}

function ensureOrderDisplayId(order) {
  if (!order || typeof order !== 'object') return order;
  const rawDisplay = order.displayOrderId ? String(order.displayOrderId).trim() : '';
  const rawInd = order.indOrderId ? String(order.indOrderId).trim() : '';

  if (/^\d{12}$/.test(rawDisplay)) {
    order.displayOrderId = rawDisplay;
    if (!/^IND\d{12}$/.test(rawInd)) {
      order.indOrderId = `IND${rawDisplay}`;
    }
    return order;
  }

  if (/^IND\d{12}$/.test(rawInd)) {
    order.displayOrderId = rawInd.slice(3);
    order.indOrderId = rawInd;
    return order;
  }

  const seed = String(order.orderId || '') + String(order.createdAt || '');
  let hash = 5381;
  for (let i = 0; i < seed.length; i++) {
    hash = (((hash << 5) + hash) + seed.charCodeAt(i)) & 0x7fffffff;
  }
  const hashStr = String(hash).padStart(8, '1').slice(-8);
  const numPart = (order.orderId ? String(order.orderId).replace(/\D/g, '') : '1234').padStart(4, '0').slice(-4);
  order.displayOrderId = `${hashStr}${numPart}`;
  order.indOrderId = `IND${order.displayOrderId}`;
  return order;
}

function findOrderByAnyId(orders, rawId) {
  if (!Array.isArray(orders) || !rawId) return null;
  const cleanId = String(rawId).replace(/^#/, '').trim();
  if (!cleanId) return null;
  return orders.find(o =>
    o && (
      o.orderId === cleanId ||
      o.displayOrderId === cleanId ||
      o.indOrderId === cleanId ||
      (cleanId.startsWith('IND') && (o.displayOrderId === cleanId.slice(3) || o.indOrderId === cleanId))
    )
  ) || null;
}

/**
 * Checks whether a rider has arrived at the restaurant (Arrive at Shop) or progressed past arrival.
 * Before arrival, public Order ID and complete customer order/item details are withheld from riders.
 */
function isRiderArrivedForVisibility(order) {
  if (!order || typeof order !== 'object') return false;
  return Boolean(
    order.riderArrivedAtRestaurant ||
    ['RIDER_ARRIVED', 'AT_RESTAURANT', 'HANDED_OVER', 'ON_THE_WAY', 'OUT_FOR_DELIVERY', 'DELIVERED'].includes(order.orderStatus)
  );
}

/**
 * Sanitizes order objects for non-customer parties (riders, restaurants, public feeds, socket broadcasts).
 * Strips sensitive verification secrets (deliveryOtp) to prevent leakage before delivery,
 * while exposing non-secret lockout timing metadata so clients can synchronize countdowns.
 * When options.riderPreArrival is true (and rider has not yet arrived at shop), also withholds
 * public Order IDs and customer food items/order details while preserving restaurant & trip preview fields.
 */
function sanitizeOrderForNonCustomer(order, options = {}) {
  if (!order || typeof order !== 'object') return order;
  const clone = { ...order };
  ensureOrderDisplayId(clone);
  delete clone.deliveryOtp;
  delete clone.payloadFingerprint;
  delete clone.idempotencyKey;
  delete clone.razorpayOrderId;
  delete clone.razorpaySignature;
  delete clone.riderOfferExpiries;

  const now = Date.now();
  const lockUntil = Number(clone.otpLockUntil) || 0;
  if (lockUntil > now) {
    clone.otpLockUntil = lockUntil;
    clone.otpLockRemainingSec = Math.max(1, Math.ceil((lockUntil - now) / 1000));
    clone.otpLockServerTime = now;
    clone.isOtpLocked = true;
  } else {
    clone.otpLockRemainingSec = 0;
    clone.isOtpLocked = false;
  }

  // Expose synchronized 45s offer countdown metadata when available
  const riderKey = options.riderKey || null;
  let offerExpiresAt = null;
  if (riderKey && order.riderOfferExpiries && order.riderOfferExpiries[riderKey] !== undefined) {
    offerExpiresAt = Number(order.riderOfferExpiries[riderKey]);
  } else if (order.targetedRiderExpiresAt && (!riderKey || riderKey === order.targetedRiderPermanentId || riderKey === order.targetedRiderId)) {
    offerExpiresAt = Number(order.targetedRiderExpiresAt);
  }
  if (offerExpiresAt && Number.isFinite(offerExpiresAt)) {
    clone.offerExpiresAt = offerExpiresAt;
    clone.offerServerTime = now;
    clone.offerRemainingSec = Math.max(0, Math.ceil((offerExpiresAt - now) / 1000));
  }

  const hidePreArrival = Boolean(options.riderPreArrival && !isRiderArrivedForVisibility(order));
  if (hidePreArrival) {
    clone.itemCount = Array.isArray(order.items) ? order.items.length : 0;
    clone.preArrivalPrivacyActive = true;
    delete clone.displayOrderId;
    delete clone.indOrderId;
    delete clone.pickupCode;
    delete clone.items;
    delete clone.cookingInstructions;
    delete clone.deliveryInstructions;
    delete clone.customerPhone;
    delete clone.customerName;
    delete clone.customerEmail;
    delete clone.foodTotal;
    delete clone.totalAmount;
    delete clone.grandTotal;
    delete clone.total;
    delete clone.amount;
    delete clone.codAmount;
    delete clone.codCashToCollect;
    delete clone.deliveryFee;
    delete clone.platformFee;
    delete clone.promoCode;
    delete clone.promoDiscount;
  }

  if (options.stripCustomerContact) {
    delete clone.customerPhone;
  }
  if (clone.financials && typeof clone.financials === 'object') {
    const finClone = { ...clone.financials };
    delete finClone.ownerCommission;
    delete finClone.deliveryMargin;
    delete finClone.ownerNetProfit;
    if (options.stripCustomerFees || hidePreArrival) {
      delete finClone.deliveryFee;
      delete finClone.platformFee;
      delete finClone.customerTotalPaid;
    }
    if (hidePreArrival) {
      delete finClone.foodTotal;
      delete finClone.promoDiscount;
      delete finClone.restaurantCommissionPercent;
      delete finClone.restaurantEarning;
      delete finClone.restaurantNetPayout;
    }
    clone.financials = finClone;
  }

  return clone;
}

function sanitizeOrdersForNonCustomer(orders, options = {}) {
  if (!Array.isArray(orders)) return orders;
  return orders.map(o => sanitizeOrderForNonCustomer(o, options));
}

/**
 * Robust rider finder with automatic self-healing
 */
function findOrEnsureRider(db, params = {}) {
  const { riderUserId, riderId, permanentRiderId, riderPhone, phone, email } = params;
  const rawId = String(riderUserId || riderId || permanentRiderId || '').trim();
  const rawPhone = String(riderPhone || phone || (rawId.replace(/\D/g, '').length >= 10 ? rawId : '')).trim();
  const cleanPhone = rawPhone.replace(/\D/g, '').slice(-10);
  const rawEmail = String(email || '').trim().toLowerCase();

  db.riders = db.riders || [];
  let rider = db.riders.find(r => {
    if (!r) return false;
    if (rawId && (r.permanentRiderId === rawId || r.userId === rawId)) return true;
    if (cleanPhone && cleanPhone.length === 10 && r.phone && r.phone.replace(/\D/g, '').slice(-10) === cleanPhone) return true;
    if (rawEmail && r.email && r.email.toLowerCase() === rawEmail) return true;
    if (rawId && r.phone && r.phone === rawId) return true;
    return false;
  });

  if (rider) {
    if (!rider.permanentRiderId) {
      rider.permanentRiderId = generatePermanentRiderId(rider.name || 'Rider');
      writeDb(db);
    }
    return rider;
  }

  // Check in db.users
  db.users = db.users || [];
  const user = db.users.find(u => {
    if (!u) return false;
    if (rawId && u.id === rawId) return true;
    if (cleanPhone && cleanPhone.length === 10 && u.phone && u.phone.replace(/\D/g, '').slice(-10) === cleanPhone) return true;
    if (rawEmail && u.email && u.email.toLowerCase() === rawEmail) return true;
    return false;
  });

  const newPhone = cleanPhone || (user ? user.phone : (rawPhone || '9876543210'));
  const newName = (user ? user.name : '') || (rawId ? rawId.replace(/[^a-zA-Z]/g, '') : '') || 'Delivery Partner';
  const newEmail = (user ? user.email : '') || rawEmail || `${newPhone}@indfood.app`;
  const newUserId = (user ? user.id : '') || (rawId && rawId.startsWith('usr_') ? rawId : `usr_${newPhone}`);
  const permId = generatePermanentRiderId(newName);

  rider = {
    userId: newUserId,
    phone: newPhone,
    email: newEmail,
    name: newName,
    permanentRiderId: permId,
    kycStatus: 'PENDING',
    isOnline: false,
    walletBalance: 0,
    completedTrips: 0,
    bikeNumber: 'BIKE-REG',
    createdAt: new Date().toISOString()
  };
  db.riders.push(rider);
  writeDb(db);
  return rider;
}

function isValidLatLng(lat, lng) {
  if (lat === undefined || lat === null || lat === '' || lng === undefined || lng === null || lng === '') {
    return false;
  }
  const nLat = Number(lat);
  const nLng = Number(lng);
  if (!Number.isFinite(nLat) || !Number.isFinite(nLng)) return false;
  if (nLat < -90 || nLat > 90 || nLng < -180 || nLng > 180) return false;
  if (nLat === 0 && nLng === 0) return false;
  return true;
}

function enrichOrderRestaurantDetails(order, restaurantsMap) {
  if (!order || !restaurantsMap) return;
  const rest = restaurantsMap[order.restaurantId];
  if (!rest) return;
  if (!order.restaurantAddress) order.restaurantAddress = rest.address || '';
  if (!order.restaurantPhone) order.restaurantPhone = rest.phone || '';
  if (!order.restaurantLat && rest.latitude) order.restaurantLat = parseFloat(rest.latitude);
  if (!order.restaurantLng && rest.longitude) order.restaurantLng = parseFloat(rest.longitude);
}

function computeServerRiderTripPreview(order, riderLat, riderLng, settings = {}) {
  let pickupKm = 1.5;
  if (isValidLatLng(riderLat, riderLng) && isValidLatLng(order.restaurantLat, order.restaurantLng)) {
    pickupKm = calculateHaversineDistanceKm(
      Number(riderLat),
      Number(riderLng),
      Number(order.restaurantLat),
      Number(order.restaurantLng)
    );
  } else if (order.financials && order.financials.pickupDistanceKm !== undefined && Number.isFinite(Number(order.financials.pickupDistanceKm))) {
    pickupKm = Math.max(0.5, Number(order.financials.pickupDistanceKm));
  }

  let deliveryKm = Math.max(0.5, Number(order.financials?.deliveryDistanceKm || order.distanceKm) || 2.5);
  if (isValidLatLng(order.restaurantLat, order.restaurantLng) && isValidLatLng(order.customerLat, order.customerLng)) {
    deliveryKm = calculateHaversineDistanceKm(
      Number(order.restaurantLat),
      Number(order.restaurantLng),
      Number(order.customerLat),
      Number(order.customerLng)
    );
  }

  const totalTripKm = Math.round((pickupKm + deliveryKm) * 10) / 10;
  const perKmRate = settings.riderPerKmRate !== undefined ? Number(settings.riderPerKmRate) : 12.00;
  const incentiveActive = settings.riderIncentiveActive !== false;
  const incentiveBonus = incentiveActive ? Number(settings.riderIncentiveBonus !== undefined ? settings.riderIncentiveBonus : 15.00) : 0;
  const payoutSplit = calculateRiderPayout(totalTripKm, 0, false, perKmRate, incentiveBonus, incentiveActive);

  return {
    pickupKm,
    deliveryKm,
    totalTripKm,
    perKmRate: payoutSplit.perKmRate,
    distPay: payoutSplit.distancePay,
    incentiveActive: payoutSplit.incentiveActive,
    incentiveBonus: payoutSplit.incentiveBonus,
    finalPayout: payoutSplit.riderPayout
  };
}

function calculateHaversineDistanceKm(lat1, lon1, lat2, lon2) {
  if (lat1 === undefined || lat1 === null || lon1 === undefined || lon1 === null ||
      lat2 === undefined || lat2 === null || lon2 === undefined || lon2 === null) {
    return 2.5;
  }
  const R = 6371; // Earth radius in km
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
            Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const dist = R * c;
  return Math.max(0.5, Math.round(dist * 10) / 10);
}

/**
 * Generates a deterministic SHA-256 fingerprint for an order request.
 * Normalizes property order, cleans string values, validates prices against
 * the restaurant menu, and sorts items by dish ID to ensure canonical hashing.
 */
function computeOrderPayloadFingerprint({
  customerId,
  customerPhone,
  restaurantId,
  items = [],
  restaurant = null,
  promoCode = '',
  deliveryAddress = '',
  paymentMethod = 'ONLINE'
}) {
  const cleanPhone = String(customerPhone || '').replace(/\D/g, '').slice(-10);
  const cleanCustomerId = String(customerId || ('cust_' + cleanPhone)).trim().toLowerCase();
  const cleanRestaurantId = String(restaurantId || '').trim();
  const cleanDeliveryAddress = String(deliveryAddress || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const cleanPaymentMethod = String(paymentMethod || 'ONLINE').trim().toUpperCase();
  const cleanPromoCode = promoCode ? String(promoCode).trim().toUpperCase() : '';

  // Canonicalize items: validate prices against restaurant menu and sort by dish ID
  const normalizedItems = (Array.isArray(items) ? items : []).map(item => {
    const dishId = String(item.id || '').trim();
    const qty = Math.max(1, parseInt(item.quantity || item.qty || 1, 10));

    // Server-validated item price
    let validatedPrice = parseFloat(item.price || 0);
    if (restaurant && Array.isArray(restaurant.menu)) {
      const menuItem = restaurant.menu.find(m => String(m.id) === dishId);
      if (menuItem && typeof menuItem.price === 'number') {
        validatedPrice = menuItem.price;
      }
    }

    return {
      id: dishId,
      price: Math.round(validatedPrice * 100) / 100,
      quantity: qty
    };
  });

  // Sort deterministically by dish ID
  normalizedItems.sort((a, b) => a.id.localeCompare(b.id));

  // Canonical object with alphabetically sorted keys
  const canonicalObj = {
    customerId: cleanCustomerId,
    customerPhone: cleanPhone,
    deliveryAddress: cleanDeliveryAddress,
    items: normalizedItems,
    paymentMethod: cleanPaymentMethod,
    promoCode: cleanPromoCode,
    restaurantId: cleanRestaurantId
  };

  return crypto.createHash('sha256').update(JSON.stringify(canonicalObj)).digest('hex');
}

// In-memory active idempotency locks to serialize concurrent creation attempts
const activeIdempotencyLocks = new Map();

/**
 * Customer creates an order with server-side Idempotency, SHA-256 Payload Fingerprinting,
 * and Concurrent Duplicate Protection
 */
async function createOrder(req, res) {
  const idempotencyKey = (req.body && req.body.idempotencyKey)
    ? String(req.body.idempotencyKey).trim()
    : (req.headers['x-idempotency-key'] ? String(req.headers['x-idempotency-key']).trim() : null);

  let lockResolver = null;
  let lockRejecter = null;

  try {
    const {
      customerId,
      customerName = 'Customer',
      customerPhone,
      restaurantId,
      items, // array of { id, name, price, quantity }
      deliveryAddress,
      customerLat,
      customerLng,
      distanceKm,
      paymentMethod = 'ONLINE', // 'ONLINE' or 'COD'
      isRainSurge = false,
      promoCode,
      cookingInstructions,
      deliveryInstructions
    } = req.body;

    if (!restaurantId || !items || !items.length) {
      return res.status(400).json({ success: false, message: 'Invalid order parameters: restaurant and items required' });
    }

    if (!customerPhone || customerPhone.toString().trim().length < 10) {
      return res.status(400).json({ success: false, message: 'Customer ka 10-digit mobile number bharna anivarya hai' });
    }

    const db = readDb();

    // Caller Authentication: logged-in customer JWT, ya login-free guest order.
    // Guest mode (login hata diya gaya hai): naam+phone+address se order jata hai,
    // phone se guest customer ban jata hai aur token milta hai taake orders/tracking chale.
    let auth = authenticateCaller(req, db);
    let guestToken = null;
    if (!auth) {
      const guestPhone = customerPhone ? String(customerPhone).replace(/\D/g, '').slice(-10) : '';
      if (guestPhone.length !== 10) {
        return res.status(401).json({
          success: false,
          message: 'Authentication required: Please log in with a valid customer session before placing an order.'
        });
      }
      db.users = db.users || [];
      let guestUser = db.users.find(u => u.role === 'customer' && u.phone && String(u.phone).replace(/\D/g, '').slice(-10) === guestPhone);
      if (!guestUser) {
        guestUser = {
          id: `cust_${guestPhone}`,
          phone: guestPhone,
          name: (customerName || 'Customer').toString().trim() || 'Customer',
          email: `${guestPhone}@indfood.app`,
          role: 'customer',
          createdAt: new Date().toISOString()
        };
        db.users.push(guestUser);
      }
      auth = {
        userId: guestUser.id,
        phone: guestPhone,
        email: guestUser.email || '',
        role: 'customer',
        name: guestUser.name || customerName || '',
        restaurantId: null,
        permanentRiderId: null
      };
      guestToken = jwt.sign(
        { id: guestUser.id, phone: guestPhone, email: guestUser.email || '', role: 'customer', name: guestUser.name || customerName || '' },
        getJwtSecret(),
        { expiresIn: '30d' }
      );
    }
    if (auth.role !== 'customer' && auth.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Forbidden: Only authenticated customer accounts can place orders.'
      });
    }

    const cleanRequestPhone = customerPhone ? String(customerPhone).replace(/\D/g, '').slice(-10) : '';
    if (auth.role !== 'admin') {
      if (auth.phone && cleanRequestPhone && auth.phone !== cleanRequestPhone) {
        return res.status(403).json({
          success: false,
          message: 'Forbidden: You cannot place an order using another customer\'s phone number.'
        });
      }
      if (
        customerId &&
        String(customerId).trim() !== String(auth.userId) &&
        !(auth.phone && String(customerId).trim() === ('cust_' + auth.phone))
      ) {
        return res.status(403).json({
          success: false,
          message: 'Forbidden: You cannot place an order under another customer\'s identity.'
        });
      }
    }

    const verifiedCustomerPhone = auth.role === 'admin'
      ? cleanRequestPhone
      : (auth.phone || cleanRequestPhone);
    const verifiedCustomerId = auth.role === 'admin'
      ? (customerId || (verifiedCustomerPhone ? `cust_${verifiedCustomerPhone}` : 'cust_admin'))
      : (customerId || auth.userId || (verifiedCustomerPhone ? `cust_${verifiedCustomerPhone}` : 'cust_verified'));

    const restaurant = db.restaurants.find(r => r.id === restaurantId);
    if (!restaurant) {
      return res.status(404).json({ success: false, message: 'Restaurant not found' });
    }

    // Restaurant Verification Guard: Pending or rejected restaurants cannot receive customer orders
    const isRestApproved = (restaurant.verificationStatus === undefined || restaurant.verificationStatus === 'APPROVED') && restaurant.isApproved !== false;
    if (!isRestApproved) {
      return res.status(403).json({
        success: false,
        message: restaurant.verificationStatus === 'REJECTED'
          ? 'Cannot place order: This restaurant application was rejected by Admin.'
          : 'Cannot place order: This restaurant is pending Admin verification.'
      });
    }

    // Strict Item & Food Subtotal Validation (Zero Food Subtotal Guard)
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, message: 'Invalid order parameters: at least one item required' });
    }

    let calculatedFoodTotal = 0;
    for (const item of items) {
      if (!item || typeof item !== 'object') {
        return res.status(400).json({ success: false, message: 'Invalid item format' });
      }

      const qty = Number(item.quantity !== undefined ? item.quantity : item.qty);
      if (!Number.isInteger(qty) || qty <= 0 || !Number.isFinite(qty)) {
        return res.status(400).json({
          success: false,
          message: `Invalid item quantity for '${item.name || item.id}': Quantity must be a positive integer.`
        });
      }

      // Recalculate item unit price using trusted server-side menu prices
      let unitPrice = null;
      if (restaurant && Array.isArray(restaurant.menu)) {
        const menuItem = restaurant.menu.find(m => String(m.id) === String(item.id));
        if (menuItem && typeof menuItem.price === 'number' && Number.isFinite(menuItem.price) && menuItem.price > 0) {
          unitPrice = menuItem.price;
        }
      }

      // If item is not in menu by ID, check if client provided a valid positive price
      if (unitPrice === null) {
        const clientPrice = Number(item.price);
        if (!Number.isFinite(clientPrice) || clientPrice <= 0) {
          return res.status(400).json({
            success: false,
            message: `Invalid price for item '${item.name || item.id}': Price must be greater than ₹0.`
          });
        }
        unitPrice = Math.round(clientPrice * 100) / 100;
      }

      item.price = unitPrice;
      item.quantity = qty;
      calculatedFoodTotal += unitPrice * qty;
    }

    calculatedFoodTotal = Math.round(calculatedFoodTotal * 100) / 100;
    if (!Number.isFinite(calculatedFoodTotal) || isNaN(calculatedFoodTotal) || calculatedFoodTotal <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Invalid order: Food subtotal must be greater than ₹0.'
      });
    }

    if (distanceKm !== undefined && (isNaN(Number(distanceKm)) || !Number.isFinite(Number(distanceKm)) || Number(distanceKm) < 0)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid distance parameter.'
      });
    }

    // Generate deterministic SHA-256 payload fingerprint
    const payloadFingerprint = computeOrderPayloadFingerprint({
      customerId: verifiedCustomerId,
      customerPhone: verifiedCustomerPhone,
      restaurantId,
      items,
      restaurant,
      promoCode,
      deliveryAddress,
      paymentMethod
    });

    // --- SERVER-SIDE IDEMPOTENCY & FINGERPRINT VALIDATION ---
    if (idempotencyKey) {
      // 1. Check existing order in DB
      const existingOrder = (db.orders || []).find(o => o.idempotencyKey === idempotencyKey);
      if (existingOrder) {
        // Compute or verify fingerprint of stored order
        const existingFingerprint = existingOrder.payloadFingerprint || computeOrderPayloadFingerprint({
          customerId: existingOrder.customerId,
          customerPhone: existingOrder.customerPhone,
          restaurantId: existingOrder.restaurantId,
          items: existingOrder.items,
          restaurant: (db.restaurants || []).find(r => r.id === existingOrder.restaurantId) || restaurant,
          promoCode: existingOrder.promoCode,
          deliveryAddress: existingOrder.deliveryAddress,
          paymentMethod: existingOrder.paymentMethod
        });

        // Backward compatibility: backfill fingerprint on stored order if missing
        if (!existingOrder.payloadFingerprint) {
          existingOrder.payloadFingerprint = existingFingerprint;
          writeDb(db);
        }

        // Compare fingerprints: reject with 409 Conflict if payload changed
        if (existingFingerprint !== payloadFingerprint) {
          return res.status(409).json({
            success: false,
            message: 'Idempotency conflict: An order already exists for this idempotency key with a different payload.'
          });
        }

        // Exact match: safe idempotent replay
        return res.json({
          success: true,
          isIdempotentReplay: true,
          message: 'Order already created (idempotent replay)',
          order: existingOrder,
          razorpayOrder: existingOrder.razorpayOrderId ? {
            id: existingOrder.razorpayOrderId,
            amount: Math.round(existingOrder.financials.customerTotalPaid * 100),
            currency: 'INR',
            key: process.env.RAZORPAY_KEY_ID || 'rzp_live_TqxS4IwcLyKe3t'
          } : null
        });
      }

      // 2. Check if a concurrent request with the SAME idempotency key is currently processing
      if (activeIdempotencyLocks.has(idempotencyKey)) {
        const inFlight = activeIdempotencyLocks.get(idempotencyKey);

        // Immediate Conflict Rejection if concurrent request has a different payload
        if (inFlight.fingerprint && inFlight.fingerprint !== payloadFingerprint) {
          return res.status(409).json({
            success: false,
            message: 'Idempotency conflict: A concurrent request with this idempotency key is executing with a different payload.'
          });
        }

        try {
          const inFlightOrder = await inFlight.promise;
          return res.json({
            success: true,
            isIdempotentReplay: true,
            message: 'Order already created (concurrent idempotent replay)',
            order: inFlightOrder,
            razorpayOrder: inFlightOrder.razorpayOrderId ? {
              id: inFlightOrder.razorpayOrderId,
              amount: Math.round(inFlightOrder.financials.customerTotalPaid * 100),
              currency: 'INR',
              key: process.env.RAZORPAY_KEY_ID || 'rzp_live_TqxS4IwcLyKe3t'
            } : null
          });
        } catch (concurrentErr) {
          return res.status(500).json({
            success: false,
            message: 'Concurrent order creation failed: ' + concurrentErr.message
          });
        }
      }

      // 3. Synchronously acquire in-flight concurrency lock with fingerprint
      const lockPromise = new Promise((resolve, reject) => {
        lockResolver = resolve;
        lockRejecter = reject;
      });
      activeIdempotencyLocks.set(idempotencyKey, {
        promise: lockPromise,
        fingerprint: payloadFingerprint
      });
    }

    // Dynamic distance calculation based on REAL GPS
    let actualDistanceKm = 2.5;
    if (customerLat !== undefined && customerLng !== undefined && restaurant.latitude && restaurant.longitude) {
      const calcDist = calculateHaversineDistanceKm(
        parseFloat(restaurant.latitude),
        parseFloat(restaurant.longitude),
        parseFloat(customerLat),
        parseFloat(customerLng)
      );
      actualDistanceKm = Math.max(0.1, calcDist);
    } else if (distanceKm && !isNaN(parseFloat(distanceKm)) && parseFloat(distanceKm) > 0) {
      actualDistanceKm = Math.max(0.1, Math.round(parseFloat(distanceKm) * 10) / 10);
    }

    // Strict Serviceability Radius Check: Reject orders beyond max serviceable distance
    // Restaurant-specific deliveryRadiusKm has priority over global setting (default 15.0 km)
    const maxServiceRadius = (restaurant && restaurant.deliveryRadiusKm !== undefined && !isNaN(parseFloat(restaurant.deliveryRadiusKm)))
      ? parseFloat(restaurant.deliveryRadiusKm)
      : (parseFloat(db.settings && db.settings.maxServiceableRadiusKm ? db.settings.maxServiceableRadiusKm : 15.0));

    if (actualDistanceKm > maxServiceRadius) {
      return res.status(400).json({
        success: false,
        message: `Delivery location is outside the restaurant's serviceable radius (${actualDistanceKm.toFixed(1)} km exceeds max ${maxServiceRadius} km). Please choose a nearby restaurant.`
      });
    }

    // Calculate food subtotal from server-validated items
    const foodTotal = calculatedFoodTotal;

    // Calculate exact financial split (Commission, Delivery Fee, Rider Payout, Owner Profit) based on actual KM
    const commissionPercent = (restaurant && typeof restaurant.commissionPercent === 'number')
      ? restaurant.commissionPercent
      : ((db.settings && db.settings.defaultRestaurantCommission) !== undefined ? db.settings.defaultRestaurantCommission : 15);

    const financials = calculateOrderFinancials({
      foodTotal,
      distanceKm: actualDistanceKm,
      commissionPercent,
      isRainSurge
    });

    // Check & apply single-use Promo Code if supplied
    let promoDiscount = 0;
    let appliedPromoCode = null;
    if (promoCode) {
      const cleanCode = promoCode.toString().trim().toUpperCase();
      const promo = (db.promocodes || []).find(p => p.code === cleanCode && p.active !== false);
      if (promo) {
        promo.usedBy = promo.usedBy || [];
        const phoneClean = customerPhone ? customerPhone.toString().trim() : '';
        if (!promo.usedBy.includes(phoneClean) && (!promo.minOrder || foodTotal >= promo.minOrder)) {
          promoDiscount = Math.min(promo.discount, financials.customerTotalPaid);
          financials.customerTotalPaid = Math.max(0, financials.customerTotalPaid - promoDiscount);
          financials.promoDiscount = promoDiscount;
          financials.promoCode = cleanCode;
          appliedPromoCode = cleanCode;
          promo.usedBy.push(phoneClean);
        }
      }
    }

    const orderId = generateOrderId();
    const displayOrderId = generateInd12DigitId();
    const indOrderId = `IND${displayOrderId}`;
    const deliveryOtp = generateDeliveryOtp();
    const pickupCode = displayOrderId.slice(-4) || orderId.replace(/\D/g, '').slice(-4) || deliveryOtp;

    let razorpayOrder = null;

    // If online, initialize Razorpay Order
    if (paymentMethod === 'ONLINE') {
      try {
        const amountInPaise = Math.round(financials.customerTotalPaid * 100);
        razorpayOrder = await razorpay.orders.create({
          amount: amountInPaise,
          currency: 'INR',
          receipt: orderId,
          notes: {
            orderId,
            customerId: customerId || 'guest',
            restaurantName: restaurant.name
          }
        });
      } catch (err) {
        console.error('Razorpay order creation fallback (offline mode):', err.message);
        // Fallback simulated razorpay order if offline/rate-limited
        razorpayOrder = {
          id: `order_${orderId}_live`,
          amount: Math.round(financials.customerTotalPaid * 100),
          currency: 'INR',
          receipt: orderId
        };
      }
    }

    const newOrder = {
      orderId,
      displayOrderId,
      indOrderId,
      idempotencyKey: idempotencyKey || null,
      payloadFingerprint: payloadFingerprint || null,
      customerId: verifiedCustomerId,
      customerName,
      customerPhone: verifiedCustomerPhone,
      restaurantId,
      restaurantName: restaurant.name,
      restaurantAddress: restaurant.address || 'Restaurant Location',
      restaurantPhone: restaurant.phone || '',
      restaurantLat: restaurant.latitude ? parseFloat(restaurant.latitude) : (customerLat ? parseFloat(customerLat) : null),
      restaurantLng: restaurant.longitude ? parseFloat(restaurant.longitude) : (customerLng ? parseFloat(customerLng) : null),
      items,
      deliveryAddress: deliveryAddress || 'Customer Location',
      customerLat: customerLat ? parseFloat(customerLat) : null,
      customerLng: customerLng ? parseFloat(customerLng) : null,
      distanceKm: actualDistanceKm,
      paymentMethod,
      paymentStatus: paymentMethod === 'ONLINE' ? 'PAYMENT_PENDING' : 'COD_PENDING',
      razorpayOrderId: razorpayOrder ? razorpayOrder.id : null,
      financials,
      foodTotal: financials.foodTotal,
      deliveryFee: financials.deliveryFee,
      platformFee: financials.platformFee,
      promoDiscount: promoDiscount || 0,
      totalAmount: financials.customerTotalPaid,
      grandTotal: financials.customerTotalPaid,
      total: financials.customerTotalPaid,
      amount: financials.customerTotalPaid,
      codAmount: (paymentMethod === 'COD') ? financials.customerTotalPaid : 0,
      codCashToCollect: (paymentMethod === 'COD') ? financials.customerTotalPaid : 0,
      orderStatus: paymentMethod === 'ONLINE' ? 'PENDING_PAYMENT' : 'PLACED',
      assignedRider: null,
      riderLat: null,
      riderLng: null,
      cookingInstructions: cookingInstructions || '',
      deliveryInstructions: deliveryInstructions || '',
      promoCode: appliedPromoCode || null,
      promoDiscount: promoDiscount || 0,
      pickupCode,
      deliveryOtp,
      createdAt: new Date().toISOString()
    };

    db.orders.push(newOrder);
    writeDb(db);

    // Resolve in-flight idempotency concurrency lock
    if (idempotencyKey && lockResolver) {
      lockResolver(newOrder);
      setTimeout(() => {
        activeIdempotencyLocks.delete(idempotencyKey);
      }, 15000);
    }

    // If online, do NOT broadcast to restaurant or riders until payment is verified!
    if (paymentMethod !== 'ONLINE' && req.io) {
      const broadcastOrder = sanitizeOrderForNonCustomer(newOrder);
      safeEmitToRoom(req.io, `restaurant_${newOrder.restaurantId}`, 'new_order_restaurant', broadcastOrder);
      safeEmitToRoom(req.io, 'admin_room', 'new_order_restaurant', broadcastOrder);
      safeEmitToRoom(req.io, 'admin_room', 'global_order_update', broadcastOrder);
    }

    return res.json({
      success: true,
      message: 'Order created successfully!',
      order: newOrder,
      customerToken: guestToken || null,
      razorpayOrder: razorpayOrder ? {
        id: razorpayOrder.id,
        amount: razorpayOrder.amount,
        currency: razorpayOrder.currency,
        key: process.env.RAZORPAY_KEY_ID || 'rzp_live_TqxS4IwcLyKe3t'
      } : null
    });
  } catch (error) {
    if (idempotencyKey && lockRejecter) {
      lockRejecter(error);
      activeIdempotencyLocks.delete(idempotencyKey);
    }
    console.error('Create order error:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
}

/**
 * Get order status & tracking details
 */
function getOrderDetails(req, res) {
  const { orderId } = req.params;
  const db = readDb();
  const order = findOrderByAnyId(db.orders, orderId);
  if (!order) {
    return res.status(404).json({ success: false, message: 'Order not found' });
  }

  ensureOrderDisplayId(order);
  const rest = (db.restaurants || []).find(r => r.id === order.restaurantId);
  if (rest) {
    if (!order.restaurantAddress) order.restaurantAddress = rest.address || '';
    if (!order.restaurantPhone) order.restaurantPhone = rest.phone || '';
    if (!order.restaurantLat && rest.latitude) order.restaurantLat = parseFloat(rest.latitude);
    if (!order.restaurantLng && rest.longitude) order.restaurantLng = parseFloat(rest.longitude);
  }

  // Pure RAM Live Location attachment
  const liveLoc = trackingManager.getLocation(order.orderId);
  if (liveLoc) {
    order.riderLat = liveLoc.latitude;
    order.riderLng = liveLoc.longitude;
    order.riderLocationUpdatedAt = liveLoc.updatedAt;
    order.riderLocationStatus = liveLoc.status;
    order.isRiderOnline = liveLoc.isOnline;
  } else {
    // If no fresh GPS received since restart or inactive
    order.riderLocationStatus = (order.riderLat && order.riderLng) ? 'WAITING_FOR_GPS' : 'NO_GPS';
    order.isRiderOnline = false;
  }

  // Ensure consistent amount mapping from verified financial calculation
  const f = order.financials || {};
  const paid = (typeof f.customerTotalPaid === 'number' && !isNaN(f.customerTotalPaid))
    ? f.customerTotalPaid
    : ((typeof order.totalAmount === 'number' && !isNaN(order.totalAmount)) ? order.totalAmount : (order.grandTotal || order.total || 0));
  order.totalAmount = paid;
  order.grandTotal = paid;
  order.total = paid;
  order.amount = paid;
  order.codAmount = (order.paymentMethod === 'COD') ? paid : 0;
  order.codCashToCollect = (order.paymentMethod === 'COD') ? paid : 0;
  order.foodTotal = (typeof f.foodTotal === 'number') ? f.foodTotal : (order.foodTotal || 0);
  order.deliveryFee = (typeof f.deliveryFee === 'number') ? f.deliveryFee : (order.deliveryFee || 0);
  order.platformFee = (typeof f.platformFee === 'number') ? f.platformFee : (order.platformFee || 0);
  order.promoDiscount = (typeof f.promoDiscount === 'number') ? f.promoDiscount : (order.promoDiscount || 0);

  // Authenticate caller: Cryptographically verify token
  const auth = authenticateCaller(req, db);

  if (!auth) {
    return res.status(401).json({
      success: false,
      message: 'Authentication required: You must provide a valid verified token.'
    });
  }

  // 1. Admin access: permitted full order details
  if (auth.role === 'admin') {
    return res.json({ success: true, order });
  }

  // 2. Customer access: role MUST be customer AND must match order's customer phone or customerId
  if (auth.role === 'customer') {
    if (isCustomerOwnerOfOrder(auth, order)) {
      // Verified customer owner can see deliveryOtp and full customer order details (without internal secrets/margins)
      return res.json({ success: true, order: sanitizeOrderForCustomer(order) });
    }

    return res.status(403).json({
      success: false,
      message: "Access denied: You do not have permission to view another customer's order."
    });
  }

  // 3. Rider access: must be genuinely assigned to this order
  if (auth.role === 'rider') {
    if (!isAssignedRiderForOrder(auth, order, db)) {
      return res.status(403).json({
        success: false,
        message: 'Access denied: You are not assigned to this order.'
      });
    }

    // Return sanitized order for rider (deliveryOtp and payment secrets stripped; pre-arrival public ID & items restricted)
    return res.json({
      success: true,
      order: sanitizeOrderForNonCustomer(order, { riderPreArrival: !isRiderArrivedForVisibility(order) })
    });
  }

  // 4. Restaurant access: must belong to the verified restaurant
  if (auth.role === 'restaurant') {
    const verifiedRestId = resolveAuthorizedRestaurantId(auth, db);
    const isRestaurantOwner = Boolean(verifiedRestId && order.restaurantId === verifiedRestId);

    if (!isRestaurantOwner) {
      return res.status(403).json({
        success: false,
        message: 'Access denied: You do not have permission to view orders for another restaurant.'
      });
    }

    // Return sanitized order for restaurant (deliveryOtp and payment secrets stripped)
    return res.json({ success: true, order: sanitizeOrderForNonCustomer(order) });
  }

  // 5. Fallback for any unauthorized role
  return res.status(403).json({
    success: false,
    message: 'Access denied: Unauthorized role.'
  });
}

/**
 * Radar dispatch engine: Selects 1 available on-duty approved rider within area
 * Gives 45-second acceptance window exclusively to that rider before passing to next
 */
function dispatchRadarRider(order, db) {
  if (order.assignedRider) return;

  const now = Date.now();
  if (order.targetedRiderId && order.targetedRiderExpiresAt && order.targetedRiderExpiresAt > now) {
    return; // Current targeted rider still in active 45s countdown
  }

  // Active riders with current uncompleted trips
  const busyRiderIds = new Set();
  db.orders.forEach(o => {
    if (['ON_THE_WAY', 'ACCEPTED_BY_RIDER', 'AT_RESTAURANT', 'HANDED_OVER'].includes(o.orderStatus) && o.assignedRider) {
      busyRiderIds.add(o.assignedRider.userId);
      busyRiderIds.add(o.assignedRider.permanentRiderId);
    }
  });

  const rejectedRiders = order.rejectedRiderIds || [];
  const eligibleRiders = db.riders.filter(r =>
    r.kycStatus === 'APPROVED' &&
    !r.isBlocked &&
    r.isOnline !== false &&
    !busyRiderIds.has(r.userId) &&
    !busyRiderIds.has(r.permanentRiderId) &&
    !rejectedRiders.includes(r.userId) &&
    !rejectedRiders.includes(r.permanentRiderId)
  );

  if (eligibleRiders.length > 0) {
    const selected = eligibleRiders[Math.floor(Math.random() * eligibleRiders.length)];
    order.targetedRiderId = selected.userId;
    order.targetedRiderName = selected.name;
    order.targetedRiderPermanentId = selected.permanentRiderId;
    order.targetedRiderExpiresAt = now + 45000; // 45 seconds
  } else {
    // If all available rejected or only 1 rider in network, cycle back
    if (rejectedRiders.length > 0) {
      order.rejectedRiderIds = [];
      const anyEligible = db.riders.filter(r => r.kycStatus === 'APPROVED' && !r.isBlocked && r.isOnline !== false);
      if (anyEligible.length > 0) {
        const selected = anyEligible[0];
        order.targetedRiderId = selected.userId;
        order.targetedRiderName = selected.name;
        order.targetedRiderPermanentId = selected.permanentRiderId;
        order.targetedRiderExpiresAt = now + 45000;
      }
    } else {
      order.targetedRiderId = null;
      order.targetedRiderExpiresAt = null;
    }
  }
}

/**
 * List orders for customer or restaurant or rider or admin
 * Customer order history strictly requires verified JWT / session authentication.
 */
function listOrders(req, res) {
  const { customerId, restaurantId, riderId, status } = req.query;
  const db = readDb();
  let filtered = [...db.orders];

  if (req.query.availableForRider === 'true') {
    const auth = authenticateCaller(req, db);
    if (!auth) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required: You must provide a valid verified token to access rider trips.'
      });
    }

    if (auth.role !== 'rider' && auth.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Access denied: Only delivery partners can access available rider trips.'
      });
    }

    let rider = null;
    if (auth.role === 'rider') {
      const requestedRiderId = req.query.riderUserId || req.query.riderId;
      const requestedRiderPhone = req.query.riderPhone ? String(req.query.riderPhone).replace(/\D/g, '').slice(-10) : '';
      if (requestedRiderId && requestedRiderId !== auth.permanentRiderId && requestedRiderId !== auth.userId && requestedRiderId !== auth.phone) {
        return res.status(403).json({
          success: false,
          message: 'Access denied: Cannot access trip feed for another delivery partner.'
        });
      }
      if (requestedRiderPhone && auth.phone && requestedRiderPhone !== auth.phone) {
        return res.status(403).json({
          success: false,
          message: 'Access denied: Cannot access trip feed for another delivery partner.'
        });
      }

      rider = findOrEnsureRider(db, {
        riderUserId: auth.userId,
        permanentRiderId: auth.permanentRiderId,
        riderPhone: auth.phone,
        name: auth.name
      });
      if (!rider || rider.isBlocked || rider.kycStatus !== 'APPROVED') {
        return res.status(403).json({
          success: false,
          message: 'Access denied: Only active KYC-approved delivery partners can access available trips.'
        });
      }
    }

    const currentRiderId = auth.role === 'rider'
      ? (rider.permanentRiderId || rider.userId || rider.phone)
      : (req.query.riderUserId || req.query.riderId || '');
    const currentRiderPhone = auth.role === 'rider'
      ? (rider.phone || auth.phone || '')
      : (req.query.riderPhone || '');
    const riderIdentifiers = new Set(
      [currentRiderId, currentRiderPhone, rider?.permanentRiderId, rider?.userId, rider?.phone, auth.userId, auth.permanentRiderId, auth.phone]
        .filter(Boolean)
    );
    const riderOfferKey = rider ? (rider.permanentRiderId || rider.userId || rider.phone) : currentRiderId;
    const now = Date.now();
    let dbDirty = false;

    filtered = filtered.filter(o => {
      // 1. Keep active trips assigned to THIS rider (so active order never disappears when navigating or backing!)
      if (o.assignedRider) {
        const assignedIds = [o.assignedRider.permanentRiderId, o.assignedRider.userId, o.assignedRider.phone].filter(Boolean);
        const matchesThisRider = assignedIds.some(id => riderIdentifiers.has(id));
        if (matchesThisRider) {
          return ['ACCEPTED_BY_RIDER', 'AT_RESTAURANT', 'HANDED_OVER', 'ON_THE_WAY', 'RIDER_ASSIGNED', 'OUT_FOR_DELIVERY', 'READY_FOR_PICKUP'].includes(o.orderStatus);
        }
        return false;
      }

      // 2. Otherwise keep available unassigned orders accepted by restaurant (or ready for pickup)
      if (!['ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP'].includes(o.orderStatus)) return false;

      // If rejected by this rider, don't show
      const rejected = o.rejectedRiderIds || [];
      if (rejected.some(id => riderIdentifiers.has(id))) {
        return false;
      }

      // Rotate expired targeted radar dispatch cleanly
      if (o.targetedRiderId && o.targetedRiderExpiresAt && now >= Number(o.targetedRiderExpiresAt)) {
        dispatchRadarRider(o, db);
        dbDirty = true;
      }

      // Persist & enforce 45-second per-rider offer window across refreshes
      if (riderOfferKey) {
        o.riderOfferExpiries = o.riderOfferExpiries || {};
        if (o.riderOfferExpiries[riderOfferKey] === undefined) {
          const isTargeted = Boolean(
            (rider && ((rider.permanentRiderId && o.targetedRiderPermanentId === rider.permanentRiderId) || (rider.userId && o.targetedRiderId === rider.userId)))
          );
          const targetedExpiry = Number(o.targetedRiderExpiresAt);
          o.riderOfferExpiries[riderOfferKey] = (isTargeted && Number.isFinite(targetedExpiry) && targetedExpiry > now)
            ? targetedExpiry
            : (now + 45000);
          dbDirty = true;
        }
        if (now >= Number(o.riderOfferExpiries[riderOfferKey])) {
          return false;
        }
      }
      return true;
    });

    if (dbDirty) {
      writeDb(db);
    }

    // Enrich orders with restaurant details if missing
    const restaurantsMap = {};
    (db.restaurants || []).forEach(r => { restaurantsMap[r.id] = r; });
    filtered.forEach(o => enrichOrderRestaurantDetails(o, restaurantsMap));

    const queryRiderLat = req.query.riderLat !== undefined ? req.query.riderLat : req.query.latitude;
    const queryRiderLng = req.query.riderLng !== undefined ? req.query.riderLng : req.query.longitude;
    const effRiderLat = isValidLatLng(queryRiderLat, queryRiderLng) ? Number(queryRiderLat) : (rider && isValidLatLng(rider.lastLat, rider.lastLng) ? Number(rider.lastLat) : null);
    const effRiderLng = isValidLatLng(queryRiderLat, queryRiderLng) ? Number(queryRiderLng) : (rider && isValidLatLng(rider.lastLat, rider.lastLng) ? Number(rider.lastLng) : null);
    const settings = db.settings || {};

    const buildAvailableRiderView = (o) => {
      const sanitized = sanitizeOrderForNonCustomer(o, {
        riderKey: riderOfferKey,
        riderPreArrival: true,
        stripCustomerContact: true,
        stripCustomerFees: true
      });
      const preview = computeServerRiderTripPreview(o, effRiderLat, effRiderLng, settings);
      sanitized.financials = {
        ...(sanitized.financials || {}),
        pickupDistanceKm: preview.pickupKm,
        deliveryDistanceKm: preview.deliveryKm,
        totalDistanceKm: preview.totalTripKm,
        distanceKm: preview.totalTripKm,
        riderPerKmRate: preview.perKmRate,
        riderDistancePay: preview.distPay,
        riderIncentive: preview.incentiveBonus,
        riderIncentiveActive: preview.incentiveActive,
        riderPayout: preview.finalPayout
      };
      sanitized.distanceKm = preview.totalTripKm;
      return sanitized;
    };

    const activeOrderForRider = filtered.find(o => o.assignedRider);
    const availableOrders = filtered
      .filter(o => !o.assignedRider && ['ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP'].includes(o.orderStatus))
      .reverse()
      .map(buildAvailableRiderView);

    const sanitizedActive = activeOrderForRider
      ? sanitizeOrderForNonCustomer(activeOrderForRider, {
          riderKey: riderOfferKey,
          riderPreArrival: !isRiderArrivedForVisibility(activeOrderForRider)
        })
      : null;
    const combinedOrders = [
      ...(sanitizedActive ? [sanitizedActive] : []),
      ...availableOrders
    ];

    return res.json({
      success: true,
      orders: combinedOrders,
      availableOrders,
      activeOrderForRider: sanitizedActive
    });
  }

  // Restaurant orders request: Strictly Authenticated & Ownership Verified
  if (restaurantId) {
    const auth = authenticateCaller(req, db);
    if (!auth) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required: You must provide a valid verified token to access restaurant orders.'
      });
    }

    if (auth.role !== 'admin' && auth.role !== 'restaurant') {
      return res.status(403).json({
        success: false,
        message: 'Access denied: Only restaurant partners or admins can access restaurant order feeds.'
      });
    }

    if (auth.role === 'restaurant') {
      const verifiedRestId = resolveAuthorizedRestaurantId(auth, db);
      if (!verifiedRestId || verifiedRestId !== restaurantId) {
        return res.status(403).json({
          success: false,
          message: 'Access denied: You do not have permission to view orders for another restaurant.'
        });
      }
    }

    const restRec = (db.restaurants || []).find(r => r.id === restaurantId);
    const isApproved = !restRec || ((restRec.verificationStatus === undefined || restRec.verificationStatus === 'APPROVED') && restRec.isApproved !== false);
    if (!isApproved) {
      return res.status(403).json({
        success: false,
        message: restRec && restRec.verificationStatus === 'REJECTED'
          ? 'Access denied: Restaurant application was rejected by Admin.'
          : 'Access denied: Restaurant is pending Admin verification and cannot receive or view orders.'
      });
    }

    filtered = filtered.filter(o => o.restaurantId === restaurantId);
    if (status) filtered = filtered.filter(o => o.orderStatus === status);

    const restaurantsMap = {};
    (db.restaurants || []).forEach(r => { restaurantsMap[r.id] = r; });
    filtered.forEach(o => {
      const rest = restaurantsMap[o.restaurantId];
      if (rest) {
        if (!o.restaurantAddress) o.restaurantAddress = rest.address || '';
        if (!o.restaurantPhone) o.restaurantPhone = rest.phone || '';
        if (!o.restaurantLat && rest.latitude) o.restaurantLat = parseFloat(rest.latitude);
        if (!o.restaurantLng && rest.longitude) o.restaurantLng = parseFloat(rest.longitude);
      }
    });

    return res.json({
      success: true,
      orders: sanitizeOrdersForNonCustomer(filtered.reverse())
    });
  }

  // Customer Order History: Strictly Authenticated
  const auth = authenticateCaller(req, db);

  const requestedPhone = req.query.customerPhone || req.query.phone || req.headers['x-customer-phone'];
  const requestedId = req.query.customerId || req.headers['x-customer-id'] || req.headers['x-user-id'];
  const cleanReqPhone = requestedPhone ? String(requestedPhone).replace(/\D/g, '').slice(-10) : '';
  const cleanReqId = requestedId ? String(requestedId).trim() : '';

  // Reject all unauthenticated requests to GET /api/orders
  if (!auth) {
    return res.status(401).json({
      success: false,
      message: 'Authentication required: You must provide a valid verified token to view orders.'
    });
  }

  // Authenticated User: Verify customer ownership
  if (auth.role === 'admin') {
    if (cleanReqId) filtered = filtered.filter(o => o.customerId === cleanReqId);
    if (cleanReqPhone) filtered = filtered.filter(o => o.customerPhone && String(o.customerPhone).replace(/\D/g, '').slice(-10) === cleanReqPhone);
  } else if (auth.role === 'customer') {
    // Customer security: Customer CANNOT view another customer's orders!
    if (cleanReqPhone && auth.phone && cleanReqPhone !== auth.phone) {
      return res.status(403).json({
        success: false,
        message: 'Access denied: You cannot view another customer\'s orders.'
      });
    }
    if (cleanReqId && auth.userId && cleanReqId !== auth.userId && cleanReqId !== ('cust_' + auth.phone)) {
      return res.status(403).json({
        success: false,
        message: 'Access denied: You cannot view another customer\'s orders.'
      });
    }

    // Server-side identity determination: Filter strictly by authenticated credentials
    filtered = filtered.filter(o => {
      const phoneMatch = auth.phone && o.customerPhone && (
        String(o.customerPhone).replace(/\D/g, '').slice(-10) === auth.phone
      );
      const idMatch = auth.userId && (
        o.customerId === auth.userId || o.customerId === ('cust_' + auth.phone)
      );
      return phoneMatch || idMatch;
    });
  } else {
    return res.status(403).json({
      success: false,
      message: 'Access denied: Customer order listing is only accessible to genuine customer owners or admin.'
    });
  }

  if (status) filtered = filtered.filter(o => o.orderStatus === status);

  // Sort orders newest-to-oldest
  filtered.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));

  // Enrich orders with restaurant details if missing
  const restaurantsMap = {};
  (db.restaurants || []).forEach(r => { restaurantsMap[r.id] = r; });
  filtered.forEach(o => {
    ensureOrderDisplayId(o);
    const rest = restaurantsMap[o.restaurantId];
    if (rest) {
      if (!o.restaurantAddress) o.restaurantAddress = rest.address || '';
      if (!o.restaurantPhone) o.restaurantPhone = rest.phone || '';
      if (!o.restaurantLat && rest.latitude) o.restaurantLat = parseFloat(rest.latitude);
      if (!o.restaurantLng && rest.longitude) o.restaurantLng = parseFloat(rest.longitude);
    }

    // Consistent Amount Mapping on all returned orders
    const f = o.financials || {};
    const paid = (typeof f.customerTotalPaid === 'number' && !isNaN(f.customerTotalPaid))
      ? f.customerTotalPaid
      : ((typeof o.totalAmount === 'number' && !isNaN(o.totalAmount)) ? o.totalAmount : (o.grandTotal || o.total || 0));
    o.totalAmount = paid;
    o.grandTotal = paid;
    o.total = paid;
    o.amount = paid;
    o.codAmount = (o.paymentMethod === 'COD') ? paid : 0;
    o.codCashToCollect = (o.paymentMethod === 'COD') ? paid : 0;
    o.foodTotal = (typeof f.foodTotal === 'number') ? f.foodTotal : (o.foodTotal || 0);
    o.deliveryFee = (typeof f.deliveryFee === 'number') ? f.deliveryFee : (o.deliveryFee || 0);
    o.platformFee = (typeof f.platformFee === 'number') ? f.platformFee : (o.platformFee || 0);
    o.promoDiscount = (typeof f.promoDiscount === 'number') ? f.promoDiscount : (o.promoDiscount || 0);
  });

  return res.json({ success: true, orders: filtered });
}

/**
 * Restaurant updates order status (ACCEPTED, PREPARING, READY_FOR_PICKUP) or customer/admin cancel
 */
function updateOrderStatus(req, res) {
  const { orderId, status, prepTime } = req.body;
  const validStatuses = ['ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP', 'CANCELLED'];
  if (!validStatuses.includes(status)) {
    return res.status(400).json({ success: false, message: 'Invalid status update' });
  }

  const db = readDb();
  const auth = authenticateCaller(req, db);
  if (!auth) {
    return res.status(401).json({
      success: false,
      message: 'Authentication required: You must provide a valid verified token.'
    });
  }

  const order = findOrderByAnyId(db.orders, orderId);
  if (!order) {
    return res.status(404).json({ success: false, message: 'Order not found' });
  }

  // Lifecycle guards: DELIVERED or CANCELLED orders cannot be modified
  if (order.orderStatus === 'DELIVERED') {
    return res.status(409).json({
      success: false,
      message: 'Order has already been delivered and completed. Status cannot be modified.',
      order: sanitizeOrderForNonCustomer(order)
    });
  }
  if (order.orderStatus === 'CANCELLED') {
    return res.status(409).json({
      success: false,
      message: 'Order has already been cancelled. Status cannot be modified.',
      order: sanitizeOrderForNonCustomer(order)
    });
  }

  // Role permissions
  if (status === 'CANCELLED') {
    if (auth.role === 'admin') {
      // Admin is fully authorized
    } else if (auth.role === 'customer') {
      const isOwner = Boolean(
        (auth.userId && auth.userId === order.customerId) ||
        (auth.phone && auth.phone === String(order.customerPhone).replace(/\D/g, '').slice(-10))
      );
      if (!isOwner) {
        return res.status(403).json({
          success: false,
          message: 'Access denied: You cannot cancel another customer\'s order.'
        });
      }
      const customerCancellableStatuses = ['PLACED', 'PENDING_PAYMENT'];
      if (!customerCancellableStatuses.includes(order.orderStatus)) {
        return res.status(400).json({
          success: false,
          message: `Cannot cancel order at status '${order.orderStatus}'. Restaurant has already started preparing or dispatched the order.`
        });
      }
    } else if (auth.role === 'restaurant') {
      const ownsOrder = Boolean(
        (auth.restaurantId && auth.restaurantId === order.restaurantId) ||
        (db.restaurants || []).some(r =>
          r.id === order.restaurantId &&
          ((r.ownerEmail && r.ownerEmail.toLowerCase() === (auth.email || '').toLowerCase()) ||
           (r.phone && String(r.phone).replace(/\D/g, '').slice(-10) === auth.phone) ||
           (r.userId && r.userId === auth.userId) ||
           (r.ownerId && r.ownerId === auth.userId))
        )
      );
      if (!ownsOrder) {
        return res.status(403).json({
          success: false,
          message: 'Access denied: You do not have permission to cancel another restaurant\'s order.'
        });
      }
      if (['HANDED_OVER', 'ON_THE_WAY', 'OUT_FOR_DELIVERY'].includes(order.orderStatus)) {
        return res.status(400).json({
          success: false,
          message: 'Cannot cancel order after food has been handed over or picked up by delivery partner.'
        });
      }
    } else {
      return res.status(403).json({
        success: false,
        message: 'Access denied: Delivery partners cannot cancel orders.'
      });
    }
  } else {
    // For ACCEPTED, PREPARING, READY_FOR_PICKUP:
    if (auth.role !== 'admin' && auth.role !== 'restaurant') {
      return res.status(403).json({
        success: false,
        message: 'Access denied: Only restaurant partners or admin can update order preparation status.'
      });
    }

    if (auth.role === 'restaurant') {
      const restRec = (db.restaurants || []).find(r => r.id === order.restaurantId);
      const isApproved = !restRec || ((restRec.verificationStatus === undefined || restRec.verificationStatus === 'APPROVED') && restRec.isApproved !== false);
      if (!isApproved) {
        return res.status(403).json({
          success: false,
          message: restRec && restRec.verificationStatus === 'REJECTED'
            ? 'Access denied: Restaurant application was rejected by Admin.'
            : 'Access denied: Restaurant is pending Admin verification and cannot accept or update orders.'
        });
      }

      const ownsOrder = Boolean(
        (auth.restaurantId && auth.restaurantId === order.restaurantId) ||
        (db.restaurants || []).some(r =>
          r.id === order.restaurantId &&
          ((r.ownerEmail && r.ownerEmail.toLowerCase() === (auth.email || '').toLowerCase()) ||
           (r.phone && String(r.phone).replace(/\D/g, '').slice(-10) === auth.phone) ||
           (r.userId && r.userId === auth.userId) ||
           (r.ownerId && r.ownerId === auth.userId))
        )
      );
      if (!ownsOrder) {
        return res.status(403).json({
          success: false,
          message: 'Access denied: You do not have permission to update orders for another restaurant.'
        });
      }
    }

    if (['HANDED_OVER', 'ON_THE_WAY', 'OUT_FOR_DELIVERY'].includes(order.orderStatus)) {
      return res.status(409).json({
        success: false,
        message: `Cannot revert order status from '${order.orderStatus}' back to '${status}'. Order is already in transit.`,
        order: sanitizeOrderForNonCustomer(order)
      });
    }
  }

  order.orderStatus = status;
  order[`${status.toLowerCase()}At`] = new Date().toISOString();

  if (prepTime) {
    order.prepTimeMinutes = parseInt(prepTime);
    order.estimatedReadyAt = new Date(Date.now() + parseInt(prepTime) * 60000).toISOString();
  }

  if (['ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP'].includes(status)) {
    dispatchRadarRider(order, db);
  }

  if (status === 'CANCELLED') {
    trackingManager.clearLocation(orderId, 'CANCELLED');
  }

  writeDb(db);

  if (req.io) {
    const publicOrder = sanitizeOrderForNonCustomer(order);
    const riderPublicOrder = sanitizeOrderForNonCustomer(order, { riderPreArrival: !isRiderArrivedForVisibility(order) });
    safeEmitToRoom(req.io, `order_${order.orderId}`, 'order_status_updated', publicOrder);
    safeEmitToRoom(req.io, `order_${order.orderId}`, 'order_status_update', publicOrder);
    if (order.restaurantId) {
      safeEmitToRoom(req.io, `restaurant_${order.restaurantId}`, 'order_status_updated', publicOrder);
    }
    if (order.assignedRider && order.assignedRider.userId) {
      safeEmitToRoom(req.io, `rider_${order.assignedRider.userId}`, 'order_status_updated', riderPublicOrder);
    }
    if (['READY_FOR_PICKUP', 'PREPARED'].includes(status)) {
      safeEmitToRoom(req.io, 'riders_approved', 'new_order_available_rider', riderPublicOrder);
    }
    safeEmitToRoom(req.io, 'admin_room', 'order_status_updated', publicOrder);
  }

  return res.json({
    success: true,
    message: `Order status updated to ${status}`,
    order: sanitizeOrderForNonCustomer(order)
  });
}

/**
 * Rider rejects trip: Pass to next available rider in radar radius
 */
function riderRejectOrder(req, res) {
  const { orderId } = req.body;
  if (!orderId) {
    return res.status(400).json({ success: false, message: 'orderId is required' });
  }

  const db = readDb();
  const auth = authenticateCaller(req, db);
  if (!auth) {
    return res.status(401).json({
      success: false,
      message: 'Authentication required: You must provide a valid verified token.'
    });
  }

  if (auth.role !== 'rider' && auth.role !== 'admin') {
    return res.status(403).json({
      success: false,
      message: 'Access denied: Only delivery partners can reject trip assignments.'
    });
  }

  const order = findOrderByAnyId(db.orders, orderId);
  if (!order) {
    return res.status(404).json({ success: false, message: 'Order not found' });
  }

  if (order.orderStatus === 'DELIVERED' || order.orderStatus === 'CANCELLED') {
    return res.status(409).json({
      success: false,
      message: 'Order is closed and cannot be rejected.',
      order: sanitizeOrderForNonCustomer(order, { riderPreArrival: true })
    });
  }

  if (order.assignedRider) {
    return res.status(409).json({
      success: false,
      message: 'Order has already been assigned to a delivery partner and cannot be rejected.',
      order: sanitizeOrderForNonCustomer(order, { riderPreArrival: true })
    });
  }

  const riderUserId = auth.permanentRiderId || auth.userId || auth.phone;
  order.rejectedRiderIds = order.rejectedRiderIds || [];
  const callerIds = [riderUserId, auth.permanentRiderId, auth.userId, auth.phone].filter(Boolean);
  if (callerIds.some(id => order.rejectedRiderIds.includes(id))) {
    return res.json({
      success: true,
      isDuplicate: true,
      message: 'Trip already rejected by this delivery partner.',
      order: sanitizeOrderForNonCustomer(order, { riderPreArrival: true })
    });
  }
  if (riderUserId) {
    order.rejectedRiderIds.push(riderUserId);
  }
  order.riderOfferExpiries = order.riderOfferExpiries || {};
  if (riderUserId) {
    order.riderOfferExpiries[riderUserId] = Date.now() - 1;
  }
  order.targetedRiderId = null;
  order.targetedRiderName = null;
  order.targetedRiderPermanentId = null;
  order.targetedRiderExpiresAt = null;

  trackingManager.clearLocation(orderId, 'REASSIGNED');

  dispatchRadarRider(order, db);
  writeDb(db);

  if (req.io) {
    const publicOrder = sanitizeOrderForNonCustomer(order);
    const riderPublicOrder = sanitizeOrderForNonCustomer(order, { riderPreArrival: true });
    safeEmitToRoom(req.io, `order_${order.orderId}`, 'order_status_updated', publicOrder);
    safeEmitToRoom(req.io, `order_${order.orderId}`, 'order_status_update', publicOrder);
    if (order.restaurantId) {
      safeEmitToRoom(req.io, `restaurant_${order.restaurantId}`, 'order_status_updated', publicOrder);
    }
    if (order.targetedRiderId) {
      safeEmitToRoom(req.io, `rider_${order.targetedRiderId}`, 'new_order_available_rider', riderPublicOrder);
    }
    safeEmitToRoom(req.io, 'riders_approved', 'new_order_available_rider', riderPublicOrder);
    safeEmitToRoom(req.io, 'admin_room', 'order_status_updated', publicOrder);
  }

  return res.json({
    success: true,
    message: 'Trip passed to next available rider in radar network',
    order: sanitizeOrderForNonCustomer(order, { riderPreArrival: true })
  });
}

/**
 * Rider accepts and picks up order
 */
function riderAcceptOrder(req, res) {
  const { orderId } = req.body;
  if (!orderId) {
    return res.status(400).json({ success: false, message: 'orderId is required' });
  }

  const db = readDb();
  const auth = authenticateCaller(req, db);
  if (!auth) {
    return res.status(401).json({
      success: false,
      message: 'Authentication required: You must provide a valid verified token.'
    });
  }

  if (auth.role !== 'rider' && auth.role !== 'admin') {
    return res.status(403).json({
      success: false,
      message: 'Access denied: Only delivery partners can accept orders.'
    });
  }

  const order = findOrderByAnyId(db.orders, orderId);
  if (!order) {
    return res.status(404).json({ success: false, message: 'Order not found' });
  }

  if (order.orderStatus === 'DELIVERED') {
    return res.status(409).json({
      success: false,
      message: 'Order has already been delivered and is closed.',
      order: sanitizeOrderForNonCustomer(order)
    });
  }
  if (order.orderStatus === 'CANCELLED') {
    return res.status(409).json({
      success: false,
      message: 'Order has been cancelled and cannot be accepted.',
      order: sanitizeOrderForNonCustomer(order)
    });
  }

  // Conflict guard: order already accepted by another rider
  const existingAssigned = order.assignedRider;
  const callerPermId = auth.permanentRiderId;
  const callerUserId = auth.userId;
  const callerPhone = auth.phone;

  if (existingAssigned) {
    const isSameRider = Boolean(
      (callerPermId && callerPermId === existingAssigned.permanentRiderId) ||
      (callerUserId && callerUserId === existingAssigned.userId) ||
      (callerPhone && callerPhone === String(existingAssigned.phone).replace(/\D/g, '').slice(-10))
    );
    if (!isSameRider) {
      return res.status(409).json({
        success: false,
        message: 'Order has already been accepted by another delivery partner.',
        order: sanitizeOrderForNonCustomer(order)
      });
    }
    return res.json({
      success: true,
      message: `Order is already assigned to Delivery Partner ${existingAssigned.permanentRiderId}`,
      isDuplicate: true,
      order: sanitizeOrderForNonCustomer(order, { riderPreArrival: !isRiderArrivedForVisibility(order) })
    });
  }

  const rider = findOrEnsureRider(db, {
    riderUserId: auth.userId,
    permanentRiderId: auth.permanentRiderId,
    riderPhone: auth.phone,
    name: auth.name
  });
  if (!rider) {
    return res.status(404).json({ success: false, message: 'Rider not found' });
  }

  // 1. Blocked Rider Enforcement: Blocked riders cannot accept orders
  if (rider.isBlocked) {
    return res.status(403).json({
      success: false,
      message: 'Access denied: Blocked delivery partners cannot accept orders.'
    });
  }

  // 2. KYC Approval Guard: Only Admin-approved riders can accept orders
  if (rider.kycStatus !== 'APPROVED') {
    return res.status(403).json({
      success: false,
      message: 'Access denied: Delivery partner KYC must be approved by Admin before accepting orders.'
    });
  }

  if (!rider.permanentRiderId) {
    rider.permanentRiderId = generatePermanentRiderId(rider.name || 'Rider');
  }

  // Enforce 45-second offer expiration if an offer timestamp was issued to this rider
  const callerOfferKey = rider.permanentRiderId || rider.userId || rider.phone;
  const issuedOfferExpiry = (order.riderOfferExpiries && callerOfferKey && order.riderOfferExpiries[callerOfferKey] !== undefined)
    ? Number(order.riderOfferExpiries[callerOfferKey])
    : ((order.targetedRiderId === rider.userId || (rider.permanentRiderId && order.targetedRiderPermanentId === rider.permanentRiderId)) && order.targetedRiderExpiresAt
        ? Number(order.targetedRiderExpiresAt)
        : null);
  if (issuedOfferExpiry && Number.isFinite(issuedOfferExpiry) && Date.now() > issuedOfferExpiry) {
    return res.status(409).json({
      success: false,
      code: 'OFFER_EXPIRED',
      message: 'Order offer has expired (45-second acceptance window elapsed).'
    });
  }

  // Enrich restaurant coordinates from DB if missing on order
  const restaurantsMap = {};
  (db.restaurants || []).forEach(r => { restaurantsMap[r.id] = r; });
  enrichOrderRestaurantDetails(order, restaurantsMap);

  // Server-authoritative 2-leg Haversine distance & payout (NEVER trust client-supplied distance/payout)
  const rawRiderLat = req.body.riderLat !== undefined ? req.body.riderLat : req.body.latitude;
  const rawRiderLng = req.body.riderLng !== undefined ? req.body.riderLng : req.body.longitude;
  const effRiderLat = isValidLatLng(rawRiderLat, rawRiderLng)
    ? Number(rawRiderLat)
    : (isValidLatLng(rider.lastLat, rider.lastLng) ? Number(rider.lastLat) : null);
  const effRiderLng = isValidLatLng(rawRiderLat, rawRiderLng)
    ? Number(rawRiderLng)
    : (isValidLatLng(rider.lastLat, rider.lastLng) ? Number(rider.lastLng) : null);

  const preview = computeServerRiderTripPreview(order, effRiderLat, effRiderLng, db.settings || {});

  order.assignedRider = {
    userId: rider.userId,
    permanentRiderId: rider.permanentRiderId,
    name: rider.name,
    phone: rider.phone,
    ratings: rider.ratings || 5.0
  };
  order.orderStatus = 'ACCEPTED_BY_RIDER';
  order.acceptedByRiderAt = new Date().toISOString();
  order.riderArrivedAtRestaurant = false;
  order.foodHandedOver = false;
  order.targetedRiderId = null;
  order.targetedRiderName = null;
  order.targetedRiderPermanentId = null;
  order.targetedRiderExpiresAt = null;

  // Clear any prior tracking session for clean start with new assigned rider
  trackingManager.clearLocation(orderId, 'REASSIGNED');

  order.financials = order.financials || {};
  order.financials.pickupDistanceKm = preview.pickupKm;
  order.financials.deliveryDistanceKm = preview.deliveryKm;
  order.financials.totalDistanceKm = preview.totalTripKm;
  order.financials.distanceKm = preview.totalTripKm;
  order.financials.riderPerKmRate = preview.perKmRate;
  order.financials.riderDistancePay = preview.distPay;
  order.financials.riderIncentive = preview.incentiveBonus;
  order.financials.riderIncentiveActive = preview.incentiveActive;
  order.financials.riderPayout = preview.finalPayout;
  order.distanceKm = preview.totalTripKm;

  writeDb(db);

  if (req.io) {
    const publicOrder = sanitizeOrderForNonCustomer(order);
    const riderPublicOrder = sanitizeOrderForNonCustomer(order, { riderPreArrival: !isRiderArrivedForVisibility(order) });
    safeEmitToRoom(req.io, `order_${order.orderId}`, 'order_status_updated', publicOrder);
    safeEmitToRoom(req.io, `order_${order.orderId}`, 'order_status_update', publicOrder);
    if (order.restaurantId) {
      safeEmitToRoom(req.io, `restaurant_${order.restaurantId}`, 'order_status_updated', publicOrder);
    }
    if (order.assignedRider && order.assignedRider.userId) {
      safeEmitToRoom(req.io, `rider_${order.assignedRider.userId}`, 'order_status_updated', riderPublicOrder);
    }
    if (order.assignedRider && order.assignedRider.permanentRiderId) {
      safeEmitToRoom(req.io, `rider_${order.assignedRider.permanentRiderId}`, 'order_status_updated', riderPublicOrder);
    }
    safeEmitToRoom(req.io, 'riders_approved', 'order_taken', { orderId: order.orderId });
    safeEmitToRoom(req.io, 'admin_room', 'order_status_updated', publicOrder);
  }

  return res.json({
    success: true,
    message: `Order assigned to Delivery Partner ${rider.permanentRiderId}`,
    order: sanitizeOrderForNonCustomer(order, { riderPreArrival: !isRiderArrivedForVisibility(order) })
  });
}

/**
 * Rider arrives at restaurant (within 100 meters or verified)
 * Unlocks the secret Order ID so rider can tell the restaurant staff
 */
function riderArriveRestaurant(req, res) {
  const { orderId } = req.body;
  if (!orderId) {
    return res.status(400).json({ success: false, message: 'orderId is required' });
  }

  const db = readDb();
  const auth = authenticateCaller(req, db);
  if (!auth) {
    return res.status(401).json({
      success: false,
      message: 'Authentication required: You must provide a valid verified token.'
    });
  }

  if (auth.role !== 'rider' && auth.role !== 'admin') {
    return res.status(403).json({
      success: false,
      message: 'Access denied: Only delivery partners or admin can mark arrival.'
    });
  }

  const order = findOrderByAnyId(db.orders, orderId);
  if (!order) {
    return res.status(404).json({ success: false, message: 'Order not found' });
  }

  const assigned = order.assignedRider;
  if (!assigned) {
    return res.status(400).json({
      success: false,
      message: 'Order has not been assigned to any delivery partner yet.'
    });
  }

  if (auth.role === 'rider') {
    const assignedUser = String(assigned.userId || '').trim();
    const assignedPerm = String(assigned.permanentRiderId || '').trim();
    const assignedPhone = String(assigned.phone || '').trim().replace(/\D/g, '').slice(-10);
    const authPhone = auth.phone ? String(auth.phone).replace(/\D/g, '').slice(-10) : '';

    const isMatch = (auth.userId && auth.userId === assignedUser) ||
                    (auth.permanentRiderId && auth.permanentRiderId === assignedPerm) ||
                    (authPhone && authPhone === assignedPhone);

    if (!isMatch) {
      return res.status(403).json({
        success: false,
        message: 'Access denied: You are not the assigned delivery partner for this order.'
      });
    }
  }

  if (order.orderStatus === 'DELIVERED') {
    return res.status(409).json({
      success: false,
      message: 'Invalid transition: Order has already been delivered.',
      order: sanitizeOrderForNonCustomer(order)
    });
  }
  if (order.orderStatus === 'CANCELLED') {
    return res.status(409).json({
      success: false,
      message: 'Invalid transition: Cannot mark arrival for a cancelled order.',
      order: sanitizeOrderForNonCustomer(order)
    });
  }

  if (order.riderArrivedAtRestaurant || ['AT_RESTAURANT', 'HANDED_OVER', 'ON_THE_WAY'].includes(order.orderStatus)) {
    return res.json({
      success: true,
      message: 'Rider arrival already recorded. Order ID unlocked!',
      isDuplicate: true,
      order: sanitizeOrderForNonCustomer(order)
    });
  }

  order.orderStatus = 'AT_RESTAURANT';
  order.riderArrivedAtRestaurant = true;
  order.riderArrivedAt = new Date().toISOString();

  writeDb(db);

  if (req.io) {
    const publicOrder = sanitizeOrderForNonCustomer(order);
    safeEmitToRoom(req.io, `order_${order.orderId}`, 'order_status_updated', publicOrder);
    safeEmitToRoom(req.io, `order_${order.orderId}`, 'order_status_update', publicOrder);
    if (order.restaurantId) {
      safeEmitToRoom(req.io, `restaurant_${order.restaurantId}`, 'order_status_updated', publicOrder);
    }
    if (order.assignedRider && order.assignedRider.userId) {
      safeEmitToRoom(req.io, `rider_${order.assignedRider.userId}`, 'order_status_updated', publicOrder);
    }
    if (order.assignedRider && order.assignedRider.permanentRiderId) {
      safeEmitToRoom(req.io, `rider_${order.assignedRider.permanentRiderId}`, 'order_status_updated', publicOrder);
    }
    safeEmitToRoom(req.io, 'admin_room', 'order_status_updated', publicOrder);
  }

  return res.json({
    success: true,
    message: 'Rider arrived at restaurant. Order ID unlocked!',
    order: sanitizeOrderForNonCustomer(order)
  });
}

/**
 * Restaurant confirms the Order ID and hands over food to rider
 */
function restaurantConfirmHandover(req, res) {
  const { orderId } = req.body;
  if (!orderId) {
    return res.status(400).json({ success: false, message: 'orderId is required' });
  }

  const db = readDb();
  const auth = authenticateCaller(req, db);
  if (!auth) {
    return res.status(401).json({
      success: false,
      message: 'Authentication required: You must provide a valid verified token.'
    });
  }

  if (auth.role !== 'restaurant' && auth.role !== 'admin') {
    return res.status(403).json({
      success: false,
      message: 'Access denied: Only restaurant partners or admin can confirm food handover.'
    });
  }

  const order = findOrderByAnyId(db.orders, orderId);
  if (!order) {
    return res.status(404).json({ success: false, message: 'Order not found' });
  }

  if (auth.role === 'restaurant') {
    const ownsOrder = Boolean(
      (auth.restaurantId && auth.restaurantId === order.restaurantId) ||
      (db.restaurants || []).some(r =>
        r.id === order.restaurantId &&
        ((r.ownerEmail && r.ownerEmail.toLowerCase() === (auth.email || '').toLowerCase()) ||
         (r.phone && String(r.phone).replace(/\D/g, '').slice(-10) === auth.phone) ||
         (r.userId && r.userId === auth.userId))
      )
    );

    if (!ownsOrder) {
      return res.status(403).json({
        success: false,
        message: 'Access denied: You do not have permission to confirm handover for another restaurant\'s order.'
      });
    }
  }

  if (order.orderStatus === 'DELIVERED') {
    return res.status(409).json({
      success: false,
      message: 'Invalid transition: Cannot handover an already delivered order.',
      order: sanitizeOrderForNonCustomer(order)
    });
  }
  if (order.orderStatus === 'CANCELLED') {
    return res.status(409).json({
      success: false,
      message: 'Invalid transition: Cannot handover a cancelled order.',
      order: sanitizeOrderForNonCustomer(order)
    });
  }

  if (order.foodHandedOver || order.orderStatus === 'HANDED_OVER' || order.orderStatus === 'ON_THE_WAY') {
    return res.json({
      success: true,
      message: 'Food handover already confirmed.',
      isDuplicate: true,
      order: sanitizeOrderForNonCustomer(order)
    });
  }

  order.foodHandedOver = true;
  order.handedOverAt = new Date().toISOString();
  order.orderStatus = 'HANDED_OVER';

  writeDb(db);

  if (req.io) {
    const publicOrder = sanitizeOrderForNonCustomer(order);
    safeEmitToRoom(req.io, `order_${order.orderId}`, 'order_status_updated', publicOrder);
    safeEmitToRoom(req.io, `order_${order.orderId}`, 'order_status_update', publicOrder);
    if (order.restaurantId) {
      safeEmitToRoom(req.io, `restaurant_${order.restaurantId}`, 'order_status_updated', publicOrder);
    }
    if (order.assignedRider && order.assignedRider.userId) {
      safeEmitToRoom(req.io, `rider_${order.assignedRider.userId}`, 'order_status_updated', publicOrder);
    }
    if (order.assignedRider && order.assignedRider.permanentRiderId) {
      safeEmitToRoom(req.io, `rider_${order.assignedRider.permanentRiderId}`, 'order_status_updated', publicOrder);
    }
    safeEmitToRoom(req.io, 'admin_room', 'order_status_updated', publicOrder);
  }

  return res.json({
    success: true,
    message: 'Food handover confirmed to Delivery Partner!',
    order: sanitizeOrderForNonCustomer(order)
  });
}

/**
 * Rider confirms food pickup from restaurant -> Navigation to customer begins
 */
function riderPickupOrder(req, res) {
  const { orderId } = req.body;
  if (!orderId) {
    return res.status(400).json({ success: false, message: 'orderId is required' });
  }

  const db = readDb();
  const auth = authenticateCaller(req, db);
  if (!auth) {
    return res.status(401).json({
      success: false,
      message: 'Authentication required: You must provide a valid verified token.'
    });
  }

  if (auth.role !== 'rider' && auth.role !== 'admin') {
    return res.status(403).json({
      success: false,
      message: 'Access denied: Only delivery partners or admin can confirm order pickup.'
    });
  }

  const order = findOrderByAnyId(db.orders, orderId);
  if (!order) {
    return res.status(404).json({ success: false, message: 'Order not found' });
  }

  const assigned = order.assignedRider;
  if (!assigned) {
    return res.status(400).json({
      success: false,
      message: 'Order has not been assigned to any delivery partner yet.'
    });
  }

  if (auth.role === 'rider') {
    const assignedUser = String(assigned.userId || '').trim();
    const assignedPerm = String(assigned.permanentRiderId || '').trim();
    const assignedPhone = String(assigned.phone || '').trim().replace(/\D/g, '').slice(-10);
    const authPhone = auth.phone ? String(auth.phone).replace(/\D/g, '').slice(-10) : '';

    const isMatch = (auth.userId && auth.userId === assignedUser) ||
                    (auth.permanentRiderId && auth.permanentRiderId === assignedPerm) ||
                    (authPhone && authPhone === assignedPhone);

    if (!isMatch) {
      return res.status(403).json({
        success: false,
        message: 'Access denied: You are not the assigned delivery partner for this order.'
      });
    }
  }

  if (order.orderStatus === 'DELIVERED') {
    return res.status(409).json({
      success: false,
      message: 'Invalid transition: Cannot pick up an already delivered order.',
      order: sanitizeOrderForNonCustomer(order)
    });
  }
  if (order.orderStatus === 'CANCELLED') {
    return res.status(409).json({
      success: false,
      message: 'Invalid transition: Cannot pick up a cancelled order.',
      order: sanitizeOrderForNonCustomer(order)
    });
  }

  if (order.orderStatus === 'ON_THE_WAY' && order.pickedUpAt) {
    return res.json({
      success: true,
      message: 'Order already picked up and on the way.',
      isDuplicate: true,
      order: sanitizeOrderForNonCustomer(order)
    });
  }

  order.orderStatus = 'ON_THE_WAY';
  order.foodHandedOver = true;
  order.pickedUpAt = new Date().toISOString();

  writeDb(db);

  if (req.io) {
    const publicOrder = sanitizeOrderForNonCustomer(order);
    safeEmitToRoom(req.io, `order_${order.orderId}`, 'order_status_updated', publicOrder);
    safeEmitToRoom(req.io, `order_${order.orderId}`, 'order_status_update', publicOrder);
    if (order.restaurantId) {
      safeEmitToRoom(req.io, `restaurant_${order.restaurantId}`, 'order_status_updated', publicOrder);
    }
    if (order.assignedRider && order.assignedRider.userId) {
      safeEmitToRoom(req.io, `rider_${order.assignedRider.userId}`, 'order_status_updated', publicOrder);
    }
    if (order.assignedRider && order.assignedRider.permanentRiderId) {
      safeEmitToRoom(req.io, `rider_${order.assignedRider.permanentRiderId}`, 'order_status_updated', publicOrder);
    }
    safeEmitToRoom(req.io, 'admin_room', 'order_status_updated', publicOrder);
  }

  return res.json({
    success: true,
    message: 'Order picked up! Navigation to Customer active.',
    order: sanitizeOrderForNonCustomer(order)
  });
}

/**
 * Generate Dynamic Razorpay QR for COD orders at delivery
 */
async function generateCodQr(req, res) {
  try {
    const { orderId } = req.body || {};
    if (!orderId) {
      return res.status(400).json({ success: false, message: 'orderId is required' });
    }
    const db = readDb();
    const auth = authenticateCaller(req, db);
    if (!auth) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required: Please log in to generate COD payment QR.'
      });
    }
    if (auth.role !== 'admin' && auth.role !== 'rider') {
      return res.status(403).json({
        success: false,
        message: 'Access denied: Only assigned delivery partners or admins can generate COD payment QR.'
      });
    }

    const order = findOrderByAnyId(db.orders, orderId);
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    if (auth.role === 'rider' && !isAssignedRiderForOrder(auth, order, db)) {
      return res.status(403).json({
        success: false,
        message: 'Access denied: You are not assigned to this order.'
      });
    }

    const totalPaid = (order.financials && typeof order.financials.customerTotalPaid === 'number' && !isNaN(order.financials.customerTotalPaid))
      ? order.financials.customerTotalPaid
      : ((typeof order.totalAmount === 'number' && !isNaN(order.totalAmount)) ? order.totalAmount : 0);
    const amountInPaise = Math.round(totalPaid * 100);

    // Reuse existing link if already generated and valid
    if (order.codPaymentLinkId && order.codPaymentLinkUrl) {
      try {
        const existingPlink = await razorpay.paymentLink.fetch(order.codPaymentLinkId);
        if (existingPlink && existingPlink.status === 'paid') {
          order.paymentStatus = 'PAID_ONLINE_COD';
          writeDb(db);
          return res.json({
            success: true,
            isPaid: true,
            orderId: order.orderId,
            amount: totalPaid,
            message: 'Payment already received!'
          });
        }
        const settings = db.settings || {};
        const businessUpiId = settings.businessUpiId || process.env.BUSINESS_UPI_ID || 'INDFood@upi';
        const businessName = settings.businessName || process.env.BUSINESS_NAME || 'INDFood';
        const upiUri = `upi://pay?pa=${businessUpiId}&pn=${encodeURIComponent(businessName)}&mc=5812&mode=02&purpose=00&orgid=159001&tr=${order.orderId}&tn=INDFood-Order-${order.orderId}&am=${totalPaid}&cu=INR`;
        const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=300x300&margin=10&data=${encodeURIComponent(upiUri)}`;
        return res.json({
          success: true,
          isPaid: false,
          orderId: order.orderId,
          amount: totalPaid,
          paymentLinkId: order.codPaymentLinkId,
          paymentUrl: order.codPaymentLinkUrl,
          qrUrl,
          upiUri,
          businessName,
          businessUpiId
        });
      } catch (e) {
        // regenerate if expired or invalid
      }
    }

    let plink = null;
    let customerPhone = (order.customerPhone || '').toString().replace(/\D/g, '');
    if (customerPhone.length > 10 && customerPhone.startsWith('91')) customerPhone = customerPhone.slice(2);
    if (customerPhone.length > 10 && customerPhone.startsWith('0')) customerPhone = customerPhone.slice(1);
    if (customerPhone.length > 10) customerPhone = customerPhone.slice(-10);
    if (!customerPhone || customerPhone.length !== 10) customerPhone = '9826012345';

    try {
      plink = await razorpay.paymentLink.create({
        amount: amountInPaise,
        currency: 'INR',
        accept_partial: false,
        description: `Order #${order.orderId} Delivery Payment`,
        customer: {
          name: order.customerName || 'Customer',
          contact: customerPhone
        },
        notify: { sms: false, email: false },
        notes: {
          orderId: order.orderId,
          source: 'rider_app_cod_qr'
        }
      });
    } catch (err) {
      console.error('Razorpay Payment Link creation error:', err.message);
    }

    const payUrl = plink ? plink.short_url : `https://rzp.io/i/${order.orderId}`;
    const settings = db.settings || {};
    const businessUpiId = settings.businessUpiId || process.env.BUSINESS_UPI_ID || 'INDFood@upi';
    const businessName = settings.businessName || process.env.BUSINESS_NAME || 'INDFood';
    const upiUri = `upi://pay?pa=${businessUpiId}&pn=${encodeURIComponent(businessName)}&mc=5812&mode=02&purpose=00&orgid=159001&tr=${order.orderId}&tn=INDFood-Order-${order.orderId}&am=${totalPaid}&cu=INR`;
    const qrData = upiUri;
    const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=300x300&margin=10&data=${encodeURIComponent(qrData)}`;

    order.codPaymentLinkId = plink ? plink.id : `plink_sim_${order.orderId}`;
    order.codPaymentLinkUrl = payUrl;
    writeDb(db);

    return res.json({
      success: true,
      isPaid: order.paymentStatus === 'PAID_ONLINE_COD',
      orderId: order.orderId,
      amount: totalPaid,
      paymentLinkId: order.codPaymentLinkId,
      paymentUrl: payUrl,
      qrUrl,
      upiUri,
      businessName,
      businessUpiId
    });
  } catch (err) {
    console.error('generateCodQr error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
}

/**
 * Check if the COD dynamic Razorpay QR has been paid
 */
async function checkCodQrPayment(req, res) {
  try {
    const { orderId } = req.body || {};
    if (!orderId) {
      return res.status(400).json({ success: false, message: 'orderId is required' });
    }
    const db = readDb();
    const auth = authenticateCaller(req, db);
    if (!auth) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required: Please log in to check COD payment status.'
      });
    }
    if (!['admin', 'rider', 'customer'].includes(auth.role)) {
      return res.status(403).json({
        success: false,
        message: 'Access denied: Unauthorized role for COD payment check.'
      });
    }

    const order = findOrderByAnyId(db.orders, orderId);
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    const isAuthorized =
      auth.role === 'admin' ||
      (auth.role === 'rider' && isAssignedRiderForOrder(auth, order, db)) ||
      (auth.role === 'customer' && isCustomerOwnerOfOrder(auth, order));

    if (!isAuthorized) {
      return res.status(403).json({
        success: false,
        message: 'Access denied: You do not have permission to check payment status for this order.'
      });
    }

    if (order.paymentStatus === 'PAID_ONLINE_COD' || order.paymentStatus === 'PAID') {
      return res.json({
        success: true,
        isPaid: true,
        amount: (order.financials && order.financials.customerTotalPaid) || 0,
        orderId: order.orderId
      });
    }

    let isPaid = false;
    if (order.codPaymentLinkId && !order.codPaymentLinkId.startsWith('plink_sim_')) {
      try {
        const plink = await razorpay.paymentLink.fetch(order.codPaymentLinkId);
        if (plink && (plink.status === 'paid' || plink.amount_paid >= plink.amount)) {
          isPaid = true;
        }
      } catch (err) {
        console.error('Error fetching razorpay payment link:', err.message);
      }
    }

    if (isPaid) {
      order.paymentStatus = 'PAID_ONLINE_COD';
      writeDb(db);

      if (req.io) {
        safeEmitToRoom(req.io, `order_${order.orderId}`, 'cod_payment_success', {
          orderId: order.orderId,
          amount: (order.financials && order.financials.customerTotalPaid) || 0
        });
        if (order.assignedRider && order.assignedRider.userId) {
          safeEmitToRoom(req.io, `rider_${order.assignedRider.userId}`, 'cod_payment_success', {
            orderId: order.orderId,
            amount: (order.financials && order.financials.customerTotalPaid) || 0
          });
        }
        safeEmitToRoom(req.io, 'admin_room', 'cod_payment_success', {
          orderId: order.orderId,
          amount: (order.financials && order.financials.customerTotalPaid) || 0
        });
      }

      return res.json({
        success: true,
        isPaid: true,
        amount: (order.financials && order.financials.customerTotalPaid) || 0,
        orderId: order.orderId
      });
    }

    return res.json({
      success: true,
      isPaid: false,
      amount: (order.financials && order.financials.customerTotalPaid) || 0,
      orderId: order.orderId
    });
  } catch (err) {
    console.error('checkCodQrPayment error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
}

/**
 * Unified Secure Delivery Completion with Cryptographic OTP Verification
 * Required by both:
 * 1) POST /api/orders/verify-otp
 * 2) POST /api/orders/deliver
 * 
 * Strict Protections:
 * - 4-digit exact OTP match (crypto/constant-time compare)
 * - Assigned rider identity authentication (prevents rider impersonation)
 * - Persistent 60-second lockout after 5 failed attempts
 * - Idempotency & Replay attack defense (rejects already DELIVERED orders)
 * - Status gating (must be in transit/pickup)
 * - Atomic financial transaction (single wallet credit/debit)
 */
function completeDelivery(req, res) {
  const { orderId, riderUserId, paymentType = 'CASH', deliveryProofPhoto, otp } = req.body;
  if (!orderId) {
    return res.status(400).json({ success: false, message: 'orderId is required' });
  }

  const db = readDb();
  const order = findOrderByAnyId(db.orders, orderId);
  if (!order) {
    return res.status(404).json({ success: false, message: 'Order not found' });
  }

  // 1. Idempotency & Replay Attack Defense
  if (order.orderStatus === 'DELIVERED') {
    return res.status(409).json({
      success: false,
      message: 'Order has already been delivered and completed. Duplicate requests rejected.',
      order: sanitizeOrderForNonCustomer(order)
    });
  }
  if (order.orderStatus === 'CANCELLED') {
    return res.status(409).json({
      success: false,
      message: 'Order has been cancelled and delivery cannot be completed.',
      order: sanitizeOrderForNonCustomer(order)
    });
  }

  // 2. Status Gating: Must be active for delivery
  const validDeliveryStatuses = [
    'ON_THE_WAY',
    'OUT_FOR_DELIVERY',
    'HANDED_OVER',
    'ACCEPTED_BY_RIDER',
    'AT_RESTAURANT',
    'READY_FOR_PICKUP'
  ];
  if (!validDeliveryStatuses.includes(order.orderStatus)) {
    return res.status(400).json({
      success: false,
      message: `Delivery cannot be completed. Inactive order status: ${order.orderStatus}`
    });
  }

  // 3. Authenticated Assigned Rider Identity Verification
  const auth = authenticateCaller(req, db);
  if (!auth) {
    return res.status(401).json({
      success: false,
      message: 'Authentication required: You must provide a valid verified token.'
    });
  }

  if (auth.role !== 'rider' && auth.role !== 'admin') {
    return res.status(403).json({
      success: false,
      message: 'Access denied: Only assigned delivery partner or admin can complete delivery.'
    });
  }

  const assigned = order.assignedRider;
  if (!assigned) {
    return res.status(400).json({ success: false, message: 'No delivery partner assigned to this order' });
  }

  if (auth.role === 'rider') {
    const assignedUser = String(assigned.userId || '').trim();
    const assignedPerm = String(assigned.permanentRiderId || '').trim();
    const assignedPhone = String(assigned.phone || '').trim().replace(/\D/g, '').slice(-10);
    const authPhone = auth.phone ? String(auth.phone).replace(/\D/g, '').slice(-10) : '';

    const isAuthorized = Boolean(
      (auth.userId && auth.userId === assignedUser) ||
      (auth.permanentRiderId && auth.permanentRiderId === assignedPerm) ||
      (authPhone && authPhone === assignedPhone)
    );

    if (!isAuthorized) {
      return res.status(403).json({
        success: false,
        message: 'Unauthorized: You are not the assigned delivery partner for this order'
      });
    }
  }

  // 4. Brute-Force Rate Limiting & Exact 60-Second Lockout
  const OTP_LOCKOUT_SECONDS = 60;
  const OTP_LOCKOUT_MS = OTP_LOCKOUT_SECONDS * 1000;
  const now = Date.now();
  if (order.otpLockUntil && now < order.otpLockUntil) {
    const remainingSec = Math.max(1, Math.ceil((order.otpLockUntil - now) / 1000));
    return res.status(429).json({
      success: false,
      message: `Too many wrong OTP attempts! Order delivery is locked. Please wait ${remainingSec}s before retrying.`,
      retryAfterSeconds: remainingSec,
      otpLockUntil: order.otpLockUntil,
      serverTime: now,
      lockoutDurationSeconds: OTP_LOCKOUT_SECONDS,
      attemptsRemaining: 0,
      isLocked: true
    });
  }

  // If a prior lockout expired, reset failed attempt counter cleanly for the next window
  if (order.otpLockUntil && now >= order.otpLockUntil) {
    order.otpFailedAttempts = 0;
    order.otpLockUntil = null;
  }

  // 5. Strict 4-Digit OTP Format & Verification
  const rawOtp = String(otp || req.body.deliveryOtp || '').trim();
  if (!rawOtp) {
    return res.status(400).json({
      success: false,
      message: 'Delivery OTP is required to complete delivery'
    });
  }

  if (!/^\d{4}$/.test(rawOtp)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid OTP format: 4-digit numeric code required'
    });
  }

  const expectedOtp = String(order.deliveryOtp || '').trim();
  const isValidExpectedOtp = /^\d{4}$/.test(expectedOtp);
  const otpMatches = isValidExpectedOtp &&
    rawOtp.length === expectedOtp.length &&
    crypto.timingSafeEqual(Buffer.from(rawOtp, 'utf8'), Buffer.from(expectedOtp, 'utf8'));

  if (!otpMatches) {
    order.otpFailedAttempts = (order.otpFailedAttempts || 0) + 1;
    const maxAttempts = 5;
    const isNowLocked = order.otpFailedAttempts >= maxAttempts;
    if (isNowLocked) {
      order.otpLockUntil = now + OTP_LOCKOUT_MS; // Exactly 60-second lockout
    }
    writeDb(db);

    const attemptsLeft = Math.max(0, maxAttempts - order.otpFailedAttempts);
    const retryAfterSeconds = isNowLocked ? OTP_LOCKOUT_SECONDS : 0;
    return res.status(400).json({
      success: false,
      message: isNowLocked
        ? 'Maximum wrong OTP attempts reached (5/5). Order delivery locked for 60 seconds!'
        : `Invalid Delivery OTP! (${order.otpFailedAttempts}/${maxAttempts} attempts used). Ask customer for correct 4-digit code.`,
      attemptsRemaining: attemptsLeft,
      otpFailedAttempts: order.otpFailedAttempts,
      maxAttempts,
      isLocked: isNowLocked,
      otpLockUntil: isNowLocked ? order.otpLockUntil : null,
      retryAfterSeconds,
      lockoutDurationSeconds: OTP_LOCKOUT_SECONDS,
      serverTime: now
    });
  }

  // 5b. Payment integrity guard: do not let COD orders bypass cash settlement as ONLINE_QR unless QR payment is confirmed
  const isCodOrder = String(order.paymentMethod || '').toUpperCase() === 'COD';
  const isQrPaymentConfirmed = ['PAID_ONLINE_COD', 'PAID_ONLINE_QR', 'PAID'].includes(String(order.paymentStatus || '').toUpperCase());
  if (isCodOrder && paymentType === 'ONLINE_QR' && !isQrPaymentConfirmed) {
    return res.status(400).json({
      success: false,
      message: 'Razorpay QR payment is not confirmed for this COD order yet. Collect cash or verify QR payment first.'
    });
  }
  if (String(order.paymentMethod || '').toUpperCase() === 'ONLINE' && String(order.paymentStatus || '').toUpperCase() === 'PAYMENT_PENDING') {
    return res.status(400).json({
      success: false,
      message: 'Online payment is pending and has not been verified yet.'
    });
  }

  // 6. OTP Verified! Reset attempt counters & atomically transition state
  order.otpFailedAttempts = 0;
  order.otpLockUntil = null;
  order.otpVerified = true;
  order.otpVerifiedAt = new Date().toISOString();
  order.otpVerifiedBy = auth.permanentRiderId || auth.userId || auth.phone || 'rider';
  order.orderStatus = 'DELIVERED';
  order.deliveredAt = new Date().toISOString();
  if (deliveryProofPhoto) {
    order.deliveryProofPhoto = deliveryProofPhoto;
  }

  // Clear live tracking session from RAM upon successful delivery
  trackingManager.clearLocation(orderId, 'DELIVERED');

  const totalOrderPaid = (order.financials && order.financials.customerTotalPaid) || 0;
  const payout = (order.financials && order.financials.riderPayout) || 40;

  // Credit/Debit assigned rider wallet strictly from order.assignedRider (never trust req.body.riderUserId)
  const rider = findOrEnsureRider(db, {
    permanentRiderId: assigned.permanentRiderId,
    riderId: assigned.userId,
    riderPhone: assigned.phone
  });

  const isOnlinePayment = paymentType === 'ONLINE_QR' ||
                          paymentType === 'PREPAID' ||
                          order.paymentStatus === 'PAID_ONLINE_COD' ||
                          order.paymentStatus === 'PAID_ONLINE_QR' ||
                          order.paymentStatus === 'PAID' ||
                          order.paymentMethod === 'ONLINE' ||
                          order.paymentMethod === 'PREPAID';

  if (rider) {
    rider.completedTrips = (rider.completedTrips || 0) + 1;

    if (isOnlinePayment) {
      // Customer paid online / via QR -> Rider receives full delivery payout (+)
      // Zero cash deducted!
      rider.walletBalance = Math.round(((rider.walletBalance || 0) + payout) * 100) / 100;
      order.paymentStatus = 'PAID_ONLINE_QR';
    } else {
      // Customer paid Cash to Rider -> Rider collects cash in hand
      // Deduct order cash from rider wallet (wallet balance CAN go negative)
      // and add delivery payout (+)
      rider.walletBalance = Math.round(((rider.walletBalance || 0) - totalOrderPaid + payout) * 100) / 100;
      rider.codCashInHand = Math.round(((rider.codCashInHand || 0) + totalOrderPaid) * 100) / 100;
      order.paymentStatus = 'PAID_CASH';
    }
  }

  // Update Owner Profit Wallet (Atomic single execution)
  db.wallets = db.wallets || {};
  db.wallets.owner = db.wallets.owner || {
    totalRevenue: 0,
    totalCommission: 0,
    totalPlatformFee: 0,
    totalDeliveryMargin: 0,
    netProfit: 0
  };

  if (order.financials) {
    db.wallets.owner.totalRevenue = Math.round((db.wallets.owner.totalRevenue + (order.financials.customerTotalPaid || 0)) * 100) / 100;
    db.wallets.owner.totalCommission = Math.round((db.wallets.owner.totalCommission + (order.financials.ownerCommission || 0)) * 100) / 100;
    db.wallets.owner.totalPlatformFee = Math.round((db.wallets.owner.totalPlatformFee + (order.financials.platformFee || 0)) * 100) / 100;
    db.wallets.owner.totalDeliveryMargin = Math.round((db.wallets.owner.totalDeliveryMargin + (order.financials.deliveryMargin || 0)) * 100) / 100;
    db.wallets.owner.netProfit = Math.round((db.wallets.owner.netProfit + (order.financials.ownerNetProfit || 0)) * 100) / 100;
  }

  writeDb(db);

  if (req.io) {
    const publicOrder = sanitizeOrderForNonCustomer(order);
    safeEmitToRoom(req.io, `order_${order.orderId}`, 'order_status_updated', publicOrder);
    safeEmitToRoom(req.io, `order_${order.orderId}`, 'order_status_update', publicOrder);
    if (order.restaurantId) {
      safeEmitToRoom(req.io, `restaurant_${order.restaurantId}`, 'order_status_updated', publicOrder);
    }
    if (order.assignedRider && order.assignedRider.userId) {
      safeEmitToRoom(req.io, `rider_${order.assignedRider.userId}`, 'order_status_updated', publicOrder);
    }
    if (order.assignedRider && order.assignedRider.permanentRiderId) {
      safeEmitToRoom(req.io, `rider_${order.assignedRider.permanentRiderId}`, 'order_status_updated', publicOrder);
    }
    safeEmitToRoom(req.io, 'admin_room', 'order_status_updated', publicOrder);
  }

  return res.json({
    success: true,
    message: isOnlinePayment
      ? 'Online Payment & Delivery OTP verified! Delivery completed, payout added to wallet.'
      : 'Delivery OTP verified & Cash collected! Order amount adjusted in Delivery Partner Wallet.',
    order: sanitizeOrderForNonCustomer(order),
    paymentType: isOnlinePayment ? 'ONLINE_QR' : 'CASH',
    riderWallet: rider ? rider.walletBalance : null,
    ownerProfitGained: order.financials ? order.financials.ownerNetProfit : 0
  });
}

/**
 * Unified alias for POST /api/orders/verify-otp (enforces exact same strict security as completeDelivery)
 */
function verifyDeliveryOtp(req, res) {
  return completeDelivery(req, res);
}

/**
 * Update live rider location coordinates in RAM (Zero disk I/O)
 */
function updateRiderLocation(req, res) {
  try {
    const db = readDb();
    const auth = authenticateCaller(req, db);
    if (!auth) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required: You must provide a valid verified token.'
      });
    }
    if (auth.role !== 'rider' && auth.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Access denied: Only authorized delivery partners or admin can update rider location.'
      });
    }

    const { orderId, riderUserId, riderId, latitude, longitude } = req.body || {};
    if (!orderId) {
      return res.status(400).json({ success: false, message: 'orderId is required' });
    }
    if (latitude === undefined || longitude === undefined) {
      return res.status(400).json({ success: false, message: 'Latitude and Longitude required' });
    }

    const order = findOrderByAnyId(db.orders, orderId);
    if (!order) {
      return res.status(404).json({ success: false, message: `Order #${orderId} not found` });
    }
    if (!order.assignedRider) {
      return res.status(400).json({ success: false, message: 'No delivery partner assigned to this order yet' });
    }

    let effectiveRiderId = '';
    if (auth.role === 'rider') {
      if (!isAssignedRiderForOrder(auth, order, db)) {
        return res.status(403).json({
          success: false,
          message: 'Unauthorized: You are not the assigned delivery partner for this order'
        });
      }
      // Derive rider identity strictly from verified token, never from request body
      effectiveRiderId = auth.permanentRiderId || auth.userId || auth.phone || '';
    } else {
      // Admin: use explicitly supplied riderId if provided, otherwise fall back to order's assigned rider
      const requestedRiderId = String(riderUserId || riderId || '').trim();
      effectiveRiderId = requestedRiderId || order.assignedRider.permanentRiderId || order.assignedRider.userId || order.assignedRider.phone || '';
    }

    const result = trackingManager.updateLocation({
      orderId: order.orderId,
      riderId: effectiveRiderId,
      latitude,
      longitude,
      io: req.io
    });

    if (!result.success) {
      return res.status(result.status || 400).json(result);
    }

    return res.json({
      success: true,
      message: 'Rider location updated in RAM',
      location: result.location
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}

function cancelUnpaidOrder(req, res) {
  const { orderId } = req.body || {};
  if (!orderId) {
    return res.status(400).json({ success: false, message: 'orderId is required' });
  }
  const db = readDb();
  const auth = authenticateCaller(req, db);
  if (!auth) {
    return res.status(401).json({
      success: false,
      message: 'Authentication required: Please log in to cancel an unpaid order.'
    });
  }
  if (auth.role !== 'admin' && auth.role !== 'customer') {
    return res.status(403).json({
      success: false,
      message: 'Access denied: Only the owning customer or admin can cancel an unpaid order.'
    });
  }

  const idx = db.orders.findIndex(o => o.orderId === orderId);
  if (idx === -1) {
    return res.status(404).json({ success: false, message: 'Order not found' });
  }

  const order = db.orders[idx];
  if (auth.role !== 'admin' && !isCustomerOwnerOfOrder(auth, order)) {
    return res.status(403).json({
      success: false,
      message: 'Access denied: You do not have permission to cancel another customer\'s order.'
    });
  }

  if (order.orderStatus === 'PENDING_PAYMENT' || order.paymentStatus === 'PAYMENT_PENDING') {
    trackingManager.clearLocation(orderId, 'CANCELLED');
    db.orders.splice(idx, 1);
    writeDb(db);
    return res.json({ success: true, message: 'Unpaid cancelled order removed successfully', orderId });
  }
  return res.json({ success: true, message: 'Order was not pending payment' });
}

module.exports = {
  createOrder,
  computeOrderPayloadFingerprint,
  getOrderDetails,
  listOrders,
  updateOrderStatus,
  riderAcceptOrder,
  riderArriveRestaurant,
  restaurantConfirmHandover,
  riderPickupOrder,
  riderRejectOrder,
  completeDelivery,
  verifyDeliveryOtp,
  updateRiderLocation,
  generateCodQr,
  checkCodQrPayment,
  cancelUnpaidOrder,
  dispatchRadarRider,
  findOrEnsureRider,
  authenticateCaller,
  isCustomerOwnerOfOrder
};
