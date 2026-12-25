'use strict';
if (self !== top) { try { document.documentElement.hidden = true; } catch (e) {} throw new Error('Snapdoc does not run inside another page.'); }      // never framed by another site
/* Snapdoc core: helpers, settings, encrypted storage, the document model, the processing
   queue, screens and the back button. The app is several plain script files that share one
   scope (no build step); index.html loads them in order. */
const VERSION = 'v23';
const $ = id => document.getElementById(id);
const IMG = self.SnapdocImaging;
const CFG = self.APP_CONFIG || {};
const SYNC = CFG.supabaseUrl && CFG.supabaseKey ? { url: String(CFG.supabaseUrl).replace(/\/$/, ''), key: CFG.supabaseKey } : null;
const SET_KEY = 'snapdoc.settings', TICK_KEY = 'snapdoc.tick', RESUME_KEY = 'snapdoc.resume', OWNER_KEY = 'snapdoc.owner';
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 10));
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const dateStamp = t => { const d = t ? new Date(t) : new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
const fmtSize = b => b < 1024 ? b + ' B' : b < 1048576 ? (b / 1024).toFixed(0) + ' KB' : (b / 1048576).toFixed(1) + ' MB';
const fmtDate = t => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const utf8 = s => new TextEncoder().encode(s);
const errText = e => (e && (e.message || e.name)) || (e == null ? 'unknown error' : String(e));
// thumbnails are only ever accepted as a plain base64 image
const safeThumb = t => typeof t === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(t) ? t : '';

// ---------- one active instance ----------
// Only one tab or window writes at a time. Whoever is active puts its id into localStorage, which
// every tab reads synchronously; every write checks it first, so a tab that was replaced (or was
// frozen in the background and wakes up late) cannot write stale data over newer data.
const INSTANCE_ID = uid(), BOOT_ID = INSTANCE_ID.slice(0, 8);
let passive = false;
// markNeeded: another window has shown itself (or the mark could not be written): from then on a
// mark that cannot be read counts as "not the owner", never as a free pass
let markNeeded = false, lockHeld = false;      // lockHeld: this window holds the Web Lock, which alone decides where the mark cannot be read
const isOwner = () => { try { const o = localStorage.getItem(OWNER_KEY); return !o || o === INSTANCE_ID; } catch (e) { return lockHeld || !markNeeded; } };
function writeGuard() {
  if (!passive && isOwner()) return;
  if (!passive && typeof instanceLost === 'function') instanceLost();
  throw new Error('Snapdoc is active in another tab or window.');
}

// ---------- settings (not sensitive, plain) ----------
// The looks (Color, Gray, Black & white) are switched off: a scan is the photo as it was taken, cut
// to the page and straightened, and nothing else is done to the picture. The code of the looks
// stays in imaging.js. Setting this to true brings back "Default look" in the menu and the Look
// step when a page is edited.
const LOOKS = false;
const lookOf = f => LOOKS ? (f || 'color') : 'photo';
let settings = { filter: 'photo', pageSize: 'A4', lockAfter: 0, batch: false, auto: true };      // lockAfter: 0 = lock as soon as the app leaves the screen (installs from before v17 keep their stored value)
const LOCK_AFTER = [0, 5, 60, 300, 1800];
try { Object.assign(settings, JSON.parse(localStorage.getItem(SET_KEY) || '{}')); } catch (e) {}
if (!LOCK_AFTER.includes(+settings.lockAfter)) settings.lockAfter = 0;       // only the offered values: nothing in plain storage can lengthen the delay beyond what the menu offers
if (!LOOKS) settings.filter = 'photo';              // also for an install that had a look stored from an earlier version
const saveSettings = () => { try { localStorage.setItem(SET_KEY, JSON.stringify(settings)); } catch (e) {} };

// ---------- IndexedDB ----------
const idb = (() => {
  const STORES = ['pages', 'pdfs', 'meta', 'thumbs'];
  let dbp = null;
  const open = () => dbp || (dbp = new Promise((res, rej) => {
    // version 2 since v12: a window still running an older release holds version 1 open and cannot
    // write beside this one; it is told to close. Later versions step this window aside instead.
    const r = indexedDB.open('snapdoc', 2);
    r.onupgradeneeded = () => { const d = r.result; for (const s of STORES) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s, { keyPath: 'id' }); };
    r.onblocked = () => { try { fatal('An older Snapdoc window is still open. Close it, then open Snapdoc again.'); } catch (e) {} };
    r.onsuccess = () => {
      const db = r.result;
      db.onversionchange = async () => {                            // a newer release wants the database: the shots in flight are finished first, then this window steps aside
        try { while (qLen > 0 || shotsPending > 0) await new Promise(f => setTimeout(f, 100)); } catch (e) {}
        try { db.close(); } catch (e) {} dbp = null; try { instanceLost(); } catch (e) {}
      };
      res(db);
    };
    r.onerror = () => rej(r.error);
  }));
  const txOpts = (store, mode) => mode === 'readwrite' && store === 'meta' ? { durability: 'strict' } : undefined;      // the key record and the list are on disk before the next step relies on them
  const fail = (t, e) => t.error || (e && e.target && e.target.error) || new Error('storage request failed');       // a refused request reports its own error before the transaction has one
  const tx = async (store, mode, fn) => {
    if (mode === 'readwrite') writeGuard();
    const d = await open();
    return new Promise((res, rej) => { const t = d.transaction(store, mode, txOpts(store, mode)); const rq = fn(t.objectStore(store)); t.oncomplete = () => res(rq && rq.result); t.onerror = e => rej(fail(t, e)); t.onabort = e => rej(fail(t, e)); });
  };
  return {
    get: (s, k) => tx(s, 'readonly', o => o.get(k)), put: (s, v) => tx(s, 'readwrite', o => o.put(v)), del: (s, k) => tx(s, 'readwrite', o => o.delete(k)),
    keys: s => tx(s, 'readonly', o => o.getAllKeys()),
    // change a record only if it still is what the caller read: fn(current) returns the new record or nothing
    async cas(s, k, fn) {
      writeGuard(); const d = await open();
      return new Promise((res, rej) => {
        const t = d.transaction(s, 'readwrite', txOpts(s, 'readwrite')), o = t.objectStore(s); let did = false;
        const g = o.get(k); g.onsuccess = () => { const nv = fn(g.result); if (nv) { o.put(nv); did = true; } };
        t.oncomplete = () => res(did); t.onerror = e => rej(fail(t, e)); t.onabort = e => rej(fail(t, e));
      });
    },
    async wipe() { for (const s of STORES) await tx(s, 'readwrite', o => o.clear()).catch(() => {}); }
  };
})();
const metaStore = { get: id => idb.get('meta', id), put: rec => idb.put('meta', rec), del: id => idb.del('meta', id) };

