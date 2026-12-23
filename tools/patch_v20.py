# v20: "only on this device" warning, save-now button, question before leaving for Google.
import io, sys
def rd(p): return io.open(p, encoding='utf-8', newline='').read()
def wr(p, s): io.open(p, 'w', encoding='utf-8', newline='').write(s)
def sub(p, old, new, count=1):
    s = rd(p)
    if s.count(old) != count: sys.exit('ANCHOR %s: %d x in %s' % (old[:50], s.count(old), p))
    wr(p, s.replace(old, new)); print('ok', p, old[:40].replace('\n', ' '))

sub('index.html', '<div id="syncline" class="subline"></div>', '<div id="syncline" class="subline"></div>\n    <div id="onlyline" class="subline err" role="button" tabindex="0" hidden></div>')

sub('app-docs.js', "function renderHome() {\n", "function renderHome() {\n  renderOnlyLine();\n")
sub('app-docs.js', "      try { holdReloadUntil = Date.now() + 600000; await navigator.share({ files, title: files.length === 1 ? files[0].name : files.length + ' PDFs' }); setSelectMode(false); }",
    "      try { holdReloadUntil = Date.now() + 600000; await navigator.share({ files, title: files.length === 1 ? files[0].name : files.length + ' PDFs' }); markOut(pdfs.map(p => p.d)); setSelectMode(false); }")
sub('app-docs.js', "    if (files.length === 1) { toast('Saved 1 PDF'); setSelectMode(false); }", "    if (files.length === 1) { markOut([pdfs[0].d]); toast('Saved 1 PDF'); setSelectMode(false); }")
sub('app-docs.js', "  try { downloadBlob(await getPdf(d), fileName(d)); toast('Saved: ' + fileName(d)); } catch (e) { toast('Could not build the PDF: ' + errText(e)); }",
    "  try { downloadBlob(await getPdf(d), fileName(d)); markOut([d]); toast('Saved: ' + fileName(d)); } catch (e) { toast('Could not build the PDF: ' + errText(e)); }")
sub('app-docs.js', "    try { holdReloadUntil = Date.now() + 600000; await navigator.share({ files: [file], title: d.name.trim() || fileName(d) }); }",
    "    try { holdReloadUntil = Date.now() + 600000; await navigator.share({ files: [file], title: d.name.trim() || fileName(d) }); markOut([d]); }")
sub('app-docs.js', "  downloadBlob(blob, fileName(d)); toast('Saved: ' + fileName(d));       // browsers without a share sheet (desktop)",
    "  downloadBlob(blob, fileName(d)); markOut([d]); toast('Saved: ' + fileName(d));       // browsers without a share sheet (desktop)")
sub('app-docs.js', "$('selSave').addEventListener('click', () => selAction(false));\n", """$('selSave').addEventListener('click', () => selAction(false));
// ---------- "only on this device" ----------
// Documents whose current pages exist nowhere but in this browser's storage: not in the cloud, not as
// a PDF in Google Drive or in a folder, never shared or saved from here. Whatever clears that storage
// (the user, the phone, the browser itself, and always for the whole web address at once) takes them
// along for good. The line under the title says so, and one tap hands them out as PDFs.
const ONLY_GRACE = 10 * 60000;        // with a working way out (cloud, Drive, folder) a fresh scan gets this long before the line appears
const inCloud = d => d.up_rev > 0 && d.up_rev === d.rev && (d.rtag || '') === (d.up_tag || '') && d.pushed_rev === d.rev && (d.pushed_tag || '') === (d.up_tag || '');
const safeElsewhere = d => inCloud(d) || !!(d.drive && d.drive.rev >= d.rev) || !!(d.fcopy && d.fcopy.rev >= d.rev) || d.out >= d.rev;
function onlyHere(grace) {
  const now = Date.now();
  return docs.filter(d => !d.deleted && hasContent(d) && d.pages.some(p => !p.status) && !safeElsewhere(d) && now - d.rev >= (grace || 0));
}
const hasWayOut = () => { try { return !!(SYNC && session) || !!drive || !!folder; } catch (e) { return false; } };
function markOut(list) { for (const d of list) if (d && !d.deleted) d.out = d.rev; persist(); renderOnlyLine(); }      // this version left the device as a PDF
function renderOnlyLine() {
  const el = $('onlyline'); if (!el) return;
  const n = onlyHere(hasWayOut() ? ONLY_GRACE : 0).length;
  el.hidden = !n || selectMode;
  el.textContent = n ? '\\u26a0 ' + n + (n === 1 ? ' document exists' : ' documents exist') + ' only on this device \\u00b7 tap to save a copy' : '';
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
    'Stored in this browser and nowhere else: not in the cloud, not as a PDF in Google Drive or a folder, never shared or saved from here. If the storage of this browser is cleared, by you, by the phone or by the browser itself, ' + (n === 1 ? 'it is' : 'they are') + ' gone for good.',
    [{ label: n === 1 ? 'Save the PDF now' : 'Save ' + n + ' PDFs now', cls: 'primary', fn: saveOnlyHere }, { label: 'Later', cls: 'quiet' }]);
}
$('onlyline').addEventListener('click', onlyTap);
setInterval(renderOnlyLine, 60000);
""")

sub('app-sync.js', "function renderSyncLine() {\n", "function renderSyncLine() {\n  renderOnlyLine();\n")

sub('app-drive.js', "function driveConnect(silent) {\n  if (!DRIVE || passive) return;\n", """function driveConnect(silent, sure) {
  if (!DRIVE || passive) return;
  if (!silent && !sure) {                  // signing in at Google leaves this page: nothing that exists only here goes along unasked
    const n = onlyHere(0).length;
    if (n) {
      popup('Save your scans first?', (n === 1 ? '1 document exists' : n + ' documents exist') + ' only in this browser so far. Signing in at Google leaves this page; with a PDF of ' + (n === 1 ? 'it' : 'them') + ' saved first, nothing can get lost on the way.',
        [{ label: n === 1 ? 'Save the PDF first' : 'Save ' + n + ' PDFs first', cls: 'primary', fn: saveOnlyHere }, { label: 'Continue to Google', fn: () => driveConnect(false, true) }, { label: 'Cancel', cls: 'quiet' }]);
      return;
    }
  }
""")
sub('app-drive.js', "persistChain.then(ok => { if (ok) driveConnect(silent);", "persistChain.then(ok => { if (ok) driveConnect(silent, sure);")

sub('app-boot.js', "get folderState() { return folderState; } };", "get folderState() { return folderState; }, onlyHere, renderOnlyLine };")
sub('app-core.js', "const VERSION = 'v19';", "const VERSION = 'v20';")
sub('sw.js', "const CACHE = 'snapdoc-v19';", "const CACHE = 'snapdoc-v20';")
s = rd('CONCEPT.md'); i = s.index('- v19: the focus gate'); j = s.find('\n', i)
entry = "\n- v20: a red line under the title counts the documents that exist only on this device (not in the cloud, not as a PDF in Drive or a folder, never shared or saved); one tap hands them out as PDFs. With a working way out a fresh scan gets ten minutes before it counts. Before the sign-in at Google, which leaves the page, the app asks to save such documents first. Reason: in December 2026 the browser storage of the whole web address was cleared on the phone and took ten weeks of scans along, while the cloud was paused and nothing said so."
wr('CONCEPT.md', s[:j] + entry + s[j:]); print('ok CONCEPT.md')
