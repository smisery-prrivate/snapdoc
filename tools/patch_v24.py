# v24: Snapdoc's cloud moves into the Supabase project "brain-relieve" (nqhzfommnfpxayjafits), which
# other apps keep awake. Run only after supabase-schema.sql ran there and the Snapdoc address is in
# that project's list of redirect URLs.
import io, sys
def sub(p, old, new):
    raw = io.open(p, encoding='utf-8', newline='').read(); crlf = '\r\n' in raw; s = raw.replace('\r\n', '\n')
    if new in s and old not in s: print('already', p); return
    if s.count(old) != 1: sys.exit('ANCHOR %r: %d x in %s' % (old[:60], s.count(old), p))
    s = s.replace(old, new); io.open(p, 'w', encoding='utf-8', newline='').write(s.replace('\n', '\r\n') if crlf else s); print('ok', p)
sub('config.js', "// Snapdoc cloud settings. Snapdoc has its own Supabase project (not shared with other apps).", "// Snapdoc cloud settings. Snapdoc shares one Supabase project with other apps of the same owner;\n// all of its tables and its storage bucket carry the sd_ prefix.")
sub('config.js', "  supabaseUrl: 'https://gbhhsbmxdkpoejuvkgos.supabase.co',\n  supabaseKey: 'sb_publishable_V9NGy2U_4mzR3IXrMQMLzA_M6QnpPmB',", "  supabaseUrl: 'https://nqhzfommnfpxayjafits.supabase.co',\n  supabaseKey: 'sb_publishable_0BQhJS28t579EpTUavb43w_hiCWpwrW',")
sub('index.html', "connect-src 'self' https://gbhhsbmxdkpoejuvkgos.supabase.co ", "connect-src 'self' https://nqhzfommnfpxayjafits.supabase.co ")
sub('app-core.js', "const VERSION = 'v23';", "const VERSION = 'v24';")
sub('sw.js', "const CACHE = 'snapdoc-v23';", "const CACHE = 'snapdoc-v24';")
