'use strict';
/* Snapdoc encrypted backup: a copy of every document outside the browser's own storage, so that
   clearing that storage (by the user, the phone or the browser itself) no longer loses anything.

   Each document becomes one small file "sp-<document id>.snapdoc" in a folder the user picks once
   (where the browser can write to a folder: Chrome and Edge, also on Android). The file is written
   right after a scan or a change. Where the browser has no folder access, the same content is saved
   as one file through the browser's download, on request.

   A backup file is closed with the backup key (see vault.js). The key travels inside every file,
   wrapped with the backup password, so a file opens on any device with that password alone: no
   account, no cloud and nothing from this device is needed. File names carry no document names.

   File: "SDBK0001", header length (4 bytes), header (JSON: the password envelope and the list of
   documents with the length of each entry), then the entries. An entry is sealed with the backup
   key and holds a small description (name, dates, version) followed by the document's PDF.

   The app is an interface to these files and never removes one. The file of a document that is
   deleted in the app moves into the subfolder "sp-deleted" of the backup folder and stays there
   until the user removes it by hand, unless the user answered the delete question with "for good,
   also from the backup": then, and only then, the file is removed; turning the backup off, choosing another folder and "Erase
   and reset" leave every file where it is.

   The backup is part of the first start: until it is set up, the app opens with the set-up screen,
   and it is left out only when the user ticks "without a backup". If the user allows it, the e-mail
   sign-in opens the backup too (for a forgotten password): a copy of the backup key then lies in
   the user's cloud, readable only after that sign-in. */
const BFOLDER = typeof self.showDirectoryPicker === 'function';
const BAK_MAGIC = 'SDBK0001', BAK_EXT = '.snapdoc', BAK_PRE = 'sp-', BAK_TRASH = 'sp-deleted';      // every file starts with "sp-", so a search in the phone's file manager finds them
let bakEnv = null;                // the password envelope once a backup password is set (the key itself stays in the vault)
let bfolder = null;               // { handle, name } once chosen; stored in meta 'bfolder'
let bakTimer = null, bakBusy = false, bakAgain = false, bakState = '', bakMsg = '', bakForm = null, bakNote = '';
const bakFail = new Map();        // document id -> { rev, n, until, why }
let bakOff = false;               // the user chose "without a backup" (meta 'bakoff'); the set-up screen then stays away
let bakMail = { on: false, uid: '', kid: '' }, bakMailMsg = '', bakMailBusy = false;      // the e-mail sign-in as a second way in (meta 'bakmail'); uid/kid: where the key copy lies
let bakPwForm = false;            // the form for a new backup password is open
const bgateOpen = () => !$('bsetup').hidden;
const bakComplete = () => !!bakEnv && (!BFOLDER || !!bfolder);
const BUSY_MSG = 'The backup is busy right now. Try again in a moment.';
const envKey = e => e ? e.salt + '|' + e.wrapped : '';

