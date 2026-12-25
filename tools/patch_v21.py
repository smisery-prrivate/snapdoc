# v21: encrypted backup outside the browser's storage (app-backup.js), opened with a backup password.
import io, sys
def rd(p): return io.open(p, encoding='utf-8', newline='').read()
def wr(p, s): io.open(p, 'w', encoding='utf-8', newline='').write(s)
# Files in the working copy may have CRLF line ends: anchors are matched on LF and the file keeps its own style.
# Safe to run twice: a replacement that is already in place is skipped.
def sub(p, old, new, n=1):
    raw = rd(p); crlf = '\r\n' in raw; s = raw.replace('\r\n', '\n')
    if (new and new in s) or (not new and old not in s): print('already', p, old[:44].replace('\n', ' ')); return
    if s.count(old) != n: sys.exit('ANCHOR %r: %d x in %s' % (old[:60], s.count(old), p))
    s = s.replace(old, new); wr(p, s.replace('\n', '\r\n') if crlf else s); print('ok', p, old[:44].replace('\n', ' '))

# --- app-backup.js: fixes after review
B = 'app-backup.js'
sub(B, "    if (snap[d.id] === before && d.rev === rev && before === sigOf(d)) snap[d.id] = sigOf(d);\n", "")
sub(B, "    const gone = d.pages.filter(x => !x.status), before = sigOf(d);\n", "    const gone = d.pages.filter(x => !x.status);\n")
sub(B, "const o = await Vault.openBackupEnv(env, password, keep); openers.set(k, o.open); if (keep) { bakEnv = env; adopted = k; }", "const o = await Vault.openBackupEnv(env, password, keep); openers.set(k, o.open); if (keep) bakEnv = o.env;")
sub(B, "const mine = envKey(bakEnv), openers = new Map(); let adopted = '';", "const mine = envKey(bakEnv), openers = new Map();")
sub(B, "    if (!openers.size) { say('Wrong backup password.'); return; }", "    if (!openers.size) { if (bakForm) bakForm.msg = 'Wrong backup password.'; return; }")
sub(B, "    $('bkCancel').addEventListener('click', () => { bakForm = null; renderBackupBox(); });", "    if (bakForm.msg) { $('bkHint').textContent = bakForm.msg; bakForm.msg = ''; }\n    $('bkCancel').addEventListener('click', () => { bakForm = null; renderBackupBox(); });")
sub(B, """  if (missing) {
    popup(""", """  scheduleBackup(0);                                                   // what is on this device goes there in any case
  if (missing) {
    popup(""")
sub(B, "{ label: 'Not now', cls: 'quiet', fn: () => scheduleBackup(0) }]);\n    return;\n  }\n  scheduleBackup(0);\n}", "{ label: 'Not now', cls: 'quiet' }]);\n  }\n}")

# --- vault.js
V = 'vault.js'
sub(V, "                   wrapped with the user's encryption password; the server never sees CK. */",
"""                   wrapped with the user's encryption password; the server never sees CK.
   BK  backup key  random AES-256-GCM key for the backup files written outside the browser's
                   storage. Every backup file carries BK inside an envelope wrapped with the
                   backup password, so a file opens anywhere with that password alone. */""")
sub(V, "  const KEYS_ID = 'keys', CK_ID = 'ck', PBKDF_ITER", "  const KEYS_ID = 'keys', CK_ID = 'ck', BK_ID = 'bk', PBKDF_ITER")
sub(V, "olds = [], CK = null, CKraw = null, ckUid = null;", "olds = [], CK = null, CKraw = null, ckUid = null, BK = null;")
sub(V, "  function suggestPassword() {", """  // ---------- backup key and its password envelope ----------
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
  const needB = () => { if (!BK) throw new Error('No backup key on this device.'); return BK; };
  function suggestPassword() {""")
sub(V, "    copenJson: async (s, aad) => JSON.parse(td.decode(await openWith(need(CK), unb64(s), aad)))\n",
"""    copenJson: async (s, aad) => JSON.parse(td.decode(await openWith(need(CK), unb64(s), aad))),
    hasBackupKey: () => !!BK, loadBackupKey, newBackupKey, openBackupEnv, resealBackupKey, dropBackupKey,
    bseal: (data, aad) => sealWith(needB(), data, aad), bopen: (buf, aad) => openWith(needB(), buf, aad)
""")

# --- app-core.js
C = 'app-core.js'
sub(C, "const VERSION = 'v20';", "const VERSION = 'v21';")
sub(C, "      if (!(await Vault.resealCloudKey(session ? session.uid : ''))) break;\n", "      if (!(await Vault.resealCloudKey(session ? session.uid : ''))) break;\n      if (!(await Vault.resealBackupKey())) break;\n")
sub(C, "{ scheduleSync(); scheduleDrive(); scheduleFolder(); }", "{ scheduleSync(); scheduleDrive(); scheduleFolder(); scheduleBackup(); }")

# --- sw.js / index.html
sub('sw.js', "const CACHE = 'snapdoc-v20';", "const CACHE = 'snapdoc-v21';")
sub('sw.js', "'app-folder.js', 'app-boot.js'", "'app-folder.js', 'app-backup.js', 'app-boot.js'")
sub('index.html', '<script src="app-folder.js"></script>\n', '<script src="app-folder.js"></script>\n<script src="app-backup.js"></script>\n')
sub('index.html', '<input type="file" id="importInput" accept="image/*" multiple hidden>', '<input type="file" id="importInput" accept="image/*" multiple hidden>\n<input type="file" id="bakInput" multiple hidden>')

