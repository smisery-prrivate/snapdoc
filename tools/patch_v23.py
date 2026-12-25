# v23: the backup is part of the first start (left out only on an explicit choice), the e-mail
# sign-in as a second way into the backup, a new backup password, "sp-" before saved and shared PDFs.
import io, sys
def rd(p): return io.open(p, encoding='utf-8', newline='').read()
def wr(p, s): io.open(p, 'w', encoding='utf-8', newline='').write(s)
def sub(p, old, new, n=1):
    raw = rd(p); crlf = '\r\n' in raw; s = raw.replace('\r\n', '\n')
    if new in s and (old not in s or old in new): print('already', p, old[:44].replace('\n', ' ')); return
    if s.count(old) != n: sys.exit('ANCHOR %r: %d x in %s' % (old[:60], s.count(old), p))
    s = s.replace(old, new); wr(p, s.replace('\n', '\r\n') if crlf else s); print('ok', p, old[:44].replace('\n', ' '))

V, B, D, C, K, S, L, I = 'vault.js', 'app-backup.js', 'app-docs.js', 'app-core.js', 'app-boot.js', 'app-sync.js', 'app-lock.js', 'index.html'

# ---------- vault: deposit, raw opener, new password ----------
sub(V, "  async function dropBackupKey() { BK = null; if (kv) await kv.del(BK_ID); }\n", """  async function dropBackupKey() { BK = null; if (kv) await kv.del(BK_ID); }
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
""")
sub(V, "loadBackupKey, newBackupKey, openBackupEnv, resealBackupKey, dropBackupKey,", "loadBackupKey, newBackupKey, openBackupEnv, resealBackupKey, dropBackupKey, backupKeyDeposit, openBackupRaw, rewrapBackupKey,")

# ---------- backup module ----------
sub(B, "   and reset\" leave every file where it is. */\n", """   and reset" leave every file where it is.

   The backup is part of the first start: until it is set up, the app opens with the set-up screen,
   and it is left out only when the user ticks "without a backup". If the user allows it, the e-mail
   sign-in opens the backup too (for a forgotten password): a copy of the backup key then lies in
   the user's cloud, readable only after that sign-in. */
""")
sub(B, "const bakFail = new Map();        // document id -> { rev, n, until, why }\n", """const bakFail = new Map();        // document id -> { rev, n, until, why }
let bakOff = false;               // the user chose "without a backup" (meta 'bakoff'); the set-up screen then stays away
let bakMail = { on: false, uid: '', kid: '' }, bakMailMsg = '', bakMailBusy = false;      // the e-mail sign-in as a second way in (meta 'bakmail'); uid/kid: where the key copy lies
let bakPwForm = false;            // the form for a new backup password is open
const bgateOpen = () => !$('bsetup').hidden;
const bakComplete = () => !!bakEnv && (!BFOLDER || !!bfolder);
const BUSY_MSG = 'The backup is busy right now. Try again in a moment.';
""")
sub(B, "  if (BFOLDER) { try { const r = await idb.get('meta', 'bfolder'); if (r && r.handle) bfolder = { handle: r.handle, name: r.name || r.handle.name || 'folder' }; } catch (e) { bfolder = null; } }\n}",
"""  if (BFOLDER) { try { const r = await idb.get('meta', 'bfolder'); if (r && r.handle) bfolder = { handle: r.handle, name: r.name || r.handle.name || 'folder' }; } catch (e) { bfolder = null; } }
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
}""")
# busy texts in one place
sub(B, "  if (bakBusy) { toast('The backup is busy right now. Try again in a moment.'); return; }\n", "  if (bakBusy) { toast(BUSY_MSG); return; }\n", 4)
sub(B, "  for (const d of docs) delete d.bak;                                  // a new folder: every document is written there\n", "  for (const d of docs) delete d.bak;                                  // a new folder: every document is written there\n  bakOff = false; idb.del('meta', 'bakoff').catch(() => {});\n")
sub(B, "  bakForm = { plan, handle }; bakNote = '';\n  if (!stack.includes('sheet')) openSheet(); else renderBackupBox();\n", "  bakForm = { plan, handle }; bakNote = ''; bakPwForm = false;\n  if (bgateOpen() || stack.includes('sheet')) renderBackupBox(); else openSheet();\n")
sub(B, """async function bakDo(plan, password, handle, hint) {
  if (bakBusy) { if (hint && hint.isConnected) hint.textContent = 'The backup is busy right now. Try again in a moment.'; else toast('The backup is busy right now. Try again in a moment.'); return; }
  bakBusy = true; const say = t => { if (hint && hint.isConnected) hint.textContent = t; };
  say('Working…');
  try {
    const mine = envKey(bakEnv), openers = new Map();
    for (const [k, env] of plan.envs) {
      if (k === mine) { openers.set(k, (buf, aad) => Vault.bopen(buf, aad)); continue; }
      if (!password) continue;
      try { const keep = !bakEnv; const o = await Vault.openBackupEnv(env, password, keep); openers.set(k, o.open); if (keep) bakEnv = o.env; } catch (e) {}
    }
    if (!openers.size) { if (bakForm) bakForm.msg = 'Wrong backup password.'; return; }
    bakForm = null;
""", """// raws: key copies from the cloud (the e-mail sign-in), tried in place of the password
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
""")
sub(B, "    bakNote = parts.join(' · ') + '.';\n", "    bakNote = parts.join(' · ') + '.' + (byMail ? ' Opened with your e-mail sign-in: set a new backup password now.' : '');\n")
sub(B, "fn: () => bakDo({ items: dead, envs: plan.envs, bad: 0, dead: true }, password, null, null) }", "fn: () => bakDo({ items: dead, envs: plan.envs, bad: 0, dead: true }, password, null, null, raws) }")
sub(B, "    scheduleBackup(0);\n  } catch (e) { say(errText(e)); setBakState('', ''); toast('The restore stopped: ' + errText(e)); }\n  finally { bakBusy = false; renderBackupBox(); renderOnlyLine(); }\n}",
       "    scheduleBackup(0);\n  } catch (e) { say(errText(e)); setBakState('', ''); toast('The restore stopped: ' + errText(e)); }\n  finally { bakBusy = false; renderBackupBox(); renderOnlyLine(); }\n  if (byMail) bakMailSync();\n}")
