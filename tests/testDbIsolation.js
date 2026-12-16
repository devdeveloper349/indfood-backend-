const fs = require('fs');
const os = require('os');
const path = require('path');

/**
 * Configures an isolated temporary database file via process.env.INDFOOD_DB_FILE
 * BEFORE src/models/db.js (or any controller/route importing it) is required.
 * Initializes clean schema defaults without reading or copying operational data.
 */
function buildCleanSchemaDefaults() {
  return {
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
    settings: {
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
}

let testDbFile = process.env.INDFOOD_DB_FILE ? path.resolve(process.env.INDFOOD_DB_FILE) : '';

if (!testDbFile) {
  const tmpRoot = os.tmpdir();
  const tmpDir = fs.mkdtempSync(path.join(tmpRoot, 'indfood-test-db-'));
  testDbFile = path.join(tmpDir, 'database.json');
  process.env.INDFOOD_DB_FILE = testDbFile;

  fs.writeFileSync(testDbFile, JSON.stringify(buildCleanSchemaDefaults(), null, 2), 'utf-8');

  process.once('exit', () => {
    const helperFiles = [testDbFile, `${testDbFile}.tmp`, `${testDbFile}.bak`];
    for (const filePath of helperFiles) {
      try {
        if (fs.existsSync(filePath)) {
          fs.unlinkSync(filePath);
        }
      } catch (_) {}
    }
    try {
      if (tmpDir.startsWith(tmpRoot) && fs.existsSync(tmpDir)) {
        fs.rmdirSync(tmpDir);
      }
    } catch (_) {}
  });
}

module.exports = {
  testDbFile
};
