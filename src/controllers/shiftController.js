const jwt = require('jsonwebtoken');
const { readDb, writeDb } = require('../models/db');
const { getJwtSecret } = require('../config/jwt');
const sessionManager = require('../services/sessionManager');

/**
 * Authenticate incoming request for Rider or Admin identity
 */
function authenticateRiderCaller(req) {
  const authHeader = req.headers['authorization'] || '';
  const token = authHeader.startsWith('Bearer ')
    ? authHeader.slice(7).trim()
    : (req.headers['x-auth-token'] || req.headers['x-session-token'] || req.body?.token || req.query?.token || '');

  if (!token) {
    return { authorized: false, status: 401, message: 'Authentication required: Missing authorization credentials' };
  }

  const ADMIN_SECRET = process.env.ADMIN_SECRET_KEY;
  if (ADMIN_SECRET && token === ADMIN_SECRET) {
    return {
      authorized: true,
      isAdmin: true,
      user: { id: 'usr_admin_1', role: 'admin', name: 'Master Admin' }
    };
  }

  try {
    const decoded = jwt.verify(token, getJwtSecret());
    if (sessionManager.isTokenRevoked(token, decoded)) {
      return { authorized: false, status: 401, message: 'Unauthorized: Session token has been revoked or logged out' };
    }
    if (!decoded || (decoded.role !== 'rider' && decoded.role !== 'admin')) {
      return { authorized: false, status: 403, message: 'Access denied: Valid delivery partner role required' };
    }
    return {
      authorized: true,
      isAdmin: decoded.role === 'admin',
      user: decoded
    };
  } catch (err) {
    return {
      authorized: false,
      status: 401,
      message: err.name === 'TokenExpiredError' ? 'Unauthorized: Token expired' : 'Unauthorized: Invalid token signature'
    };
  }
}

/**
 * Optional caller authentication for shift listing (never trusts unverified query riderId)
 */
function authenticateOptionalShiftCaller(req) {
  const authHeader = (req.headers && (req.headers['authorization'] || req.headers['x-auth-token'] || req.headers['x-session-token'])) || '';
  const token = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : authHeader.trim();
  if (!token) return null;

  const ADMIN_SECRET = process.env.ADMIN_SECRET_KEY;
  if (ADMIN_SECRET && token === ADMIN_SECRET) {
    return { isAdmin: true, user: { id: 'usr_admin_1', role: 'admin' } };
  }

  try {
    const decoded = jwt.verify(token, getJwtSecret());
    if (!decoded || sessionManager.isTokenRevoked(token, decoded)) return null;
    if (decoded.role === 'admin' || decoded.role === 'rider') {
      return { isAdmin: decoded.role === 'admin', user: decoded };
    }
  } catch (_) {}
  return null;
}

/**
 * List all available shifts (strips bookedRiders PII from non-admin responses)
 */
function getShifts(req, res) {
  const db = readDb();
  const shifts = db.shifts || [];
  const auth = authenticateOptionalShiftCaller(req);

  let verifiedRiderKeys = [];
  if (auth && auth.user && auth.user.role === 'rider') {
    const u = auth.user;
    const cleanPhone = u.phone ? String(u.phone).replace(/\D/g, '').slice(-10) : '';
    const riderRec = (db.riders || []).find(r =>
      (u.id && r.userId === u.id) ||
      (u.permanentRiderId && r.permanentRiderId === u.permanentRiderId) ||
      (cleanPhone && r.phone && String(r.phone).replace(/\D/g, '').slice(-10) === cleanPhone)
    );
    verifiedRiderKeys = [
      u.id,
      u.userId,
      u.permanentRiderId,
      cleanPhone,
      riderRec && riderRec.userId,
      riderRec && riderRec.permanentRiderId,
      riderRec && riderRec.phone ? String(riderRec.phone).replace(/\D/g, '').slice(-10) : null
    ].filter(Boolean);
  }

  const shiftsWithStats = shifts.map(s => {
    const bookedList = Array.isArray(s.bookedRiders) ? s.bookedRiders : [];
    const availableSlots = Math.max(0, s.maxSlots - bookedList.length);
    const isFull = bookedList.length >= s.maxSlots;

    if (auth && auth.isAdmin) {
      return {
        ...s,
        bookedCount: bookedList.length,
        availableSlots,
        isFull
      };
    }

    const { bookedRiders, ...publicShift } = s;
    const isBooked = verifiedRiderKeys.length > 0 && bookedList.some(id => verifiedRiderKeys.includes(id));
    return {
      ...publicShift,
      bookedCount: bookedList.length,
      availableSlots,
      isFull,
      isBooked
    };
  });
  return res.json({ success: true, shifts: shiftsWithStats });
}

/**
 * Rider books a shift
 */
