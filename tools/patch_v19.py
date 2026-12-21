import io, os
P = 'C:/Users/gross/Claude_Projects/Scan_App/'
def patch(f, pairs):
    s = io.open(P + f, encoding='utf-8').read()
    for a, b in pairs:
        assert s.count(a) == 1, (f, s.count(a), a[:90])
        s = s.replace(a, b)
    io.open(P + f, 'w', encoding='utf-8', newline='\n').write(s)

# ---------- app-cam.js: a calmer focus gate (smoothed, time-bounded, the ring stays full)
patch('app-cam.js', [
 ("""let sharpHist = [], lastShotSource = '';""",
  """let sharpHist = [], lastShotSource = '', sharpEma = 0, focusWaitSince = 0;"""),
 ("""// The focus has settled when the live picture is about as sharp as the sharpest picture of the last
// one and a half seconds (a hunting focus or a moving hand show as a dip).
function focusSettled(sharp, now) {
  sharpHist.push({ t: now, s: sharp }); sharpHist = sharpHist.filter(e => now - e.t < 1500);
  if (sharpHist.length < 3) return false;
  const max = Math.max(...sharpHist.map(e => e.s));
  return max <= 0 || sharp >= 0.8 * max;
}""",
  """// The focus has settled when the smoothed sharpness of the live picture is close to the sharpest
// moment of the last one and a half seconds (a hunting focus or a moving hand show as a dip). The
// measure is noisy, so it is smoothed, the bar is lenient (two thirds), and the wait never exceeds a
// second: a page that holds still is taken then in any case.
function focusSettled(sharp, now) {
  sharpEma = sharpEma ? sharpEma * 0.6 + sharp * 0.4 : sharp;
  sharpHist.push({ t: now, s: sharpEma }); sharpHist = sharpHist.filter(e => now - e.t < 1500);
  if (sharpHist.length < 3) return false;
  const max = Math.max(...sharpHist.map(e => e.s));
  return max <= 0 || sharpEma >= 0.67 * max;
}"""),
 ("""      if (readyFrac >= 1 && !inFocus) { readyFrac = 0.95; hint = 'Hold still · focusing'; }      // the page holds still but the focus does not yet: wait a moment longer
      else if (readyFrac >= 1) { anchorQuad = null; lastQuad = full; setHint(hint); shoot(); return; }""",
  """      if (readyFrac >= 1 && !inFocus && (!focusWaitSince || now - focusWaitSince < 1000)) { if (!focusWaitSince) focusWaitSince = now; hint = 'Hold still · focusing'; }      // the page holds still but the focus does not yet: up to a second longer, the ring stays full
      else if (readyFrac >= 1) { anchorQuad = null; lastQuad = full; focusWaitSince = 0; setHint(hint); shoot(); return; }
      else focusWaitSince = 0;"""),
 ("""    } else if (!full) { anchorQuad = null; autoStuck = false; hint = 'Looking for a document'; }""",
  """    } else if (!full) { anchorQuad = null; autoStuck = false; focusWaitSince = 0; hint = 'Looking for a document'; }"""),
])

