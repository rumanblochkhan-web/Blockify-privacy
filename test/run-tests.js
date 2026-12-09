'use strict';
/* End-to-end tests with locally generated authorized fixtures.
   Spawns: fixture file server (127.0.0.1), SaveMedia with private sources
   allowed ONLY for these tests, and a second SaveMedia instance without
   that flag to prove SSRF blocking. Run: npm test */
const { spawn, spawnSync } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = path.join(__dirname, '..');
const FIX = fs.mkdtempSync(path.join(os.tmpdir(), 'savemedia-fix-'));
let passed = 0, failed = 0;
function check(name, cond, extra = '') {
  if (cond) { passed++; console.log(`  PASS ${name}`); }
  else { failed++; console.log(`  FAIL ${name} ${extra}`); }
}
function ffmpeg(args) {
  const r = spawnSync('ffmpeg', ['-y', ...args], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error('fixture ffmpeg failed: ' + r.stderr.slice(-400));
}
function probe(file) {
  const r = spawnSync('ffprobe', ['-v','error','-show_streams','-show_format','-of','json', file], { encoding: 'utf8' });
  return JSON.parse(r.stdout);
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitHealth(port) {
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/healthz`); if (r.ok) return; } catch {}
    await sleep(200);
  }
  throw new Error('server did not start on ' + port);
}
function startApp(port, extraEnv) {
  const child = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', TMP_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'savemedia-tmp-')), ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child.stderr.on('data', d => process.stderr.write('[app] ' + d));
  return child;
}
async function postJson(port, p, body) {
  const r = await fetch(`http://127.0.0.1:${port}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}
async function prepareAndDownload(port, mediaId, format, quality) {
  const prep = await postJson(port, '/api/download/prepare', { mediaId, format, quality });
  if (prep.status !== 202) return { error: `prepare ${prep.status} ${JSON.stringify(prep.data)}` };
  for (let i = 0; i < 120; i++) {
    const r = await fetch(`http://127.0.0.1:${port}/api/download/status/${prep.data.jobId}`);
    const job = await r.json();
    if (job.status === 'done') {
      const dl = await fetch(`http://127.0.0.1:${port}${job.downloadUrl}`);
      const buf = Buffer.from(await dl.arrayBuffer());
      return { job, status: dl.status, buf, disposition: dl.headers.get('content-disposition') };
    }
    if (job.status === 'failed') return { error: 'job failed: ' + job.error };
    await sleep(300);
  }
  return { error: 'job timeout' };
}

(async () => {
  console.log('Generating fixtures…');
  ffmpeg(['-f','lavfi','-i','testsrc2=size=1280x720:rate=15:duration=3','-f','lavfi','-i','sine=frequency=440:duration=3',
          '-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac','-shortest', path.join(FIX,'with-audio.mp4')]);
  ffmpeg(['-f','lavfi','-i','testsrc2=size=640x360:rate=15:duration=2','-c:v','libx264','-pix_fmt','yuv420p','-an', path.join(FIX,'no-audio.mp4')]);
  ffmpeg(['-f','lavfi','-i','sine=frequency=330:duration=2','-c:a','libmp3lame', path.join(FIX,'audio-only.mp3')]);
  fs.writeFileSync(path.join(FIX,'big.mp4'), Buffer.alloc(3 * 1024 * 1024, 1)); // oversized for test limit

  const fixtureServer = http.createServer((req, res) => {
    const name = path.basename(new URL(req.url, 'http://x').pathname);
    const file = path.join(FIX, name);
    if (!fs.existsSync(file)) { res.writeHead(404); return res.end('nope'); }
    const type = name.endsWith('.mp3') ? 'audio/mpeg' : 'video/mp4';
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': fs.statSync(file).size });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise(r => fixtureServer.listen(0, '127.0.0.1', r));
  const fixPort = fixtureServer.address().port;
  const fix = n => `http://127.0.0.1:${fixPort}/${n}`;

  const APP = 4311, APP_STRICT = 4312;
  const app = startApp(APP, { ALLOW_PRIVATE_SOURCES_FOR_TESTS: '1', MAX_SOURCE_MB: '2' });
  const strict = startApp(APP_STRICT, {});
  try {
    await waitHealth(APP); await waitHealth(APP_STRICT);

    console.log('Validation & security');
    let r = await postJson(APP, '/api/analyze', { url: 'not a url' });
    check('invalid URL rejected', r.status === 400 && r.data.success === false);
    r = await postJson(APP, '/api/analyze', { url: 'https://www.youtube.com/watch?v=abc' });
    check('unsupported platform rejected clearly', r.status === 422 && /not currently supported/i.test(r.data.error));
    r = await postJson(APP_STRICT, '/api/analyze', { url: fix('with-audio.mp4') });
    check('SSRF: localhost/private IP blocked (strict mode)', r.status === 400, JSON.stringify(r.data));
    r = await postJson(APP_STRICT, '/api/analyze', { url: 'http://169.254.169.254/latest/meta-data/' });
    check('SSRF: cloud metadata IP blocked', r.status === 400);
    r = await postJson(APP, '/api/analyze', { url: fix('missing.mp4') });
    check('missing media -> 404 error, no fake success', r.status === 404 && r.data.success === false);
    r = await postJson(APP, '/api/analyze', { url: fix('big.mp4') });
    check('oversized file rejected', r.status === 413, JSON.stringify(r.data));

    console.log('Analyze: real formats only');
    r = await postJson(APP, '/api/analyze', { url: fix('with-audio.mp4') });
    check('720p+audio analyze succeeds', r.status === 200 && r.data.success, JSON.stringify(r.data).slice(0, 200));
    const ids = (r.data.formats || []).map(f => f.id).sort();
    check('formats = mp4-360, mp4-720, mp3-128, mp3-192', JSON.stringify(ids) === JSON.stringify(['mp3-128','mp3-192','mp4-360','mp4-720']), ids.join(','));
    check('thumbnail offered', Boolean(r.data.thumbnailUrl));
    const mediaId = r.data.mediaId;

    const noAudio = await postJson(APP, '/api/analyze', { url: fix('no-audio.mp4') });
    const naIds = (noAudio.data.formats || []).map(f => f.id);
    check('360p no-audio: only mp4-360 (no fake 720p, no MP3)', JSON.stringify(naIds) === JSON.stringify(['mp4-360']), naIds.join(','));

    const audioOnly = await postJson(APP, '/api/analyze', { url: fix('audio-only.mp3') });
    const aoIds = (audioOnly.data.formats || []).map(f => f.id).sort();
    check('audio-only: MP3 128+192 only', JSON.stringify(aoIds) === JSON.stringify(['mp3-128','mp3-192']), aoIds.join(','));

    console.log('Conversions + real downloads');
    for (const [format, quality, expectH] of [['mp4','360p',360],['mp4','720p',720]]) {
      const out = await prepareAndDownload(APP, mediaId, format, quality);
      check(`${quality} download returns file`, !out.error && out.status === 200 && out.buf.length > 1000, out.error || '');
      if (!out.error) {
        const f = path.join(FIX, `out-${quality}.mp4`); fs.writeFileSync(f, out.buf);
        const p = probe(f); const v = p.streams.find(s => s.codec_type === 'video');
        check(`${quality} output height is ${expectH}`, v && v.height === expectH, `height=${v?.height}`);
        check(`${quality} attachment filename`, /attachment/.test(out.disposition || ''));
      }
    }
    for (const q of ['128 kbps','192 kbps']) {
      const out = await prepareAndDownload(APP, mediaId, 'mp3', q);
      check(`MP3 ${q} download returns file`, !out.error && out.buf.length > 1000, out.error || '');
      if (!out.error) {
        const f = path.join(FIX, `out-${q.split(' ')[0]}.mp3`); fs.writeFileSync(f, out.buf);
        const p = probe(f); const a = p.streams.find(s => s.codec_type === 'audio');
        const kbps = Number(p.format.bit_rate) / 1000;
        check(`MP3 ${q} bitrate approx`, a && Math.abs(kbps - Number(q.split(' ')[0])) < 25, `kbps=${kbps.toFixed(0)}`);
      }
    }

    console.log('Token & expiry behavior');
    const prep = await postJson(APP, '/api/download/prepare', { mediaId, format: 'mp4', quality: '360p' });
    let job;
    for (let i = 0; i < 120; i++) { job = await (await fetch(`http://127.0.0.1:${APP}/api/download/status/${prep.data.jobId}`)).json(); if (job.status === 'done') break; await sleep(300); }
    const first = await fetch(`http://127.0.0.1:${APP}${job.downloadUrl}`);
    await first.arrayBuffer();
    const second = await fetch(`http://127.0.0.1:${APP}${job.downloadUrl}`);
    check('download token is one-time (reuse -> 410 expired)', first.status === 200 && second.status === 410);
    const bad = await postJson(APP, '/api/download/prepare', { mediaId: 'nope', format: 'mp4', quality: '360p' });
    check('expired/unknown media -> clear error', bad.status === 410);
    const badQ = await postJson(APP, '/api/download/prepare', { mediaId: noAudio.data.mediaId, format: 'mp4', quality: '720p' });
    check('unavailable quality rejected at prepare', badQ.status === 422);

    console.log('Pages & SEO');
    for (const p of ['/', '/about', '/contact', '/privacy', '/terms', '/robots.txt', '/sitemap.xml']) {
      const res = await fetch(`http://127.0.0.1:${APP}${p}`);
      check(`GET ${p} 200`, res.status === 200);
      await res.text();
    }
    const home = await (await fetch(`http://127.0.0.1:${APP}/`)).text();
    check('homepage has hero, Fetch, modal Download Now', home.includes('Download Your Media with SaveMedia') && home.includes('Fetch') && home.includes('Download Now'));
  } finally {
    app.kill(); strict.kill(); fixtureServer.close();
    fs.rmSync(FIX, { recursive: true, force: true });
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
