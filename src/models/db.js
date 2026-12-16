const fs = require('fs');
const path = require('path');
const { PostgresAdapter } = require('./pgAdapter');

const DB_FILE = process.env.INDFOOD_DB_FILE
  ? path.resolve(process.env.INDFOOD_DB_FILE)
  : path.join(__dirname, '../../data/database.json');
const TMP_FILE = `${DB_FILE}.tmp`;
const BAK_FILE = `${DB_FILE}.bak`;

let pgAdapter = null;
let pgWriteQueue = Promise.resolve();
let pgActive = false;
let lastCommittedSnapshot = null;
const pendingWrites = new Set();

function isIsolatedTestMode() {
  return Boolean(process.env.INDFOOD_DB_FILE);
}

function isProductionEnv() {
  return process.env.NODE_ENV === 'production' || Boolean(process.env.RENDER || process.env.RENDER_EXTERNAL_URL);
}

function isPostgresMode() {
  return !isIsolatedTestMode() && Boolean(process.env.DATABASE_URL && process.env.DATABASE_URL.trim());
}

// Initial clean schema defaults - ZERO fake data
const defaultData = {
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
  revokedTokens: [],
  otaUpdates: [],
  adminAuditLogs: [],
  adminAuthSecurity: {
    account: {
      failedAttempts: 0,
      lockUntil: 0,
      lastFailedAt: 0,
      lastSuccessAt: 0
    },
    sources: {}
  },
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

let memoryDb = null;
let isFlushingDisk = false;
let flushScheduled = false;

function ensureDbFile() {
  const dir = path.dirname(DB_FILE);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  if (!fs.existsSync(DB_FILE)) {
    fs.writeFileSync(DB_FILE, JSON.stringify(defaultData, null, 2), 'utf-8');
    try { fs.copyFileSync(DB_FILE, BAK_FILE); } catch(e) {}
  }
}

function normalizeDb(parsed) {
  if (!parsed || typeof parsed !== 'object') {
    parsed = JSON.parse(JSON.stringify(defaultData));
  }
  parsed.promocodes = parsed.promocodes || [];
  parsed.revokedTokens = parsed.revokedTokens || [];
  parsed.otaUpdates = parsed.otaUpdates || [];
  parsed.adminAuditLogs = Array.isArray(parsed.adminAuditLogs) ? parsed.adminAuditLogs : [];
  if (!parsed.adminAuthSecurity || typeof parsed.adminAuthSecurity !== 'object') {
    parsed.adminAuthSecurity = {};
  }
  if (!parsed.adminAuthSecurity.account || typeof parsed.adminAuthSecurity.account !== 'object') {
    parsed.adminAuthSecurity.account = { failedAttempts: 0, lockUntil: 0, lastFailedAt: 0, lastSuccessAt: 0 };
  } else {
    parsed.adminAuthSecurity.account.failedAttempts = Number(parsed.adminAuthSecurity.account.failedAttempts || 0);
    parsed.adminAuthSecurity.account.lockUntil = Number(parsed.adminAuthSecurity.account.lockUntil || 0);
    parsed.adminAuthSecurity.account.lastFailedAt = Number(parsed.adminAuthSecurity.account.lastFailedAt || 0);
    parsed.adminAuthSecurity.account.lastSuccessAt = Number(parsed.adminAuthSecurity.account.lastSuccessAt || 0);
  }
  if (!parsed.adminAuthSecurity.sources || typeof parsed.adminAuthSecurity.sources !== 'object') {
    parsed.adminAuthSecurity.sources = {};
  }
  parsed.users = parsed.users || [];
  parsed.riders = parsed.riders || [];
  parsed.restaurants = parsed.restaurants || [];
  parsed.orders = parsed.orders || [];
  parsed.shifts = parsed.shifts || defaultData.shifts;
  parsed.wallets = parsed.wallets || defaultData.wallets;
  parsed.settings = Object.assign({
    businessName: process.env.BUSINESS_NAME || 'INDFood',
    businessUpiId: process.env.BUSINESS_UPI_ID || '9174782706@ybl',
    riderPerKmRate: parseFloat(process.env.PER_KM_RIDER_RATE || '12.00'),
    riderIncentiveBonus: 15.00,
    riderIncentiveActive: true,
    riderMinBasePay: 0.00,
    defaultRestaurantCommission: parseFloat(process.env.DEFAULT_RESTAURANT_COMMISSION_PERCENT || '15'),
    defaultPlatformFee: parseFloat(process.env.DEFAULT_PLATFORM_FEE || '8.00'),
    customerBaseDeliveryFee: parseFloat(process.env.BASE_CUSTOMER_DELIVERY_FEE || '30.00'),
    customerPerKmDeliveryFee: parseFloat(process.env.PER_KM_CUSTOMER_DELIVERY_FEE || '12.50')
  }, parsed.settings || {});

  // Auto-heal restaurant linkages and ensure valid user account in db.users
  parsed.restaurants.forEach(r => {
    if (!r || !r.id) return;
    if (r.isActive === undefined) r.isActive = true;
    if (r.isOpen === undefined) r.isOpen = true;
    if (!Array.isArray(r.menu)) r.menu = [];

    const cleanPhone = r.phone ? String(r.phone).replace(/\D/g, '').slice(-10) : '';
    const cleanEmail = r.ownerEmail ? String(r.ownerEmail).trim().toLowerCase() : '';

    let user = parsed.users.find(u => {
      if (!u) return false;
      if (u.restaurantId && u.restaurantId === r.id) return true;
      if (r.userId && u.id === r.userId) return true;
      if (cleanPhone && cleanPhone.length === 10 && u.phone && String(u.phone).replace(/\D/g, '').slice(-10) === cleanPhone) return true;
      if (cleanEmail && u.email && u.email.toLowerCase() === cleanEmail) return true;
      return false;
    });

    if (user) {
      if (user.role !== 'admin' && user.role !== 'rider') {
        user.role = 'restaurant';
      }
      user.restaurantId = r.id;
      r.userId = user.id;
      r.ownerId = user.id;
    } else if (cleanPhone || cleanEmail) {
      const newUser = {
        id: r.userId || `usr_${r.id}`,
        name: r.ownerName || r.name || 'Restaurant Owner',
        phone: cleanPhone || '',
        email: cleanEmail || (cleanPhone ? `${cleanPhone}@indfood.app` : ''),
        role: 'restaurant',
        restaurantId: r.id,
        createdAt: r.createdAt || new Date().toISOString()
      };
      parsed.users.push(newUser);
      r.userId = newUser.id;
      r.ownerId = newUser.id;
    }
  });

  return parsed;
}

function loadDbFromDisk() {
  ensureDbFile();
  // 1. Try reading the primary DB file
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf-8');
    if (raw && raw.trim().length > 10) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        // Keep backup in sync with verified healthy state
        try { fs.copyFileSync(DB_FILE, BAK_FILE); } catch(e) {}
        return normalizeDb(parsed);
      }
    }
  } catch (e) {
    console.error('Primary DB file error, attempting recovery from backup:', e.message);
  }

  // 2. Recovery: Try loading from backup file
  try {
    if (fs.existsSync(BAK_FILE)) {
      const bakRaw = fs.readFileSync(BAK_FILE, 'utf-8');
      if (bakRaw && bakRaw.trim().length > 10) {
        const bakParsed = JSON.parse(bakRaw);
        if (bakParsed && typeof bakParsed === 'object') {
          console.warn('⚠️ Recovered INDFood DB from healthy backup file!');
          fs.writeFileSync(DB_FILE, bakRaw, 'utf-8');
          return normalizeDb(bakParsed);
        }
      }
    }
  } catch (bakErr) {
    console.error('Backup recovery error:', bakErr.message);
  }

  console.warn('⚠️ Both primary and backup DB unavailable, initializing clean schema defaults');
  return normalizeDb(JSON.parse(JSON.stringify(defaultData)));
}

