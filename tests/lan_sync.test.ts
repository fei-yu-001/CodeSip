import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import {
  LanSyncServer,
  generateChallengeSignature,
  verifyChallengeResponse,
} from '../server/lanServer';
import { LocalIndexer } from '../server/indexer';
import { MAX_FILE, MAX_TEXT } from '../server/paths';

test('M4 BLE challenge-response verification and LAN high-speed sync server', async () => {
  const secret = 'fedcba9876543210fedcba9876543210';
  const nonce = 'random-nonce-16b';
  const timestamp = Date.now();

  // 1. Challenge-response HMAC test
  const sig = generateChallengeSignature(secret, nonce, timestamp);
  assert.ok(sig);
  assert.equal(verifyChallengeResponse(secret, nonce, timestamp, sig), true);
  assert.equal(verifyChallengeResponse(secret, 'wrong-nonce', timestamp, sig), false);

  // 2. Setup Indexer & local storage
  const db = new DatabaseSync(':memory:');
  const indexer = new LocalIndexer(db);
  const noteFiles = new Map<string, string>();
  const assetFiles = new Map<string, Buffer>();

  const sampleImg = Buffer.from('test-image-binary-stream');
  const assetRec = indexer.saveAsset(sampleImg, '.png');
  assetFiles.set(assetRec.asset_hash, sampleImg);

  const sampleNote = `# 随手批注
![截图](${assetRec.local_rel_path})
\`\`\`ts
const x = 10;
\`\`\`
`;
  const noteRec = indexer.saveNote('notes/review.md', sampleNote, 'pc-win-1');
  noteFiles.set('notes/review.md', noteRec.fullMarkdown);

  // 3. Start LAN Sync Server
  const lanServer = new LanSyncServer({
    deviceName: '斐哥工作站PC',
    deviceSecret: secret,
    indexer,
    readNoteFile: async (p) => noteFiles.get(p) ?? null,
    writeNoteFile: async (p, c) => {
      noteFiles.set(p, c);
    },
    readAssetFile: async (h) => assetFiles.get(h) ?? null,
  });

  const port = await lanServer.start();
  assert.ok(port > 0);
  const baseUrl = `http://127.0.0.1:${port}`;

  // 4. Unauthorized without token
  const unauthRes = await fetch(`${baseUrl}/local/ping`);
  assert.equal(unauthRes.status, 401);

  // 5. Authorized with Session Token
  const sessionToken = lanServer.issueSessionToken();
  const headers = { 'X-Session-Token': sessionToken };

  // GET /local/ping
  const pingRes = await fetch(`${baseUrl}/local/ping`, { headers });
  assert.equal(pingRes.status, 200);
  const pingData = await pingRes.json();
  assert.equal(pingData.deviceName, '斐哥工作站PC');
  assert.equal(pingData.totalNotes, 1);

  // POST /local/sync/diff
  const diffRes = await fetch(`${baseUrl}/local/sync/diff`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      notes: {
        'old-phone-note': 'old-hash',
      },
    }),
  });
  assert.equal(diffRes.status, 200);
  const diffData = await diffRes.json();
  assert.ok(diffData.phoneNeedsUpdate.includes(noteRec.record.note_id));
  assert.ok(diffData.pcNeedsUpdate.includes('old-phone-note'));

  // GET /local/file/note/:note_id
  const noteRes = await fetch(`${baseUrl}/local/file/note/${noteRec.record.note_id}`, { headers });
  assert.equal(noteRes.status, 200);
  assert.equal(noteRes.headers.get('x-content-hash'), noteRec.record.content_hash);
  const fetchedNoteText = await noteRes.text();
  assert.ok(fetchedNoteText.includes('const x = 10;'));

  // GET /local/file/asset/:hash
  const assetRes = await fetch(`${baseUrl}/local/file/asset/${assetRec.asset_hash}`, { headers });
  assert.equal(assetRes.status, 200);
  assert.equal(assetRes.headers.get('content-type'), 'image/png');
  const assetBlob = await assetRes.arrayBuffer();
  assert.equal(Buffer.from(assetBlob).equals(sampleImg), true);

  // POST /local/sync/push-note (mobile pushes back quick annotations)
  const annotatedNote = fetchedNoteText + '\n> [!NOTE] 斐哥手机在复习时划线批注';
  const pushRes = await fetch(`${baseUrl}/local/sync/push-note`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      filePath: 'notes/review.md',
      content: annotatedNote,
    }),
  });
  assert.equal(pushRes.status, 200);
  const pushJson = await pushRes.json();
  assert.equal(pushJson.ok, true);

  // Check PC file updated
  assert.ok(noteFiles.get('notes/review.md')?.includes('斐哥手机在复习时划线批注'));

  await lanServer.close();
});

