import io
P = 'C:/Users/gross/Claude_Projects/Scan_App/'
def patch(f, pairs):
    s = io.open(P + f, encoding='utf-8').read()
    for a, b in pairs:
        assert s.count(a) == 1, (f, s.count(a), a[:90])
        s = s.replace(a, b)
    io.open(P + f, 'w', encoding='utf-8', newline='\n').write(s)

# ---------- imaging.js: a sharpness measure, also reported by the live search
patch('imaging.js', [
 ("""  IMG.toBlob = function (c, type, q) {""",
  """  // How sharp a picture is: the variance of a Laplacian over a small grey copy (motion blur and a
  // hunting focus both flatten it). Comparable only between pictures reduced to the same size.
  IMG.sharpness = function (src, size) {
    const c = IMG.drawCapped(src, size || 480), cx = ctx2d(c), w = c.width, h = c.height;
    if (w < 3 || h < 3) return 0;
    const d = cx.getImageData(0, 0, w, h).data, g = new Float32Array(w * h);
    for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2];
    let sum = 0, sq = 0, n = 0;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x, l = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - w] - g[i + w]; sum += l; sq += l * l; n++; }
    const m = sum / n; return Math.max(0, sq / n - m * m);
  };
  IMG.toBlob = function (c, type, q) {"""),
 ("""    async detect(m) {
      let det = null;
      try { det = IMG.detectQuad(m.bitmap, { size: m.size || 240, prior: m.prior || undefined }); } catch (e) { det = null; }
      if (m.bitmap && m.bitmap.close) m.bitmap.close();
      return { det: det ? { quad: det.quad, borders: det.borders, score: det.score } : null };
    },""",
  """    async detect(m) {
      let det = null, sharp = 0;
      try { det = IMG.detectQuad(m.bitmap, { size: m.size || 240, prior: m.prior || undefined }); } catch (e) { det = null; }
      try { sharp = IMG.sharpness(m.bitmap, 240); } catch (e) { sharp = 0; }      // how sharp the live picture is right now (the automatic shutter waits for the focus)
      if (m.bitmap && m.bitmap.close) m.bitmap.close();
      return { det: det ? { quad: det.quad, borders: det.borders, score: det.score } : null, sharp };
    },"""),
])