# ---------- app-sync.js: a cloud that cannot be reached is said so, never a tick with a stale time
patch('app-sync.js', [
 ("""// One request to the cloud. While a sync pass runs""",
  """// A request that got no answer at all (DNS, a paused cloud project, a captive portal) shows as a
// TypeError "Failed to fetch"; said in words, with the one cause the owner can mend.
const netText = e => e instanceof TypeError || /Failed to fetch|NetworkError|Load failed/i.test(errText(e))
  ? (navigator.onLine === false ? 'No internet connection.' : 'The cloud cannot be reached. If this lasts for days, the cloud project is probably paused for inactivity: its owner has to open it in the Supabase dashboard and restore it.')
  : errText(e);
// One request to the cloud. While a sync pass runs"""),
 ("""    if (session && !passive && !ctl.signal.aborted) setSyncState(navigator.onLine === false ? 'offline' : 'error', errText(e));""",
  """    if (session && !passive && !ctl.signal.aborted) setSyncState(navigator.onLine === false ? 'offline' : 'error', netText(e));"""),
 ("""    const t = await r.json(), p = jwtPayload(t.access_token);
    if (!session || p.sub !== session.uid) return false;
    session = { access_token: t.access_token, refresh_token: t.refresh_token, expires_at: p.exp, email: session.email, uid: session.uid };
    await storeSession();
    return true;
  } catch (e) { return false; }
}""",
  """    const t = await r.json(), p = jwtPayload(t.access_token);
    if (!session || p.sub !== session.uid) return false;
    session = { access_token: t.access_token, refresh_token: t.refresh_token, expires_at: p.exp, email: session.email, uid: session.uid };
    await storeSession();
    return true;
  } catch (e) {                                                   // no answer at all: said so, never a silent tick
    setSyncState(navigator.onLine === false ? 'offline' : 'error', netText(e));
    return false;
  }
}"""),
 ("""  if (syncState === 'busy') { el.textContent = '↻ ' + syncMsg + '…'; return; }
  el.textContent = +localStorage.getItem(okKey()) ? '✓ Encrypted sync on · last synced ' + lastOkLabel() : 'Connecting to the cloud…';""",
  """  if (syncState === 'busy') { el.textContent = '↻ ' + syncMsg + '…'; return; }
  const okAt = +localStorage.getItem(okKey()) || 0;
  if (okAt && Date.now() - okAt > 2 * 864e5) { el.className = 'subline err'; el.textContent = '⚠ Not synced for ' + Math.floor((Date.now() - okAt) / 864e5) + ' days · tap for details'; return; }      // a tick would hide a cloud that has been silent for days
  el.textContent = okAt ? '✓ Encrypted sync on · last synced ' + lastOkLabel() : 'Connecting to the cloud…';"""),
])

# ---------- CONCEPT.md
patch('CONCEPT.md', [
 ("""- v18: sharp shots. The shutter takes""",
  """- v19: the focus gate of the automatic shutter is calmer (smoothed measure, a lenient bar, at most
  one second of waiting, the ring stays full); a cloud that cannot be reached is said on the status
  line instead of a tick with a stale time, and a sync that has not succeeded for two days is shown
  as a warning. A daily keep-alive request from GitHub keeps the free cloud project from being
  paused for inactivity (`.github/workflows/keepalive.yml`).
- v18: sharp shots. The shutter takes"""),
])

# ---------- a daily keep-alive: Supabase pauses free projects after a week without requests
os.makedirs(P + '.github/workflows', exist_ok=True)
io.open(P + '.github/workflows/keepalive.yml', 'w', encoding='utf-8', newline='\n').write("""# Supabase pauses a free project after a week without requests, and a paused project stops syncing
# for every device. One small read a day (with the publishable key, which the app ships anyway)
# counts as activity. It reads nothing private: the table is protected by row-level security and
# the request carries no user. GitHub switches scheduled workflows off after 60 days without a
# commit; the Actions tab then shows a button to switch it on again.
name: keep the cloud awake
on:
  schedule:
    - cron: '17 5 * * *'
  workflow_dispatch:
jobs:
  ping:
    runs-on: ubuntu-latest
    steps:
      - name: one read against the Snapdoc project
        run: |
          CFG=$(curl -s https://smisery-prrivate.github.io/snapdoc/config.js)
          KEY=$(echo "$CFG" | grep -o "supabaseKey: '[^']*'" | cut -d"'" -f2)
          URL=$(echo "$CFG" | grep -o "supabaseUrl: '[^']*'" | cut -d"'" -f2)
          code=$(curl -s -o /dev/null -w '%{http_code}' -H "apikey: $KEY" -H "Authorization: Bearer $KEY" "$URL/rest/v1/sd_keys?select=user_id&limit=1")
          echo "cloud answered $code"
          test "$code" = "200" || test "$code" = "401" || test "$code" = "403" || exit 1
""")
print('v19 patch applied')