async function loadBackup() {
  bakEnv = null; bfolder = null;
  try { bakEnv = await Vault.loadBackupKey(); } catch (e) { bakEnv = null; }
  if (BFOLDER) { try { const r = await idb.get('meta', 'bfolder'); if (r && r.handle) bfolder = { handle: r.handle, name: r.name || r.handle.name || 'folder' }; } catch (e) { bfolder = null; } }
  try { const m = await idb.get('meta', 'bakmail'); bakMail = m ? { on: !!m.on, uid: m.uid || '', kid: m.kid || '' } : { on: false, uid: '', kid: '' }; } catch (e) { bakMail = { on: false, uid: '', kid: '' }; }
  try { bakOff = !!(await idb.get('meta', 'bakoff')); } catch (e) { bakOff = false; }
}
const storeBakMail = () => idb.put('meta', { id: 'bakmail', on: bakMail.on, uid: bakMail.uid, kid: bakMail.kid }).catch(() => {});
// ---------- the backup is part of the first start ----------
// Shown at every start until the backup is set up or the user ticked "without a backup". A browser
// that lost its storage shows it too, and that is where a backup is restored from.
function offerBackup() {
  if (passive || bakOff || bakComplete() || bgateOpen()) return;
  $('bsetupNo').checked = false; $('bsetupSkip').disabled = true;
  $('bsetup').hidden = false; for (const id of COVERED) $(id).inert = true;
  renderBackupBox();
}
function closeBgate(msg) {
  if (!bgateOpen()) return;
  $('bsetup').hidden = true; if (!locked) for (const id of COVERED) $(id).inert = false; $('bsetupBox').innerHTML = '';
  if (msg) toast(msg);
  renderBackupBox(); renderOnlyLine();
}
$('bsetupNo').addEventListener('change', () => { $('bsetupSkip').disabled = !$('bsetupNo').checked; });
$('bsetupSkip').addEventListener('click', async () => {
  if (!$('bsetupNo').checked) return;
  bakOff = true; bakForm = null;
  closeBgate('No backup. You can turn it on in the menu at any time.');
  try { await idb.put('meta', { id: 'bakoff', at: Date.now() }); } catch (e) {}
});
// ---------- the e-mail sign-in as a second way in ----------
// For a forgotten backup password. A copy of the backup key is stored in the owner's cloud, where
// only the owner's sign-in reads it. Whoever gets into that mailbox and also holds the backup files
// can then read them; the owner decides (a tick when the backup is turned on, a switch later).
async function bakMailSync() {
  if (!SYNC || !bakEnv || passive || bakMailBusy || !session) return;
  bakMailBusy = true;
  try {
    if (bakMail.on) {
      const dep = await Vault.backupKeyDeposit(); if (!dep) return;
      if (bakMail.uid === session.uid && bakMail.kid === dep.kid) return;
      const r = await api('POST', '/rest/v1/sd_backup_keys?on_conflict=user_id,kid', { headers: { 'Content-Type': 'application/json', Prefer: 'resolution=ignore-duplicates,return=minimal' }, body: JSON.stringify({ user_id: session.uid, kid: dep.kid, bk: dep.bk, created_at: Date.now() }) });
      if (!r.ok) throw await httpError('Storing the backup key', r);
      bakMail.uid = session.uid; bakMail.kid = dep.kid; bakMailMsg = '';
    } else if (bakMail.uid) {
      if (bakMail.uid !== session.uid) return;                         // stored under another sign-in: it goes when that one is signed in
      const r = await api('DELETE', '/rest/v1/sd_backup_keys?user_id=eq.' + session.uid + '&kid=eq.' + encodeURIComponent(bakMail.kid));
      if (!r.ok) throw await httpError('Removing the stored backup key', r);
      bakMail.uid = ''; bakMail.kid = ''; bakMailMsg = '';
    } else return;
    await storeBakMail();
  } catch (e) { bakMailMsg = errText(e); }
  finally { bakMailBusy = false; if (!bakForm && !bakPwForm) renderBackupBox(); }
}
async function bakMailSet(on) { bakMail.on = !!on; bakMailMsg = ''; await storeBakMail(); renderBackupBox(); bakMailSync(); }
// a backup that asks for its password, opened with the key copy from the cloud instead
async function bakMailOpen(hint) {
  if (!bakForm) return;
  if (!SYNC || !session) {
    hint.textContent = 'Sign in under "Cloud sync" in the menu first: a link is sent to your e-mail address. After that, restore again and tap this button.';
    if (bgateOpen() && SYNC && !$('bkToMenu')) { const b = document.createElement('button'); b.id = 'bkToMenu'; b.className = 'btn'; b.textContent = 'Open the menu to sign in'; b.addEventListener('click', () => { bakForm = null; closeBgate(''); openSheet(); }); hint.after(b); }
    return;
  }
  hint.textContent = 'Asking your cloud…';
  let rows;
  try { const r = await api('GET', '/rest/v1/sd_backup_keys?select=kid,bk&user_id=eq.' + session.uid); if (!r.ok) throw await httpError('Reading the stored key', r); rows = await r.json(); }
  catch (e) { hint.textContent = errText(e); return; }
  if (!Array.isArray(rows) || !rows.length) { hint.textContent = 'No backup key is stored for ' + (session.email || 'this sign-in') + '. This backup opens with its password only.'; return; }
  bakDo(bakForm.plan, '', bakForm.handle, hint, rows.map(x => String(x.bk)));
}
async function storeBfolder() {
  if (bfolder) await idb.put('meta', { id: 'bfolder', handle: bfolder.handle, name: bfolder.name }); else await idb.del('meta', 'bfolder');
}
const bakName = d => BAK_PRE + d.id + BAK_EXT;
// a version that is complete on this device and not being scanned right now
const bakLive = d => !d.deleted && d.rev > 0 && d.rev_have === d.rev && d.pages.length > 0 && !d.pages.some(p => p.status || p.local);
const bakInFolder = d => !!(d.bak && d.bak.rev === d.rev && d.bak.n === d.name);
function bakPending() {
  if (!bakEnv || !bfolder) return [];
  return docs.filter(d => d.deleted ? !!d.bak : bakLive(d) && !bakInFolder(d));
}
// ---------- the file ----------
async function bakRecord(d, rev) {
  const pdf = await getPdf(d);
  const meta = utf8(JSON.stringify({ id: d.id, name: d.name, created_at: d.created_at, updated_at: d.updated_at, rev, tag: d.rtag || '', pages: d.pages.filter(p => !p.status).length, size: d.size || 0 }));
  const plain = new Uint8Array(4 + meta.length + pdf.size);
  new DataView(plain.buffer).setUint32(0, meta.length); plain.set(meta, 4); plain.set(new Uint8Array(await pdf.arrayBuffer()), 4 + meta.length);
  return Vault.bseal(plain, 'sd|bk|doc|' + d.id);
}
function bakFile(recs) {          // recs: [{ id, len, part }]
  const head = utf8(JSON.stringify({ v: 1, app: 'snapdoc', kdf: 'PBKDF2-SHA256', iter: bakEnv.iter, salt: bakEnv.salt, wrapped: bakEnv.wrapped, docs: recs.map(r => ({ id: r.id, len: r.len })) }));
  const pre = new Uint8Array(12); pre.set(utf8(BAK_MAGIC)); new DataView(pre.buffer).setUint32(8, head.length);
  return new Blob([pre, head].concat(recs.map(r => r.part)), { type: 'application/octet-stream' });
}
// the header of a backup file, or null when the file is not one
async function bakReadHead(file) {
  if (!file || file.size < 12) return null;
  const pre = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  if (new TextDecoder().decode(pre.subarray(0, 8)) !== BAK_MAGIC) return null;
  const hl = new DataView(pre.buffer).getUint32(8); if (!hl || hl > 8388608 || 12 + hl > file.size) return null;
  let h; try { h = JSON.parse(new TextDecoder().decode(await file.slice(12, 12 + hl).arrayBuffer())); } catch (e) { return null; }
  if (!h || h.v !== 1 || !Array.isArray(h.docs) || typeof h.salt !== 'string' || typeof h.wrapped !== 'string') return null;
  let off = 12 + hl; const recs = [];
  for (const r of h.docs) { const len = +r.len || 0; if (!r || !r.id || len < 28 || off + len > file.size) return null; recs.push({ id: String(r.id), off, len }); off += len; }
  return { env: { salt: h.salt, iter: +h.iter || 0, wrapped: h.wrapped }, recs };
}
// ---------- the folder ----------
async function bakPermission(ask) {
  if (!bfolder) return 'denied';
  try { let p = await bfolder.handle.queryPermission({ mode: 'readwrite' }); if (p !== 'granted' && ask) p = await bfolder.handle.requestPermission({ mode: 'readwrite' }); return p; } catch (e) { return 'denied'; }
}
async function bakPickFolder() {
  let h; pickerOpen = true;
  try { h = await self.showDirectoryPicker({ mode: 'readwrite', id: 'snapdoc-backup', startIn: 'documents' }); }
  catch (e) { if (!e || e.name !== 'AbortError') toast('The folder could not be chosen: ' + errText(e)); return null; }
  finally { setTimeout(() => { pickerOpen = false; }, 1500); }
  return h;
}
async function bakFolderFiles(handle) {
  const out = [];
  for await (const [name, h] of handle.entries()) if (h && h.kind === 'file' && String(name).toLowerCase().endsWith(BAK_EXT)) { try { out.push(await h.getFile()); } catch (e) {} }
  return out;
}
const sameFolder = async (a, b) => { try { return a === b || (typeof a.isSameEntry === 'function' && await a.isSameEntry(b)); } catch (e) { return false; } };
// the user picks the folder for the backup; what already lies there and is not on this device can be restored
async function bakChoose() {
  if (!BFOLDER || passive || !bakEnv) return;
  if (bakBusy) { toast(BUSY_MSG); return; }
  const h = await bakPickFolder(); if (!h) return;
  bfolder = { handle: h, name: h.name || 'folder' }; bakState = ''; bakMsg = ''; bakNote = ''; bakFail.clear();
  for (const d of docs) delete d.bak;                                  // a new folder: every document is written there
  bakOff = false; idb.del('meta', 'bakoff').catch(() => {});
  await storeBfolder(); persist(); renderBackupBox(); renderSyncLine();
  let plan = null; try { plan = await bakPlan(await bakFolderFiles(h)); } catch (e) { plan = null; }
  const missing = plan ? new Set(plan.items.filter(it => !byId(it.id)).map(it => it.id)).size : 0;
  scheduleBackup(0);                                                   // what is on this device goes there in any case
  if (missing) {
    popup('This folder holds a backup', missing + (missing === 1 ? ' document in it is' : ' documents in it are') + ' not on this device. Restore ' + (missing === 1 ? 'it' : 'them') + ' now?',
      [{ label: missing === 1 ? 'Restore it' : 'Restore ' + missing + ' documents', cls: 'primary', fn: () => bakBegin(plan, h) }, { label: 'Not now', cls: 'quiet' }]);
  }
}
async function bakWrite(d) {
  const rev = d.rev, name = d.name, buf = await bakRecord(d, rev);
  if (d.rev !== rev || d.deleted || !bfolder) return;                  // changed while the file was built: next pass
  const fh = await bfolder.handle.getFileHandle(bakName(d), { create: true });
  const w = await fh.createWritable(); await w.write(bakFile([{ id: d.id, len: buf.byteLength, part: buf }])); await w.close();
  d.bak = { rev, n: name }; persist();
}
// The document was deleted in the app: its file is not removed, it moves into the subfolder for
// deleted documents. The copy there is complete before the file leaves the main folder.
async function bakRetire(d) {
  const name = bakName(d); let file = null;
  try { file = await (await bfolder.handle.getFileHandle(name)).getFile(); } catch (e) { if (!e || e.name !== 'NotFoundError') throw e; }
  if (file && d.bakGone) await bfolder.handle.removeEntry(name);        // the user chose "for good, also from the backup"
  else if (file) {
    const dir = await bfolder.handle.getDirectoryHandle(BAK_TRASH, { create: true });
    const w = await (await dir.getFileHandle(name, { create: true })).createWritable(); await w.write(file); await w.close();
    const back = await (await dir.getFileHandle(name)).getFile();
    if (back.size !== file.size) throw new Error('the copy for the deleted document is incomplete');
    await bfolder.handle.removeEntry(name);
  }
  delete d.bak; delete d.bakGone; persist();
}
function scheduleBackup(ms) { if (!bakEnv || !bfolder || passive) return; clearTimeout(bakTimer); bakTimer = setTimeout(bakNow, ms == null ? 2500 : ms); }
async function bakNow() {
  if (!bakEnv || !bfolder || passive || locked || !Vault.isOpen() || !docsLoaded) return;
  if (bakBusy) { bakAgain = true; return; }
  const todo = bakPending(); if (!todo.length) { if (bakState === 'busy') setBakState('', ''); return; }
  if ((await bakPermission(false)) !== 'granted') { setBakState('reconnect', ''); return; }      // the browser wants a tap first
  bakBusy = true; bakAgain = false; let failed = 0, why = '';
  try {
    for (const d of todo) {                                            // one document that cannot be written does not hold up the others
      if (passive || locked || !bfolder || !bakEnv) break;
      const f = bakFail.get(d.id);
      if (f && f.rev === d.rev && Date.now() < f.until) { failed++; why = f.why; continue; }
      setBakState('busy', 'Backup: ' + (d.deleted ? (d.bakGone ? 'removing' : 'setting aside') : 'writing') + ' ' + docLabel(d));
      try { if (d.deleted) await bakRetire(d); else await bakWrite(d); bakFail.delete(d.id); }
      catch (e) {
        if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) { setBakState('reconnect', ''); return; }
        if (e && e.name === 'NotFoundError') { setBakState('error', 'The backup folder "' + bfolder.name + '" is gone. Choose it again in the menu.'); return; }
        failed++; why = '"' + docLabel(d) + '": ' + errText(e);
        const k = (f && f.rev === d.rev ? f.n : 0) + 1;
        bakFail.set(d.id, { rev: d.rev, n: k, why, until: Date.now() + Math.min(3600000, 60000 * Math.pow(4, k - 1)) });
      }
    }
    if (failed) setBakState('error', failed === 1 ? why : failed + ' documents could not be backed up. Last reason: ' + why); else setBakState('', '');
  } catch (e) { setBakState('error', errText(e)); }
  finally { bakBusy = false; renderOnlyLine(); }
  if (bakAgain) scheduleBackup(500);
}
function setBakState(s, msg) { bakState = s; bakMsg = msg; renderSyncLine(); renderBackupBox(); }
async function bakTap() { if (!bfolder) return; if ((await bakPermission(true)) === 'granted') { setBakState('', ''); bakFail.clear(); bakNow(); } }
// ---------- one file through the browser's download ----------
async function bakDownload() {
  if (!bakEnv || passive) return;
  if (bakBusy) { toast(BUSY_MSG); return; }
  const list = docs.filter(bakLive); if (!list.length) { toast('There is nothing to back up yet.'); return; }
  bakBusy = true; const recs = [];
  try {
    let i = 0;
    for (const d of list) { setBakState('busy', 'Backup file: encrypting ' + (++i) + ' of ' + list.length); const rev = d.rev, buf = await bakRecord(d, rev); if (d.rev === rev && !d.deleted) recs.push({ id: d.id, len: buf.byteLength, part: new Blob([buf]), d, rev }); }
    const name = BAK_PRE + 'backup ' + dateStamp() + BAK_EXT;
    downloadBlob(bakFile(recs), name);
    for (const r of recs) if (r.d.rev === r.rev) r.d.bdl = r.rev;
    persist(); setBakState('', ''); toast('Saved: ' + name);
  } catch (e) { setBakState('', ''); toast('The backup file could not be made: ' + errText(e)); }
  finally { bakBusy = false; renderOnlyLine(); renderBackupBox(); }
}
// ---------- restore ----------
// reads the headers: which documents, under which password envelope
async function bakPlan(files) {
  const items = [], envs = new Map(); let bad = 0;
  for (const f of files) {
    let h = null; try { h = await bakReadHead(f); } catch (e) { h = null; }
    if (!h) { bad++; continue; }
    const k = envKey(h.env); if (!envs.has(k)) envs.set(k, h.env);
    for (const r of h.recs) items.push({ file: f, id: r.id, off: r.off, len: r.len, k });
  }
  return { items, envs, bad };
}
// plan: from bakPlan. handle: the folder the files came from, if any. Asks for the password when a file needs one.
function bakBegin(plan, handle) {
  if (passive) return;
  if (bakBusy) { toast(BUSY_MSG); return; }
  if (!plan.items.length) { toast(plan.bad ? 'No Snapdoc backup was found in what you picked.' : 'The folder holds no backup yet.'); return; }
  const mine = envKey(bakEnv);
  if ([...plan.envs.keys()].every(k => k === mine)) { bakDo(plan, '', handle, null); return; }
  bakForm = { plan, handle }; bakNote = ''; bakPwForm = false;
  if (bgateOpen() || stack.includes('sheet')) renderBackupBox(); else openSheet();
}
// raws: key copies from the cloud (the e-mail sign-in), tried in place of the password
async function bakDo(plan, password, handle, hint, raws) {
  if (bakBusy) { if (hint && hint.isConnected) hint.textContent = BUSY_MSG; else toast(BUSY_MSG); return; }
  bakBusy = true; const say = t => { if (hint && hint.isConnected) hint.textContent = t; };
  say('Working…'); let byMail = false;
  try {
    const mine = envKey(bakEnv), openers = new Map();
    for (const [k, env] of plan.envs) {
      if (k === mine) { openers.set(k, (buf, aad) => Vault.bopen(buf, aad)); continue; }
      if (raws) {                                                      // a key copy counts only when it really opens an entry of that file
        const it = plan.items.find(x => x.k === k); let part = null;
        try { part = await it.file.slice(it.off, it.off + it.len).arrayBuffer(); } catch (e) { continue; }
        for (const bk of raws) {
          try { const o = await Vault.openBackupRaw(bk, env); await o.open(part, 'sd|bk|doc|' + it.id); openers.set(k, o.open); if (!bakEnv) { await o.keep(); bakEnv = o.env; byMail = true; } break; } catch (e) {}
        }
        continue;
      }
      if (!password) continue;
      try { const keep = !bakEnv; const o = await Vault.openBackupEnv(env, password, keep); openers.set(k, o.open); if (keep) bakEnv = o.env; } catch (e) {}
    }
    if (!openers.size) { if (bakForm) bakForm.msg = raws ? 'The key stored with your e-mail sign-in does not open this backup.' : 'Wrong backup password.'; return; }
    bakForm = null;
    if (bakEnv && bakOff) { bakOff = false; idb.del('meta', 'bakoff').catch(() => {}); }
    if (byMail) { bakMail = { on: true, uid: '', kid: '' }; await storeBakMail(); }
    const asFolder = !!handle && (!bfolder || await sameFolder(bfolder.handle, handle)), ours = envKey(bakEnv);
    if (asFolder && !bfolder) { bfolder = { handle, name: handle.name || 'folder' }; await storeBfolder(); }
    const todo = plan.items.filter(it => openers.has(it.k)), shut = plan.items.length - todo.length;
    let done = 0, have = 0, failed = 0, why = '', n = 0; const dead = [];
    for (const it of todo) {
      if (passive || locked) break;
      setBakState('busy', 'Restoring ' + (++n) + ' of ' + todo.length);
      try {
        const r = await bakRestoreOne(it, openers.get(it.k), { inFolder: asFolder && it.k === ours, dead: !!plan.dead });
        if (r === 'have') have++; else if (r === 'deleted') dead.push(it); else done++;
      } catch (e) { failed++; why = errText(e); }
    }
    save(); renderAll();
    const parts = [];
    parts.push(done ? done + (done === 1 ? ' document restored' : ' documents restored') : 'Nothing new was restored');
    if (have) parts.push(have + ' already here');
    if (failed) parts.push(failed + ' could not be read (' + why + ')');
    if (shut) parts.push(shut + ' closed with another password');
    bakNote = parts.join(' · ') + '.' + (byMail ? ' Opened with your e-mail sign-in: set a new backup password now.' : '');
    setBakState('', ''); toast(bakNote);
    const uniq = new Set(dead.map(it => it.id)).size;
    if (uniq) popup(uniq === 1 ? '1 document in the backup was deleted here' : uniq + ' documents in the backup were deleted here', 'Bring ' + (uniq === 1 ? 'it' : 'them') + ' back as ' + (uniq === 1 ? 'a new document' : 'new documents') + '?',
      [{ label: uniq === 1 ? 'Bring it back' : 'Bring back ' + uniq, cls: 'primary', fn: () => bakDo({ items: dead, envs: plan.envs, bad: 0, dead: true }, password, null, null, raws) }, { label: 'Leave deleted', cls: 'quiet' }]);
    scheduleBackup(0);
  } catch (e) { say(errText(e)); setBakState('', ''); toast('The restore stopped: ' + errText(e)); }
  finally { bakBusy = false; renderBackupBox(); renderOnlyLine(); }
  if (byMail) bakMailSync();
}
// One entry of a backup file, brought into the list. 'have': this device holds that version or a
// newer one. 'deleted': the document was deleted here (asked about afterwards). Otherwise restored.
const bakSeen = new Set();
async function bakRestoreOne(it, open, opts) {
  const buf = await it.file.slice(it.off, it.off + it.len).arrayBuffer();
  let p; try { p = new Uint8Array(await open(buf, 'sd|bk|doc|' + it.id)); } catch (e) { throw new Error('an entry cannot be opened'); }
  const ml = new DataView(p.buffer, p.byteOffset, p.byteLength).getUint32(0);
  const m = JSON.parse(new TextDecoder().decode(p.subarray(4, 4 + ml)));
  if (String(m.id) !== it.id) throw new Error('an entry does not match its seal');
  const rev = +m.rev || 0, tag = String(m.tag || '');
  let d = byId(it.id), fresh = false;
  if (d && d.deleted) { if (!opts.dead) return 'deleted'; if (bakSeen.has(it.id + '|' + rev)) return 'have'; d = null; fresh = true; }
  if (d && (d.rev > rev || (d.rev === rev && hasContent(d)))) { if (opts.inFolder && d.rev === rev && d.name === String(m.name || '')) d.bak = { rev, n: d.name }; else if (d.rev === rev && !(d.bdl >= rev)) d.bdl = rev; return 'have'; }
  if (d && (isBusy(d) || (ed && ed.doc === d))) throw new Error('"' + docLabel(d) + '" is open right now');
  const res = await task({ cmd: 'ingest', blob: new Blob([p.subarray(4 + ml)], { type: 'application/pdf' }) });
  if (!res.pages.length) throw new Error('an entry holds no pages');
  const id = fresh ? uid() : it.id, pages = [], now = Date.now();
  for (const pg of res.pages) { const pid = uid(); await pagePut(pid, id, { jpeg: pg.jpeg, prev: pg.prev, orig: null, meta: { w: pg.w, h: pg.h, thumb: pg.thumb } }); pages.push({ id: pid, w: pg.w, h: pg.h, size: pg.jpeg.size }); }
  const size = pages.reduce((a, x) => a + x.size, 0);
  if (!fresh) d = byId(it.id);                                         // the list may have changed while the pages were read
  if (d && (d.deleted || d.rev > rev || (d.rev === rev && hasContent(d)) || isBusy(d))) { for (const x of pages) await idb.del('pages', x.id).catch(() => {}); return 'have'; }
  if (!d) {
    const r = fresh ? now : rev;
    d = migrate({ id, name: String(m.name || ''), created_at: +m.created_at || now, updated_at: fresh ? now : (+m.updated_at || now), pages, pageCount: pages.length, size,
      rev: r, rtag: fresh ? newTag() : (tag || newTag()), rev_have: r, pushed_rev: 0, srv: 0, deleted: false });
    docs.push(d); snap[d.id] = sigOf(d);
    if (fresh) bakSeen.add(it.id + '|' + rev);
  } else {
    const gone = d.pages.filter(x => !x.status);
    d.pages = pages.concat(d.pages.filter(x => x.status)); d.pageCount = pages.length; d.size = size;
    if (d.rev !== rev) { d.rev = rev; d.rtag = tag || newTag(); }
    d.rev_have = d.rev;
    for (const x of gone) { await idb.del('pages', x.id).catch(() => {}); dropPrev(x.id); }
  }
  await thumbPut(d.id, res.pages[0].thumb);
  await idb.del('pdfs', d.id).catch(() => {});                         // the PDF is rebuilt here with this device's page size
  if (!fresh) { if (opts.inFolder && d.name === String(m.name || '')) d.bak = { rev: d.rev, n: d.name }; else d.bdl = d.rev; }
  persist();
  return fresh ? 'back' : 'new';
}
async function bakRestoreFolder() {
  if (!BFOLDER || passive) return;
  if (bakBusy) { toast(BUSY_MSG); return; }
  const h = await bakPickFolder(); if (!h) return;
  let plan; try { plan = await bakPlan(await bakFolderFiles(h)); } catch (e) { toast('The folder could not be read: ' + errText(e)); return; }
  bakBegin(plan, h);
}
function bakRestoreFiles() { pickerOpen = true; $('bakInput').click(); }
$('bakInput').addEventListener('cancel', () => { pickerOpen = false; });
$('bakInput').addEventListener('change', async e => {
  const files = [...e.target.files]; e.target.value = ''; pickerOpen = false;
  if (!files.length) return;
  bakBegin(await bakPlan(files), null);
});
// ---------- on and off ----------
async function bakTurnOn(pw, pw2, hint, mail) {
  if (bakBusy) return;
  if (pw.length < 10) { hint.textContent = 'Use at least 10 characters. A few random words work well.'; return; }
  if (pw !== pw2) { hint.textContent = 'The two entries differ.'; return; }
  bakBusy = true; hint.textContent = 'Working…';
  try { bakEnv = await Vault.newBackupKey(pw); bakNote = ''; } catch (e) { hint.textContent = errText(e); return; }
  finally { bakBusy = false; }
  bakOff = false; idb.del('meta', 'bakoff').catch(() => {});
  bakMail = { on: !!(mail && SYNC), uid: '', kid: '' }; bakMailMsg = ''; await storeBakMail();
  renderBackupBox(); renderOnlyLine(); bakMailSync();
}
// A new password for the same key. Every file in the folder is written again, so that all of them
// open with the new password; files set aside in "sp-deleted" and backup files saved earlier keep the old one.
async function bakChangePw(pw, pw2, hint) {
  if (bakBusy) { hint.textContent = BUSY_MSG; return; }
  if (pw.length < 10) { hint.textContent = 'Use at least 10 characters. A few random words work well.'; return; }
  if (pw !== pw2) { hint.textContent = 'The two entries differ.'; return; }
  bakBusy = true; hint.textContent = 'Working…';
  try {
    bakEnv = await Vault.rewrapBackupKey(pw);
    for (const d of docs) { if (!d.deleted) delete d.bak; delete d.bdl; }
    persist(); bakPwForm = false; bakFail.clear();
    bakNote = 'The backup password is changed.' + (bfolder ? ' The backup files are being written again, so that they open with the new one.' : ' Save a new backup file: the ones saved before still open with the old password.');
  } catch (e) { hint.textContent = errText(e); return; }
  finally { bakBusy = false; }
  renderBackupBox(); renderOnlyLine(); scheduleBackup(0);
}
// Turning the backup off is the explicit "without a backup": the set-up screen stays away. The files
// written so far stay, and so does a key copy in the cloud, so that they can still be opened.
async function bakStop() {
  clearTimeout(bakTimer); bakEnv = null; bfolder = null; bakState = ''; bakMsg = ''; bakNote = ''; bakForm = null; bakPwForm = false; bakFail.clear();
  for (const d of docs) delete d.bak;
  try { await Vault.dropBackupKey(); } catch (e) {}
  bakOff = true; bakMail = { on: false, uid: '', kid: '' }; bakMailMsg = '';
  try { await idb.put('meta', { id: 'bakoff', at: Date.now() }); await idb.del('meta', 'bakmail'); } catch (e) {}
  await storeBfolder(); persist(); renderBackupBox(); renderSyncLine();
}
function bakSummary() {
  const live = docs.filter(d => !d.deleted && hasContent(d) && d.pages.some(p => !p.status));
  return { total: live.length, inFolder: live.filter(bakInFolder).length, inFile: live.filter(d => d.bdl >= d.rev).length };
}
function renderBackupBox() {
  const gate = bgateOpen();
  if (gate && bakComplete() && !bakForm) { closeBgate('The backup is on'); return; }
  const box = gate ? $('bsetupBox') : $('backupBox'); if (!box) return;
  if (gate && $('backupBox')) $('backupBox').innerHTML = '';
  const pwFields = (a, b) => '<input id="' + a + '" type="password" autocomplete="new-password" placeholder="Backup password"><input id="' + b + '" type="password" autocomplete="new-password" placeholder="Repeat">';
  const suggest = (a, b, hint) => { const s = Vault.suggestPassword(); for (const id of [a, b]) { $(id).type = 'text'; $(id).value = s; } $(hint).textContent = 'Save it in your password manager now, before you continue.'; };
  const restoreBtns = (BFOLDER ? '<button id="bakFromFolder" class="btn">Restore from a backup folder</button>' : '') + '<button id="bakFromFiles" class="btn">Restore from backup files</button>';
  const wire = () => {
    if ($('bakFromFolder')) $('bakFromFolder').addEventListener('click', bakRestoreFolder);
    if ($('bakFromFiles')) $('bakFromFiles').addEventListener('click', bakRestoreFiles);
  };
  const note = bakNote ? '<div class="hint" id="bakNote">' + esc(bakNote) + '</div>' : '';
  if (bakForm) {                                                       // a backup that needs its password
    const n = new Set(bakForm.plan.items.map(it => it.id)).size;
    box.innerHTML = '<p><b>' + n + (n === 1 ? ' document' : ' documents') + ' in this backup.</b> Enter the backup password that was set when the backup was turned on.</p>' +
      '<input id="bkPw" type="password" autocomplete="current-password" placeholder="Backup password"><button id="bkOpen" class="btn primary">Restore</button><div class="hint" id="bkHint"></div>' +
      (SYNC ? '<button id="bkByMail" class="btn">Password forgotten: use my e-mail sign-in</button>' : '') + '<button id="bkCancel" class="btn quiet">Cancel</button>';
    if ($('bkByMail')) $('bkByMail').addEventListener('click', () => bakMailOpen($('bkHint')));
    const go = () => { if ($('bkPw').value) bakDo(bakForm.plan, $('bkPw').value, bakForm.handle, $('bkHint')); };
    $('bkOpen').addEventListener('click', go);
    $('bkPw').addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
    if (bakForm.msg) { $('bkHint').textContent = bakForm.msg; bakForm.msg = ''; }
    $('bkCancel').addEventListener('click', () => { bakForm = null; renderBackupBox(); });
    return;
  }
  if (!bakEnv) {
    box.innerHTML = (gate ? '<p><b>Choose a backup password.</b> It opens the backup on any device. Keep it in your password manager.</p>' +
        (BFOLDER ? '<p>Then choose a folder on this device. From there on every scan is copied into it by itself.</p>' : '<p>This browser cannot write to a folder by itself, so here the backup is a file you save after scanning. In Chrome it runs by itself after every scan.</p>')
      : '<p>Keeps an encrypted copy of every document outside this browser' + (BFOLDER ? ', in a folder on this device' : ', as a file you save') + '. If the browser ever loses its storage, the copies bring everything back. ' +
      '<b>Choose a backup password.</b> It opens the backup on any device. Keep it in your password manager.</p>') +
      pwFields('bkPw1', 'bkPw2') +
      (SYNC ? '<label class="tick"><input type="checkbox" id="bkMailOk" checked><span>If I forget the password, my e-mail sign-in may open the backup too. For that a copy of the backup key is kept in my cloud.</span></label>' : '') +
      '<button id="bkSuggest" class="btn">Suggest a strong one</button><button id="bkGo" class="btn primary">Turn on the backup</button><div class="hint" id="bkHint"></div>' +
      (gate ? '<p><b>Already have a backup?</b> Restore it here.</p>' : '') + restoreBtns + note;
    $('bkSuggest').addEventListener('click', () => suggest('bkPw1', 'bkPw2', 'bkHint'));
    $('bkGo').addEventListener('click', () => bakTurnOn($('bkPw1').value, $('bkPw2').value, $('bkHint'), !!($('bkMailOk') && $('bkMailOk').checked)));
    wire(); return;
  }
  if (bakPwForm) {                                                     // a new password for the same backup
    box.innerHTML = '<p><b>A new backup password.</b> The backup files in the folder are written again and then open with the new one. Files set aside in "' + BAK_TRASH + '" and backup files you saved earlier keep the old password.</p>' +
      pwFields('bkNew1', 'bkNew2') + '<button id="bkNewSuggest" class="btn">Suggest a strong one</button><button id="bkNewGo" class="btn primary">Set the new password</button><div class="hint" id="bkNewHint"></div><button id="bkNewCancel" class="btn quiet">Cancel</button>';
    $('bkNewSuggest').addEventListener('click', () => suggest('bkNew1', 'bkNew2', 'bkNewHint'));
    $('bkNewGo').addEventListener('click', () => bakChangePw($('bkNew1').value, $('bkNew2').value, $('bkNewHint')));
    $('bkNewCancel').addEventListener('click', () => { bakPwForm = false; renderBackupBox(); });
    return;
  }
  // the e-mail sign-in as a second way in, and the password
  const mailLine = !bakMail.on ? (bakMail.uid ? 'Off. The key copy in your cloud is removed at the next sign-in.' : 'Off: the backup opens with its password only.')
    : bakMailMsg ? 'Not stored yet: ' + bakMailMsg
    : bakMail.uid ? 'On: a copy of the backup key lies in your cloud' + (session && session.uid === bakMail.uid && session.email ? ' (' + session.email + ')' : '') + '. Signing in with your e-mail address opens the backup too.'
    : session ? 'On: the key copy is being stored…' : 'On, but not stored yet: sign in under "Cloud sync" above, then the key copy is stored.';
  const extras = (SYNC ? '<label class="tick"><input type="checkbox" id="bakMailSw"' + (bakMail.on ? ' checked' : '') + '><span>If I forget the password, my e-mail sign-in may open the backup too</span></label><div class="hint" id="bakMailLine">' + esc(mailLine) + '</div>' : '') +
    '<button id="bakPwBtn" class="btn">Change the backup password</button>';
  const s = bakSummary(), err = bakState === 'error' || bakState === 'reconnect';
  const off = '<button id="bakOff" class="btn quiet">Turn off the backup</button>';
  if (BFOLDER && !bfolder) {
    box.innerHTML = '<div class="statecard err"><div class="t">One step left</div><div class="s">The backup password is set. Now choose the folder the backup is written to, for example a new folder "Snapdoc backup" in Documents.</div></div>' +
      '<button id="bakFolderBtn" class="btn primary">Choose the backup folder</button>' + (gate ? '' : '<button id="bakFileBtn" class="btn">Save one backup file instead</button>') + restoreBtns + note + (gate ? '' : extras + off);
  } else if (bfolder) {
    const line = bakState === 'busy' ? bakMsg + '…' : bakState === 'reconnect' ? 'The browser wants a tap before the folder may be written again.' : bakState === 'error' ? bakMsg : s.inFolder + ' of ' + s.total + ' documents in the backup';
    box.innerHTML = '<div class="statecard' + (err ? ' err' : '') + '"><div class="t">Encrypted backup in "' + esc(bfolder.name) + '"</div><div class="s">' + esc(line) + '</div></div>' +
      (bakState === 'reconnect' ? '<button id="bakRe" class="btn primary">Allow again</button>' : '<button id="bakNowBtn" class="btn">Back up now</button>') +
      '<div class="hint">Snapdoc never removes a backup file by itself. When you delete a document here, you are asked: its file moves into the subfolder "' + BAK_TRASH + '", or it is deleted for good.</div>' +
      '<button id="bakFolderBtn" class="btn">Choose another folder</button><button id="bakFileBtn" class="btn">Save one backup file</button>' + restoreBtns + note + extras + off;
  } else {
    const line = bakState === 'busy' ? bakMsg + '…' : s.inFile + ' of ' + s.total + ' documents are in a backup file you saved';
    box.innerHTML = '<div class="statecard' + (s.inFile < s.total ? ' err' : '') + '"><div class="t">Encrypted backup file</div><div class="s">' + esc(line) + '. This browser cannot write to a folder by itself, so save a new file after scanning.</div></div>' +
      '<button id="bakFileBtn" class="btn primary">Save a backup file now</button>' + restoreBtns + note + extras + off;
  }
  if ($('bakRe')) $('bakRe').addEventListener('click', bakTap);
  if ($('bakNowBtn')) $('bakNowBtn').addEventListener('click', () => { bakFail.clear(); bakNow(); });
  if ($('bakFolderBtn')) $('bakFolderBtn').addEventListener('click', bakChoose);
  if ($('bakFileBtn')) $('bakFileBtn').addEventListener('click', bakDownload);
  if ($('bakMailSw')) $('bakMailSw').addEventListener('change', e => bakMailSet(e.target.checked));
  if ($('bakPwBtn')) $('bakPwBtn').addEventListener('click', () => { bakPwForm = true; bakNote = ''; renderBackupBox(); });
  if ($('bakOff')) $('bakOff').addEventListener('click', () => popup('Turn off the backup?', 'The backup files already written stay where they are and still open with the backup password. New scans are no longer backed up, and they then exist only in this browser.', [{ label: 'Turn off', cls: 'danger', fn: bakStop }, { label: 'Keep it on', cls: 'quiet' }]));
  wire();
}