sub(B, """async function bakTurnOn(pw, pw2, hint) {
  if (bakBusy) return;
  if (pw.length < 10) { hint.textContent = 'Use at least 10 characters. A few random words work well.'; return; }
  if (pw !== pw2) { hint.textContent = 'The two entries differ.'; return; }
  bakBusy = true; hint.textContent = 'Working…';
  try { bakEnv = await Vault.newBackupKey(pw); bakNote = ''; } catch (e) { hint.textContent = errText(e); return; }
  finally { bakBusy = false; }
  renderBackupBox(); renderOnlyLine();
}
async function bakStop() {
  clearTimeout(bakTimer); bakEnv = null; bfolder = null; bakState = ''; bakMsg = ''; bakNote = ''; bakForm = null; bakFail.clear();
  for (const d of docs) delete d.bak;
  try { await Vault.dropBackupKey(); } catch (e) {}
  await storeBfolder(); persist(); renderBackupBox(); renderSyncLine();
}""", """async function bakTurnOn(pw, pw2, hint, mail) {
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
}""")
sub(B, """function renderBackupBox() {
  const box = $('backupBox'); if (!box) return;
""", """function renderBackupBox() {
  const gate = bgateOpen();
  if (gate && bakComplete() && !bakForm) { closeBgate('The backup is on'); return; }
  const box = gate ? $('bsetupBox') : $('backupBox'); if (!box) return;
  if (gate && $('backupBox')) $('backupBox').innerHTML = '';
  const pwFields = (a, b) => '<input id="' + a + '" type="password" autocomplete="new-password" placeholder="Backup password"><input id="' + b + '" type="password" autocomplete="new-password" placeholder="Repeat">';
  const suggest = (a, b, hint) => { const s = Vault.suggestPassword(); for (const id of [a, b]) { $(id).type = 'text'; $(id).value = s; } $(hint).textContent = 'Save it in your password manager now, before you continue.'; };
""")
sub(B, """      '<input id="bkPw" type="password" autocomplete="current-password" placeholder="Backup password"><button id="bkOpen" class="btn primary">Restore</button><div class="hint" id="bkHint"></div>' +
      '<button id="bkCancel" class="btn quiet">Cancel</button>';
""", """      '<input id="bkPw" type="password" autocomplete="current-password" placeholder="Backup password"><button id="bkOpen" class="btn primary">Restore</button><div class="hint" id="bkHint"></div>' +
      (SYNC ? '<button id="bkByMail" class="btn">Password forgotten: use my e-mail sign-in</button>' : '') + '<button id="bkCancel" class="btn quiet">Cancel</button>';
    if ($('bkByMail')) $('bkByMail').addEventListener('click', () => bakMailOpen($('bkHint')));
""")
sub(B, """      '<input id="bkPw1" type="password" autocomplete="new-password" placeholder="Backup password"><input id="bkPw2" type="password" autocomplete="new-password" placeholder="Repeat">' +
      '<button id="bkSuggest" class="btn">Suggest a strong one</button><button id="bkGo" class="btn primary">Turn on the backup</button><div class="hint" id="bkHint"></div>' + restoreBtns + note;
    $('bkSuggest').addEventListener('click', () => { const s = Vault.suggestPassword(); for (const id of ['bkPw1', 'bkPw2']) { $(id).type = 'text'; $(id).value = s; } $('bkHint').textContent = 'Save it in your password manager now, before you continue.'; });
    $('bkGo').addEventListener('click', () => bakTurnOn($('bkPw1').value, $('bkPw2').value, $('bkHint')));
    wire(); return;
  }
""", """      pwFields('bkPw1', 'bkPw2') +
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
""")
sub(B, "      '<button id=\"bakFolderBtn\" class=\"btn primary\">Choose the backup folder</button><button id=\"bakFileBtn\" class=\"btn\">Save one backup file instead</button>' + restoreBtns + note + off;",
       "      '<button id=\"bakFolderBtn\" class=\"btn primary\">Choose the backup folder</button>' + (gate ? '' : '<button id=\"bakFileBtn\" class=\"btn\">Save one backup file instead</button>') + restoreBtns + note + (gate ? '' : extras + off);")