test('verifyChallengeResponse rejects stale, future, non-finite timestamps and invalid signatures', () => {
  const secret = 'fedcba9876543210fedcba9876543210';
  const nonce = 'random-nonce-16b';
  const now = Date.now();

  // Valid fresh challenge
  const freshSig = generateChallengeSignature(secret, nonce, now);
  assert.equal(verifyChallengeResponse(secret, nonce, now, freshSig), true);

  // Stale timestamp (24h old)
  const staleTimestamp = now - 24 * 60 * 60 * 1000;
  const staleSig = generateChallengeSignature(secret, nonce, staleTimestamp);
  assert.equal(verifyChallengeResponse(secret, nonce, staleTimestamp, staleSig), false);

  // Far-future timestamp (10m ahead)
  const futureTimestamp = now + 10 * 60 * 1000;
  const futureSig = generateChallengeSignature(secret, nonce, futureTimestamp);
  assert.equal(verifyChallengeResponse(secret, nonce, futureTimestamp, futureSig), false);

  // Non-finite timestamps
  assert.equal(verifyChallengeResponse(secret, nonce, Number.NaN, freshSig), false);
  assert.equal(verifyChallengeResponse(secret, nonce, Number.POSITIVE_INFINITY, freshSig), false);
  assert.equal(verifyChallengeResponse(secret, nonce, Number.NEGATIVE_INFINITY, freshSig), false);

  // Mismatched-length and non-string signatures
  assert.equal(verifyChallengeResponse(secret, nonce, now, 'short'), false);
  assert.equal(verifyChallengeResponse(secret, nonce, now, `${freshSig}00`), false);
  assert.equal(verifyChallengeResponse(secret, nonce, now, '测'.repeat(freshSig.length)), false);
  assert.equal(verifyChallengeResponse(secret, nonce, now, null as unknown as string), false);
});

test('LanSyncServer rejects traversal/excluded paths, invalid content, malformed JSON, and oversized bodies', async () => {
  const db = new DatabaseSync(':memory:');
  const indexer = new LocalIndexer(db);
  const writtenPaths: string[] = [];

  const lanServer = new LanSyncServer({
    deviceName: 'HardeningTestPC',
    deviceSecret: 'fedcba9876543210fedcba9876543210',
    indexer,
    readNoteFile: async () => null,
    writeNoteFile: async (p) => {
      writtenPaths.push(p);
    },
    readAssetFile: async () => null,
  });

  const port = await lanServer.start();
  const baseUrl = `http://127.0.0.1:${port}`;
  const sessionToken = lanServer.issueSessionToken();
  const headers = {
    'X-Session-Token': sessionToken,
    'Content-Type': 'application/json',
  };

  try {
    // 1. Path traversal rejected with HTTP 400 and writeNoteFile not called
    const traversalRes = await fetch(`${baseUrl}/local/sync/push-note`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ filePath: '../inert-marker.md', content: 'INERT_MARKER' }),
    });
    assert.equal(traversalRes.status, 400);
    assert.equal(writtenPaths.length, 0);

    // 2. Excluded path (.git/config) rejected with HTTP 400 and writeNoteFile not called
    const excludedRes = await fetch(`${baseUrl}/local/sync/push-note`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ filePath: '.git/config', content: 'INERT_MARKER' }),
    });
    assert.equal(excludedRes.status, 400);
    assert.equal(writtenPaths.length, 0);

    // 3. Non-string content rejected with HTTP 400
    const badContentRes = await fetch(`${baseUrl}/local/sync/push-note`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ filePath: 'notes/valid.md', content: 12345 }),
    });
    assert.equal(badContentRes.status, 400);
    assert.equal(writtenPaths.length, 0);

    // 4. Content exceeding MAX_TEXT rejected with HTTP 400
    const oversizedContentRes = await fetch(`${baseUrl}/local/sync/push-note`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ filePath: 'notes/too-big.md', content: 'a'.repeat(MAX_TEXT + 1) }),
    });
    assert.equal(oversizedContentRes.status, 400);
    assert.equal(writtenPaths.length, 0);

    // 5. Malformed JSON rejected with HTTP 400 (not 500)
    const malformedRes = await fetch(`${baseUrl}/local/sync/push-note`, {
      method: 'POST',
      headers,
      body: '{"filePath": "notes/broken.md",',
    });
    assert.equal(malformedRes.status, 400);
    assert.equal(writtenPaths.length, 0);

    // 6. Oversized body (> MAX_FILE) with Content-Length rejected with HTTP 413
    const oversizedBody = JSON.stringify({
      filePath: 'notes/huge.md',
      content: 'x'.repeat(MAX_FILE + 1024),
    });
    const oversizedRes = await fetch(`${baseUrl}/local/sync/push-note`, {
      method: 'POST',
      headers,
      body: oversizedBody,
    });
    assert.equal(oversizedRes.status, 413);
    assert.equal(writtenPaths.length, 0);

    // 7. Oversized chunked body (no Content-Length) rejected with HTTP 413
    const chunkedStatus = await new Promise<number>((resolve, reject) => {
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port,
          path: '/local/sync/diff',
          method: 'POST',
          headers: {
            'X-Session-Token': sessionToken,
            'Content-Type': 'application/json',
            'Transfer-Encoding': 'chunked',
          },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        },
      );
      req.on('error', reject);
      const chunk = Buffer.alloc(1024 * 1024, 'a');
      for (let i = 0; i < 9; i++) {
        req.write(chunk);
      }
      req.end();
    });
    assert.equal(chunkedStatus, 413);
  } finally {
    await lanServer.close();
  }
});
