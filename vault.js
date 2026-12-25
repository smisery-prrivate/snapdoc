'use strict';
/* Snapdoc vault — all cryptography in one place. WebCrypto only, no libraries.

   LK  local key   random AES-256-GCM key, one per device. Encrypts everything this app stores
                   on the device. It is kept in "slots":
                     device  wrapped by a non-extractable key. The wrapped copy ("box") lives in
                             a small private file, not in the database, because a file can really
                             be removed again while database files keep old entries around.
                             Used while no lock is set, and by the "gate" lock.
                     prf     wrapped by a key the phone's screen lock / fingerprint releases
                             (WebAuthn PRF). Without the authenticator the data cannot be opened.
                     pin     wrapped by a key derived from a PIN or password (PBKDF2)
                   When a prf or pin lock is turned on and an older copy of the key may still
                   linger in storage, a NEW local key is made for everything written from then
                   on. The previous key stays reachable only through the new one, and the app
                   re-encrypts older records in the background until the previous key can go.
   CK  cloud key   random AES-256-GCM key shared by the user's devices. Encrypts everything that
                   is uploaded. It travels between devices only inside an "envelope" that is
                   wrapped with the user's encryption password; the server never sees CK.
   BK  backup key  random AES-256-GCM key for the backup files written outside the browser's
                   storage. Every backup file carries BK inside an envelope wrapped with the
                   backup password, so a file opens anywhere with that password alone. */
