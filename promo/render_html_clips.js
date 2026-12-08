// Renders each HTML-designed scene as its own clip (build/clips/<id>.mp4).
// Only the scene being rendered is visible and starts at t=0, so timing is per-scene.
// Usage: node render_html_clips.js intro problem sick outro
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const { chromium } = require('playwright');

const HERE = __dirname;
const FPS = 30;
const CLIPS = path.join(HERE, 'build', 'clips');
fs.mkdirSync(CLIPS, { recursive: true });

(async () => {
  const want = process.argv.slice(2);
  const timeline = JSON.parse(fs.readFileSync(path.join(HERE, 'build', 'timeline.json'), 'utf8'));
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  await page.goto('file://' + path.join(HERE, 'index.html'));
  await page.evaluate(() => document.fonts.ready);

  for (const id of want) {
    const sc = timeline.scenes.find((s) => s.id === id);
    if (!sc) throw new Error('unknown scene ' + id);
    await page.evaluate((target) => {
      for (const sec of document.querySelectorAll('section.scene')) {
        const on = sec.dataset.id === target.id;
        sec.style.display = on ? 'block' : 'none';
        if (on) { sec.style.setProperty('--s', 0); sec.style.setProperty('--d', target.duration); }
      }
    }, sc);
    const out = path.join(CLIPS, id + '.mp4');
    const ff = spawn('ffmpeg', [
      '-y', '-loglevel', 'error', '-f', 'image2pipe', '-vcodec', 'mjpeg', '-framerate', String(FPS), '-i', '-',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '17', '-preset', 'medium', '-r', String(FPS), out,
    ], { stdio: ['pipe', 'inherit', 'inherit'] });
    const frames = Math.round(sc.duration * FPS);
    for (let i = 0; i < frames; i++) {
      const t = (i / FPS) * 1000;
      await page.evaluate((tt) => { for (const a of document.getAnimations()) { a.pause(); a.currentTime = tt; } }, t);
      const buf = await page.screenshot({ type: 'jpeg', quality: 92 });
      if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r));
    }
    ff.stdin.end();
    await new Promise((res, rej) => ff.on('close', (c) => (c === 0 ? res() : rej(new Error('ffmpeg ' + c)))));
    console.log('clip', id, frames, 'frames ->', out);
  }
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
