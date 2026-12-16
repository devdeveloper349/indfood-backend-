require('./testDbIsolation');
const assert = require('assert');
const jwt = require('jsonwebtoken');
const { readDb, writeDb } = require('../src/models/db');
const { getJwtSecret } = require('../src/config/jwt');
const sessionManager = require('../src/services/sessionManager');
const trackingManager = require('../src/services/trackingManager');
const authController = require('../src/controllers/authController');
const orderController = require('../src/controllers/orderController');
const kycController = require('../src/controllers/kycController');

function createMockSocket(id, handshakeAuth = {}) {
  const rooms = new Set();
  const sentMessages = [];
  const eventListeners = new Map();

  const socket = {
    id: id || `sock_${Math.random().toString(36).substring(2, 9)}`,
    handshake: { auth: handshakeAuth, headers: {} },
    rooms,
    sentMessages,
    isAuthenticated: undefined,
    user: null,
    role: undefined,
    connected: true,
    disconnected: false,
    token: null,
    tokenHash: null,
    userId: null,
    disconnect(close) {
      this.connected = false;
      this.disconnected = true;
    },
    join(room) {
      rooms.add(room);
    },
    leave(room) {
      rooms.delete(room);
    },
    emit(event, data) {
      sentMessages.push({ event, data });
    },
    on(event, handler) {
      eventListeners.set(event, handler);
    },
    trigger(event, data, callback) {
      const handler = eventListeners.get(event);
      if (handler) {
        return handler(data, callback);
      }
    }
  };

  return socket;
}

function createMockIo() {
  const emittedEvents = [];
  const roomsMap = new Map();
  const socketsMap = new Map();

  return {
    emittedEvents,
    roomsMap,
    sockets: {
      sockets: socketsMap
    },
    to(room) {
      return {
        emit(event, data) {
          emittedEvents.push({ room, event, data, time: Date.now() });
        }
      };
    },
    emit(event, data) {
      emittedEvents.push({ room: 'global', event, data, time: Date.now() });
    }
  };
}

// Simulates the exact Socket.IO handshake and connection handler in server.js
function simulateSocketConnection(handshakeAuth = {}) {
  const socket = createMockSocket(`sock_${Date.now()}_${Math.random()}`, handshakeAuth);
  const io = createMockIo();

  // Handshake middleware (mirroring server.js io.use)
  const token = socket.handshake.auth?.token ||
                socket.handshake.headers?.authorization?.replace(/^Bearer\s+/, '') ||
                socket.handshake.auth?.adminKey ||
                socket.handshake.headers?.['x-admin-token'] ||
                null;

  let handshakeError = null;
  if (!token) {
    socket.isAuthenticated = false;
    socket.user = null;
    socket.role = 'anonymous';
  } else {
    const verified = sessionManager.verifyAuthToken(token);
    if (!verified.isValid) {
      handshakeError = new Error(`Authentication failed: ${verified.reason}`);
    } else {
      socket.isAuthenticated = true;
      socket.user = verified.user;
      socket.role = verified.role;
      socket.token = token;
      socket.tokenHash = sessionManager.hashToken(token);
      socket.userId = verified.user?.id || verified.user?.userId || null;
      io.sockets.sockets.set(socket.id, socket);
    }
  }

  if (handshakeError) {
    return { socket, io, handshakeError };
  }

  // Connection handler (mirroring server.js io.on('connection'))
  if (socket.isAuthenticated && socket.user) {
    if (socket.role === 'admin') {
      socket.join('admin_room');
    } else if (socket.role === 'rider') {
      const u = socket.user;
      if (u.userId || u.id) socket.join(`rider_${u.userId || u.id}`);
      if (u.permanentRiderId) socket.join(`rider_${u.permanentRiderId}`);
      if (u.phone) socket.join(`rider_${u.phone}`);
      if (u.kycStatus === 'APPROVED' && !u.isBlocked) {
        socket.join('riders_approved');
      }
    } else if (socket.role === 'restaurant') {
      const restId = socket.user.restaurantId || socket.user.id;
      if (restId) socket.join(`restaurant_${restId}`);
    } else if (socket.role === 'customer') {
      if (socket.user.id) socket.join(`customer_${socket.user.id}`);
      if (socket.user.phone) socket.join(`customer_${socket.user.phone}`);
    }
  }

  // Register join_order, join_rider, join_admin
  socket.on('join_order', (data) => {
    trackingManager.authorizeAndJoinOrder(socket, data, io);
  });

  socket.on('join_rider', (data) => {
    if (!socket.isAuthenticated || socket.role !== 'rider' || !socket.user) {
      socket.emit('auth_error', { message: 'Unauthorized: Rider authentication required to join rider room' });
      return;
    }
    const u = socket.user;
    if (u.userId || u.id) socket.join(`rider_${u.userId || u.id}`);
    if (u.permanentRiderId) socket.join(`rider_${u.permanentRiderId}`);
    if (u.phone) socket.join(`rider_${u.phone}`);
  });

  socket.on('join_admin', () => {
    if (!socket.isAuthenticated || socket.role !== 'admin') {
      socket.emit('auth_error', { message: 'Unauthorized: Admin authentication required to join admin room' });
      return;
    }
    socket.join('admin_room');
  });

  socket.on('authenticate', (authData, callback) => {
    const t = authData?.token || authData?.adminKey;
    if (!t) {
      if (typeof callback === 'function') callback({ success: false, message: 'Missing token' });
      return;
    }
    const v = sessionManager.verifyAuthToken(t);
    if (!v.isValid) {
      if (typeof callback === 'function') callback({ success: false, message: v.reason });
      return;
    }
    socket.isAuthenticated = true;
    socket.user = v.user;
    socket.role = v.role;
    if (socket.role === 'admin') socket.join('admin_room');
    if (typeof callback === 'function') callback({ success: true, role: socket.role, user: socket.user });
  });

  return { socket, io, handshakeError: null };
}