const Vault = (() => {
  const te = new TextEncoder(), td = new TextDecoder();
  const KEYS_ID = 'keys', CK_ID = 'ck', BK_ID = 'bk', PBKDF_ITER = 600000, BOX_FILE = 'snapdoc-devbox';
  let kv = null, rec = null, LK = null, LKraw = null, olds = [], CK = null, CKraw = null, ckUid = null, BK = null;
  let keyGen = 0, rotating = 0;      // keyGen rises with every renewal of LK; rotating > 0 while one is under way
  // The key record is never changed in memory before it is stored: a refused write leaves memory
  // and storage alike, so no lock can exist in memory only and no unlock can run on such a lock.
  const copyRec = ch => Object.assign({}, rec, { lock: rec.lock && Object.assign({}, rec.lock), device: rec.device && Object.assign({}, rec.device), old: (rec.old || []).slice() }, ch);
  async function commit(next) { await kv.put(next); rec = next; }

  const b64 = buf => { const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf); let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const b64url = buf => b64(buf).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const rand = n => crypto.getRandomValues(new Uint8Array(n));
  const view = buf => buf instanceof ArrayBuffer ? new Uint8Array(buf) : new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  const importAes = raw => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);

  // sealed format: 12 byte IV, then ciphertext with the GCM tag. The label (aad) binds a
  // ciphertext to its place, so a record cannot be swapped for another one unnoticed.
  async function sealWith(key, data, aad) {
    const iv = rand(12);
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(aad || '') }, key, data);
    const out = new Uint8Array(12 + ct.byteLength); out.set(iv); out.set(new Uint8Array(ct), 12);
    return out.buffer;
  }
  async function openWith(key, buf, aad) {
    const u8 = view(buf);
    return crypto.subtle.decrypt({ name: 'AES-GCM', iv: u8.subarray(0, 12), additionalData: te.encode(aad || '') }, key, u8.subarray(12));
  }
  async function pbkdfKey(secret, salt, iter) {
    const base = await crypto.subtle.importKey('raw', te.encode(String(secret).normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function hkdfKey(ikm) {
    const base = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: te.encode('snapdoc-lk-v1') }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  const need = k => { if (!k) throw new Error('The vault is locked.'); return k; };
  async function setLK(raw) { LKraw = new Uint8Array(raw); LK = await importAes(LKraw); }
  // read with the current key; records from before a key change still open with the previous one
  async function openLocal(buf, aad) {
    try { return await openWith(need(LK), buf, aad); }
    catch (e) { for (const o of olds) { try { return await openWith(o.key, buf, aad); } catch (e2) {} } throw e; }
  }

  // ---------- the device box: a private file that can really be deleted ----------
  async function boxDir() { try { return navigator.storage && navigator.storage.getDirectory ? await navigator.storage.getDirectory() : null; } catch (e) { return null; } }
  async function boxRead() {
    const dir = await boxDir(); if (!dir) return null;
    try { return await (await (await dir.getFileHandle(BOX_FILE)).getFile()).arrayBuffer(); } catch (e) { return null; }
  }
  async function boxWrite(buf) {
    const dir = await boxDir(); if (!dir) return false;
    try {
      const fh = await dir.getFileHandle(BOX_FILE, { create: true }); if (!fh.createWritable) return false;
      const w = await fh.createWritable(); await w.write(buf); await w.close();
      const back = await boxRead(); return !!back && back.byteLength === buf.byteLength;
    } catch (e) { return false; }
  }
  // true only when the file is verifiably gone afterwards
  async function boxRemove() {
    const dir = await boxDir(); if (!dir) return false;
    try {
      const fh = await dir.getFileHandle(BOX_FILE);
      try { const n = (await fh.getFile()).size || 60; const w = await fh.createWritable(); await w.write(rand(Math.min(n, 4096))); await w.close(); } catch (e) {}
      await dir.removeEntry(BOX_FILE);
    } catch (e) { if (!e || e.name !== 'NotFoundError') return false; }
    try { await dir.getFileHandle(BOX_FILE); return false; } catch (e) { return !!e && e.name === 'NotFoundError'; }
  }

  // ---------- local key slots ----------
  async function deviceSlot() {
    const wk = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    const box = await sealWith(wk, LKraw, 'sd|lk|device');
    if (await boxWrite(box)) return { slot: { wk, opfs: true }, clean: true };
    return { slot: { wk, box }, clean: false };            // this browser has no private files: the box goes into the database
  }
  async function openDevice() {
    const dv = rec.device; if (!dv) throw new Error('The key for this device is missing.');
    const box = dv.box || await boxRead();
    if (!box) throw new Error('The key file for this device is missing.');
    await setLK(await openWith(dv.wk, box, 'sd|lk|device'));
  }
  async function loadOlds() {
    olds = [];
    for (const b of rec.old || []) { try { const raw = new Uint8Array(await openWith(LK, b, 'sd|lk|old')); olds.push({ raw, key: await importAes(raw) }); } catch (e) {} }
  }
  // returns 'open' (no lock set, key loaded) or 'locked' (call unlock)
  async function load(store) {
    kv = store; rec = await kv.get(KEYS_ID);
    if (!rec) {
      await setLK(rand(32));
      const ds = await deviceSlot();
      const first = { id: KEYS_ID, v: 2, device: ds.slot, lock: null, dirty: !ds.clean, old: [] };
      await kv.put(first); rec = first;
      return 'open';
    }
    if (rec.v !== 2) { rec.v = 2; rec.dirty = true; rec.old = rec.old || []; }      // older format: its key box sat in the database
    if (!rec.lock) { await openDevice(); await loadOlds(); return 'open'; }
    return 'locked';
  }
  // A new local key for everything written from now on. The previous key is stored only wrapped
  // by the new one, so key material left behind in storage from before cannot open new data.
  // fields(rawNew) returns the record fields that hold the slot for the new key; the new record
  // is stored in one step and memory switches to the new key only after that.
  async function rotate(fields) {
    rotating++;
    try {
      const prev = [{ raw: LKraw, key: LK }].concat(olds);
      const raw = rand(32), key = await importAes(raw), boxes = [];
      for (const o of prev) boxes.push(await sealWith(key, o.raw, 'sd|lk|old'));
      await commit(copyRec(Object.assign(await fields(raw), { old: boxes, gen: b64(rand(9)) })));      // gen: names this renewal for the re-encryption pass
      LKraw = raw; LK = key; olds = prev; keyGen++;
    } finally { rotating--; }
  }
  // Turn on a lock whose key (k) only the PIN or the screen lock can produce.
  async function enableKeyLock(lock, k, aad) {
    const hadFile = !!(rec.device && rec.device.opfs);
    const withBox = async (raw, fileLeft) => ({ lock: Object.assign({}, lock, { box: await sealWith(k, raw, aad) }), device: null, dirty: false, fileLeft: !!fileLeft });
    if (rec.dirty || !hadFile) {
      await rotate(withBox);
      if (hadFile && !(await boxRemove())) { try { await commit(copyRec({ fileLeft: true })); } catch (e) {} }      // the old key file is remembered and removed later
      return;
    }
    // clean install: store the lock first (both ways in still work), then remove the file for good.
    // Once the lock is stored the set-up has succeeded: a refused clean-up write leaves both ways
    // in, and the step after the next unlock finishes it. A file that could not be removed is remembered.
    await commit(copyRec({ lock: Object.assign({}, lock, { box: await sealWith(k, LKraw, aad) }) }));
    try { if (await boxRemove()) await commit(copyRec({ device: null })); else await rotate(raw => withBox(raw, true)); } catch (e) {}
  }
  // after a PIN / screen-lock unlock: finish a lock set-up that was interrupted, or renew a key
  // whose older copy may still linger in storage
  async function afterKeyUnlock(k, aad) {
    await loadOlds();
    if (rec.fileLeft && !rec.device && await boxRemove()) await commit(copyRec({ fileLeft: false }));
    if (!rec.device && !rec.dirty) return;
    const hadFile = !!(rec.device && rec.device.opfs), gone = hadFile ? await boxRemove() : false;
    if (rec.device && gone && !rec.dirty) { await commit(copyRec({ device: null })); return; }
    await rotate(async raw => ({ lock: Object.assign({}, rec.lock, { box: await sealWith(k, raw, aad) }), device: null, dirty: false, fileLeft: hadFile && !gone }));
  }

  // ---------- WebAuthn (fingerprint / screen lock) ----------
  const webauthnOk = () => !!(self.PublicKeyCredential && navigator.credentials && navigator.credentials.create && self.isSecureContext);
  async function biometricAvailable() { try { return webauthnOk() && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(); } catch (e) { return false; } }
  const prfOut = c => { try { const r = c.getClientExtensionResults().prf; return r && r.results && r.results.first ? r.results.first : null; } catch (e) { return null; } };
  function derToRaw(der) {           // ECDSA DER signature -> r||s (64 bytes)
    let i = 2; if (der[1] & 0x80) i += der[1] & 0x7f;
    const out = new Uint8Array(64);
    for (let k = 0; k < 2; k++) {
      if (der[i++] !== 2) throw new Error('bad signature');
      let len = der[i++], start = i; while (len > 32) { start++; len--; }
      out.set(der.subarray(start, start + len), k * 32 + 32 - len); i = start + len;
    }
    return out;
  }
  async function verifyAssertion(a, challenge, L) {
    const r = a.response, cd = JSON.parse(td.decode(r.clientDataJSON));
    if (cd.type !== 'webauthn.get' || cd.challenge !== b64url(challenge)) throw new Error('challenge mismatch');
    const ad = new Uint8Array(r.authenticatorData);
    if (!(ad[32] & 0x04)) throw new Error('the screen lock was not verified');
    if (!L.pubKey) return;
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', r.clientDataJSON));
    const data = new Uint8Array(ad.length + 32); data.set(ad); data.set(hash, ad.length);
    const spki = unb64(L.pubKey); let ok = false;
    if (L.alg === -7) {
      const key = await crypto.subtle.importKey('spki', spki, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
      ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, derToRaw(new Uint8Array(r.signature)), data);
    } else if (L.alg === -257) {
      const key = await crypto.subtle.importKey('spki', spki, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
      ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, r.signature, data);
    } else throw new Error('unknown key type');
    if (!ok) throw new Error('signature invalid');
  }
  function getOptions(L, challenge) {
    const pub = { challenge, rpId: location.hostname, allowCredentials: [{ type: 'public-key', id: unb64(L.credId) }], userVerification: 'required', timeout: 60000 };
    if (L.type === 'prf') pub.extensions = { prf: { eval: { first: unb64(L.prfSalt) } } };
    return pub;
  }
  // Turns the fingerprint / screen lock on. Returns 'prf' when the key is bound to the screen lock,
  // 'gate' when this browser cannot do that and the lock only guards the app screen. A cancelled
  // or failed confirmation throws; it never quietly becomes the weaker lock.
  async function setBiometric() {
    need(LK);
    if (!rec.uh) await commit(copyRec({ uh: b64(rand(16)) }));      // one user handle per install: a retry replaces the earlier passkey instead of adding one
    const prfSalt = rand(32);
    const cred = await navigator.credentials.create({ publicKey: {
      challenge: rand(32), rp: { name: 'Snapdoc', id: location.hostname }, user: { id: unb64(rec.uh), name: 'Snapdoc', displayName: 'Snapdoc' },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' },
      timeout: 60000, attestation: 'none', extensions: { prf: { eval: { first: prfSalt } } } } });
    const L = { credId: b64(cred.rawId), pubKey: null, alg: null };
    try {
      try { const pk = cred.response.getPublicKey && cred.response.getPublicKey(); if (pk) { L.pubKey = b64(pk); L.alg = cred.response.getPublicKeyAlgorithm(); } } catch (e) {}
      let ext = {}; try { ext = cred.getClientExtensionResults() || {}; } catch (e) {}
      let out = ext.prf && ext.prf.results && ext.prf.results.first ? ext.prf.results.first : null;
      if (!out && ext.prf && ext.prf.enabled)             // most phones release the secret only on a second confirmation
        out = prfOut(await navigator.credentials.get({ publicKey: getOptions({ type: 'prf', credId: L.credId, prfSalt: b64(prfSalt) }, rand(32)) }));
      if (out) {
        L.type = 'prf'; L.prfSalt = b64(prfSalt);
        await enableKeyLock(L, await hkdfKey(out), 'sd|lk|prf');
        return 'prf';
      }
      L.type = 'gate';
      const ch = { lock: L };
      if (!rec.device) { const ds = await deviceSlot(); ch.device = ds.slot; if (!ds.clean) ch.dirty = true; }
      await commit(copyRec(ch));
      return 'gate';
    } catch (e) {                                       // the passkey made a moment ago is not in use: a browser that can is asked to remove it (never one a stored lock needs)
      if (!(rec.lock && rec.lock.credId === L.credId)) { try { if (self.PublicKeyCredential && PublicKeyCredential.signalUnknownCredential) await PublicKeyCredential.signalUnknownCredential({ rpId: location.hostname, credentialId: b64url(cred.rawId) }); } catch (e2) {} }
      throw e;
    }
  }
  async function setPin(pin) {
    need(LK);
    const salt = rand(16), k = await pbkdfKey(pin, salt, PBKDF_ITER);
    await enableKeyLock({ type: 'pin', salt: b64(salt), iter: PBKDF_ITER, numeric: /^\p{Nd}+$/u.test(String(pin).normalize('NFKC')) }, k, 'sd|lk|pin');
  }
  // Under a gate lock the device slot exists and stays as it is: the key file is not touched, the
  // record changes in one write. Under a key lock a new slot is written first; the stored record
  // still opens the key through the lock until the new record is stored.
  async function clearLock() {
    need(LK);
    const ch = { lock: null };
    if (!rec.device) { const ds = await deviceSlot(); ch.device = ds.slot; if (!ds.clean) ch.dirty = true; }
    await commit(copyRec(ch));
  }
  // The renewal after an unlock is not part of unlocking: if its write is refused, memory and
  // storage are still alike and the stored lock opens this key; it is tried again next time.
  async function finishUnlock(k, aad) { try { await afterKeyUnlock(k, aad); } catch (e) { await loadOlds().catch(() => {}); } }
  async function unlock(secret, signal) {
    const L = rec.lock;
    if (!L) { await openDevice(); await loadOlds(); return; }
    if (L.type === 'pin') {
      const k = await pbkdfKey(secret || '', unb64(L.salt), L.iter);
      let raw; try { raw = await openWith(k, L.box, 'sd|lk|pin'); } catch (e) { throw new Error('Wrong PIN or password'); }
      await setLK(raw); await finishUnlock(k, 'sd|lk|pin'); return;
    }
    const challenge = rand(32);
    const a = await navigator.credentials.get({ publicKey: getOptions(L, challenge), signal });
    if (L.type === 'prf') {
      const out = prfOut(a); if (!out) throw new Error('The screen lock did not release the key.');
      const k = await hkdfKey(out);
      let raw; try { raw = await openWith(k, L.box, 'sd|lk|prf'); } catch (e) { throw new Error('This screen lock does not match the one that locked the app.'); }
      await setLK(raw); await finishUnlock(k, 'sd|lk|prf'); return;
    }
    await verifyAssertion(a, challenge, L);
    await openDevice(); await loadOlds();
  }
  // background re-encryption after a key change: returns a new sealed buffer, or null when the
  // record is already under the current key
  async function reseal(buf, aad) {
    try { await openWith(need(LK), buf, aad); return null; } catch (e) {}
    for (const o of olds) { let plain; try { plain = await openWith(o.key, buf, aad); } catch (e) { continue; } return sealWith(LK, plain, aad); }
    const e = new Error('a stored record cannot be opened with any key'); e.name = 'NoKey'; throw e;
  }
  // gen: the key generation the pass worked under. Refused while a renewal runs or after one
  // happened meanwhile, because records the pass handled would then sit under a key that is old again.
  async function dropOldKeys(gen) {
    need(LK); if (rotating || gen !== keyGen) return false;
    await commit(copyRec({ old: [] }));
    if (rotating || gen !== keyGen) return false;
    olds = []; return true;
  }

  // ---------- cloud key and its password envelope ----------
  // the account id is not written beside the box: it is bound into the seal, so a box opens only for its account
  async function loadCloudKey(uid) {
    CK = CKraw = null; ckUid = null;
    const r = await kv.get(CK_ID); if (!r) return false;
    try { CKraw = new Uint8Array(await openLocal(r.box, 'sd|ck|local|' + uid)); } catch (e) { CKraw = null; return false; }
    CK = await importAes(CKraw); ckUid = uid;
    return true;
  }
  async function keepCloudKey(raw, uid) {
    CKraw = new Uint8Array(raw); CK = await importAes(CKraw); ckUid = uid;
    await kv.put({ id: CK_ID, box: await sealWith(need(LK), CKraw, 'sd|ck|local|' + uid) });
  }
  // true once the stored cloud key is under the current local key (read back, not assumed); uid: the signed-in account
  async function resealCloudKey(uid) {
    const r = await kv.get(CK_ID); if (!r) return true;
    const u = uid || (r.uid || '') || ckUid; if (!u) return false;      // r.uid: records from before v13 carried the account id
    const nb = await reseal(r.box, 'sd|ck|local|' + u); if (nb) await kv.put({ id: CK_ID, box: nb });
    const back = await kv.get(CK_ID); return !back || (await reseal(back.box, 'sd|ck|local|' + u)) === null;
  }
  async function wrapEnvelope(raw, password, uid) {
    const salt = rand(16), k = await pbkdfKey(password, salt, PBKDF_ITER);
    return { salt: b64(salt), iter: PBKDF_ITER, wrapped: b64(await sealWith(k, raw, 'sd|ck|env|' + uid)) };
  }
  // First device: make a key and its envelope. The key is only kept once commit() is called,
  // which the caller does after the envelope is safely stored in the cloud.
  async function newEnvelope(password, uid) {
    const raw = rand(32);
    return { env: await wrapEnvelope(raw, password, uid), commit: () => keepCloudKey(raw, uid) };
  }
  async function openEnvelope(env, password, uid) {
    const iter = Math.min(5000000, Math.max(100000, +env.iter || 0));
    const k = await pbkdfKey(password, unb64(env.salt), iter);
    let raw; try { raw = await openWith(k, unb64(env.wrapped), 'sd|ck|env|' + uid); } catch (e) { throw new Error('Wrong encryption password'); }
    await keepCloudKey(raw, uid);
  }
  const rewrapEnvelope = (password, uid) => wrapEnvelope(need(CKraw), password, uid);
  async function dropCloudKey() { CK = CKraw = null; ckUid = null; if (kv) await kv.del(CK_ID); }
  // ---------- backup key and its password envelope ----------
  // The envelope is no secret (a salt and the wrapped key); it is kept beside the key so that every
  // backup file can carry it. Returns the envelope, or null when no backup is set up.
  async function loadBackupKey() {
    BK = null;
    const r = await kv.get(BK_ID); if (!r || !r.env) return null;
    try { BK = await importAes(new Uint8Array(await openLocal(r.box, 'sd|bk|local'))); } catch (e) { BK = null; return null; }
    return r.env;
  }
  async function keepBackupKey(raw, env) { await kv.put({ id: BK_ID, box: await sealWith(need(LK), raw, 'sd|bk|local'), env }); BK = await importAes(raw); }
  async function newBackupKey(password) {
    const raw = rand(32), salt = rand(16), k = await pbkdfKey(password, salt, PBKDF_ITER);
    const env = { salt: b64(salt), iter: PBKDF_ITER, wrapped: b64(await sealWith(k, raw, 'sd|bk|env')) };
    await keepBackupKey(raw, env); return env;
  }
  // Opens the envelope of a backup file with its password. keep: this device takes that key as its own
  // backup key (a restore on a device that has none), so later backups stay under the same password.
  async function openBackupEnv(env, password, keep) {
    const iter = Math.min(5000000, Math.max(100000, +env.iter || 0));
    const k = await pbkdfKey(password, unb64(env.salt), iter);
    let raw; try { raw = new Uint8Array(await openWith(k, unb64(env.wrapped), 'sd|bk|env')); } catch (e) { throw new Error('Wrong backup password'); }
    const kept = { salt: env.salt, iter, wrapped: env.wrapped };
    if (keep) await keepBackupKey(raw, kept);
    const key = await importAes(raw);
    return { env: kept, open: (buf, aad) => openWith(key, buf, aad) };
  }
  async function resealBackupKey() {
    const r = await kv.get(BK_ID); if (!r) return true;
    const nb = await reseal(r.box, 'sd|bk|local'); if (nb) await kv.put({ id: BK_ID, box: nb, env: r.env });
    const back = await kv.get(BK_ID); return !back || (await reseal(back.box, 'sd|bk|local')) === null;
  }
  async function dropBackupKey() { BK = null; if (kv) await kv.del(BK_ID); }
  // The backup key for the deposit with the e-mail sign-in: the owner chose that the sign-in may
  // open the backup too. kid names the key (devices of one owner may hold different ones).
  async function backupKeyDeposit() {
    const r = await kv.get(BK_ID); if (!r) return null;
    const raw = new Uint8Array(await openLocal(r.box, 'sd|bk|local'));
    return { kid: b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', raw)).subarray(0, 12)), bk: b64(raw) };
  }
  // Opens backup entries with a deposited key. keep(): this device takes it as its own backup key,
  // under the envelope of the file it opened.
  async function openBackupRaw(bk, env) {
    const raw = unb64(bk); if (raw.length !== 32) throw new Error('The stored key is damaged.');
    const key = await importAes(raw), kept = { salt: env.salt, iter: Math.min(5000000, Math.max(100000, +env.iter || 0)), wrapped: env.wrapped };
    return { env: kept, open: (buf, aad) => openWith(key, buf, aad), keep: () => keepBackupKey(raw, kept) };
  }
  // A new password for the same backup key. Files written from now on carry the new envelope.
  async function rewrapBackupKey(password) {
    const r = await kv.get(BK_ID); if (!r) throw new Error('No backup key on this device.');
    const raw = new Uint8Array(await openLocal(r.box, 'sd|bk|local')), salt = rand(16), k = await pbkdfKey(password, salt, PBKDF_ITER);
    const env = { salt: b64(salt), iter: PBKDF_ITER, wrapped: b64(await sealWith(k, raw, 'sd|bk|env')) };
    await keepBackupKey(raw, env); return env;
  }
  const needB = () => { if (!BK) throw new Error('No backup key on this device.'); return BK; };
  function suggestPassword() {
    const abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', out = []; let s = '';      // 31 symbols, about 99 bits, no modulo bias
    while (out.length < 20) for (const b of rand(40)) if (b < 248 && out.length < 20) out.push(abc[b % 31]);
    for (let i = 0; i < 20; i++) { if (i && i % 5 === 0) s += '-'; s += out[i]; }
    return s;
  }

  return {
    load, unlock, setBiometric, setPin, clearLock, biometricAvailable, suggestPassword,
    isOpen: () => !!LK, lockType: () => rec && rec.lock ? rec.lock.type : null, pinIsNumeric: () => !!(rec && rec.lock && rec.lock.numeric),
    hasOldKeys: () => olds.length > 0, reseal, resealCloudKey, dropOldKeys, keyGen: () => keyGen, renewalId: () => (rec && rec.gen) || '', wipeBox: boxRemove,
    seal: (data, aad) => sealWith(need(LK), data, aad), open: openLocal,
    sealBlob: async (blob, aad) => { const data = await blob.arrayBuffer(); return sealWith(need(LK), data, aad); },      // the key is chosen after the wait, never before
    openBlob: async (buf, aad, type) => new Blob([await openLocal(buf, aad)], { type: type || 'application/octet-stream' }),
    sealJson: (obj, aad) => sealWith(need(LK), te.encode(JSON.stringify(obj)), aad),
    openJson: async (buf, aad) => JSON.parse(td.decode(await openLocal(buf, aad))),
    hasCloudKey: uid => !!CK && ckUid === uid, loadCloudKey, newEnvelope, openEnvelope, rewrapEnvelope, dropCloudKey,
    cseal: (data, aad) => sealWith(need(CK), data, aad), copen: (buf, aad) => openWith(need(CK), buf, aad),
    csealJson: async (obj, aad) => b64(await sealWith(need(CK), te.encode(JSON.stringify(obj)), aad)),
    copenJson: async (s, aad) => JSON.parse(td.decode(await openWith(need(CK), unb64(s), aad))),
    hasBackupKey: () => !!BK, loadBackupKey, newBackupKey, openBackupEnv, resealBackupKey, dropBackupKey, backupKeyDeposit, openBackupRaw, rewrapBackupKey,
    bseal: (data, aad) => sealWith(needB(), data, aad), bopen: (buf, aad) => openWith(needB(), buf, aad)
  };
})();
