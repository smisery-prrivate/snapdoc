# v22: deleting a document asks whether its backup copy stays (moved to sp-deleted) or goes for good.
import io, sys
def rd(p): return io.open(p, encoding='utf-8', newline='').read()
def wr(p, s): io.open(p, 'w', encoding='utf-8', newline='').write(s)
def sub(p, old, new, n=1):
    raw = rd(p); crlf = '\r\n' in raw; s = raw.replace('\r\n', '\n')
    if (new and new in s) or (not new and old not in s): print('already', p, old[:44].replace('\n', ' ')); return
    if s.count(old) != n: sys.exit('ANCHOR %r: %d x in %s' % (old[:60], s.count(old), p))
    s = s.replace(old, new); wr(p, s.replace('\n', '\r\n') if crlf else s); print('ok', p, old[:44].replace('\n', ' '))

D = 'app-docs.js'
sub(D, """  popup(title || 'Delete this document?', 'All ' + n + (n === 1 ? ' page' : ' pages') + ' and the PDF are removed' + (SYNC && session ? ' here and in the cloud' : '') + '.', [
    // the change is recorded before the first wait, so a sync running at the same moment cannot swallow it;
    // the page list is detached and stored first, then the records go: an interruption leaves only records nothing refers to
    { label: 'Delete', cls: 'danger', fn: async () => {
      if (d.deleted || d.pages.length !== n || d.rev !== rev) { toast('The document changed meanwhile. Nothing was deleted.'); return; }
      const gone = d.pages; d.pages = []; d.deleted = true; const stored = save();
      closeDocView(d);                                            // the camera on top of it goes too
      renderAll(); toast('Document deleted');
      if (await stored) { await purgeDocData(d, gone); persist(); }      // the records go only once the list without them is on disk; otherwise the sweep finds them later
    } },
    { label: 'Keep', cls: 'quiet' }]);
""", """  // With a backup folder the question has two answers: the backup copy stays (it moves into the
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
""")

sub(D, """  popup(list.length === 1 ? 'Delete this document?' : 'Delete ' + list.length + ' documents?', 'All their pages and PDFs are removed' + (SYNC && session ? ' here and in the cloud' : '') + '.', [
    // the lists are detached and stored first, then the records go: an interruption leaves only records nothing refers to
    { label: 'Delete', cls: 'danger', fn: async () => { const gone = list.map(d => { const g = d.pages; d.pages = []; d.deleted = true; return g; }); const stored = save(); setSelectMode(false); renderAll(); if (await stored) { for (let k = 0; k < list.length; k++) await purgeDocData(list[k], gone[k]); persist(); } toast(list.length === 1 ? 'Document deleted' : list.length + ' documents deleted'); } },
    { label: 'Keep', cls: 'quiet' }]);
""", """  const inBackup = !!(bakEnv && bfolder) && list.some(d => d.bak);      // the same question as for one document: the backup copies stay, or they go for good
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
""")

B = 'app-backup.js'
sub(B, "   deleted in the app moves into the subfolder \"sp-deleted\" of the backup folder and stays there\n   until the user removes it by hand;",
       "   deleted in the app moves into the subfolder \"sp-deleted\" of the backup folder and stays there\n   until the user removes it by hand, unless the user answered the delete question with \"for good,\n   also from the backup\": then, and only then, the file is removed;")
sub(B, """  if (file) {
    const dir = await bfolder.handle.getDirectoryHandle(BAK_TRASH, { create: true });""", """  if (file && d.bakGone) await bfolder.handle.removeEntry(name);        // the user chose "for good, also from the backup"
  else if (file) {
    const dir = await bfolder.handle.getDirectoryHandle(BAK_TRASH, { create: true });""")
sub(B, "  delete d.bak; persist();\n}\nfunction scheduleBackup", "  delete d.bak; delete d.bakGone; persist();\n}\nfunction scheduleBackup")
sub(B, "'Backup: ' + (d.deleted ? 'setting aside' : 'writing') + ' '", "'Backup: ' + (d.deleted ? (d.bakGone ? 'removing' : 'setting aside') : 'writing') + ' '")
sub(B, "'<div class=\"hint\">Snapdoc never removes a backup file. When you delete a document here, its file moves into the subfolder \"' + BAK_TRASH + '\".</div>' +",
       "'<div class=\"hint\">Snapdoc never removes a backup file by itself. When you delete a document here, you are asked: its file moves into the subfolder \"' + BAK_TRASH + '\", or it is deleted for good.</div>' +")
sub('app-core.js', "const VERSION = 'v21';", "const VERSION = 'v22';")
sub('sw.js', "const CACHE = 'snapdoc-v21';", "const CACHE = 'snapdoc-v22';")
