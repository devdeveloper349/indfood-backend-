const https = require('https');
const jwt = require('jsonwebtoken');

const FIREBASE_CERTS_URL = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const GOOGLE_CERTS_URL = 'https://www.googleapis.com/oauth2/v1/certs';

// In-memory public certificate cache keyed by URL
const certCache = new Map();

function getConfiguredFirebaseProjectId() {
  return (process.env.FIREBASE_PROJECT_ID || 'indfood-5f510').trim();
}

function getConfiguredGoogleClientIds() {
  const raw = process.env.GOOGLE_CLIENT_ID || process.env.GOOGLE_CLIENT_IDS || '';
  return raw
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
}

function parseCacheControlMaxAge(headerValue) {
  if (!headerValue || typeof headerValue !== 'string') return 3600;
  const match = headerValue.match(/max-age=(\d+)/i);
  if (!match) return 3600;
  const parsed = parseInt(match[1], 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 3600;
}

function fetchCertificates(url) {
  const cached = certCache.get(url);
  if (cached && cached.expiresAt > Date.now() && cached.certs) {
    return Promise.resolve(cached.certs);
  }

  return new Promise((resolve, reject) => {
    const req = https.get(url, { timeout: 5000 }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`Certificate endpoint returned HTTP ${res.statusCode}`));
      }
      let rawBody = '';
      res.on('data', chunk => {
        rawBody += chunk;
      });
      res.on('end', () => {
        try {
          const certs = JSON.parse(rawBody);
          if (!certs || typeof certs !== 'object') {
            return reject(new Error('Invalid certificate JSON response'));
          }
          const maxAgeSec = parseCacheControlMaxAge(res.headers['cache-control']);
          certCache.set(url, {
            certs,
            expiresAt: Date.now() + (maxAgeSec * 1000)
          });
          return resolve(certs);
        } catch (parseErr) {
          return reject(new Error(`Failed to parse public certificates: ${parseErr.message}`));
        }
      });
    });

    req.on('timeout', () => {
      req.destroy(new Error('Public certificate fetch timed out'));
    });
    req.on('error', (err) => {
      reject(err);
    });
  });
}

function decodeJwtParts(idToken) {
  if (!idToken || typeof idToken !== 'string') return null;
  const parts = idToken.trim().split('.');
  if (parts.length !== 3) return null;
  return jwt.decode(idToken.trim(), { complete: true });
}

/**
 * Cryptographically verifies a Firebase Auth ID Token (RS256) against Google's official public X.509 certs.
 * Never trusts unsigned tokens or client-supplied claims.
 */
async function verifyFirebaseIdToken(idToken, certFetcher = fetchCertificates) {
  if (!idToken || typeof idToken !== 'string' || !idToken.trim()) {
    return { valid: false, reason: 'Missing Firebase ID token.' };
  }

  const projectId = getConfiguredFirebaseProjectId();
  if (!projectId) {
    return { valid: false, reason: 'Firebase project configuration missing on server.' };
  }

  const decodedComplete = decodeJwtParts(idToken);
  if (!decodedComplete || !decodedComplete.header || !decodedComplete.payload) {
    return { valid: false, reason: 'Malformed Firebase ID token.' };
  }

  const { kid, alg } = decodedComplete.header;
  if (!kid || alg !== 'RS256') {
    return { valid: false, reason: 'Unsupported or unsigned Firebase ID token header.' };
  }

  let certs;
  try {
    certs = await certFetcher(FIREBASE_CERTS_URL);
  } catch (err) {
    return { valid: false, reason: `Unable to verify Firebase token signature: ${err.message}` };
  }

  const pemCert = certs && certs[kid];
  if (!pemCert) {
    return { valid: false, reason: 'Firebase token key ID is invalid or rotated.' };
  }

  try {
    const verified = jwt.verify(idToken.trim(), pemCert, {
      algorithms: ['RS256'],
      audience: projectId,
      issuer: `https://securetoken.google.com/${projectId}`
    });

    if (!verified || typeof verified.sub !== 'string' || !verified.sub.trim()) {
      return { valid: false, reason: 'Invalid Firebase token subject.' };
    }

    const cleanPhone = verified.phone_number
      ? String(verified.phone_number).replace(/\D/g, '').slice(-10)
      : '';
    const cleanEmail = verified.email
      ? String(verified.email).toLowerCase().trim()
      : '';

    return {
      valid: true,
      provider: 'firebase',
      uid: verified.sub,
      phoneNumber: cleanPhone,
      email: cleanEmail,
      emailVerified: verified.email_verified === true,
      name: verified.name || '',
      signInProvider: verified.firebase && verified.firebase.sign_in_provider ? verified.firebase.sign_in_provider : ''
    };
  } catch (err) {
    return {
      valid: false,
      reason: err.name === 'TokenExpiredError' ? 'Firebase ID token expired.' : 'Invalid Firebase ID token signature.'
    };
  }
}

