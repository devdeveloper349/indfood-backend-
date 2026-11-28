/**
 * Focused verification suite for /api/media/order-ringtone
 */
const assert = require('assert');
const crypto = require('crypto');
const express = require('express');
const fs = require('fs');
const http = require('http');
const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '../.env') });
const apiRoutes = require('../src/routes/api');
const { streamOrderRingtone, RINGTONE_FILE_PATH } = require('../src/controllers/mediaController');

function reqHttp(port, method, reqPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, path: reqPath, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

async function run() {
  const app = express();
  app.use('/api', apiRoutes);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const port = server.address().port;
    const expectedBuf = fs.readFileSync(RINGTONE_FILE_PATH);
    const expectedSha = crypto.createHash('sha256').update(expectedBuf).digest('hex');

    // 1. GET 200 full stream + headers
    const getRes = await reqHttp(port, 'GET', '/api/media/order-ringtone');
    assert.strictEqual(getRes.status, 200);
    assert.strictEqual(getRes.headers['content-type'], 'audio/mpeg');
    assert.strictEqual(Number(getRes.headers['content-length']), expectedBuf.length);
    assert.strictEqual(getRes.headers['accept-ranges'], 'bytes');
    assert.strictEqual(getRes.headers['x-content-sha256'], expectedSha);
    assert(getRes.body.equals(expectedBuf), 'GET body must match MP3 bytes exactly');

    // 2. HEAD 200 without body
    const headRes = await reqHttp(port, 'HEAD', '/api/media/order-ringtone');
    assert.strictEqual(headRes.status, 200);
    assert.strictEqual(headRes.headers['content-type'], 'audio/mpeg');
    assert.strictEqual(Number(headRes.headers['content-length']), expectedBuf.length);
    assert.strictEqual(headRes.body.length, 0);

    // 3. ETag / 304 on GET & HEAD (single, weak, comma-separated)
    const etag = getRes.headers.etag;
    const res304 = await reqHttp(port, 'GET', '/api/media/order-ringtone', { 'If-None-Match': etag });
    const res304Multi = await reqHttp(port, 'GET', '/api/media/order-ringtone', { 'If-None-Match': `"other", W/${etag}` });
    const head304 = await reqHttp(port, 'HEAD', '/api/media/order-ringtone', { 'If-None-Match': etag });
    assert.strictEqual(res304.status, 304);
    assert.strictEqual(res304Multi.status, 304);
    assert.strictEqual(head304.status, 304);

    // 4. Valid Range 206 (explicit, open-ended, suffix, clamped end, HEAD Range)
    const rExplicit = await reqHttp(port, 'GET', '/api/media/order-ringtone', { Range: 'bytes=0-1023' });
    assert.strictEqual(rExplicit.status, 206);
    assert.strictEqual(rExplicit.headers['content-range'], `bytes 0-1023/${expectedBuf.length}`);
    assert.strictEqual(Number(rExplicit.headers['content-length']), 1024);
    assert(rExplicit.body.equals(expectedBuf.subarray(0, 1024)));

    const rOpen = await reqHttp(port, 'GET', '/api/media/order-ringtone', { Range: `bytes=${expectedBuf.length - 500}-` });
    assert.strictEqual(rOpen.status, 206);
    assert.strictEqual(rOpen.body.length, 500);
    assert(rOpen.body.equals(expectedBuf.subarray(expectedBuf.length - 500)));

    const rSuffix = await reqHttp(port, 'GET', '/api/media/order-ringtone', { Range: 'bytes=-256' });
    assert.strictEqual(rSuffix.status, 206);
    assert.strictEqual(rSuffix.body.length, 256);
    assert(rSuffix.body.equals(expectedBuf.subarray(expectedBuf.length - 256)));

    const rClamped = await reqHttp(port, 'GET', '/api/media/order-ringtone', { Range: `bytes=${expectedBuf.length - 100}-99999999` });
    assert.strictEqual(rClamped.status, 206);
    assert.strictEqual(rClamped.body.length, 100);

    const rHead = await reqHttp(port, 'HEAD', '/api/media/order-ringtone', { Range: 'bytes=0-1023' });
    assert.strictEqual(rHead.status, 206);
    assert.strictEqual(Number(rHead.headers['content-length']), 1024);
    assert.strictEqual(rHead.body.length, 0);

    // 5. Invalid Range -> 416
    for (const badRange of ['bytes=9999999-10000000', 'bytes=500-100', 'bytes=abc-def', 'bytes=10xyz-20', 'items=0-10', 'bytes=-0']) {
      const badRes = await reqHttp(port, 'GET', '/api/media/order-ringtone', { Range: badRange });
      assert.strictEqual(badRes.status, 416, `Expected 416 for ${badRange}, got ${badRes.status}`);
      assert.strictEqual(badRes.headers['content-range'], `bytes */${expectedBuf.length}`);
    }

    // 6. Missing audio file handling -> 404 JSON
    const origExistsSync = fs.existsSync;
    fs.existsSync = (p) => (p === RINGTONE_FILE_PATH ? false : origExistsSync(p));
    let missingStatus = null;
    let missingJson = null;
    try {
      const fakeReq = { method: 'GET', headers: {} };
      const fakeRes = {
        setHeader() {},
        status(code) { missingStatus = code; return this; },
        json(obj) { missingJson = obj; return this; }
      };
      streamOrderRingtone(fakeReq, fakeRes);
    } finally {
      fs.existsSync = origExistsSync;
    }
    assert.strictEqual(missingStatus, 404);
    assert.strictEqual(missingJson.success, false);

    console.log('✅ ALL ringtoneMediaEndpoint.test.js assertions PASSED');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

run().catch((err) => {
  console.error('❌ ringtoneMediaEndpoint.test.js FAILED:', err);
  process.exit(1);
});
