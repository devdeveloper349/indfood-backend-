const express = require('express');
const http = require('http');
const cors = require('cors');
const path = require('path');
const { Server } = require('socket.io');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
const { getJwtSecret } = require('./config/jwt');

// Enforce safe startup environment validation without hardcoded secret fallbacks
try {
  getJwtSecret();
} catch (configErr) {
  console.error(`❌ [FATAL CONFIG ERROR] ${configErr.message}`);
  process.exit(1);
}

if (process.env.NODE_ENV === 'production') {
  const missingSecrets = [];
  if (!process.env.JWT_SECRET) missingSecrets.push('JWT_SECRET');
  if (!process.env.INDFOOD_DB_FILE && (!process.env.DATABASE_URL || !process.env.DATABASE_URL.trim())) {
    missingSecrets.push('DATABASE_URL');
  }
  if (missingSecrets.length > 0) {
    console.error(`❌ [FATAL CONFIG ERROR] Missing required production secret(s): ${missingSecrets.join(', ')}`);
    process.exit(1);
  }
}

const apiRoutes = require('./routes/api');
const trackingManager = require('./services/trackingManager');
const sessionManager = require('./services/sessionManager');

const app = express();
const server = http.createServer(app);

// Enable Socket.IO
const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST']
  }
});

// Bind Socket.IO instance to sessionManager for real-time revocation disconnects
sessionManager.setSocketIO(io);

// Middleware
app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// JSON / payload error handler
app.use((err, req, res, next) => {
  if (err) {
    console.error('Server error:', err.message);
    return res.status(err.status || 400).json({ success: false, message: err.message });
  }
  next();
});

// Socket.IO Handshake Authentication Middleware
io.use((socket, next) => {
  const token = socket.handshake.auth?.token ||
                socket.handshake.headers?.authorization?.replace(/^Bearer\s+/, '') ||
                socket.handshake.auth?.adminKey ||
                socket.handshake.headers?.['x-admin-token'] ||
                null;

  if (!token) {
    // Anonymous connection: allow public browsing and public events
    socket.isAuthenticated = false;
    socket.user = null;
    socket.role = 'anonymous';
    return next();
  }

  const verified = sessionManager.verifyAuthToken(token);
  if (!verified.isValid) {
    // If client provided credentials but they are invalid/expired/revoked, reject
    return next(new Error(`Authentication failed: ${verified.reason}`));
  }

  socket.isAuthenticated = true;
  socket.user = verified.user;
  socket.role = verified.role;
  socket.token = token;
  socket.tokenHash = sessionManager.hashToken(token);
  socket.userId = verified.user?.id || verified.user?.userId || null;
  return next();
});

// Socket.io real-time connection
io.on('connection', (socket) => {
  console.log(`⚡ Client connected to INDFood Live Socket: ${socket.id} (${socket.role || 'anonymous'})`);

  // Automatic Server-Side Room Joining for Authenticated Principals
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

  // Dynamic Reauthentication for Anonymous Connections that log in
  socket.on('authenticate', (authData, callback) => {
    const token = authData?.token || authData?.adminKey;
    if (!token) {
      if (typeof callback === 'function') callback({ success: false, message: 'Missing token' });
      return;
    }

    const verified = sessionManager.verifyAuthToken(token);
    if (!verified.isValid) {
      if (typeof callback === 'function') callback({ success: false, message: verified.reason });
      return;
    }

    socket.isAuthenticated = true;
    socket.user = verified.user;
    socket.role = verified.role;
    socket.token = token;
    socket.tokenHash = sessionManager.hashToken(token);
    socket.userId = verified.user?.id || verified.user?.userId || null;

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

    if (typeof callback === 'function') {
      callback({ success: true, role: socket.role, user: socket.user });
    }
  });

  socket.on('join_order', (data) => {
    trackingManager.authorizeAndJoinOrder(socket, data, io);
  });

  // Safely restricted join_rider: only allows joining own verified rooms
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

  // Safely restricted join_admin: requires verified admin identity
  socket.on('join_admin', () => {
    if (!socket.isAuthenticated || socket.role !== 'admin') {
      socket.emit('auth_error', { message: 'Unauthorized: Admin authentication required to join admin room' });
      return;
    }
    socket.join('admin_room');
  });

  socket.on('rider_location_update', (data) => {
    if (!socket.isAuthenticated || socket.role !== 'rider' || !socket.user) {
      socket.emit('tracking_error', { message: 'Unauthorized: Authenticated delivery partner required to update GPS' });
      return;
    }
    const riderId = socket.user.permanentRiderId || socket.user.userId || socket.user.id;
    trackingManager.updateLocation({ ...data, riderId, socketId: socket.id, io });
  });

  socket.on('disconnect', () => {
    trackingManager.handleSocketDisconnect(socket.id, io);
  });
});