# ---------- app-cam.js: the sharpest of several pictures wins; the automatic shutter waits for the focus; a larger live picture
patch('app-cam.js', [
 ("""let storedThumb = '', autoFails = 0, autoStuck = false, pickerOpen = false;""",
  """let storedThumb = '', autoFails = 0, autoStuck = false, pickerOpen = false;
// sharpHist: the sharpness of the last live pictures (the automatic shutter fires only once the focus has
// settled); lastShotSource: where the last stored shot came from ('photo' = the still camera, 'frame' = the live view)
let sharpHist = [], lastShotSource = '';"""),
 ("""  try { s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } }, audio: false }); }""",
  """  try { s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 2560 }, height: { ideal: 1920 } }, audio: false }); }      // as large as the camera gives the live view: it may become the stored page"""),
 ("""  let caps = {}; try { caps = track.getCapabilities ? track.getCapabilities() : {}; } catch (e) {}
  $('torchBtn').hidden = !caps.torch; $('torchBtn').style.opacity = .6; torchOn = false;""",
  """  let caps = {}; try { caps = track.getCapabilities ? track.getCapabilities() : {}; } catch (e) {}
  if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) { try { await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }); } catch (e) {} }      // the focus follows the page instead of waiting for the shutter
  $('torchBtn').hidden = !caps.torch; $('torchBtn').style.opacity = .6; torchOn = false;"""),
 ("""      const res = await new Promise((ok, no) => { detPending.set(id, { res: ok, rej: no }); w.postMessage({ id, cmd: 'detect', bitmap: bmp, size: 240, prior: liveQuad ? liveQuad.map(p => [p[0] * kx, p[1] * ky]) : null }, [bmp]); });
      return res.det ? { quad: res.det.quad.map(p => [p[0] / kx, p[1] / ky]), borders: res.det.borders } : null;""",
  """      const res = await new Promise((ok, no) => { detPending.set(id, { res: ok, rej: no }); w.postMessage({ id, cmd: 'detect', bitmap: bmp, size: 240, prior: liveQuad ? liveQuad.map(p => [p[0] * kx, p[1] * ky]) : null }, [bmp]); });
      return { det: res.det ? { quad: res.det.quad.map(p => [p[0] / kx, p[1] / ky]), borders: res.det.borders } : null, sharp: res.sharp || 0 };"""),
 ("""  try { return IMG.detectQuad(v, { size: 240, prior: liveQuad || undefined }); } catch (e) { return null; }
}""",
  """  let det = null, sharp = 0;
  try { det = IMG.detectQuad(v, { size: 240, prior: liveQuad || undefined }); } catch (e) { det = null; }
  try { sharp = IMG.sharpness(v, 240); } catch (e) { sharp = 0; }
  return { det, sharp };
}
// The focus has settled when the live picture is about as sharp as the sharpest picture of the last
// one and a half seconds (a hunting focus or a moving hand show as a dip).
function focusSettled(sharp, now) {
  sharpHist.push({ t: now, s: sharp }); sharpHist = sharpHist.filter(e => now - e.t < 1500);
  if (sharpHist.length < 3) return false;
  const max = Math.max(...sharpHist.map(e => e.s));
  return max <= 0 || sharp >= 0.8 * max;
}"""),
 ("""    const gen = camGen, det = await detectOnce(v);
    if (!liveOn || gen !== camGen) return;
    if (!shooting) onDetection(det, v, performance.now());""",
  """    const gen = camGen, res = await detectOnce(v);
    if (!liveOn || gen !== camGen) return;
    if (!shooting) onDetection(res, v, performance.now());"""),
 ("""function onDetection(det, v, now) {
  const vw = v.videoWidth, vh = v.videoHeight, diag = Math.hypot(vw, vh);""",
  """function onDetection(res, v, now) {
  const det = res ? res.det : null, sharpNow = res ? res.sharp : 0, inFocus = focusSettled(sharpNow, now);
  const vw = v.videoWidth, vh = v.videoHeight, diag = Math.hypot(vw, vh);"""),
 ("""      if (readyFrac >= 1) { anchorQuad = null; lastQuad = full; setHint(hint); shoot(); return; }""",
  """      if (readyFrac >= 1 && !inFocus) { readyFrac = 0.95; hint = 'Hold still · focusing'; }      // the page holds still but the focus does not yet: wait a moment longer
      else if (readyFrac >= 1) { anchorQuad = null; lastQuad = full; setHint(hint); shoot(); return; }"""),
 ("""async function takePhotoBlob() {
  const v = $('video'), cap = imageCapture; let still = null;
  if (v.videoWidth && v.videoHeight) { try { still = IMG.makeCanvas(v.videoWidth, v.videoHeight); still.getContext('2d').drawImage(v, 0, 0); } catch (e) { still = null; } }
  if (cap) {                                          // full sensor resolution where the browser offers it
    try {
      const photo = await Promise.race([cap.takePhoto(), new Promise((ok, no) => setTimeout(() => no(new Error('the photo took too long')), 6000))]);
      if (photo && photo.size) return photo;
    } catch (e) {}
  }
  return still ? IMG.toBlob(still, 'image/jpeg', 0.92) : null;
}""",
  """// The shutter takes several pictures: the live view at the moment of the tap and twice more within a
// quarter second, and the still camera's photo where the browser offers one. The still camera
// re-exposes and re-focuses, which in dim light takes long and blurs; the live view is exposed for
// motion. The sharpest picture wins; the photo, having more pixels, wins unless it is clearly the
// blurrier one. A video without a picture gives no photo.
async function takePhotoBlob() {
  const v = $('video'), cap = imageCapture, frames = [];
  const grab = () => { if (!(v.videoWidth && v.videoHeight)) return null; try { const c = IMG.makeCanvas(v.videoWidth, v.videoHeight); c.getContext('2d').drawImage(v, 0, 0); return c; } catch (e) { return null; } };
  const f0 = grab(); if (f0) frames.push(f0);
  const photoP = cap ? Promise.race([cap.takePhoto(), new Promise((ok, no) => setTimeout(() => no(new Error('the photo took too long')), 6000))]).catch(() => null) : Promise.resolve(null);
  for (let i = 0; i < 2; i++) { await new Promise(r => setTimeout(r, 110)); if (track && track.readyState === 'live') { const f = grab(); if (f) frames.push(f); } }
  const score = c => { try { return IMG.sharpness(c, 480); } catch (e) { return 0; } };
  let best = null, bestS = -1; for (const f of frames) { const s = score(f); if (s > bestS) { bestS = s; best = f; } }
  const photo = await photoP;
  if (photo && photo.size) {
    let ps = -1; try { const bmp = await createImageBitmap(photo); ps = score(bmp); if (bmp.close) bmp.close(); } catch (e) {}
    if (!best || ps >= 0.75 * bestS) { lastShotSource = 'photo'; return photo; }
  }
  lastShotSource = 'frame';
  return best ? IMG.toBlob(best, 'image/jpeg', 0.92) : null;
}"""),
])

# ---------- app-boot.js: the source of the last shot, for the tests
patch('app-boot.js', [
 ("folderNow, folderPending, loadFolder,", "folderNow, folderPending, loadFolder, get lastShotSource() { return lastShotSource; },"),
])

# ---------- CONCEPT.md
patch('CONCEPT.md', [
 ("""- v17: the lock is set up at the first start, before the first scan; new installs lock as soon as""",
  """- v18: sharp shots. The shutter takes the live view three times within a quarter second and the
  still camera's photo, measures the sharpness of each and keeps the sharpest (the photo wins unless
  it is clearly blurrier, since it has more pixels); the automatic shutter waits until the focus has
  settled ("Hold still · focusing"); the live view is requested as large as the camera gives it,
  and the focus is set to follow the page continuously.
- v17: the lock is set up at the first start, before the first scan; new installs lock as soon as"""),
])
print('v18 patch applied')