// ---------- encrypted records: nothing readable is written to the device ----------
const pLabel = (id, part) => 'sd|p|' + id + '|' + part;
const sameIv = (a, b) => { if (!a || !b || a.byteLength !== b.byteLength) return false; const x = new Uint8Array(a, 0, 12), y = new Uint8Array(b, 0, 12); return x.every((v, i) => v === y[i]); };
// Record writes and the key renewal: a write that began under the previous key is sealed and
// stored once more under the new one, so no record ever lands under a key that is about to go.
// recWrites counts the writes in flight, recSeq every start and end; the re-encryption pass uses both.
let recWrites = 0, recSeq = 0;
// fields: jpeg / prev / orig (Blob or null) and meta (small object, merged into what is there).
// Only the fields given are replaced, inside one transaction on the record as it is stored then;
// the meta object is written only if the stored one is still the one that was read and merged.
// The write time lives inside the sealed meta object (t); nothing readable is written beside it.
async function pagePut(id, docId, fields) {
  recWrites++; recSeq++;
  try {
    for (;;) {
      const gen = Vault.keyGen(), upd = {};
      for (const k of ['jpeg', 'prev', 'orig']) if (k in fields) upd[k] = fields[k] ? await Vault.sealBlob(fields[k], pLabel(id, k)) : null;
      for (;;) {
        const r = await idb.get('pages', id), was = (r && r.m) || null;
        let cur = {}; if (was) { try { cur = await Vault.openJson(was, pLabel(id, 'm')); } catch (e) { cur = {}; } }
        const m = await Vault.sealJson(Object.assign(cur, fields.meta || {}, { t: Date.now() }), pLabel(id, 'm'));
        if (await idb.cas('pages', id, c => { const rec = c || { id }; if (was ? !sameIv(rec.m, was) : !!rec.m) return; delete rec.doc; delete rec.ts; return Object.assign(rec, upd, { m }); })) break;
      }
      if (Vault.keyGen() === gen) return;
    }
  } finally { recWrites--; recSeq++; }
}
// the write time of a page record (for the sweep), from inside the sealed meta; records from before v13 carried it beside
async function pageTime(r) { if (!r) return 0; try { const m = r.m ? await Vault.openJson(r.m, pLabel(r.id, 'm')) : {}; return m.t || r.ts || 0; } catch (e) { return r.ts || 0; } }
// want: which blobs to decrypt, e.g. ['prev']; the small meta object always comes along
async function pageGet(id, want) {
  const rec = await idb.get('pages', id); if (!rec) return null;
  const out = rec.m ? await Vault.openJson(rec.m, pLabel(id, 'm')) : {};
  out.hasOrig = !!rec.orig;
  for (const k of want || []) out[k] = rec[k] ? await Vault.openBlob(rec[k], pLabel(id, k), 'image/jpeg') : null;
  return out;
}
async function pdfPut(id, sig, blob) {
  recWrites++; recSeq++;
  try { let gen; do { gen = Vault.keyGen(); await idb.put('pdfs', { id, s: await Vault.seal(utf8(sig), 'sd|pdf|' + id + '|s'), data: await Vault.sealBlob(blob, 'sd|pdf|' + id) }); } while (Vault.keyGen() !== gen); }
  finally { recWrites--; recSeq++; }
}
// returns the cached PDF only when it was built for exactly this signature; the large file is
// decrypted only then
// true when the cached PDF was built for exactly this signature; nothing large is decrypted
async function pdfHas(id, want) {
  try { const r = await idb.get('pdfs', id); return !!r && new TextDecoder().decode(await Vault.open(r.s, 'sd|pdf|' + id + '|s')) === want; } catch (e) { return false; }
}
async function pdfGet(id, want) {
  const r = await idb.get('pdfs', id); if (!r) return null;
  const sig = new TextDecoder().decode(await Vault.open(r.s, 'sd|pdf|' + id + '|s'));
  if (sig !== want) return null;
  return { sig, blob: await Vault.openBlob(r.data, 'sd|pdf|' + id, 'application/pdf') };
}
const thumbCache = new Map();
async function thumbPut(id, t) {
  t = safeThumb(t); thumbCache.set(id, t);
  if (!t) { await idb.del('thumbs', id); return; }
  recWrites++; recSeq++;
  try { let gen; do { gen = Vault.keyGen(); await idb.put('thumbs', { id, t: await Vault.seal(utf8(t), 'sd|t|' + id) }); } while (Vault.keyGen() !== gen); }
  finally { recWrites--; recSeq++; }
}
async function thumbGet(id) {
  if (thumbCache.has(id)) return thumbCache.get(id);
  let t = '';
  try { const r = await idb.get('thumbs', id); if (r) t = safeThumb(new TextDecoder().decode(await Vault.open(r.t, 'sd|t|' + id))); } catch (e) {}
  thumbCache.set(id, t); return t;
}
// After the local key was renewed: bring every stored record under the new key, one at a time,
// then let go of the previous key. Safe to interrupt: a small mark remembers how far the pass got
// for this renewal, so the next start continues behind it. The previous keys go only after a
// pass that began under the current key, with no record write in flight or landed during it, and
// after the list, the sign-in entry and the cloud key were read back under the current key.
// A field that no key opens is lost already; it is counted, reported once and does not keep the
// old keys alive. A full storage ends the pass at once.
let resealing = false;
async function resealAll() {
  if (resealing || !docsLoaded || locked || passive || !Vault.isOpen() || !Vault.hasOldKeys()) return;
  resealing = true;
  try {
    const FIELDS = { pages: ['m', 'jpeg', 'prev', 'orig'], pdfs: ['s', 'data'], thumbs: ['t'] };
    const label = (store, id, f) => store === 'pages' ? pLabel(id, f) : store === 'pdfs' ? 'sd|pdf|' + id + (f === 's' ? '|s' : '') : 'sd|t|' + id;
    for (let round = 0; round < 6; round++) {
      const gen = Vault.keyGen(), rid = Vault.renewalId(), seq0 = recSeq;
      let mark = null; try { mark = await idb.get('meta', 'reseal'); } catch (e) {}
      if (!mark || mark.gen !== rid) mark = { id: 'reseal', gen: rid, last: {} };
      let failed = 0, lost = 0, n = 0;
      outer: for (const store of Object.keys(FIELDS)) {
        const after = mark.last[store] || '';
        for (const id of await idb.keys(store)) {
          if (after && id <= after) continue;                       // done in an earlier run of this renewal; written later means written under the current key
          if (passive || locked || !Vault.isOpen()) return;
          try {
            const r = await idb.get(store, id); if (!r) continue;
            const upd = {};
            for (const f of FIELDS[store]) if (r[f]) {
              try { const nb = await Vault.reseal(r[f], label(store, id, f)); if (nb) upd[f] = { was: r[f], nb }; }
              catch (e) { if (e && e.name === 'NoKey') lost++; else throw e; }
            }
            if (Object.keys(upd).length) await idb.cas(store, id, cur => {           // skip fields someone changed meanwhile: those are under the new key already
              if (!cur) return; let ch = false;
              for (const f in upd) if (sameIv(cur[f], upd[f].was)) { cur[f] = upd[f].nb; ch = true; }
              return ch ? cur : undefined;
            });
            mark.last[store] = id; if (++n % 20 === 0) await idb.put('meta', mark).catch(() => {});
          } catch (e) {                                           // the mark stays before this record: the next run tries it again; after three failures it is counted as lost, not blocking
            mark.tries = mark.tries || {}; const k = store + '/' + id; mark.tries[k] = (mark.tries[k] || 0) + 1;
            if (mark.tries[k] >= 3) { lost++; mark.last[store] = id; continue; }
            failed++; break outer;
          }
        }
      }
      try { await idb.put('meta', mark); } catch (e) {}
      if (failed) break;
      if (!(await persist())) break;                                // the list under the current key, or no drop
      const SMALL = [['session', 'sd|session'], ['drive', 'sd|drive']];      // the stored entries themselves, not the ones in memory
      for (const [id, aad] of SMALL) {
        const sr = await idb.get('meta', id);
        if (sr && sr.data) { const nb = await Vault.reseal(sr.data, aad); if (nb) await idb.cas('meta', id, c => c && sameIv(c.data, sr.data) ? { id, data: nb } : undefined); }
      }
      if (!(await Vault.resealCloudKey(session ? session.uid : ''))) break;
      if (!(await Vault.resealBackupKey())) break;
      let under = true;                                             // read back: nothing in meta may still be under a previous key
      for (const [id, aad] of [['docs', 'sd|docs']].concat(SMALL)) { const r = await idb.get('meta', id); if (r && r.data && (await Vault.reseal(r.data, aad)) !== null) under = false; }
      if (!under) break;
      while (recWrites > 0) await new Promise(r => setTimeout(r, 50));
      if (passive || locked || !Vault.isOpen()) return;
      if (recSeq !== seq0 || Vault.keyGen() !== gen) continue;      // something was written during the pass: look once more
      if (await Vault.dropOldKeys(gen)) {
        await idb.del('meta', 'reseal').catch(() => {});
        if (lost) toast(lost + (lost === 1 ? ' stored item' : ' stored items') + ' could not be read with any key and ' + (lost === 1 ? 'was' : 'were') + ' left behind.');
        renderLockBox();
      }
      break;
    }
  } catch (e) {} finally { resealing = false; }
}