// Start background stale location checker (detects signal loss >30s)
trackingManager.startStaleChecker(io);

const dbModel = require('./models/db');

app.use((req, res, next) => {
  req.io = io;
  const origJson = res.json.bind(res);
  let flushed = false;
  res.json = function durableJson(body) {
    if (flushed || !dbModel.hasPendingWrites()) {
      return origJson(body);
    }
    flushed = true;
    dbModel.flushWrites()
      .then(() => origJson(body))
      .catch((err) => {
        console.error('Database write failed before API response:', err.message);
        if (!res.headersSent) {
          res.status(503);
          return origJson({
            success: false,
            message: 'Database persistence failed. Changes were not saved.'
          });
        }
      });
    return res;
  };
  next();
});

// Mount API routes
app.use('/api', apiRoutes);

// Health check & Root routes for Render Cloud
app.get('/', (req, res) => {
  res.json({
    status: 'ONLINE',
    service: 'INDFood Master Backend',
    timestamp: new Date().toISOString()
  });
});

app.get('/health', (req, res) => {
  res.json({
    status: 'ONLINE',
    service: 'INDFood Master Backend',
    timestamp: new Date().toISOString()
  });
});

app.get('/api/ping', (req, res) => {
  res.json({ success: true, timestamp: Date.now() });
});

// Process-level crash guards: Ensure node never dies on unhandled blips
process.on('uncaughtException', (err) => {
  console.error('🛡️ Shield: Uncaught Exception intercepted:', err.message);
});
process.on('unhandledRejection', (reason) => {
  console.error('🛡️ Shield: Unhandled Rejection intercepted:', reason);
});

// Catch-all 404 handler - Returns valid JSON, never HTML
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: `API Route not found: ${req.method} ${req.originalUrl}`
  });
});

// Global Error Handler - Returns valid JSON, never HTML
app.use((err, req, res, next) => {
  console.error('Express Error Handler:', err);
  res.status(err.status || 500).json({
    success: false,
    message: err.message || 'Internal Server Error'
  });
});

const PORT = process.env.PORT || 5000;

dbModel.initPersistence()
  .then(({ mode }) => {
    console.log(`🗄️ Database persistence initialized (mode=${mode})`);
    server.listen(PORT, '0.0.0.0', () => {
      console.log(`🚀 INDFood Backend Server running on http://0.0.0.0:${PORT}`);
      console.log(`💳 Payment Gateway configured: ${process.env.RAZORPAY_KEY_ID ? 'Yes' : 'No'}`);

      // Self-Ping Keep-Alive: Prevents Render free instance from sleeping
      const https = require('https');
      const RENDER_URL = process.env.RENDER_EXTERNAL_URL || 'https://indfood-backend-la4k.onrender.com';
      setInterval(() => {
        https.get(`${RENDER_URL}/health`, (res) => {
          // server warm
        }).on('error', () => {});
      }, 8 * 60 * 1000); // ping every 8 mins
    });
  })
  .catch((err) => {
    console.error('FATAL: Failed to initialize database persistence:', err.message);
    process.exit(1);
  });
