'use strict';
/* Snapdoc: the document list, the document view (all pages one below the other), PDF and sharing,
   and the page editor (the four corners; with LOOKS on also look and rotation). */

// ---------- home ----------
const rowBehind = d => d.updated_at !== d.srv || d.pushed_rev > (d.row_rev || 0);
function cloudGlyph(d) {
  if (!SYNC || !session || !Vault.hasCloudKey(session.uid)) return '';
  if (!hasContent(d)) return '<span class="cloud busy" title="Downloading">☁↓</span>';
  if (d.pushed_rev < d.rev || rowBehind(d)) return '<span class="cloud busy" title="Waiting to upload">☁↑</span>';
  return '<span class="cloud ok" title="In the cloud, encrypted">☁✓</span>';
}
// Search filters the list by name and date. Select (or a long press on a document) turns the
// list into a pick list: a tap on a document selects it instead of opening it, and the bar at
// the bottom shares, saves or deletes the chosen documents at once.
let homeQuery = '', selectMode = false, pressed = false; const selected = new Set();
const homeLabel = d => d.name.trim() || dateStamp(d.created_at);
const matches = d => !homeQuery || (homeLabel(d) + ' ' + fmtDate(d.created_at) + ' ' + dateStamp(d.created_at)).toLowerCase().includes(homeQuery);
function renderHome() {
  renderOnlyLine();
  const list = $('list'), all = alive(), st = list.scrollTop;
  for (const id of selected) { const d = byId(id); if (!d || d.deleted) selected.delete(id); }
  $('searchRow').hidden = !all.length && !homeQuery;
  $('selectBtn').classList.toggle('on', selectMode);
  $('scanDock').hidden = selectMode; $('selDock').hidden = !selectMode;
  const n = selected.size;
  $('selShare').textContent = n ? 'Share ' + n + (n === 1 ? ' PDF' : ' PDFs') : 'Share'; $('selSave').textContent = 'Save';
  $('selShare').disabled = !n; $('selSave').disabled = !n; $('selDelete').disabled = !n;
  const items = all.filter(matches);
  list.innerHTML = '';
  if (!items.length) {
    list.innerHTML = all.length ? '<div class="empty"><b>Nothing found</b>No document matches "' + esc(homeQuery) + '".</div>'
      : '<div class="empty"><b>No scans yet</b>Tap the big button and point the camera at a document. Batch mode puts several pages into one PDF.</div>';
    return;
  }
  for (const d of items) {
    const el = document.createElement('div'); el.className = 'card' + (selectMode && selected.has(d.id) ? ' sel' : '');
    const n = d.pages.length || d.pageCount || 0;
    el.innerHTML = '<div class="th"></div><div class="body"><div class="name">' + esc(homeLabel(d)) + '</div><div class="meta">' + esc(fmtDate(d.created_at)) + ' · ' + n + (n === 1 ? ' page' : ' pages') + (d.size ? ' · ' + fmtSize(d.size) : '') + '</div></div>' + (selectMode ? '<div class="tick"></div>' : cloudGlyph(d));
    thumbGet(d.id).then(t => { if (!t || !el.isConnected) return; const img = new Image(); img.className = 'th'; img.alt = ''; img.src = t; el.replaceChild(img, el.firstChild); });
    el.addEventListener('click', () => {
      if (pressed) { pressed = false; return; }        // the click that follows a long press
      if (!selectMode) { openDoc(d); return; }
      if (!hasContent(d)) { toast(STILL_DOWNLOADING); return; }
      if (selected.has(d.id)) selected.delete(d.id); else selected.add(d.id);
      renderHome();
    });
    // a long press starts the pick list with this document picked
    let t = null, x0 = 0, y0 = 0;
    const cancel = () => { clearTimeout(t); t = null; };
    el.addEventListener('pointerdown', e => { x0 = e.clientX; y0 = e.clientY; cancel(); pressed = false; t = setTimeout(() => { t = null; if (!hasContent(d)) return; pressed = true; setTimeout(() => { pressed = false; }, 600); selectMode = true; selected.add(d.id); if (navigator.vibrate) navigator.vibrate(20); renderHome(); }, 450); });
    el.addEventListener('pointermove', e => { if (t && Math.hypot(e.clientX - x0, e.clientY - y0) > 10) cancel(); });
    el.addEventListener('pointerup', cancel); el.addEventListener('pointercancel', cancel); el.addEventListener('pointerleave', cancel);
    el.addEventListener('contextmenu', e => e.preventDefault());
    list.appendChild(el);
  }
  list.scrollTop = st;
}
$('searchBox').addEventListener('input', e => { homeQuery = e.target.value.trim().toLowerCase(); renderHome(); });
$('searchBox').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });
function setSelectMode(on) { selectMode = on; if (!on) selected.clear(); renderHome(); }
$('selectBtn').addEventListener('click', () => setSelectMode(!selectMode));
$('selCancel').addEventListener('click', () => setSelectMode(false));
// the chosen documents as PDF files, built one after the other
let selBusy = false;
async function selectedPdfs() {
  const out = [];
  for (const id of selected) {
    const d = byId(id); if (!d || d.deleted) continue;
    if (!hasContent(d)) throw new Error('"' + homeLabel(d) + '" is still downloading');
    out.push({ d, blob: await getPdf(d) });
  }
  return out;
}
async function selAction(share) {
  if (selBusy || !selected.size) return;
  selBusy = true; busy(true); $('selShare').disabled = true; $('selSave').disabled = true;
  try {
    const pdfs = await selectedPdfs();
    if (!pdfs.length) return;
    const files = pdfs.map(p => new File([p.blob], fileName(p.d), { type: 'application/pdf' }));
    if (share && navigator.canShare && navigator.canShare({ files })) {
      try { holdReloadUntil = Date.now() + 600000; await navigator.share({ files, title: files.length === 1 ? files[0].name : files.length + ' PDFs' }); markOut(pdfs.map(p => p.d)); setSelectMode(false); }
      catch (e) { const n = e && e.name; if (n !== 'AbortError' && n !== 'InvalidStateError') toast(n === 'NotAllowedError' ? 'Tap Share again to open the share sheet.' : 'Sharing failed: ' + errText(e)); }
      finally { holdReloadUntil = 0; }
      return;
    }
    for (const f of files) { downloadBlob(f, f.name); await new Promise(r => setTimeout(r, 250)); }      // browsers without a share sheet (desktop): one file after the other
    if (files.length === 1) { markOut([pdfs[0].d]); toast('Saved 1 PDF'); setSelectMode(false); }
    else toast(files.length + ' PDFs handed to the browser. It may ask you to allow several downloads; the selection stays until you cancel it.');      // the browser may have blocked all but the first
  } catch (e) { toast('Could not build the PDFs: ' + errText(e)); }
  finally { selBusy = false; busy(false); renderHome(); }
}
$('selShare').addEventListener('click', () => selAction(true));
$('selDelete').addEventListener('click', () => {
  const list = [...selected].map(byId).filter(d => d && !d.deleted); if (!list.length) return;
  const inBackup = !!(bakEnv && bfolder) && list.some(d => d.bak);      // the same question as for one document: the backup copies stay, or they go for good
  // the lists are detached and stored first, then the records go: an interruption leaves only records nothing refers to
  const del = forGood => async () => {
    const gone = list.map(d => { const g = d.pages; d.pages = []; d.deleted = true; if (forGood) d.bakGone = true; return g; }); const stored = save(); setSelectMode(false); renderAll();
    if (await stored) { for (let k = 0; k < list.length; k++) await purgeDocData(list[k], gone[k]); persist(); }
    toast((list.length === 1 ? 'Document deleted' : list.length + ' documents deleted') + (forGood ? ', also from the backup' : ''));
  };
  popup(list.length === 1 ? 'Delete this document?' : 'Delete ' + list.length + ' documents?', 'All their pages and PDFs are removed' + (SYNC && session ? ' here and in the cloud' : '') + '.' +
      (inBackup ? ' The encrypted backup copies can stay: they then move into the subfolder "' + BAK_TRASH + '" of the backup folder. Or they are deleted for good as well.' : ''),
    inBackup ? [{ label: list.length === 1 ? 'Delete, keep the backup copy' : 'Delete, keep the backup copies', cls: 'danger', fn: del(false) }, { label: 'Delete for good, also from the backup', cls: 'danger', fn: del(true) }, { label: 'Keep', cls: 'quiet' }]
      : [{ label: 'Delete', cls: 'danger', fn: del(false) }, { label: 'Keep', cls: 'quiet' }]);
});
$('selSave').addEventListener('click', () => selAction(false));
// ---------- "only on this device" ----------
// Documents whose current pages exist nowhere but in this browser's storage: not in the cloud, not as
// a PDF in Google Drive or in a folder, never shared or saved from here. Whatever clears that storage
// (the user, the phone, the browser itself, and always for the whole web address at once) takes them
// along for good. The line under the title says so, and one tap hands them out as PDFs.
const ONLY_GRACE = 10 * 60000;        // with a working way out (cloud, Drive, folder) a fresh scan gets this long before the line appears
const inCloud = d => d.up_rev > 0 && d.up_rev === d.rev && (d.rtag || '') === (d.up_tag || '') && d.pushed_rev === d.rev && (d.pushed_tag || '') === (d.up_tag || '');
const safeElsewhere = d => inCloud(d) || !!(d.drive && d.drive.rev >= d.rev) || !!(d.fcopy && d.fcopy.rev >= d.rev) || !!(d.bak && d.bak.rev >= d.rev) || d.bdl >= d.rev || d.out >= d.rev;
function onlyHere(grace) {
  const now = Date.now();
  return docs.filter(d => !d.deleted && hasContent(d) && d.pages.some(p => !p.status) && !safeElsewhere(d) && now - d.rev >= (grace || 0));
}
const hasWayOut = () => { try { return !!(SYNC && session) || !!drive || !!folder || !!(bakEnv && bfolder); } catch (e) { return false; } };
function markOut(list) { for (const d of list) if (d && !d.deleted) d.out = d.rev; persist(); renderOnlyLine(); }      // this version left the device as a PDF
function renderOnlyLine() {
  const el = $('onlyline'); if (!el) return;
  const n = onlyHere(hasWayOut() ? ONLY_GRACE : 0).length;
  el.hidden = !n || selectMode;
  el.textContent = n ? '\u26a0 ' + n + (n === 1 ? ' document exists' : ' documents exist') + ' only on this device \u00b7 tap to save a copy' : '';
}
function saveOnlyHere() {
  if (stack[stack.length - 1] === 'sheet') { navQueue.push(saveOnlyHere); back(); return; }      // asked from the menu: the menu closes first
  const list = onlyHere(0); if (!list.length) return;
  selected.clear(); for (const d of list) selected.add(d.id);
  selectMode = true; renderHome(); selAction(true);
}
function onlyTap() {
  const n = onlyHere(0).length; if (!n) { renderOnlyLine(); return; }
  popup(n === 1 ? '1 document exists only here' : n + ' documents exist only here',
    'Stored in this browser and nowhere else: not in the cloud, not in a backup, not as a PDF in Google Drive or a folder, never shared or saved from here. If the storage of this browser is cleared, by you, by the phone or by the browser itself, ' + (n === 1 ? 'it is' : 'they are') + ' gone for good.',
    (!bakEnv ? [{ label: 'Set up the encrypted backup', cls: 'primary', fn: openSheet }] : !bfolder ? [{ label: 'Save an encrypted backup file', cls: 'primary', fn: bakDownload }] : [])
      .concat([{ label: n === 1 ? 'Save the PDF now' : 'Save ' + n + ' PDFs now', cls: bakEnv && bfolder ? 'primary' : '', fn: saveOnlyHere }, { label: 'Later', cls: 'quiet' }]));
}
$('onlyline').addEventListener('click', onlyTap);
setInterval(renderOnlyLine, 60000);
$('scanBtn').addEventListener('click', () => openCamera(null));
$('menuBtn').addEventListener('click', () => openSheet());