async function runTestSuite() {
  console.log('========================================================================');
  console.log('  INDFOOD SOCKET.IO SECURITY, AUTHENTICATION & SESSION REVOCATION SUITE  ');
  console.log('========================================================================\n');

  let passed = 0;
  let failed = 0;

  function testAssert(condition, testName, evidence) {
    if (condition) {
      passed++;
      console.log(`[PASS] ${testName}`);
      if (evidence) console.log(`       Evidence: ${evidence}`);
    } else {
      failed++;
      console.error(`[FAIL] ${testName}`);
      if (evidence) console.error(`       Evidence: ${evidence}`);
    }
  }

  const db = readDb();
  const SECRET = getJwtSecret();

  // Test principals
  const custA = { id: 'usr_cust_a', phone: '9811111111', role: 'customer', name: 'Alice Customer' };
  const custB = { id: 'usr_cust_b', phone: '9822222222', role: 'customer', name: 'Bob Customer' };
  const riderA = { id: 'usr_rd_normal_1', userId: 'usr_rd_normal_1', permanentRiderId: 'INDF-RD-NORM01', phone: '9826070002', role: 'rider', name: 'Normal Rider' };
  const riderBlocked = { id: 'usr_rd_blocked_1', userId: 'usr_rd_blocked_1', permanentRiderId: 'INDF-RD-BLOCK1', phone: '9826070001', role: 'rider', name: 'Blocked Rider' };
  const adminUser = { id: 'usr_admin_1', phone: '9999999999', role: 'admin', name: 'Admin Master' };
  const restA = { id: 'rest_test_01', restaurantId: 'rest_test_01', role: 'restaurant', name: 'Royal Kitchen' };

  const tokenCustA = jwt.sign(custA, SECRET, { expiresIn: '1h' });
  const tokenCustB = jwt.sign(custB, SECRET, { expiresIn: '1h' });
  const tokenRiderA = jwt.sign(riderA, SECRET, { expiresIn: '1h' });
  const tokenRiderBlocked = jwt.sign(riderBlocked, SECRET, { expiresIn: '1h' });
  const tokenAdmin = jwt.sign(adminUser, SECRET, { expiresIn: '1h' });
  const tokenRestA = jwt.sign(restA, SECRET, { expiresIn: '1h' });

  // Order for testing ownership
  const testOrder = {
    orderId: 'ORD-SEC-TRACK-101',
    displayOrderId: 'SEC-TRACK-101',
    customerId: custA.id,
    customerPhone: custA.phone,
    restaurantId: restA.id,
    orderStatus: 'ON_THE_WAY',
    assignedRider: {
      userId: riderA.id,
      permanentRiderId: riderA.permanentRiderId,
      phone: riderA.phone,
      name: riderA.name
    }
  };

  // Temporarily attach testOrder to DB if not present
  if (!db.orders.find(o => o.orderId === testOrder.orderId)) {
    db.orders.push(testOrder);
    writeDb(db);
  }

  // Ensure riderA (APPROVED) and riderBlocked (BLOCKED) exist in isolated DB
  let dbUpdated = false;
  if (!db.riders.find(r => r.userId === riderA.userId || r.permanentRiderId === riderA.permanentRiderId)) {
    db.riders.push({
      userId: riderA.userId,
      permanentRiderId: riderA.permanentRiderId,
      phone: riderA.phone,
      name: riderA.name,
      kycStatus: 'APPROVED',
      isOnline: false,
      isBlocked: false
    });
    dbUpdated = true;
  }
  let dbRiderBlocked = db.riders.find(r => r.userId === riderBlocked.userId || r.permanentRiderId === riderBlocked.permanentRiderId);
  if (!dbRiderBlocked) {
    db.riders.push({
      userId: riderBlocked.userId,
      permanentRiderId: riderBlocked.permanentRiderId,
      phone: riderBlocked.phone,
      name: riderBlocked.name,
      kycStatus: 'APPROVED',
      isOnline: false,
      isBlocked: true
    });
    dbUpdated = true;
  } else if (!dbRiderBlocked.isBlocked) {
    dbRiderBlocked.isBlocked = true;
    dbUpdated = true;
  }
  if (dbUpdated) {
    writeDb(db);
  }

  console.log('--- TEST GROUP 1: ANONYMOUS SOCKET ACCESS RESTRICTION ---');

  // Test 1: Anonymous connection allowed but flags isAuthenticated: false
  const anonConn = simulateSocketConnection({});
  testAssert(
    anonConn.handshakeError === null &&
    anonConn.socket.isAuthenticated === false &&
    anonConn.socket.role === 'anonymous' &&
    anonConn.socket.rooms.size === 0,
    '1. Anonymous connection allowed for public browsing with isAuthenticated: false and zero private rooms',
    `Authenticated: ${anonConn.socket.isAuthenticated}, Role: ${anonConn.socket.role}, Rooms Count: ${anonConn.socket.rooms.size}`
  );

  // Test 2: Anonymous socket attempting join_rider is rejected with auth_error
  anonConn.socket.trigger('join_rider', { phone: riderA.phone });
  const anonRiderError = anonConn.socket.sentMessages.find(m => m.event === 'auth_error');
  testAssert(
    Boolean(anonRiderError) && !anonConn.socket.rooms.has(`rider_${riderA.phone}`),
    '2. Anonymous socket calling join_rider is strictly rejected with auth_error',
    `Error Message: ${anonRiderError?.data?.message}`
  );

  // Test 3: Anonymous socket attempting join_admin is rejected with auth_error
  anonConn.socket.trigger('join_admin');
  const anonAdminError = anonConn.socket.sentMessages.find(m => m.event === 'auth_error');
  testAssert(
    Boolean(anonAdminError) && !anonConn.socket.rooms.has('admin_room'),
    '3. Anonymous socket calling join_admin is strictly rejected with auth_error',
    `Error Message: ${anonAdminError?.data?.message}`
  );

  // Test 4: Anonymous socket attempting join_order is rejected with tracking_error
  anonConn.socket.trigger('join_order', { orderId: testOrder.orderId });
  const anonOrderError = anonConn.socket.sentMessages.find(m => m.event === 'tracking_error');
  testAssert(
    Boolean(anonOrderError) && !anonConn.socket.rooms.has(`order_${testOrder.orderId}`),
    '4. Anonymous socket calling join_order is strictly rejected with tracking_error',
    `Error Message: ${anonOrderError?.data?.message}`
  );

  console.log('\n--- TEST GROUP 2: CROSS-RIDER SPOOFING & ROOM ISOLATION ---');

  // Test 5: Rider A connects and joins ONLY Rider A verified rooms
  const riderAConn = simulateSocketConnection({ token: tokenRiderA });
  testAssert(
    riderAConn.socket.isAuthenticated === true &&
    riderAConn.socket.rooms.has(`rider_${riderA.id}`) &&
    riderAConn.socket.rooms.has(`rider_${riderA.permanentRiderId}`) &&
    riderAConn.socket.rooms.has(`rider_${riderA.phone}`) &&
    riderAConn.socket.rooms.has('riders_approved'),
    '5. Verified Rider A socket automatically joins own verified rooms and riders_approved',
    `Joined rooms: ${Array.from(riderAConn.socket.rooms).join(', ')}`
  );

  // Test 6: Rider A attempts to join Rider B room via client-supplied payload
  riderAConn.socket.trigger('join_rider', {
    phone: '9999999999',
    permanentRiderId: 'INDF-RD-SPOOF',
    userId: 'usr_rd_spoof'
  });
  testAssert(
    !riderAConn.socket.rooms.has('rider_9999999999') &&
    !riderAConn.socket.rooms.has('rider_INDF-RD-SPOOF') &&
    !riderAConn.socket.rooms.has('rider_usr_rd_spoof'),
    '6. Cross-Rider room spoofing prevented: Client-supplied payload ignored, joins only server-verified rooms',
    `Spoofed room joined: ${riderAConn.socket.rooms.has('rider_INDF-RD-SPOOF')}`
  );

  console.log('\n--- TEST GROUP 3: UNAUTHORIZED ADMIN ROOM ACCESS ---');

  // Test 7: Customer socket attempting join_admin is rejected
  const custAConn = simulateSocketConnection({ token: tokenCustA });
  custAConn.socket.trigger('join_admin');
  const custAdminError = custAConn.socket.sentMessages.find(m => m.event === 'auth_error');
  testAssert(
    Boolean(custAdminError) && !custAConn.socket.rooms.has('admin_room'),
    '7. Customer socket calling join_admin is strictly rejected with auth_error',
    `Error Message: ${custAdminError?.data?.message}`
  );

  // Test 8: Genuine Admin token automatically joins admin_room
  const adminConn = simulateSocketConnection({ token: tokenAdmin });
  testAssert(
    adminConn.socket.isAuthenticated === true &&
    adminConn.socket.role === 'admin' &&
    adminConn.socket.rooms.has('admin_room'),
    '8. Verified Admin socket automatically joins admin_room',
    `Role: ${adminConn.socket.role}, Rooms: ${Array.from(adminConn.socket.rooms).join(', ')}`
  );

  console.log('\n--- TEST GROUP 4: ORDER TRACKING AUTHORIZATION & ROLE SPOOFING ---');

  // Test 9: Customer A (genuine owner) joins order room successfully
  custAConn.socket.trigger('join_order', { orderId: testOrder.orderId });
  testAssert(
    custAConn.socket.rooms.has(`order_${testOrder.orderId}`),
    '9. Genuine Customer owner successfully joins order tracking room',
    `Joined order_${testOrder.orderId}: ${custAConn.socket.rooms.has(`order_${testOrder.orderId}`)}`
  );

  // Test 10: Customer B (unauthorized customer) attempting to join Customer A order is rejected
  const custBConn = simulateSocketConnection({ token: tokenCustB });
  custBConn.socket.trigger('join_order', { orderId: testOrder.orderId });
  const custBOrderError = custBConn.socket.sentMessages.find(m => m.event === 'tracking_error');
  testAssert(
    Boolean(custBOrderError) && !custBConn.socket.rooms.has(`order_${testOrder.orderId}`),
    '10. Unauthorized Customer B is strictly forbidden from joining Customer A order room',
    `Error: ${custBOrderError?.data?.message}`
  );

  // Test 11: Customer attempting role spoofing (sending role: 'admin' in payload) is denied
  const spoofConn = simulateSocketConnection({ token: tokenCustB });
  spoofConn.socket.trigger('join_order', { orderId: testOrder.orderId, role: 'admin' });
  const spoofError = spoofConn.socket.sentMessages.find(m => m.event === 'tracking_error');
  testAssert(
    Boolean(spoofError) && !spoofConn.socket.rooms.has(`order_${testOrder.orderId}`),
    '11. Client-supplied role spoofing (role: admin) strictly ignored; derived customer role enforced',
    `Error: ${spoofError?.data?.message}`
  );

  // Test 12: Assigned Rider joins order room successfully
  riderAConn.socket.trigger('join_order', { orderId: testOrder.orderId });
  testAssert(
    riderAConn.socket.rooms.has(`order_${testOrder.orderId}`),
    '12. Assigned Delivery Partner successfully joins order tracking room',
    `Joined order_${testOrder.orderId}: true`
  );

  // Test 13: Unassigned Rider attempting to join order room is rejected
  const otherRider = { id: 'usr_rd_mwkly51n', permanentRiderId: 'newreg907165', phone: '9826099999', role: 'rider' };
  const tokenOtherRider = jwt.sign(otherRider, SECRET, { expiresIn: '1h' });
  const otherRiderConn = simulateSocketConnection({ token: tokenOtherRider });
  otherRiderConn.socket.trigger('join_order', { orderId: testOrder.orderId });
  const otherRiderError = otherRiderConn.socket.sentMessages.find(m => m.event === 'tracking_error');
  testAssert(
    Boolean(otherRiderError) && !otherRiderConn.socket.rooms.has(`order_${testOrder.orderId}`),
    '13. Unassigned Delivery Partner is strictly forbidden from joining order room',
    `Error: ${otherRiderError?.data?.message}`
  );

  console.log('\n--- TEST GROUP 5: INVALID & EXPIRED JWT HANDSHAKE REJECTION ---');

  // Test 14: Expired JWT is rejected at Socket handshake
  const expiredToken = jwt.sign(custA, SECRET, { expiresIn: '-1s' });
  const expiredConn = simulateSocketConnection({ token: expiredToken });
  testAssert(
    expiredConn.handshakeError !== null &&
    expiredConn.handshakeError.message.includes('Token expired'),
    '14. Expired JWT is rejected during Socket.IO handshake with Token expired error',
    `Handshake Error: ${expiredConn.handshakeError?.message}`
  );

  // Test 15: Forged JWT signature is rejected at Socket handshake
  const forgedToken = jwt.sign(custA, 'wrong_signature_key_2026', { expiresIn: '1h' });
  const forgedConn = simulateSocketConnection({ token: forgedToken });
  testAssert(
    forgedConn.handshakeError !== null &&
    forgedConn.handshakeError.message.includes('Invalid token signature'),
    '15. Forged signature JWT is rejected during Socket.IO handshake',
    `Handshake Error: ${forgedConn.handshakeError?.message}`
  );

  console.log('\n--- TEST GROUP 6: PERSISTENT TOKEN REVOCATION & RECONNECTION AFTER LOGOUT ---');

  // Test 16: Logged-in user has active socket connection; logout persistently revokes token AND disconnects live socket
  const activeUserToken = jwt.sign({ id: 'usr_logout_test', phone: '9826079988', role: 'customer' }, SECRET, { expiresIn: '2h' });
  
  // Verify token is initially valid
  const initialVerify = sessionManager.verifyAuthToken(activeUserToken);
  testAssert(initialVerify.isValid === true, '16a. New session token is initially valid');

  const activeConn = simulateSocketConnection({ token: activeUserToken });
  testAssert(
    activeConn.socket.connected === true && activeConn.socket.isAuthenticated === true,
    '16b. Active socket connects successfully prior to logout',
    `Socket Connected: ${activeConn.socket.connected}, Sockets in IO: ${activeConn.io.sockets.sockets.size}`
  );

  // Call authController.logout with mock req holding io instance
  let logoutStatusCode = 200;
  let logoutBody = null;
  const mockLogoutReq = {
    headers: { authorization: `Bearer ${activeUserToken}` },
    body: {},
    io: activeConn.io
  };
  const mockLogoutRes = {
    status(code) { logoutStatusCode = code; return this; },
    json(data) { logoutBody = data; return this; }
  };
  authController.logout(mockLogoutReq, mockLogoutRes);

  const authRevokedMsg = activeConn.socket.sentMessages.find(m => m.event === 'auth_revoked');

  testAssert(
    logoutStatusCode === 200 &&
    logoutBody?.success === true &&
    sessionManager.isTokenRevoked(activeUserToken) &&
    activeConn.socket.disconnected === true &&
    Boolean(authRevokedMsg),
    '16c. POST /api/auth/logout persistently revokes token AND terminates active Socket.IO connection',
    `Status: ${logoutStatusCode}, Revoked: ${sessionManager.isTokenRevoked(activeUserToken)}, Socket Disconnected: ${activeConn.socket.disconnected}, AuthRevoked Event: ${Boolean(authRevokedMsg)}`
  );

  // Test 17: Revoked token is rejected on HTTP authentication
  const httpAuthResult = orderController.authenticateCaller(mockLogoutReq, readDb());
  testAssert(
    httpAuthResult === null,
    '17. Revoked token is strictly rejected by HTTP authentication middleware',
    `Auth Result: ${httpAuthResult}`
  );

  // Test 18: Reconnection with revoked token is rejected at Socket.IO handshake
  const revokedReconnect = simulateSocketConnection({ token: activeUserToken });
  testAssert(
    revokedReconnect.handshakeError !== null &&
    revokedReconnect.handshakeError.message.includes('revoked or logged out'),
    '18. Reconnection after logout is rejected at Socket.IO handshake (token revoked)',
    `Handshake Error: ${revokedReconnect.handshakeError?.message}`
  );

  console.log('\n--- TEST GROUP 7: BLOCKED RIDER RECONNECTION & DISPATCH LOCK ---');

  // Test 19: Blocked Rider connects; handshake identifies rider as blocked and excludes from riders_approved
  const blockedConn = simulateSocketConnection({ token: tokenRiderBlocked });
  testAssert(
    blockedConn.socket.isAuthenticated === true &&
    blockedConn.socket.user.isBlocked === true &&
    !blockedConn.socket.rooms.has('riders_approved'),
    '19. Blocked Rider reconnecting is strictly excluded from riders_approved dispatch room',
    `isBlocked: ${blockedConn.socket.user.isBlocked}, Has riders_approved: ${blockedConn.socket.rooms.has('riders_approved')}`
  );

  // Test 20: Blocked Rider attempting to toggle online is rejected with HTTP 403
  let toggleStatus = 200;
  let toggleMsg = '';
  const mockToggleRes = {
    status(c) { toggleStatus = c; return this; },
    json(d) { toggleMsg = d?.message; return this; }
  };
  kycController.toggleRiderOnlineStatus({
    headers: { authorization: `Bearer ${tokenRiderBlocked}` },
    body: { isOnline: true }
  }, mockToggleRes);

  testAssert(
    toggleStatus === 403,
    '20. Blocked Rider cannot go online or regain dispatch access via HTTP (403 Forbidden)',
    `Status: ${toggleStatus}, Message: ${toggleMsg}`
  );

  console.log('\n--- TEST GROUP 8: ACTIVE DELIVERY SAFETY & OTP COMPLETION ---');

  // Test 21: Active delivery assigned to rider can be safely completed via customer OTP
  const activeOrderId = `ORD-SEC-ACTIVE-${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
  const activeOrder = {
    orderId: activeOrderId,
    customerId: custA.id,
    customerPhone: custA.phone,
    restaurantId: restA.id,
    deliveryOtp: '7412',
    orderStatus: 'ON_THE_WAY',
    assignedRider: {
      userId: riderA.id,
      permanentRiderId: riderA.permanentRiderId,
      phone: riderA.phone,
      name: riderA.name
    }
  };
  const currentDb = readDb();
  currentDb.orders.push(activeOrder);
  writeDb(currentDb);

  let completeStatus = 200;
  let completeOrderData = null;
  const mockCompleteRes = {
    status(c) { completeStatus = c; return this; },
    json(d) { completeOrderData = d?.order; return this; }
  };
  const mockCompleteReq = {
    headers: { authorization: `Bearer ${tokenRiderA}` },
    body: { orderId: activeOrder.orderId, deliveryOtp: '7412' },
    io: createMockIo()
  };
  orderController.completeDelivery(mockCompleteReq, mockCompleteRes);

  testAssert(
    completeStatus === 200 && completeOrderData?.orderStatus === 'DELIVERED',
    '21. Active in-progress delivery completes successfully with verified customer Delivery OTP (DELIVERED)',
    `Status: ${completeStatus}, Final Status: ${completeOrderData?.orderStatus}`
  );

  console.log('\n--- TEST GROUP 9: PRIVATE KYC EVENT LEAKAGE AUDIT ---');

  // Test 22: KYC approval dispatches ONLY to rider-specific rooms and admin_room, NEVER global
  const mockKycIo = createMockIo();
  const mockKycReq = {
    headers: { authorization: `Bearer ${tokenAdmin}` },
    body: { phone: riderA.phone },
    io: mockKycIo
  };
  let kycApproveStatus = 200;
  const mockKycRes = {
    status(c) { kycApproveStatus = c; return this; },
    json(d) { return this; }
  };
  kycController.approveKyc(mockKycReq, mockKycRes);

  const leakedGlobalEvents = mockKycIo.emittedEvents.filter(e => e.room === 'global');
  const riderRoomEvents = mockKycIo.emittedEvents.filter(e => e.room.startsWith('rider_'));
  const adminRoomEvents = mockKycIo.emittedEvents.filter(e => e.room === 'admin_room');

  testAssert(
    leakedGlobalEvents.length === 0 &&
    riderRoomEvents.length > 0 &&
    adminRoomEvents.length > 0,
    '22. Private KYC events reach ONLY target rider rooms and admin_room with ZERO global leakage',
    `Global Leaks: ${leakedGlobalEvents.length}, Rider Room Events: ${riderRoomEvents.length}, Admin Room Events: ${adminRoomEvents.length}`
  );

  console.log('\n--- TEST GROUP 10: ALL FOUR CLIENT APPS SOCKET COMPATIBILITY ---');

  // Test 23: All four roles authenticate and join appropriate segregated rooms
  const custSock = simulateSocketConnection({ token: tokenCustA }).socket;
  const riderSock = simulateSocketConnection({ token: tokenRiderA }).socket;
  const restSock = simulateSocketConnection({ token: tokenRestA }).socket;
  const admSock = simulateSocketConnection({ token: tokenAdmin }).socket;

  testAssert(
    custSock.rooms.has(`customer_${custA.id}`) &&
    riderSock.rooms.has(`rider_${riderA.id}`) &&
    restSock.rooms.has(`restaurant_${restA.id}`) &&
    admSock.rooms.has('admin_room'),
    '23. Four-app Socket.IO compatibility: Customer, Rider, Restaurant, and Admin join dedicated segregated rooms',
    `Cust: ${custSock.rooms.has(`customer_${custA.id}`)}, Rider: ${riderSock.rooms.has(`rider_${riderA.id}`)}, Rest: ${restSock.rooms.has(`restaurant_${restA.id}`)}, Admin: ${admSock.rooms.has('admin_room')}`
  );

  console.log('\n========================================================================');
  console.log(`TEST SUMMARY: ${passed}/${passed + failed} TESTS PASSED`);
  console.log('========================================================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runTestSuite().catch(err => {
  console.error('Test suite failed with unexpected error:', err);
  process.exit(1);
});
