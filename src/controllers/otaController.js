const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { readDb, writeDb } = require('../models/db');

const VALID_APP_IDS = [
  'indfood-customer',
  'indfood-rider',
  'indfood-restaurant',
  'indfood-admin'
];

const APP_DISPLAY_NAMES = {
  'indfood-customer': 'INDFood Customer',
  'indfood-rider': 'INDFood Delivery Partner',
  'indfood-restaurant': 'INDFood Restaurant',
  'indfood-admin': 'INDFood Master Admin'
};

/**
 * Compare two semver strings (e.g., '1.7.2' vs '1.7.1')
 * Returns 1 if v1 > v2, -1 if v1 < v2, 0 if equal.
 */
function compareSemver(v1, v2) {
  if (!v1 || !v2) return 0;
  const p1 = String(v1).replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  const p2 = String(v2).replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  const len = Math.max(p1.length, p2.length);

  for (let i = 0; i < len; i++) {
    const n1 = p1[i] || 0;
    const n2 = p2[i] || 0;
    if (n1 > n2) return 1;
    if (n1 < n2) return -1;
  }
  return 0;
}

/**
 * GET /api/ota/check
 * Query: appId, currentVersion, nativeBuildCode
 */
function checkOtaUpdate(req, res) {
  const q = req.query || {};
  const b = req.body || {};
  const appId = String(q.appId || b.appId || '').trim();
  const currentVersion = String(q.currentVersion || q.version || b.currentVersion || b.version || '1.7.1').trim();
  const nativeBuildCode = parseInt(q.nativeBuildCode || b.nativeBuildCode || '24', 10);

  if (!appId || !VALID_APP_IDS.includes(appId)) {
    return res.status(400).json({
      success: false,
      message: `Invalid or missing appId. Must be one of: ${VALID_APP_IDS.join(', ')}`
    });
  }

  const db = readDb();
  const updates = (db.otaUpdates || []).filter(u => u && u.appId === appId && u.status === 'ACTIVE');

  // Sort updates by semver descending
  updates.sort((a, b) => compareSemver(b.version, a.version));

  const latest = updates[0];

  if (!latest) {
    return res.json({
      success: true,
      hasUpdate: false,
      appId,
      currentVersion,
      latestVersion: currentVersion,
      message: "You're up to date! Your app is running the latest available version."
    });
  }

  const hasNewerVersion = compareSemver(latest.version, currentVersion) > 0;
  const isNativeCompatible = !latest.minNativeBuild || latest.minNativeBuild <= nativeBuildCode;

  if (hasNewerVersion && isNativeCompatible) {
    return res.json({
      success: true,
      hasUpdate: true,
      appId,
      appName: APP_DISPLAY_NAMES[appId] || appId,
      currentVersion,
      latestVersion: latest.version,
      version: latest.version,
      minNativeBuild: latest.minNativeBuild || 24,
      packageSize: latest.packageSize || '420 KB',
      sha256: latest.sha256 || '',
      releaseNotes: Array.isArray(latest.releaseNotes) ? latest.releaseNotes : [
        'Enhanced interface responsiveness and visual polish',
        'Optimized network caching and background data sync',
        'Performance improvements and bug fixes'
      ],
      publishedAt: latest.publishedAt || new Date().toISOString(),
      downloadUrl: `/api/ota/download/${encodeURIComponent(appId)}/${encodeURIComponent(latest.version)}`
    });
  }

  return res.json({
    success: true,
    hasUpdate: false,
    appId,
    appName: APP_DISPLAY_NAMES[appId] || appId,
    currentVersion,
    latestVersion: latest.version,
    message: "You're up to date! Your app is running the latest available version."
  });
}

/**
 * GET /api/ota/download/:appId/:version
 */
function downloadOtaPackage(req, res) {
  const { appId, version } = req.params;

  if (!appId || !VALID_APP_IDS.includes(appId)) {
    return res.status(400).json({
      success: false,
      message: `Invalid appId: ${appId}`
    });
  }

  const db = readDb();
  const update = (db.otaUpdates || []).find(u => u && u.appId === appId && u.version === version && u.status === 'ACTIVE');

  if (!update) {
    return res.status(404).json({
      success: false,
      message: `No active OTA package found for ${appId} version ${version}`
    });
  }

  let htmlContent = update.htmlContent || '';

  // If HTML content wasn't stored in DB, read from app's asset file as fallback
  if (!htmlContent) {
    const assetPath = path.join(__dirname, '../../../apps', appId, 'assets/index.html');
    if (fs.existsSync(assetPath)) {
      htmlContent = fs.readFileSync(assetPath, 'utf8');
    }
  }

  if (!htmlContent) {
    return res.status(500).json({
      success: false,
      message: 'OTA package content is currently unavailable.'
    });
  }

  const sha256 = update.sha256 || crypto.createHash('sha256').update(htmlContent, 'utf8').digest('hex');
  const packageSize = update.packageSize || `${(Buffer.byteLength(htmlContent, 'utf8') / 1024).toFixed(1)} KB`;

  return res.json({
    success: true,
    appId: update.appId,
    appName: APP_DISPLAY_NAMES[appId] || appId,
    version: update.version,
    packageSize,
    sha256,
    publishedAt: update.publishedAt,
    releaseNotes: update.releaseNotes || [],
    htmlContent
  });
}