// ---------- document view ----------
let selPage = null; const pageUrls = new Map(), pendingDel = new Set();
// A page that is still being worked on already has a picture: the quick preview made from the
// live view at the moment of the shot. page id -> { url, w, h }; it lives in memory only.
const quickPrev = new Map();
function dropQuick(id) { const q = quickPrev.get(id); if (q) { quickPrev.delete(id); URL.revokeObjectURL(q.url); } }
// Who waits for a page that is still being worked on (a tap on "Adjust crop" that came early).
const pageWaiters = new Map(); let fixWait = null;
const pageDone = id => new Promise(r => { const a = pageWaiters.get(id) || []; a.push(r); pageWaiters.set(id, a); });
function pageSettled(id) { const a = pageWaiters.get(id); if (a) { pageWaiters.delete(id); for (const r of a) r(); } }
const STILL_DOWNLOADING = 'This document is still downloading. Try again in a moment.';
function openDoc(d, opts) {
  opts = opts || {}; curDoc = d; selPage = null;
  if (opts.replace) replaceTop('doc'); else push('doc');
  $('pages').scrollTop = 0; renderDoc();
  if (opts.fresh) setTimeout(focusName, 120);
  if (!hasContent(d)) syncNow();
}
function focusName() {            // cursor right behind "YYYY-MM-DD " so the name can be typed straight away
  if (locked) { whenUnlocked().then(() => { if (current() === 'doc') focusName(); }); return; }
  if (current() !== 'doc') return;
  const inp = $('docName'); inp.focus();
  try { inp.setSelectionRange(inp.value.length, inp.value.length); } catch (e) {}
}
function dropPageUrls() { for (const u of pageUrls.values()) URL.revokeObjectURL(u); pageUrls.clear(); }
function leaveDoc() { commitName(); dropPageUrls(); curDoc = null; selPage = null; }
function commitName() {
  if (!curDoc) return false;
  const v = $('docName').value;
  if (v === curDoc.name) return false;
  curDoc.name = v; save(); renderHome(); return true;
}
$('docName').addEventListener('change', commitName);
$('docName').addEventListener('focus', () => { $('docOk').hidden = false; $('docMore').hidden = true; });
$('docName').addEventListener('blur', () => { commitName(); setTimeout(() => { if (document.activeElement !== $('docName')) { $('docOk').hidden = true; $('docMore').hidden = false; } }, 120); });
$('docName').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); nameOk(); } });
// OK next to the name: saves it, closes the keyboard and says so. Fires on pointerdown so the tap
// is not lost when the keyboard collapses.
function nameOk() { commitName(); $('docName').blur(); toast('Saved'); }
$('docOk').addEventListener('pointerdown', e => { e.preventDefault(); nameOk(); });
$('docBack').addEventListener('click', back);
function docMetaLine(d) {
  const n = d.pages.length || d.pageCount || 0;
  let s = fmtDate(d.created_at) + ' · ' + n + (n === 1 ? ' page' : ' pages') + (d.size ? ' · ' + fmtSize(d.size) : '');
  if (SYNC && session && Vault.hasCloudKey(session.uid)) s += !hasContent(d) ? ' · downloading' : d.pushed_rev < d.rev ? ' · not uploaded yet' : ' · in the cloud';
  return s;
}
function renderDoc() {
  const d = curDoc; if (!d) return;
  const inp = $('docName'); if (document.activeElement !== inp) inp.value = d.name;
  $('docMeta').textContent = docMetaLine(d);
  $('shareBtn').disabled = pdfBuilding || !d.pages.some(p => !p.status);
  $('addBtn').disabled = !hasContent(d);
  const list = $('pages'), st = list.scrollTop; list.innerHTML = '';
  if (!d.pages.length) {
    list.innerHTML = '<div class="empty">' + (!hasContent(d) ? '<div class="spin" style="margin:0 auto 12px"></div>Downloading this document from the cloud…' : '<b>No pages</b>Add pages with the camera.') + '</div>';
    return;
  }
  d.pages.forEach((p, i) => {
    const el = document.createElement('div'); el.className = 'page' + (selPage === p.id ? ' sel' : '');
    const qk = quickPrev.get(p.id), box = p.status ? qk : p;      // while a page is being worked on, its quick preview stands in
    const ratio = box && box.w && box.h ? ' style="aspect-ratio:' + (+box.w) + '/' + (+box.h) + '"' : '';
    el.innerHTML = (p.status && !qk ? '<div class="pimg wait"><div class="spin"></div>Processing…</div>' : '<div class="pimg"' + ratio + '><img alt="Page ' + (i + 1) + '" decoding="async"><button class="pfix" aria-label="Adjust the crop of page ' + (i + 1) + '">' + (fixWait === p.id ? 'Opening…' : 'Adjust crop') + '</button>' + (p.status ? '<div class="pbadge"><div class="spin sm"></div>Finishing</div>' : '') + '</div>') +
      '<div class="pcap">Page ' + (i + 1) + ' of ' + d.pages.length + '</div>' +
      '<div class="ptools"><button data-a="up"' + (i === 0 ? ' disabled' : '') + '>↑</button><button data-a="down"' + (i === d.pages.length - 1 ? ' disabled' : '') + '>↓</button><button data-a="rot">Rotate</button><button data-a="edit">Crop</button><button data-a="del" class="del">Delete</button></div>';
    const img = el.querySelector('img');
    if (img) { if (qk) img.src = qk.url; if (!p.status) loadPrev(p.id, img); }      // the finished picture takes the place of the quick one without a blank moment
    el.querySelector('.pimg').addEventListener('click', () => { if (p.status) return; selPage = selPage === p.id ? null : p.id; renderDoc(); });
    const fix = el.querySelector('.pfix'); if (fix) fix.addEventListener('click', e => { e.stopPropagation(); fixCrop(d, p); });
    el.querySelectorAll('.ptools button').forEach(b => b.addEventListener('click', () => pageAction(b.dataset.a, p)));
    list.appendChild(el);
  });
  list.scrollTop = st;
}
async function loadPrev(id, img) {
  let u = pageUrls.get(id);
  if (!u) {
    let rec = null; try { rec = await pageGet(id, ['prev']); } catch (e) {}
    if (!rec || !rec.prev) return;
    u = pageUrls.get(id); if (!u) { u = URL.createObjectURL(rec.prev); pageUrls.set(id, u); }
  }
  img.src = u;
}
function dropPrev(id) { const u = pageUrls.get(id); if (u) { URL.revokeObjectURL(u); pageUrls.delete(id); } }
// "Adjust crop", straight from the page. On a page that is still being worked on the tap is not
// lost: the corners open as soon as the page is there.
async function fixCrop(d, p) {
  if (!d || fixWait || ed || edOpening) return;
  if (!hasContent(d)) { toast(STILL_DOWNLOADING); return; }
  if (p.status) {
    fixWait = p.id; busy(true); if (current() === 'doc' && curDoc === d) renderDoc();
    try { await pageDone(p.id); } finally { fixWait = null; busy(false); }
    if (current() === 'doc' && curDoc === d) renderDoc();
    if (!d.pages.includes(p) || p.status || d.deleted || locked || passive) return;
    if (current() !== 'doc' || curDoc !== d) return;                 // left meanwhile
  }
  openEdit(p, d);
}
function confirmDeleteDoc(d, title) {
  settleToast();                                                   // a page still waiting for Undo is settled before the question is asked
  const n = d.pages.length, rev = d.rev;
  // With a backup folder the question has two answers: the backup copy stays (it moves into the
  // subfolder for deleted documents) or it goes for good. The app never decides the second by itself.
  const inBackup = !!(bakEnv && bfolder && d.bak);
  // the change is recorded before the first wait, so a sync running at the same moment cannot swallow it;
  // the page list is detached and stored first, then the records go: an interruption leaves only records nothing refers to
  const del = forGood => async () => {
    if (d.deleted || d.pages.length !== n || d.rev !== rev) { toast('The document changed meanwhile. Nothing was deleted.'); return; }
    const gone = d.pages; d.pages = []; d.deleted = true; if (forGood) d.bakGone = true; const stored = save();
    closeDocView(d);                                            // the camera on top of it goes too
    renderAll(); toast(forGood ? 'Document deleted, also from the backup' : 'Document deleted');
    if (await stored) { await purgeDocData(d, gone); persist(); }      // the records go only once the list without them is on disk; otherwise the sweep finds them later
  };
  popup(title || 'Delete this document?', 'All ' + n + (n === 1 ? ' page' : ' pages') + ' and the PDF are removed' + (SYNC && session ? ' here and in the cloud' : '') + '.' +
      (inBackup ? ' The encrypted backup copy can stay: it then moves into the subfolder "' + BAK_TRASH + '" of the backup folder. Or it is deleted for good as well.' : d.bdl ? ' A backup file you saved earlier still holds it.' : ''),
    inBackup ? [{ label: 'Delete, keep the backup copy', cls: 'danger', fn: del(false) }, { label: 'Delete for good, also from the backup', cls: 'danger', fn: del(true) }, { label: 'Keep', cls: 'quiet' }]
      : [{ label: 'Delete', cls: 'danger', fn: del(false) }, { label: 'Keep', cls: 'quiet' }]);
}
// The new picture of a page is stored under a new id, the list is switched to it and stored, and
// only then is the old record removed: a save that is lost leaves the old page whole. false: the
// document changed meanwhile (a newer version arrived, the page or the document is gone); nothing is stamped.
async function replacePage(d, p, r, orig, meta) {
  if (d.deleted || !d.pages.includes(p) || !hasContent(d)) return false;
  const nid = uid();
  await pagePut(nid, d.id, { jpeg: r.jpeg, prev: r.prev, orig, meta });
  const i = d.pages.indexOf(p);
  if (d.deleted || i < 0 || !hasContent(d)) { idb.del('pages', nid).catch(() => {}); return false; }
  const np = Object.assign({}, p, { id: nid, w: r.w, h: r.h, size: r.jpeg.size }); if (orig) np.o = 1; else delete np.o;
  d.pages[i] = np; p.next = np; if (selPage === p.id) selPage = nid;
  if (!touchContent(d)) { d.pages[i] = p; delete p.next; idb.del('pages', nid).catch(() => {}); return false; }
  const stored = await save();
  dropPrev(p.id); dropQuick(p.id);
  if (stored) idb.del('pages', p.id).catch(() => {});             // otherwise the old record stays until the sweep finds it unreferenced
  else if (passive) toast('Not saved: Snapdoc is active in another window.');
  return true;
}
let rotChain = Promise.resolve();
async function pageAction(a, p) {
  const d = curDoc; if (!d) return; const i = d.pages.indexOf(p); if (i < 0) return;
  if (!hasContent(d)) { toast(STILL_DOWNLOADING); return; }       // never stamp older pages as the newest version
  if (a === 'up' && i > 0) { d.pages.splice(i, 1); d.pages.splice(i - 1, 0, p); touchContent(d); save(); renderDoc(); }
  else if (a === 'down' && i < d.pages.length - 1) { d.pages.splice(i, 1); d.pages.splice(i + 1, 0, p); touchContent(d); save(); renderDoc(); }
  else if (a === 'rot') {
    busy(true);
    rotChain = rotChain.then(async () => {        // one after the other: two quick taps turn the page twice
      while (p.next) p = p.next;                    // the turn before stored the page under a new id
      if (curDoc !== d || d.pages.indexOf(p) < 0 || !hasContent(d)) return;
      try {
        const rec = await pageGet(p.id, ['orig']); if (!rec) throw new Error('page data is missing');
        let r, meta;
        if (rec.orig) {             // re-render from the original photo: no quality loss however often it is turned
          const rot = ((rec.rot || 0) + 90) % 360;
          const look = lookOf(rec.filter);
          r = await task({ cmd: 'process', blob: rec.orig, quad: rec.quad, filter: look, rot, keepOrig: false, maxOrig: 2800, maxOut: 2400 });
          meta = { quad: rec.quad, w: r.w, h: r.h, origW: rec.origW, origH: rec.origH, rot, filter: look, thumb: r.thumb };
        } else {
          const j = await pageGet(p.id, ['jpeg']);
          r = await task({ cmd: 'rotate', blob: j.jpeg, deg: 90 }); meta = { w: r.w, h: r.h, thumb: r.thumb };
        }
        if (!(await replacePage(d, p, r, rec.orig || null, meta))) { if (curDoc === d) toast('The document changed meanwhile. The page was not turned.'); return; }
        if (curDoc === d) renderDoc();
      } catch (e) { toast('Rotate failed: ' + errText(e)); }
    }).then(() => busy(false));
    await rotChain;
  }
  else if (a === 'edit') openEdit(p);
  else if (a === 'del') {
    if (d.pages.length <= 1) { confirmDeleteDoc(d, 'This is the only page. Delete the document?'); return; }
    d.pages.splice(i, 1); selPage = null; pendingDel.add(p.id); touchContent(d); const stored = save(); renderDoc(); renderHome();
    const tag = d.rtag;                                             // the version the page was removed from
    let settled = false;
    const drop = () => { pendingDel.delete(p.id); dropPrev(p.id); stored.then(ok => { if (ok) idb.del('pages', p.id).catch(() => {}); }); };      // the record goes only once the list without it is on disk; otherwise the sweep finds it
    toast('Page removed', { label: 'Undo',
      fn: () => {                                                   // the page goes back into whatever the document has become, and says so when that is not its old place
        if (settled) return; settled = true;
        if (d.deleted || !docs.includes(d)) { drop(); toast('The page could not be restored: the document was deleted.'); return; }
        pendingDel.delete(p.id);
        if (!hasContent(d)) { p.local = 1; d.pages.push(p); save({ sync: false }); renderAll(); toast('The document was changed on another device. The page is added to the newer version once it is here.'); return; }
        if (d.rtag !== tag) { d.pages.push(p); touchContent(d); save(); renderAll(); toast('The document was changed meanwhile. The page is back as the last page.'); return; }
        d.pages.splice(Math.min(i, d.pages.length), 0, p); touchContent(d); save(); renderAll();
      },
      expire: () => { if (settled) return; settled = true; drop(); } });
  }
}
$('addBtn').addEventListener('click', () => {
  const d = curDoc; if (!d || d.deleted) return;
  if (!hasContent(d)) { toast(STILL_DOWNLOADING); return; }
  openCamera(d);
});
$('docMore').addEventListener('click', () => {
  const d = curDoc; if (!d) return;
  popup(d.name.trim() || 'Document', '', [
    { label: 'Save PDF to this device', fn: () => savePdfLocal(d) },
    { label: 'Rename', fn: focusName },
    { label: 'Delete document', cls: 'danger', fn: () => confirmDeleteDoc(d) },
    { label: 'Cancel', cls: 'quiet' }
  ]);
});