sub(B, "      '<button id=\"bakFolderBtn\" class=\"btn\">Choose another folder</button><button id=\"bakFileBtn\" class=\"btn\">Save one backup file</button>' + restoreBtns + note + off;",
       "      '<button id=\"bakFolderBtn\" class=\"btn\">Choose another folder</button><button id=\"bakFileBtn\" class=\"btn\">Save one backup file</button>' + restoreBtns + note + extras + off;")
sub(B, "      '<button id=\"bakFileBtn\" class=\"btn primary\">Save a backup file now</button>' + restoreBtns + note + off;",
       "      '<button id=\"bakFileBtn\" class=\"btn primary\">Save a backup file now</button>' + restoreBtns + note + extras + off;")
sub(B, "  $('bakOff').addEventListener('click', () => popup('Turn off the backup?', 'The backup files already written stay where they are and still open with the backup password. New scans are no longer backed up.', [{ label: 'Turn off', cls: 'danger', fn: bakStop }, { label: 'Keep it on', cls: 'quiet' }]));",
       "  if ($('bakMailSw')) $('bakMailSw').addEventListener('change', e => bakMailSet(e.target.checked));\n  if ($('bakPwBtn')) $('bakPwBtn').addEventListener('click', () => { bakPwForm = true; bakNote = ''; renderBackupBox(); });\n  if ($('bakOff')) $('bakOff').addEventListener('click', () => popup('Turn off the backup?', 'The backup files already written stay where they are and still open with the backup password. New scans are no longer backed up, and they then exist only in this browser.', [{ label: 'Turn off', cls: 'danger', fn: bakStop }, { label: 'Keep it on', cls: 'quiet' }]));")

sub(B, "    box.innerHTML = '<p>Keeps an encrypted copy of every document outside this browser' + (BFOLDER ? ', in a folder on this device' : ', as a file you save') + '. If the browser ever loses its storage, the copies bring everything back. ' +\n      '<b>Choose a backup password.</b> It opens the backup on any device and cannot be reset.</p>' +\n", "    box.innerHTML = (gate ? '<p><b>Choose a backup password.</b> It opens the backup on any device. Keep it in your password manager.</p>' +\n        (BFOLDER ? '<p>Then choose a folder on this device. From there on every scan is copied into it by itself.</p>' : '<p>This browser cannot write to a folder by itself, so here the backup is a file you save after scanning. In Chrome it runs by itself after every scan.</p>')\n      : '<p>Keeps an encrypted copy of every document outside this browser' + (BFOLDER ? ', in a folder on this device' : ', as a file you save') + '. If the browser ever loses its storage, the copies bring everything back. ' +\n      '<b>Choose a backup password.</b> It opens the backup on any device. Keep it in your password manager.</p>') +\n")

