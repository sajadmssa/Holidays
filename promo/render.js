// Deterministic frame renderer: seeks every CSS animation to the frame time,
// screenshots the stage and pipes JPEG frames into ffmpeg (video only).
// Usage: node render.js   (after make_audio.py has written build/timeline.json)
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const { chromium } = require('playwright');

const HERE = __dirname;
const FPS = 30;
const OUT = path.join(HERE, 'build', 'video-only.mp4');

(async () => {
  const timeline = JSON.parse(fs.readFileSync(path.join(HERE, 'build', 'timeline.json'), 'utf8'));
  const total = timeline.total;
  const frames = Math.ceil(total * FPS);

  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  await page.goto('file://' + path.join(HERE, 'index.html'));
  await page.evaluate(() => document.fonts.ready);

  // Inject scene start/duration (seconds) from the narration-derived timeline.
  await page.evaluate((scenes) => {
    for (const s of scenes) {
      const el = document.querySelector(`section.scene[data-id="${s.id}"]`);
      if (!el) throw new Error('missing scene ' + s.id);
      el.style.setProperty('--s', s.start);
      el.style.setProperty('--d', s.duration);
    }
  }, timeline.scenes);

  const ff = spawn('ffmpeg', [
    '-y', '-loglevel', 'error',
    '-f', 'image2pipe', '-vcodec', 'mjpeg', '-framerate', String(FPS), '-i', '-',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '17', '-preset', 'medium', '-r', String(FPS),
    '-movflags', '+faststart', OUT,
  ], { stdio: ['pipe', 'inherit', 'inherit'] });

  const t0 = Date.now();
  for (let i = 0; i < frames; i++) {
    const tms = (i / FPS) * 1000;
    await page.evaluate((t) => {
      for (const a of document.getAnimations()) { a.pause(); a.currentTime = t; }
    }, tms);
    const buf = await page.screenshot({ type: 'jpeg', quality: 92 });
    if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r));
    if (i % 300 === 0) {
      const el = ((Date.now() - t0) / 1000).toFixed(0);
      console.log(`frame ${i}/${frames} (${el}s elapsed)`);
    }
  }
  ff.stdin.end();
  await new Promise((resolve, reject) => ff.on('close', (code) => (code === 0 ? resolve() : reject(new Error('ffmpeg ' + code)))));
  await browser.close();
  console.log('DONE', OUT, `${frames} frames`);
})().catch((e) => { console.error(e); process.exit(1); });