# --- app-lock.js
L = 'app-lock.js'
sub(L, "selBusy || driveBusy || folderBusy ||", "selBusy || driveBusy || folderBusy || bakBusy ||")
sub(L, "'<div class=\"grab\"></div><h2>Cloud sync</h2><div id=\"syncBox\"></div><h2>App lock</h2><div id=\"lockBox\"></div>' +", "'<div class=\"grab\"></div><h2>Cloud sync</h2><div id=\"syncBox\"></div><h2>Encrypted backup</h2><div id=\"backupBox\"></div><h2>App lock</h2><div id=\"lockBox\"></div>' +")
sub(L, "  renderSyncBox(); renderFolderBox(); renderDriveBox();", "  renderSyncBox(); renderBackupBox(); renderFolderBox(); renderDriveBox();")

# --- app-boot.js
T = 'app-boot.js'
sub(T, "await loadDrive(); await loadFolder();", "await loadDrive(); await loadFolder(); await loadBackup();")
sub(T, "scheduleFolder(4000);\n", "scheduleFolder(4000); scheduleBackup(4000);\n")
sub(T, "onlyHere, renderOnlyLine };", "onlyHere, renderOnlyLine,\n  bakNow, bakPending, bakPlan, loadBackup, bakBegin, bakDownload, get bakBusy() { return bakBusy; }, get bakState() { return bakState + (bakMsg ? ': ' + bakMsg : ''); }, get bakEnv() { return bakEnv; }, get bfolder() { return bfolder; } };")

# --- app-sync.js: the status line
S = 'app-sync.js'
sub(S, "  if (folder && folderState === 'reconnect' && folderPending().length) { el.className = 'subline err'; el.textContent = 'PDF copies need a tap · tap here'; return; }\n",
"""  if (bfolder && bakEnv && bakState === 'reconnect' && bakPending().length) { el.className = 'subline err'; el.textContent = 'The backup needs a tap · tap here'; return; }
  if (bfolder && bakEnv && bakState === 'error') { el.className = 'subline err'; el.textContent = '⚠ Backup: ' + bakMsg; return; }
  if (folder && folderState === 'reconnect' && folderPending().length) { el.className = 'subline err'; el.textContent = 'PDF copies need a tap · tap here'; return; }
""")
sub(S, "  if (!SYNC) { el.textContent = 'Encrypted on this device'; return; }\n  if (!session) { el.textContent = 'Encrypted on this device · tap to add cloud sync'; return; }\n",
"""  const bk = bfolder && bakEnv ? ' · backup in "' + bfolder.name + '"' : '';
  if (!SYNC) { el.textContent = 'Encrypted on this device' + bk; return; }
  if (!session) { el.textContent = 'Encrypted on this device' + (bk || ' · tap to add cloud sync'); return; }
""")
sub(S, "$('syncline').addEventListener('click', () => { if (folder && folderState === 'reconnect' && folderPending().length) { folderTap(); return; } openSheet(); });",
       "$('syncline').addEventListener('click', () => { if (bfolder && bakEnv && bakState === 'reconnect' && bakPending().length) { bakTap(); return; } if (folder && folderState === 'reconnect' && folderPending().length) { folderTap(); return; } openSheet(); });")

# --- app-docs.js: a backup counts as a copy elsewhere
D = 'app-docs.js'
sub(D, "|| !!(d.fcopy && d.fcopy.rev >= d.rev) || d.out >= d.rev;", "|| !!(d.fcopy && d.fcopy.rev >= d.rev) || !!(d.bak && d.bak.rev >= d.rev) || d.bdl >= d.rev || d.out >= d.rev;")
sub(D, "return !!(SYNC && session) || !!drive || !!folder; }", "return !!(SYNC && session) || !!drive || !!folder || !!(bakEnv && bfolder); }")
sub(D, "'Stored in this browser and nowhere else: not in the cloud, not as a PDF in Google Drive or a folder, never shared or saved from here.", "'Stored in this browser and nowhere else: not in the cloud, not in a backup, not as a PDF in Google Drive or a folder, never shared or saved from here.")
sub(D, "    [{ label: n === 1 ? 'Save the PDF now' : 'Save ' + n + ' PDFs now', cls: 'primary', fn: saveOnlyHere }, { label: 'Later', cls: 'quiet' }]);",
       "    (!bakEnv ? [{ label: 'Set up the encrypted backup', cls: 'primary', fn: openSheet }] : !bfolder ? [{ label: 'Save an encrypted backup file', cls: 'primary', fn: bakDownload }] : [])\n      .concat([{ label: n === 1 ? 'Save the PDF now' : 'Save ' + n + ' PDFs now', cls: bakEnv && bfolder ? 'primary' : '', fn: saveOnlyHere }, { label: 'Later', cls: 'quiet' }]));")

# --- app-folder.js: the folder chooser hides the app; the lock must not restart the page meanwhile
F = 'app-folder.js'
sub(F, "  let h; try { h = await self.showDirectoryPicker({ mode: 'readwrite', id: 'snapdoc-copies', startIn: 'documents' }); } catch (e) { if (e && e.name === 'AbortError') return; toast('The folder could not be chosen: ' + errText(e)); return; }",
       "  let h; pickerOpen = true;\n  try { h = await self.showDirectoryPicker({ mode: 'readwrite', id: 'snapdoc-copies', startIn: 'documents' }); } catch (e) { if (e && e.name === 'AbortError') return; toast('The folder could not be chosen: ' + errText(e)); return; }\n  finally { setTimeout(() => { pickerOpen = false; }, 1500); }")