/**
 * POST /api/ota/publish
 * Admin Only
 */
function publishOtaUpdate(req, res) {
  const {
    appId,
    version,
    releaseNotes,
    htmlContent,
    minNativeBuild = 24
  } = req.body;

  if (!appId || !VALID_APP_IDS.includes(appId)) {
    return res.status(400).json({
      success: false,
      message: `Invalid or missing appId. Must be one of: ${VALID_APP_IDS.join(', ')}`
    });
  }

  if (!version || typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version.trim())) {
    return res.status(400).json({
      success: false,
      message: 'Invalid version format. Must be semantic versioning like 1.7.2'
    });
  }

  const cleanVersion = version.trim();
  let content = htmlContent;

  // If HTML content is not explicitly provided in body, load from app's asset directory
  if (!content) {
    const assetPath = path.join(__dirname, '../../../apps', appId, 'assets/index.html');
    if (fs.existsSync(assetPath)) {
      content = fs.readFileSync(assetPath, 'utf8');
    }
  }

  if (!content || typeof content !== 'string' || content.length < 50) {
    return res.status(400).json({
      success: false,
      message: 'Frontend HTML content is required to publish an OTA update.'
    });
  }

  let notesArray = [];
  if (Array.isArray(releaseNotes)) {
    notesArray = releaseNotes.map(n => String(n).trim()).filter(Boolean);
  } else if (typeof releaseNotes === 'string') {
    notesArray = releaseNotes.split('\n').map(n => n.replace(/^[-*•]\s*/, '').trim()).filter(Boolean);
  }
  if (notesArray.length === 0) {
    notesArray = [
      'Visual polish and UI performance improvements',
      'Instant offline asset caching support',
      'Bug fixes and stability enhancements'
    ];
  }

  const sha256 = crypto.createHash('sha256').update(content, 'utf8').digest('hex');
  const packageSize = `${(Buffer.byteLength(content, 'utf8') / 1024).toFixed(1)} KB`;

  const db = readDb();
  db.otaUpdates = db.otaUpdates || [];

  // Check if update with same appId and version already exists
  const existingIdx = db.otaUpdates.findIndex(u => u && u.appId === appId && u.version === cleanVersion);

  const newUpdate = {
    id: `ota_${appId}_${cleanVersion}_${Date.now().toString(36)}`,
    appId,
    appName: APP_DISPLAY_NAMES[appId] || appId,
    version: cleanVersion,
    minNativeBuild: parseInt(minNativeBuild, 10) || 24,
    packageSize,
    sha256,
    releaseNotes: notesArray,
    htmlContent: content,
    status: 'ACTIVE',
    publishedAt: new Date().toISOString()
  };

  if (existingIdx !== -1) {
    db.otaUpdates[existingIdx] = newUpdate;
  } else {
    db.otaUpdates.push(newUpdate);
  }

  writeDb(db);

  return res.status(201).json({
    success: true,
    message: `OTA Frontend update v${cleanVersion} for ${APP_DISPLAY_NAMES[appId]} published successfully!`,
    update: {
      id: newUpdate.id,
      appId: newUpdate.appId,
      appName: newUpdate.appName,
      version: newUpdate.version,
      packageSize: newUpdate.packageSize,
      sha256: newUpdate.sha256,
      releaseNotes: newUpdate.releaseNotes,
      status: newUpdate.status,
      publishedAt: newUpdate.publishedAt
    }
  });
}

/**
 * GET /api/ota/versions/:appId
 */
function listOtaVersions(req, res) {
  const { appId } = req.params;

  if (appId && !VALID_APP_IDS.includes(appId)) {
    return res.status(400).json({
      success: false,
      message: `Invalid appId: ${appId}`
    });
  }

  const db = readDb();
  let list = db.otaUpdates || [];
  if (appId) {
    list = list.filter(u => u && u.appId === appId);
  }

  const safeList = list.map(u => ({
    id: u.id,
    appId: u.appId,
    appName: u.appName || APP_DISPLAY_NAMES[u.appId],
    version: u.version,
    packageSize: u.packageSize,
    sha256: u.sha256,
    releaseNotes: u.releaseNotes,
    status: u.status,
    publishedAt: u.publishedAt
  }));

  safeList.sort((a, b) => compareSemver(b.version, a.version));

  return res.json({
    success: true,
    updates: safeList
  });
}

/**
 * POST /api/ota/rollback
 * Admin Only
 */
function rollbackOtaUpdate(req, res) {
  const { appId, version } = req.body;

  if (!appId || !VALID_APP_IDS.includes(appId)) {
    return res.status(400).json({
      success: false,
      message: `Invalid or missing appId.`
    });
  }

  const db = readDb();
  db.otaUpdates = db.otaUpdates || [];

  let updated = false;
  db.otaUpdates.forEach(u => {
    if (u && u.appId === appId && (!version || u.version === version)) {
      u.status = 'INACTIVE';
      updated = true;
    }
  });

  if (updated) {
    writeDb(db);
    return res.json({
      success: true,
      message: `OTA update deactivated for ${appId}`
    });
  }

  return res.status(404).json({
    success: false,
    message: 'No matching active update found to rollback'
  });
}

module.exports = {
  checkOtaUpdate,
  downloadOtaPackage,
  publishOtaUpdate,
  listOtaVersions,
  rollbackOtaUpdate,
  compareSemver,
  VALID_APP_IDS
};
