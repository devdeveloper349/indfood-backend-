const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const RINGTONE_FILE_PATH = path.join(__dirname, '../../assets/media/indfood-order-alert.mp3');

let cachedRingtoneMeta = null;

function computeFileSha256Chunked(filePath) {
  const hash = crypto.createHash('sha256');
  const buf = Buffer.allocUnsafe(16384);
  const fd = fs.openSync(filePath, 'r');
  try {
    let bytesRead;
    while ((bytesRead = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(bytesRead === buf.length ? buf : buf.subarray(0, bytesRead));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

function getRingtoneMeta() {
  if (!fs.existsSync(RINGTONE_FILE_PATH)) {
    return null;
  }
  const stat = fs.statSync(RINGTONE_FILE_PATH);
  if (!stat.isFile() || stat.size <= 0) {
    return null;
  }
  if (
    cachedRingtoneMeta &&
    cachedRingtoneMeta.size === stat.size &&
    cachedRingtoneMeta.mtimeMs === stat.mtimeMs
  ) {
    return cachedRingtoneMeta;
  }
  const sha256 = computeFileSha256Chunked(RINGTONE_FILE_PATH);
  cachedRingtoneMeta = {
    size: stat.size,
    mtimeMs: stat.mtimeMs,
    etag: `"${sha256.slice(0, 32)}"`,
    sha256
  };
  return cachedRingtoneMeta;
}

function isEtagMatch(ifNoneMatchHeader, etag) {
  if (!ifNoneMatchHeader || typeof ifNoneMatchHeader !== 'string') return false;
  const trimmed = ifNoneMatchHeader.trim();
  if (trimmed === '*') return true;
  return trimmed
    .split(',')
    .map(part => part.trim().replace(/^W\//i, ''))
    .some(candidate => candidate === etag);
}

function parseByteRange(rangeHeader, fileSize) {
  if (!rangeHeader || typeof rangeHeader !== 'string') return null;
  const match = /^bytes=([^\s,]+)$/i.exec(rangeHeader.trim());
  if (!match) return { invalid: true };

  const spec = match[1];
  const dashIdx = spec.indexOf('-');
  if (dashIdx === -1) return { invalid: true };

  const startStr = spec.slice(0, dashIdx);
  const endStr = spec.slice(dashIdx + 1);

  if (startStr === '' && endStr === '') return { invalid: true };
  if (startStr !== '' && !/^\d+$/.test(startStr)) return { invalid: true };
  if (endStr !== '' && !/^\d+$/.test(endStr)) return { invalid: true };

  let start;
  let end;
  if (startStr === '') {
    // Suffix range: bytes=-N
    const suffixLen = Number(endStr);
    if (!Number.isSafeInteger(suffixLen) || suffixLen <= 0) return { invalid: true };
    start = Math.max(0, fileSize - suffixLen);
    end = fileSize - 1;
  } else {
    start = Number(startStr);
    if (!Number.isSafeInteger(start) || start < 0 || start >= fileSize) {
      return { invalid: true };
    }
    if (endStr === '') {
      end = fileSize - 1;
    } else {
      end = Number(endStr);
      if (!Number.isSafeInteger(end) || end < start) {
        return { invalid: true };
      }
      if (end >= fileSize) {
        end = fileSize - 1;
      }
    }
  }
  return { invalid: false, start, end };
}

/**
 * GET / HEAD /api/media/order-ringtone
 * Serves the exact INDFood order alert ringtone from backend-managed storage.
 * Supports ETag / 304 Not Modified caching and HTTP Range requests for streaming
 * by both native Android MediaPlayer caching and HTML5 <audio> clients.
 */
function streamOrderRingtone(req, res) {
  let meta;
  try {
    meta = getRingtoneMeta();
  } catch (err) {
    console.error('Ringtone metadata read error:', err.message);
    return res.status(500).json({
      success: false,
      message: 'Failed to access order alert ringtone media.'
    });
  }

  if (!meta) {
    return res.status(404).json({
      success: false,
      message: 'Order alert ringtone media is not available on the server.'
    });
  }

  res.setHeader('Content-Type', 'audio/mpeg');
  res.setHeader('ETag', meta.etag);
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Content-SHA256', meta.sha256);

  if (isEtagMatch(req.headers && req.headers['if-none-match'], meta.etag)) {
    return res.status(304).end();
  }

  const rangeHeader = req.headers && req.headers.range;
  let streamOpts = {};
  if (rangeHeader !== undefined) {
    const parsed = parseByteRange(rangeHeader, meta.size);
    if (!parsed || parsed.invalid) {
      res.setHeader('Content-Range', `bytes */${meta.size}`);
      return res.status(416).end();
    }
    const chunkSize = (parsed.end - parsed.start) + 1;
    res.status(206);
    res.setHeader('Content-Range', `bytes ${parsed.start}-${parsed.end}/${meta.size}`);
    res.setHeader('Content-Length', chunkSize);
    if (req.method === 'HEAD') {
      return res.end();
    }
    streamOpts = { start: parsed.start, end: parsed.end };
  } else {
    res.setHeader('Content-Length', meta.size);
    if (req.method === 'HEAD') {
      return res.status(200).end();
    }
  }

  const readStream = fs.createReadStream(RINGTONE_FILE_PATH, streamOpts);
  readStream.on('error', (err) => {
    console.error('Ringtone stream error:', err.message);
    if (!res.headersSent) {
      res.status(500).json({
        success: false,
        message: 'Error streaming order alert ringtone.'
      });
    } else {
      res.destroy();
    }
  });
  res.on('close', () => {
    if (!readStream.destroyed) {
      readStream.destroy();
    }
  });
  return readStream.pipe(res);
}

module.exports = {
  streamOrderRingtone,
  RINGTONE_FILE_PATH
};