# ---------- names of saved and shared PDFs ----------
sub(C, "const fileName = d => ((d.name || '').trim().replace(/[\\\\/:*?\"<>|\\u0000-\\u001f]/g, '-') || dateStamp(d.created_at)) + '.pdf';\n",
       "const fileName = d => ((d.name || '').trim().replace(/[\\\\/:*?\"<>|\\u0000-\\u001f]/g, '-') || dateStamp(d.created_at)) + '.pdf';\n// a PDF that is saved to the device or shared: \"sp-\" in front, so a search in the phone's file manager finds every Snapdoc file\nconst outName = d => 'sp-' + fileName(d);\n")
raw = rd(D)
if 'outName(' not in raw:
    n = raw.count('fileName('); wr(D, raw.replace('fileName(', 'outName(')); print('ok', D, 'fileName -> outName', n)
else: print('already', D, 'outName')
sub(C, "const VERSION = 'v22';", "const VERSION = 'v23';")
sub('sw.js', "const CACHE = 'snapdoc-v22';", "const CACHE = 'snapdoc-v23';")

# ---------- boot ----------
sub(K, "  renderAll();\n  if (linkMsg) popup('Sign-in link', linkMsg, [{ label: 'OK', cls: 'primary' }]);\n", "  renderAll();\n  if (!tokens && !driveQp) offerBackup();                              // the backup is set up at the first start (a link that is being handled goes first)\n  if (linkMsg) popup('Sign-in link', linkMsg, [{ label: 'OK', cls: 'primary' }]);\n")
sub(K, "  scheduleDrive(driveQp ? 0 : 4000); scheduleFolder(4000); scheduleBackup(4000);\n", "  scheduleDrive(driveQp ? 0 : 4000); scheduleFolder(4000); scheduleBackup(4000); setTimeout(bakMailSync, 2500);\n")
sub(K, "get bfolder() { return bfolder; } };", "get bfolder() { return bfolder; }, get bakMail() { return bakMail; }, get bakOff() { return bakOff; }, bakMailSync, offerBackup };")

# ---------- page ----------
sub(I, "  #setupHint { color: var(--danger); font-size: 14px; min-height: 18px; max-width: 320px; }\n", """  #setupHint { color: var(--danger); font-size: 14px; min-height: 18px; max-width: 320px; }
  /* the backup set-up at the first start: a full page in the look of the menu, under popups and the lock */
  #bsetup { position: fixed; inset: 0; z-index: 25; background: var(--bg); overflow-y: auto; display: flex; justify-content: center; align-items: flex-start; }
  #bsetup .panel { max-height: none; overflow: visible; border-radius: 0; padding-top: max(env(safe-area-inset-top), 28px); }
  #bsetup .bhead { font-size: 22px; font-weight: 700; margin-bottom: 10px; }
  .panel .tick { display: flex; gap: 10px; align-items: flex-start; font-size: 15px; line-height: 1.4; margin: 6px 0 10px; }
  .panel .tick input { width: 22px; height: 22px; flex: none; margin-top: 1px; }
  .panel .btn:disabled { opacity: .45; }
""")
sub(I, "<div id=\"away\" hidden>\n", """<div id="bsetup" hidden>
  <div class="panel">
    <div class="bhead">Back up your scans</div>
    <p>Your scans live in the storage of this browser, and a browser can lose it. The backup keeps an encrypted copy of every document outside the browser.</p>
    <div id="bsetupBox"></div>
    <label class="tick"><input type="checkbox" id="bsetupNo"><span>I want to use Snapdoc without a backup</span></label>
    <button id="bsetupSkip" class="btn quiet" disabled>Continue without a backup</button>
  </div>
</div>
<div id="away" hidden>
""")