function flushDbToDiskAtomic() {
  if (isFlushingDisk) {
    flushScheduled = true;
    return;
  }
  isFlushingDisk = true;
  flushScheduled = false;

  try {
    ensureDbFile();
    if (!memoryDb || typeof memoryDb !== 'object') {
      return;
    }
    const dataStr = JSON.stringify(memoryDb, null, 2);
    if (!dataStr || dataStr.length < 50) {
      console.error('Refusing to flush corrupt or empty DB string');
      return;
    }

    // Write atomically via temporary file then atomic rename
    fs.writeFileSync(TMP_FILE, dataStr, 'utf-8');
    
    // Verify tmp file exists and has content before replacement
    const stat = fs.statSync(TMP_FILE);
    if (stat.size > 50) {
      // Rotate existing DB to backup
      try {
        if (fs.existsSync(DB_FILE)) {
          fs.copyFileSync(DB_FILE, BAK_FILE);
        }
      } catch (cpErr) {}

      fs.renameSync(TMP_FILE, DB_FILE);
    }
  } catch (err) {
    console.error('Atomic DB flush error:', err.message);
  } finally {
    isFlushingDisk = false;
    if (flushScheduled) {
      setImmediate(flushDbToDiskAtomic);
    }
  }
}

async function initPersistence(options = {}) {
  if (isIsolatedTestMode()) {
    pgActive = false;
    pgAdapter = null;
    memoryDb = loadDbFromDisk();
    lastCommittedSnapshot = JSON.parse(JSON.stringify(memoryDb));
    return { mode: 'isolated_test_file' };
  }
  if (isPostgresMode()) {
    const Adapter = options.AdapterClass || PostgresAdapter;
    pgAdapter = new Adapter({ databaseUrl: process.env.DATABASE_URL, poolFactory: options.poolFactory });
    await pgAdapter.init();
    const state = await pgAdapter.loadState(defaultData);
    memoryDb = normalizeDb(state);
    lastCommittedSnapshot = JSON.parse(JSON.stringify(memoryDb));
    pgActive = true;
    return { mode: 'postgres' };
  }
  if (isProductionEnv() || process.env.REQUIRE_POSTGRES === 'true') {
    throw new Error('FATAL: PostgreSQL (DATABASE_URL) is required in production/REQUIRE_POSTGRES mode. JSON fallback is disabled.');
  }
  pgActive = false;
  pgAdapter = null;
  memoryDb = loadDbFromDisk();
  lastCommittedSnapshot = JSON.parse(JSON.stringify(memoryDb));
  return { mode: 'local_json_fallback' };
}