/**
 * Cryptographically verifies either:
 * 1) A Firebase Google-Auth ID token (issuer: securetoken.google.com/<projectId>, email_verified === true), OR
 * 2) A Google Identity OAuth2 ID token (issuer: accounts.google.com, aud matching GOOGLE_CLIENT_ID, email_verified === true).
 * Fails closed when required configuration or token proof is missing.
 */
async function verifyGoogleIdToken(idToken, certFetcher = fetchCertificates) {
  if (!idToken || typeof idToken !== 'string' || !idToken.trim()) {
    return { valid: false, reason: 'Missing Google ID token.' };
  }

  const decodedComplete = decodeJwtParts(idToken);
  if (!decodedComplete || !decodedComplete.header || !decodedComplete.payload) {
    return { valid: false, reason: 'Malformed Google ID token.' };
  }

  const { kid, alg } = decodedComplete.header;
  if (!kid || alg !== 'RS256') {
    return { valid: false, reason: 'Unsupported or unsigned Google ID token header.' };
  }

  const iss = String(decodedComplete.payload.iss || '');
  const projectId = getConfiguredFirebaseProjectId();

  // Case 1: Firebase ID token issued after Google sign-in
  if (iss === `https://securetoken.google.com/${projectId}`) {
    const fbRes = await verifyFirebaseIdToken(idToken, certFetcher);
    if (!fbRes.valid) return fbRes;
    if (!fbRes.email || !fbRes.emailVerified) {
      return { valid: false, reason: 'Google account email is not verified.' };
    }
    return fbRes;
  }

  // Case 2: Direct Google OAuth2 ID token
  if (iss === 'https://accounts.google.com' || iss === 'accounts.google.com') {
    const allowedClientIds = getConfiguredGoogleClientIds();
    if (allowedClientIds.length === 0) {
      return { valid: false, reason: 'Google OAuth client ID is not configured on server.' };
    }

    let certs;
    try {
      certs = await certFetcher(GOOGLE_CERTS_URL);
    } catch (err) {
      return { valid: false, reason: `Unable to verify Google token signature: ${err.message}` };
    }

    const pemCert = certs && certs[kid];
    if (!pemCert) {
      return { valid: false, reason: 'Google token key ID is invalid or rotated.' };
    }

    try {
      const verified = jwt.verify(idToken.trim(), pemCert, {
        algorithms: ['RS256'],
        audience: allowedClientIds,
        issuer: ['https://accounts.google.com', 'accounts.google.com']
      });

      if (!verified || !verified.email || verified.email_verified !== true) {
        return { valid: false, reason: 'Google account email is missing or not verified.' };
      }

      return {
        valid: true,
        provider: 'google',
        uid: verified.sub || '',
        email: String(verified.email).toLowerCase().trim(),
        emailVerified: true,
        name: verified.name || '',
        phoneNumber: ''
      };
    } catch (err) {
      return {
        valid: false,
        reason: err.name === 'TokenExpiredError' ? 'Google ID token expired.' : 'Invalid Google ID token signature.'
      };
    }
  }

  return { valid: false, reason: 'Unrecognized Google/Firebase token issuer.' };
}

module.exports = {
  verifyFirebaseIdToken,
  verifyGoogleIdToken,
  fetchCertificates,
  FIREBASE_CERTS_URL,
  GOOGLE_CERTS_URL
};