// ---------- documents: one encrypted list; page images live in their own records ----------
let docs = [], snap = {}, foreignDirty = false, docsLoaded = false, cursors = {}, account = '';      // cursors: sync bookmark per cloud account; account: the cloud account this list last synced with; both stored with the list
let curDoc = null, camDoc = null;
const sigOf = d => JSON.stringify([d.name, !!d.deleted, d.rev || 0]);
function migrate(d) {
  d.pages = Array.isArray(d.pages) ? d.pages : []; d.rev = d.rev || 0; d.rev_have = d.rev_have == null ? d.rev : d.rev_have; d.pushed_rev = d.pushed_rev || 0;
  d.created_at = d.created_at || Date.now(); d.updated_at = d.updated_at || d.created_at; d.srv = d.srv || 0; d.size = d.size || 0; d.name = d.name == null ? '' : String(d.name);
  if (d.up_rev == null) { d.up_rev = d.pushed_rev; d.up_tag = d.pushed_tag || ''; }      // from before format 4: what was pushed had its file up
  d.seen = d.seen || 0;
  return d;
}
// placeholders count as "in use" only while this instance is really processing something
const isBusy = d => d === curDoc || d === camDoc || (qLen > 0 && d.pages.some(p => p.status));
// this device holds the newest pages of the document (false while a newer version is still downloading)
const hasContent = d => d.rev_have >= d.rev;
const unpackList = v => Array.isArray(v) ? { docs: v, cursors: {}, account: '' } : (v && Array.isArray(v.docs) ? { docs: v.docs, cursors: v.cursors || {}, account: v.account || '' } : { docs: [], cursors: {}, account: '' });
async function loadDocs() {
  const r = await idb.get('meta', 'docs'); let v = null;
  if (r) v = await Vault.openJson(r.data, 'sd|docs');
  const u = unpackList(v);
  docs = u.docs.map(migrate); cursors = u.cursors; account = u.account; snap = {};
  for (const d of docs) snap[d.id] = sigOf(d);
  docsLoaded = true;
}
async function mergeStored() {           // another tab wrote meanwhile: adopt what is newer there
  let stored; try { const r = await idb.get('meta', 'docs'); if (!r) return; stored = unpackList(await Vault.openJson(r.data, 'sd|docs')); } catch (e) { return; }
  for (const k in stored.cursors) cursors[k] = Math.max(cursors[k] || 0, stored.cursors[k] || 0);
  if (stored.account && !account) account = stored.account;
  for (const s of stored.docs) {
    migrate(s); const d = docs.find(x => x.id === s.id);
    if (!d || !isBusy(d)) s.pages = s.pages.filter(p => !p.status);              // never take over someone else's unfinished captures
    if (!d) { if (s.deleted || s.pages.length || s.rev) { docs.push(s); snap[s.id] = sigOf(s); } }
    else if (s.updated_at > d.updated_at && !isBusy(d)) { Object.assign(d, s); snap[s.id] = sigOf(s); }   // in place: running tasks keep their reference
  }
}
// Resolves to true once the list (with every change made before the call) is stored, false when it
// could not be stored or this window is not the active one. persistFailed stays set until a write lands.
let persistChain = Promise.resolve(false), persistQueued = false, persistFailed = false;
function persist() {
  if (passive || !docsLoaded) return Promise.resolve(false);      // never before the stored list has been read: an empty list must not replace it
  if (persistQueued) return persistChain;                         // the queued write has not started yet, so it covers this change too
  persistQueued = true;
  persistChain = persistChain.then(async () => {
    persistQueued = false;
    if (passive) return false;
    if (foreignDirty) { foreignDirty = false; await mergeStored(); }
    await idb.put('meta', { id: 'docs', data: await Vault.sealJson({ docs, cursors, account }, 'sd|docs') });
    persistFailed = false;
    try { localStorage.setItem(TICK_KEY, Date.now() + '.' + Math.random()); } catch (e) {}
    return true;
  }).catch(e => { persistQueued = false; persistFailed = true; if (!passive) toast('Saving failed: ' + errText(e)); return false; });
  return persistChain;
}
// a delete marker older than 60 days goes only when nothing is owed to the cloud any more: the
// marker sent in its current form and the file removal confirmed, or the document never reached a cloud
const settledTombstone = d => !(d.owed && d.owed.length) && ((d.cloudPurged && d.srv === d.updated_at) || (!d.srv && !d.pushed_rev && !d.row_rev));
function save(opts) {
  const now = Date.now();
  for (const d of docs) { const s = sigOf(d); if (snap[d.id] !== s) { d.updated_at = Math.max(now, d.updated_at + 1); snap[d.id] = s; } }
  docs = docs.filter(d => !(d.deleted && now - d.updated_at > 60 * 864e5 && settledTombstone(d)));
  const stored = persist();
  if (!opts || opts.sync !== false) { scheduleSync(); scheduleDrive(); scheduleFolder(); scheduleBackup(); }
  return stored;
}
const alive = () => docs.filter(d => !d.deleted).sort((a, b) => b.created_at - a.created_at);
const byId = id => docs.find(d => d.id === id);
function newDoc() {
  const now = Date.now();
  const d = migrate({ id: uid(), name: dateStamp(now) + ' ', created_at: now, updated_at: now, pages: [], rev: 0, rev_have: 0, pushed_rev: 0, srv: 0, size: 0, deleted: false });
  docs.unshift(d); snap[d.id] = sigOf(d);
  return d;
}
// The pages changed: new revision, new thumbnail, PDF rebuilt in the background. Only ever called
// for a document whose newest pages are on this device (callers check hasContent first).
// The pages of this document are a new version made here. Refused (false) while a newer version
// from the cloud is still on its way: older pages are never stamped as the newest version.
function touchContent(d) {
  if (!hasContent(d)) return false;
  d.rev = Math.max(Date.now(), d.rev + 1); d.rev_have = d.rev; d.rtag = newTag();
  d.size = d.pages.reduce((a, p) => a + (p.size || 0), 0); d.pageCount = d.pages.filter(p => !p.status).length;
  refreshThumb(d); schedulePdf(d);
  return true;
}
async function refreshThumb(d) {
  const p = d.pages.find(x => !x.status); let t = '';
  if (p) { try { const rec = await pageGet(p.id); t = rec ? rec.thumb : ''; } catch (e) {} }
  if (thumbCache.get(d.id) === t) return;
  await thumbPut(d.id, t).catch(() => {});
  renderHome();
}
const fileName = d => ((d.name || '').trim().replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-') || dateStamp(d.created_at)) + '.pdf';
// a PDF that is saved to the device or shared: "sp-" in front, so a search in the phone's file manager finds every Snapdoc file
const outName = d => 'sp-' + fileName(d);
// pages: the page list to remove (by default the document's own); callers that detached the list
// before storing it hand it over here
async function purgeDocData(d, pages) {
  for (const p of pages || d.pages) await idb.del('pages', p.id).catch(() => {});
  await idb.del('pdfs', d.id).catch(() => {}); await idb.del('thumbs', d.id).catch(() => {});
  thumbCache.delete(d.id); d.pages = [];
}

// ---------- worker: processing off the main thread, inline fallback ----------
let worker = null, seq = 0; const pending = new Map();      // pending: id -> { res, rej, msg } (msg kept for a retry on a fresh worker)
function startWorker() {
  if (!self.Worker || !self.OffscreenCanvas || swTookOver) return;      // after a release took over, a new worker would come from the other release: the main thread does the work until the restart
  try {
    worker = new Worker('worker.js');
    worker.onmessage = e => { const p = pending.get(e.data.id); if (!p) return; pending.delete(e.data.id); e.data.ok ? p.res(e.data) : p.rej(new Error(e.data.error)); };
    worker.onerror = () => {                                      // the worker died: a fresh one takes over; what was in flight is sent again once (a message whose picture was handed over cannot be)
      const w = worker; worker = null; try { w.terminate(); } catch (e) {}
      const again = [...pending.values()]; pending.clear();
      startWorker();
      for (const p of again) { if (worker && !p.msg.bitmap && !p.retried) { p.retried = true; p.msg.id = ++seq; pending.set(p.msg.id, p); worker.postMessage(p.msg); } else p.rej(new Error('worker failed')); }
    };
  } catch (e) { worker = null; }
}
const ALIVE_KEY = 'snapdoc.alive';
const markAlive = () => { try { localStorage.setItem(ALIVE_KEY, String(Date.now())); } catch (e) {} };      // "this window is alive", readable by another window even while this one cannot answer
function task(msg) {
  if (!worker) { markAlive(); return IMG.tasks[msg.cmd](msg); }     // on the main thread: the stamp says so before the thread is busy
  return new Promise((res, rej) => { const id = ++seq, m = Object.assign({ id }, msg); pending.set(id, { res, rej, msg: m }); worker.postMessage(m); });
}
let q = Promise.resolve(), qLen = 0, busyN = 0;
function queue(fn) { qLen++; busy(true); q = q.then(fn).catch(e => toast('Processing failed: ' + errText(e))).then(() => { qLen--; busy(false); }); return q; }
function busy(on) { busyN = Math.max(0, busyN + (on ? 1 : -1)); $('busy').classList.toggle('on', busyN > 0); }
async function waitForPages() { while (qLen > 0) await q; }

// ---------- screens and the back button ----------
const BASE = ['home', 'doc', 'edit', 'cam'];
const stack = ['home'];
let popupState = null;
function applyStack() {
  const base = current();
  for (const s of BASE) $(s).hidden = s !== base;
  $('sheet').classList.toggle('open', stack.includes('sheet'));
  $('popup').classList.toggle('open', stack.includes('popup'));
}
function current() { return stack.slice().reverse().find(s => BASE.includes(s)) || 'home'; }
// every history entry carries the id of this start: entries left over from before a restart are recognised
const histState = () => ({ n: stack.length, b: BOOT_ID });
function push(name) { stack.push(name); history.pushState(histState(), ''); applyStack(); }
function replaceTop(name) { leave(stack.pop()); stack.push(name); history.replaceState(histState(), ''); applyStack(); }
// navPending: a step back has been asked for and its popstate has not arrived yet; navQueue: what
// runs once it has (a close that would otherwise go one step too far)
let navPending = 0; const navQueue = [];
const afterPop = fn => { if (navPending) navQueue.push(fn); else fn(); };
// close the document screen of d, whatever lies on top of it, exactly once
function closeDocView(d) { const go = () => { if (locked) { navQueue.push(go); return; } if (curDoc === d && stack.includes('doc') && !navPending) { navPending++; history.go(-(stack.length - stack.indexOf('doc'))); } }; afterPop(go); }      // under the lock screen it waits for the unlock
function drainNav() { const q = navQueue.splice(0); for (const fn of q) fn(); }
const lockTop = () => { const t = stack[stack.length - 1]; return t === 'popup' || t === 'sheet'; };      // under the lock screen only its own popup (and the menu) may close
function back() { if (navPending || (locked && !lockTop())) return; if (stack.length > 1) { navPending++; history.back(); } }
function leave(name) {
  if (name === 'cam') {                 // the system back button out of a new batch scan still ends on the new document and its name
    const d = camDoc, n = camCount, fromDoc = camFromDoc;
    stopCamera();
    if (d && n && !fromDoc && docs.includes(d)) setTimeout(() => { if (current() === 'home' && !d.deleted) openDoc(d, { fresh: true }); }, 0);
  }
  if (name === 'edit') editCleanup();
  if (name === 'doc') leaveDoc();
  if (name === 'sheet') sheetClosed();
  if (name === 'popup') { const p = popupState; popupState = null; if (p && p.after) setTimeout(p.after, 0); }   // the chosen action runs once the popup has really closed
}
window.addEventListener('popstate', e => {
  const st = e.state; navPending = 0;
  if (/[#&](access_token|error|error_code)=/.test(location.hash)) { linkOpened(); return; }   // a sign-in link was opened in this very tab: handled by a fresh start once nothing is in flight
  if (locked && !lockTop()) { history.pushState(histState(), ''); drainNav(); return; }       // Back under the lock screen closes nothing
  if (!st || st.b !== BOOT_ID) {        // an entry from before a restart: Back still closes exactly one level
    if (stack.length > 1) { leave(stack.pop()); history.replaceState(histState(), ''); applyStack(); renderAll(); }
    else history.back();
    drainNav(); return;
  }
  const depth = st.n || 1;
  if (depth > stack.length) { history.go(stack.length - depth); return; }      // the browser's Forward button: back to the entry that matches the screens
  while (stack.length > depth && stack.length > 1) leave(stack.pop());
  applyStack(); renderAll(); afterNav();
  drainNav();
});
function renderAll() { renderHome(); renderSyncLine(); if (current() === 'doc') renderDoc(); }

// ---------- popups and toasts ----------
// opts.lockOk: this popup belongs to the lock screen itself. Any other popup is refused while locked.
function popup(title, text, buttons, opts) {
  const lockOk = !!(opts && opts.lockOk);
  if ((locked && !lockOk) || passive) return;
  if (stack[stack.length - 1] === 'popup') return;           // one at a time
  const box = $('popupBox');
  box.innerHTML = '<h3>' + esc(title) + '</h3>' + (text ? '<p>' + esc(text) + '</p>' : '');
  for (const b of buttons) {
    const el = document.createElement('button'); el.textContent = b.label; el.className = b.cls || '';
    el.addEventListener('click', () => { if (popupState) popupState.after = (locked && !popupState.lockOk) ? null : (b.fn || null); back(); });
    box.appendChild(el);
  }
  popupState = { after: null, lockOk }; push('popup');
}
$('popup').addEventListener('click', e => { if (e.target === $('popup')) back(); });
let toastTimer = null, toastAction = null, heldToast = ''; const toastQueue = [];
// a message with a choice (Undo) is never cut short by a plain message: that one waits its turn
function endToast(settle) { const t = $('toast'); clearTimeout(toastTimer); t.classList.remove('show'); const a = toastAction; toastAction = null; if (settle && a && a.expire) a.expire(); if (settle) flushToast(); }
function flushToast() { if (toastQueue.length && !toastAction && !$('toast').classList.contains('show')) toast(toastQueue.shift()); }      // the next waiting message, once nothing is on screen
// a pending Undo (or similar) is settled now, before something else changes the document
function settleToast() { endToast(true); }
function toast(msg, action) {
  if (locked) { if (action) { if (action.expire) action.expire(); return; } heldToast = msg; return; }      // nothing is drawn over the lock screen; a plain message waits for the unlock
  const t = $('toast');
  if (!action && toastAction) { if (!toastQueue.includes(msg)) toastQueue.push(msg); return; }
  clearTimeout(toastTimer);
  if (toastAction && toastAction.expire) toastAction.expire();
  toastAction = action || null;
  t.innerHTML = ''; t.appendChild(document.createTextNode(msg));
  if (action) { const b = document.createElement('button'); b.textContent = action.label; b.addEventListener('click', () => { endToast(false); action.fn(); flushToast(); }); t.appendChild(b); }      // what the action says comes first; a waiting message follows it
  t.classList.add('show');
  toastTimer = setTimeout(() => endToast(true), action ? 6000 : 2800);
}