function getStorageMode() {
  if (isIsolatedTestMode()) return 'isolated_test_file';
  if (pgActive) return 'postgres';
  return 'local_json_fallback';
}

function readDb() {
  if (!memoryDb) {
    if (isPostgresMode() && !pgActive) {
      throw new Error('PostgreSQL persistence not initialized. Call initPersistence() at startup.');
    }
    if (!isIsolatedTestMode() && (isProductionEnv() || process.env.REQUIRE_POSTGRES === 'true')) {
      throw new Error('FATAL: PostgreSQL persistence is required in production. JSON fallback is disabled.');
    }
    memoryDb = loadDbFromDisk();
    lastCommittedSnapshot = JSON.parse(JSON.stringify(memoryDb));
  }
  return memoryDb;
}

function enqueuePgWrite(snapshot, options = {}) {
  const writePromise = pgWriteQueue.then(async () => {
    try {
      await pgAdapter.saveState(snapshot, options);
      lastCommittedSnapshot = snapshot;
    } catch (err) {
      if (lastCommittedSnapshot) {
        memoryDb = JSON.parse(JSON.stringify(lastCommittedSnapshot));
      }
      console.error('PostgreSQL writeDb error:', err.message);
      throw err;
    }
  });
  pendingWrites.add(writePromise);
  writePromise.finally(() => {
    pendingWrites.delete(writePromise);
  }).catch(() => {});
  pgWriteQueue = writePromise.catch(() => {});
  return writePromise;
}

function writeDb(data, options = {}) {
  if (data) {
    memoryDb = normalizeDb(data);
  }
  if (pgActive && pgAdapter) {
    const snapshot = JSON.parse(JSON.stringify(memoryDb));
    enqueuePgWrite(snapshot, options);
    return memoryDb;
  }
  flushDbToDiskAtomic();
  lastCommittedSnapshot = memoryDb ? JSON.parse(JSON.stringify(memoryDb)) : null;
  return memoryDb;
}

async function writeDbAsync(data, options = {}) {
  if (data) {
    memoryDb = normalizeDb(data);
  }
  if (pgActive && pgAdapter) {
    const snapshot = JSON.parse(JSON.stringify(memoryDb));
    await enqueuePgWrite(snapshot, options);
    return memoryDb;
  }
  flushDbToDiskAtomic();
  lastCommittedSnapshot = memoryDb ? JSON.parse(JSON.stringify(memoryDb)) : null;
  return memoryDb;
}

function hasPendingWrites() {
  return pendingWrites.size > 0;
}

async function flushWrites() {
  if (pendingWrites.size === 0) return;
  await Promise.all(Array.from(pendingWrites));
}

function appendAdminAuditLog({ adminId, adminUsername = '', action, targetType, targetId, details = {}, ip = '' }) {
  const db = readDb();
  db.adminAuditLogs = Array.isArray(db.adminAuditLogs) ? db.adminAuditLogs : [];
  const entry = {
    id: `aud_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    adminId: String(adminId || 'unknown'),
    adminUsername: String(adminUsername || ''),
    action: String(action || 'UNKNOWN'),
    targetType: String(targetType || 'UNKNOWN'),
    targetId: String(targetId || 'UNKNOWN'),
    details: details && typeof details === 'object' ? details : {},
    ip: String(ip || ''),
    createdAt: new Date().toISOString()
  };
  db.adminAuditLogs.unshift(entry);
  if (db.adminAuditLogs.length > 5000) {
    db.adminAuditLogs = db.adminAuditLogs.slice(0, 5000);
  }
  writeDb(db, { auditEntry: entry });
  return entry;
}

// Ensure flush on process exit (only for file-backed mode, never overwrite JSON in postgres mode)
process.on('exit', () => {
  if (memoryDb && !pgActive) {
    try {
      const dataStr = JSON.stringify(memoryDb, null, 2);
      fs.writeFileSync(DB_FILE, dataStr, 'utf-8');
    } catch(e) {}
  }
});

module.exports = {
  readDb,
  writeDb,
  writeDbAsync,
  flushWrites,
  hasPendingWrites,
  initPersistence,
  getStorageMode,
  appendAdminAuditLog
};