// ---------- PDF ----------
// The PDF of the document as it is now. Built from a snapshot of the page list, name and page
// size: a page removed or moved while the pages are read cannot make the file skip another one.
// If the document changed during the build, the result is not cached and the PDF is built again.
// Two callers for the same version share one build.
const pdfSig = d => d.rev_have + '|' + settings.pageSize + '|' + (d.name || '').trim();
const pdfJobs = new Map();
async function getPdf(d) {
  await waitForPages();
  const sig = pdfSig(d), key = d.id + '|' + sig;
  if (pdfJobs.has(key)) { const out = await pdfJobs.get(key); return out || getPdf(d); }      // a joiner retries like the builder when the build was stale
  const job = (async () => {
    const c = await pdfGet(d.id, sig).catch(() => null);
    if (c) return c.blob;
    const list = d.pages.filter(p => !p.status), title = (d.name || '').trim() || dateStamp(d.created_at), pageSize = settings.pageSize;
    const changed = () => { const now = d.pages.filter(p => !p.status); return pdfSig(d) !== sig || now.length !== list.length || now.some((p, i) => p !== list[i]); };
    const pages = [];
    for (const p of list) {
      const rec = await pageGet(p.id, ['jpeg']);
      if (!rec || !rec.jpeg) { if (changed() || !d.pages.includes(p)) return null; throw new Error('a page of this document is missing on this device'); }   // never build (or upload) a PDF with pages left out; a page replaced meanwhile means: build again
      pages.push({ blob: rec.jpeg, w: rec.w, h: rec.h });
    }
    if (!pages.length) throw new Error('no pages');
    const r = await task({ cmd: 'pdf', pages, title, pageSize });
    if (changed()) return null;                                   // changed meanwhile: not this version's PDF
    if (d.rev_have >= 0) { try { await pdfPut(d.id, sig, r.pdf); } catch (e) {} }      // the cache is a convenience; the PDF is returned either way (not cached while a newer version is on its way)
    return r.pdf;
  })();
  pdfJobs.set(key, job);
  let out; try { out = await job; } finally { pdfJobs.delete(key); }
  return out || getPdf(d);
}
const pdfTimers = new Map(); let pdfChain = Promise.resolve();
function schedulePdf(d) {            // built ahead so Share opens at once and the upload has its file; one document at a time
  clearTimeout(pdfTimers.get(d.id));
  pdfTimers.set(d.id, setTimeout(() => {
    pdfTimers.delete(d.id);
    pdfChain = pdfChain.then(async () => {
      const cur = byId(d.id); if (!cur || cur.deleted || !cur.pages.length || cur.rev_have !== cur.rev || !Vault.isOpen() || passive) return;
      try { if (!(await pdfHas(cur.id, pdfSig(cur)))) await getPdf(cur); scheduleSync(); } catch (e) {}      // a build that is up already is not decrypted for nothing
    });
  }, 1500));
}
function downloadBlob(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
}
async function savePdfLocal(d) {
  if (!hasContent(d)) { toast(STILL_DOWNLOADING); return; }
  try { downloadBlob(await getPdf(d), fileName(d)); markOut([d]); toast('Saved: ' + fileName(d)); } catch (e) { toast('Could not build the PDF: ' + errText(e)); }
}
let pdfBuilding = false;
async function sharePdf(d) {
  if (pdfBuilding) return;
  if (!hasContent(d)) { toast(STILL_DOWNLOADING); return; }
  if (!d.pages.some(p => !p.status)) { toast('No pages yet.'); return; }
  let blob; pdfBuilding = true; busy(true); $('shareBtn').disabled = true;
  try { blob = await getPdf(d); } catch (e) { toast('Could not build the PDF: ' + errText(e)); return; }
  finally { pdfBuilding = false; busy(false); if (curDoc) renderDoc(); }
  const file = new File([blob], fileName(d), { type: 'application/pdf' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { holdReloadUntil = Date.now() + 600000; await navigator.share({ files: [file], title: d.name.trim() || fileName(d) }); markOut([d]); }
    catch (e) {
      const n = e && e.name;
      if (n === 'NotAllowedError') {               // building took longer than the tap stays valid: one more tap shares at once
        popup('Your PDF is ready', fileName(d), [{ label: 'Share', cls: 'primary', fn: () => sharePdf(d) }, { label: 'Save to this device', fn: () => savePdfLocal(d) }, { label: 'Cancel', cls: 'quiet' }]);
      } else if (n !== 'AbortError' && n !== 'InvalidStateError') toast('Sharing failed: ' + errText(e));   // never falls through to an unasked download
    } finally { holdReloadUntil = 0; }
    return;
  }
  downloadBlob(blob, fileName(d)); markOut([d]); toast('Saved: ' + fileName(d));       // browsers without a share sheet (desktop)
}
$('shareBtn').addEventListener('click', () => { if (curDoc) { commitName(); sharePdf(curDoc); } });

// ---------- page editor: the four corners (with LOOKS on: then look and rotation) ----------
// It opens over the document view or over the camera (d: the document the page belongs to).
let ed = null, edOpening = false, dragIdx = -1;
async function openEdit(p, d) {
  if (ed || edOpening) return;
  d = d || curDoc; if (!d) return;
  const from = current(); edOpening = true; busy(true);
  try {
    await rotChain; while (p.next) p = p.next;                     // a turn that was queued or just stored the page under a new id
    let rec = await pageGet(p.id, ['orig']); if (!rec) throw new Error('page data is missing');
    const hasOrig = !!rec.orig;
    if (!hasOrig) rec = await pageGet(p.id, ['jpeg']);
    const blob = hasOrig ? rec.orig : rec.jpeg;
    const bmp = await createImageBitmap(blob);
    const srcCanvas = IMG.drawCapped(bmp, 2800); if (bmp.close) bmp.close();
    const here = current() === from && ((from === 'doc' && curDoc === d) || (from === 'cam' && camDoc === d));
    if (!here || !d.pages.includes(p) || d.deleted || p.status || locked || passive) return;     // left meanwhile
    const full = IMG.fullQuad(srcCanvas.width, srcCanvas.height);
    ed = { doc: d, page: p, hasOrig, blob, srcCanvas, step: 'crop', warped: null, scale: 1, origW: rec.origW, origH: rec.origH,
      quad: (hasOrig && Array.isArray(rec.quad) ? rec.quad : full).map(c => c.slice()),
      filter: hasOrig ? lookOf(rec.filter) : 'photo', rot: hasOrig ? (rec.rot || 0) : 0 };
    ed.start = JSON.stringify([ed.quad, ed.filter, ed.rot]);
    push('edit'); renderEdit();
  } catch (e) { toast('Could not open the page: ' + errText(e)); } finally { edOpening = false; busy(false); }
}
function editCleanup() { const d = ed && ed.doc; ed = null; dragIdx = -1; camAfterEdit(); if (d && !d.deleted && !hasContent(d)) syncNow(); }      // a download stood back while the corners were open
function renderEdit() {
  if (!ed) return;
  const crop = ed.step === 'crop';
  $('editTitle').textContent = crop ? 'Adjust corners' : 'Look';
  $('editAuto').hidden = !crop; $('cropCanvas').hidden = !crop; $('filterCanvas').hidden = crop;
  $('editBack').hidden = crop; $('editRotL').hidden = crop; $('editRotR').hidden = crop;
  $('editNext').textContent = crop && LOOKS ? 'Next' : 'Done';
  const chips = $('editChips'); chips.innerHTML = '';
  const chip = (label, on, fn) => { const b = document.createElement('button'); b.textContent = label; if (on) b.className = 'on'; b.addEventListener('click', () => { if (ed) fn(); }); chips.appendChild(b); };
  if (crop) {
    chip('Find edges', false, () => { autoCorners(); drawCrop(); });
    chip('Whole photo', false, () => { ed.quad = IMG.fullQuad(ed.srcCanvas.width, ed.srcCanvas.height); drawCrop(); });
    requestAnimationFrame(drawCrop);
  } else {
    for (const [k, l] of [['color', 'Color'], ['gray', 'Gray'], ['bw', 'Black & white'], ['photo', 'Photo']]) chip(l, ed.filter === k, () => { ed.filter = k; renderEdit(); });
    requestAnimationFrame(drawFilter);
  }
}
function autoCorners() { const det = IMG.detectQuad(ed.srcCanvas); ed.quad = det ? IMG.insetQuad(det.quad, 0.012) : IMG.fullQuad(ed.srcCanvas.width, ed.srcCanvas.height); }
function fitCanvas(cv, iw, ih) {
  const stage = cv.parentElement.getBoundingClientRect();
  const s = Math.min((stage.width - 28) / iw, (stage.height - 28) / ih);
  cv.width = Math.max(1, Math.round(iw * s)); cv.height = Math.max(1, Math.round(ih * s));
  cv.style.width = cv.width + 'px'; cv.style.height = cv.height + 'px';
  return s;
}
function drawCrop() {
  if (!ed || ed.step !== 'crop') return;
  const cv = $('cropCanvas'), src = ed.srcCanvas, s = ed.scale = fitCanvas(cv, src.width, src.height);
  const cx = cv.getContext('2d'); cx.clearRect(0, 0, cv.width, cv.height); cx.drawImage(src, 0, 0, cv.width, cv.height);
  const qd = ed.quad;
  cx.save(); cx.fillStyle = 'rgba(0,0,0,.45)'; cx.beginPath(); cx.rect(0, 0, cv.width, cv.height);
  cx.moveTo(qd[0][0] * s, qd[0][1] * s); for (let i = 3; i >= 1; i--) cx.lineTo(qd[i][0] * s, qd[i][1] * s); cx.closePath(); cx.fill('evenodd'); cx.restore();
  cx.beginPath(); qd.forEach((p, i) => cx[i ? 'lineTo' : 'moveTo'](p[0] * s, p[1] * s)); cx.closePath(); cx.lineWidth = 2; cx.strokeStyle = '#2dd4bf'; cx.stroke();
  qd.forEach((p, i) => { cx.beginPath(); cx.arc(p[0] * s, p[1] * s, i === dragIdx ? 16 : 12, 0, Math.PI * 2); cx.fillStyle = i === dragIdx ? '#2dd4bf' : 'rgba(255,255,255,.92)'; cx.fill(); cx.lineWidth = 2; cx.strokeStyle = '#0f766e'; cx.stroke(); });
  if (dragIdx >= 0) {             // magnifier, away from the finger
    const p = qd[dragIdx], R = 58, Z = 2.5, lx = p[0] * s < cv.width / 2 ? cv.width - R - 8 : R + 8, ly = p[1] * s < cv.height / 2 ? cv.height - R - 8 : R + 8, half = R / Z / s;
    cx.save(); cx.beginPath(); cx.arc(lx, ly, R, 0, Math.PI * 2); cx.clip(); cx.fillStyle = '#000'; cx.fillRect(lx - R, ly - R, 2 * R, 2 * R);
    cx.drawImage(src, p[0] - half, p[1] - half, 2 * half, 2 * half, lx - R, ly - R, 2 * R, 2 * R);
    cx.strokeStyle = '#2dd4bf'; cx.lineWidth = 1.5; cx.beginPath(); cx.moveTo(lx - R, ly); cx.lineTo(lx + R, ly); cx.moveTo(lx, ly - R); cx.lineTo(lx, ly + R); cx.stroke();
    cx.restore(); cx.beginPath(); cx.arc(lx, ly, R, 0, Math.PI * 2); cx.lineWidth = 3; cx.strokeStyle = '#fff'; cx.stroke();
  }
}
function cropPoint(e) { const r = $('cropCanvas').getBoundingClientRect(); return [(e.clientX - r.left) / ed.scale, (e.clientY - r.top) / ed.scale]; }
$('cropCanvas').addEventListener('pointerdown', e => {
  if (!ed || ed.step !== 'crop') return;
  const [x, y] = cropPoint(e); let best = -1, bd = 48 / ed.scale;
  ed.quad.forEach((c, i) => { const dist = Math.hypot(c[0] - x, c[1] - y); if (dist < bd) { bd = dist; best = i; } });
  if (best < 0) return;
  dragIdx = best; e.preventDefault(); try { $('cropCanvas').setPointerCapture(e.pointerId); } catch (err) {} drawCrop();
});
$('cropCanvas').addEventListener('pointermove', e => {
  if (dragIdx < 0 || !ed) return; e.preventDefault();
  const [x, y] = cropPoint(e), W = ed.srcCanvas.width, H = ed.srcCanvas.height;
  ed.quad[dragIdx] = [Math.min(W, Math.max(0, x)), Math.min(H, Math.max(0, y))]; drawCrop();
});
const endDrag = () => { if (dragIdx >= 0) { dragIdx = -1; drawCrop(); } };
$('cropCanvas').addEventListener('pointerup', endDrag);
$('cropCanvas').addEventListener('pointercancel', endDrag);
window.addEventListener('resize', () => { if (ed) { if (ed.step === 'crop') drawCrop(); else drawFilter(); } });
function drawFilter() {
  if (!ed || ed.step !== 'filter') return;
  if (!ed.warped) ed.warped = IMG.warp(ed.srcCanvas, ed.quad, { maxSide: 800 });
  let c = IMG.makeCanvas(ed.warped.width, ed.warped.height); c.getContext('2d', { willReadFrequently: true }).drawImage(ed.warped, 0, 0);
  c = IMG.rotate(IMG.enhance(c, ed.filter, { work: 224 }), ed.rot);      // the quick form of the look: this runs on every tap
  const cv = $('filterCanvas'); fitCanvas(cv, c.width, c.height);
  cv.getContext('2d').drawImage(c, 0, 0, cv.width, cv.height);
}
$('editCancel').addEventListener('click', back);
$('editAuto').addEventListener('click', () => { if (ed) { autoCorners(); drawCrop(); } });
$('editBack').addEventListener('click', () => { if (ed) { ed.step = 'crop'; ed.warped = null; renderEdit(); } });
$('editRotL').addEventListener('click', () => { if (ed) { ed.rot = (ed.rot + 270) % 360; drawFilter(); } });
$('editRotR').addEventListener('click', () => { if (ed) { ed.rot = (ed.rot + 90) % 360; drawFilter(); } });
let edApplying = false;
$('editNext').addEventListener('click', async () => {
  if (!ed || edApplying) return;
  if (ed.step === 'crop' && LOOKS) { ed.step = 'filter'; ed.warped = null; renderEdit(); return; }
  const e0 = ed, d = e0.doc;
  if (!d || JSON.stringify([e0.quad, e0.filter, e0.rot]) === e0.start) { back(); return; }
  if (!IMG.quadUsable(e0.quad)) { toast('The corners must not cross. Move them so the frame is a simple shape.'); return; }
  if (!hasContent(d)) { toast('This document was changed on another device. The crop was not applied; the new version is loading.'); back(); syncNow(); return; }      // the download waits for the corners to close
  edApplying = true; busy(true); $('editNext').disabled = true;
  try {
    const r = await task({ cmd: 'process', blob: e0.blob, quad: e0.quad, filter: e0.filter, rot: e0.rot, keepOrig: false, maxOrig: 2800, maxOut: 2400 });
    const meta = { w: r.w, h: r.h, thumb: r.thumb };
    if (e0.hasOrig) Object.assign(meta, { quad: e0.quad, filter: e0.filter, rot: e0.rot, origW: e0.origW, origH: e0.origH });
    let pg = e0.page; while (pg.next) pg = pg.next;              // the page as it is listed now
    const wasLast = camDoc === d && d.pages[d.pages.length - 1] === pg;
    if (!(await replacePage(d, pg, r, e0.hasOrig ? e0.blob : null, meta))) throw new Error('the document changed meanwhile');
    if (wasLast) $('doneThumb').src = r.thumb;      // the camera's Done button shows this page
    if (ed === e0) back(); else if (curDoc === d && current() === 'doc') renderDoc();      // left the editor meanwhile: stay where the user is
  } catch (e) { toast('Could not apply: ' + errText(e)); } finally { edApplying = false; busy(false); $('editNext').disabled = false; }
});