function bookShift(req, res) {
  const auth = authenticateRiderCaller(req);
  if (!auth.authorized) {
    return res.status(auth.status).json({ success: false, message: auth.message });
  }

  const { shiftId } = req.body;
  const targetId = req.body.userId || req.body.riderId || req.body.phone || auth.user.userId || auth.user.id || auth.user.permanentRiderId;

  if (!shiftId) {
    return res.status(400).json({ success: false, message: 'shiftId is required' });
  }

  const db = readDb();
  const rider = (db.riders || []).find(r =>
    (r.userId && r.userId === targetId) ||
    (r.permanentRiderId && r.permanentRiderId === targetId) ||
    (r.phone && r.phone === targetId)
  );

  if (!rider) {
    return res.status(404).json({ success: false, message: 'Rider not found' });
  }

  // Cross-rider booking spoofing prevention: Riders can only book for themselves
  if (!auth.isAdmin) {
    const cleanUserPhone = auth.user.phone ? String(auth.user.phone).replace(/\D/g, '').slice(-10) : '';
    const cleanRiderPhone = rider.phone ? String(rider.phone).replace(/\D/g, '').slice(-10) : '';
    const isOwner = (rider.userId && auth.user.id && rider.userId === auth.user.id) ||
                    (rider.permanentRiderId && auth.user.permanentRiderId && rider.permanentRiderId === auth.user.permanentRiderId) ||
                    (cleanUserPhone && cleanRiderPhone && cleanUserPhone === cleanRiderPhone);

    if (!isOwner) {
      return res.status(403).json({
        success: false,
        message: 'Unauthorized: You can only book shifts for your own delivery partner account'
      });
    }
  }

  // Blocked Rider Guard
  if (rider.isBlocked) {
    return res.status(403).json({
      success: false,
      message: 'Access denied: Blocked delivery partners cannot book shifts. Please contact INDFood Admin.'
    });
  }

  // KYC Approval Guard
  if (rider.kycStatus !== 'APPROVED') {
    return res.status(403).json({
      success: false,
      message: 'KYC approval is required before you can book shifts and accept orders.'
    });
  }

  const shift = (db.shifts || []).find(s => s.id === shiftId);
  if (!shift) {
    return res.status(404).json({ success: false, message: 'Shift not found' });
  }

  shift.bookedRiders = shift.bookedRiders || [];
  const riderKey = rider.permanentRiderId || rider.userId;

  if (shift.bookedRiders.includes(riderKey) || shift.bookedRiders.includes(rider.userId) || (rider.permanentRiderId && shift.bookedRiders.includes(rider.permanentRiderId))) {
    return res.status(400).json({ success: false, message: 'You have already booked this shift!' });
  }

  if (shift.bookedRiders.length >= shift.maxSlots) {
    return res.status(400).json({ success: false, message: 'This shift is full. Please choose another shift.' });
  }

  shift.bookedRiders.push(riderKey);
  writeDb(db);

  return res.json({
    success: true,
    message: `Shift '${shift.name}' (${shift.time}) successfully booked!`,
    shift
  });
}

/**
 * Rider cancels a booked shift
 */
function cancelShift(req, res) {
  const auth = authenticateRiderCaller(req);
  if (!auth.authorized) {
    return res.status(auth.status).json({ success: false, message: auth.message });
  }

  const { shiftId } = req.body;
  const targetId = req.body.userId || req.body.riderId || req.body.phone || auth.user.userId || auth.user.id || auth.user.permanentRiderId;

  if (!shiftId) {
    return res.status(400).json({ success: false, message: 'shiftId is required' });
  }

  const db = readDb();
  const rider = (db.riders || []).find(r =>
    (r.userId && r.userId === targetId) ||
    (r.permanentRiderId && r.permanentRiderId === targetId) ||
    (r.phone && r.phone === targetId)
  );

  if (!rider) {
    return res.status(404).json({ success: false, message: 'Rider not found' });
  }

  // Cross-rider cancellation spoofing prevention
  if (!auth.isAdmin) {
    const cleanUserPhone = auth.user.phone ? String(auth.user.phone).replace(/\D/g, '').slice(-10) : '';
    const cleanRiderPhone = rider.phone ? String(rider.phone).replace(/\D/g, '').slice(-10) : '';
    const isOwner = (rider.userId && auth.user.id && rider.userId === auth.user.id) ||
                    (rider.permanentRiderId && auth.user.permanentRiderId && rider.permanentRiderId === auth.user.permanentRiderId) ||
                    (cleanUserPhone && cleanRiderPhone && cleanUserPhone === cleanRiderPhone);

    if (!isOwner) {
      return res.status(403).json({
        success: false,
        message: 'Unauthorized: You can only cancel your own booked shifts'
      });
    }
  }

  const shift = (db.shifts || []).find(s => s.id === shiftId);
  if (!shift) {
    return res.status(404).json({ success: false, message: 'Shift not found' });
  }

  shift.bookedRiders = shift.bookedRiders || [];
  const riderKeys = [rider.userId, rider.permanentRiderId].filter(Boolean);

  const initialCount = shift.bookedRiders.length;
  shift.bookedRiders = shift.bookedRiders.filter(id => !riderKeys.includes(id));

  if (shift.bookedRiders.length === initialCount) {
    return res.status(400).json({ success: false, message: 'You have not booked this shift!' });
  }

  writeDb(db);

  return res.json({
    success: true,
    message: `Shift '${shift.name}' cancelled.`,
    shift
  });
}

/**
 * Admin updates shift slots capacity
 */
function updateShiftSlots(req, res) {
  const { shiftId, maxSlots } = req.body;
  if (!shiftId || maxSlots === undefined || maxSlots === null) {
    return res.status(400).json({ success: false, message: 'shiftId and maxSlots are required' });
  }

  const parsedSlots = parseInt(maxSlots, 10);
  if (isNaN(parsedSlots) || parsedSlots < 1) {
    return res.status(400).json({ success: false, message: 'maxSlots must be a positive integer' });
  }

  const db = readDb();
  const shift = (db.shifts || []).find(s => s.id === shiftId);
  if (!shift) {
    return res.status(404).json({ success: false, message: 'Shift not found' });
  }

  shift.maxSlots = parsedSlots;
  writeDb(db);

  return res.json({
    success: true,
    message: `Shift capacity updated to ${shift.maxSlots} slots.`,
    shift
  });
}

module.exports = {
  getShifts,
  bookShift,
  cancelShift,
  updateShiftSlots
};
