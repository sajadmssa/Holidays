// Drives the REAL Electron app (demo data only) while ffmpeg records the virtual screen.
// Run inside Xvfb:  xvfb-run -a -s "-screen 0 1920x1080x24" node promo/drive.js
// Offsets are relative to the start of the "employees" scene in the final timeline.
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const { _electron: electron } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const BUILD = path.join(__dirname, 'build');
const RAW = path.join(BUILD, 'footage', 'raw.mp4');
const LOG = path.join(BUILD, 'footage', 'drive-log.json');
fs.mkdirSync(path.dirname(RAW), { recursive: true });

const tl = JSON.parse(fs.readFileSync(path.join(BUILD, 'timeline.json'), 'utf8'));
const byId = Object.fromEntries(tl.scenes.map((s) => [s.id, s]));
const base = byId.employees.start;
const rel = (id) => byId[id].start - base; // seconds from recording start

const events = [];
let T0 = 0;
const at = async (sec) => {
  const wait = T0 + sec * 1000 - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
};
const mark = (name) => {
  const t = (Date.now() - T0) / 1000;
  events.push({ name, t: +t.toFixed(2) });
  console.log(`[${t.toFixed(1)}s] ${name}`);
};
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const FF_START = Date.now();
  const ff = spawn('ffmpeg', [
    '-y', '-loglevel', 'error', '-f', 'x11grab', '-framerate', '30',
    '-video_size', '1920x1080', '-draw_mouse', '0', '-i', process.env.DISPLAY || ':0.0',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-pix_fmt', 'yuv420p', RAW,
  ], { stdio: ['pipe', 'inherit', 'inherit'] });
  await pause(1500);

  fs.rmSync(path.join(require('os').homedir(), '.config', 'leave-management-system'), { recursive: true, force: true });
  const app = await electron.launch({
    executablePath: path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron'),
    args: [ROOT, '--no-sandbox'],
    cwd: ROOT,
  });
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.setBounds({ x: 0, y: 0, width: 1920, height: 1080 });
    w.maximize();
  });
  await win.addStyleTag({ content: '.dev-card{display:none!important}' });
  await pause(2500);
  T0 = Date.now();
  mark('recording-origin');

  const typeInto = async (sel, text) => {
    await win.click(sel);
    await win.fill(sel, '');
    await win.locator(sel).pressSequentially(text, { delay: 70 });
  };
  const toast = () => pause(1300);
  const safeClick = async (sel, opts = {}) => {
    try { await win.click(sel, { timeout: 6000, ...opts }); return true; }
    catch (e) { mark(`click-skipped ${sel}: ${e.message.split('\n')[0]}`); return false; }
  };

  // ---------- 1. EMPLOYEES (scene: employees) ----------
  await at(0.5);
  mark('employees:start');
  await safeClick('#btn-tab-add-employee');
  await pause(900);
  const people = [
    { name: 'علي حسن كاظم', gender: 'Male', job: '1042', card: 'K-1042', dossier: 'D-1042', title: 'مهندس', loc: 'بغداد', date: '2019-03-01' },
    { name: 'زينب محمد عباس', gender: 'Female', job: '1043', card: 'K-1043', dossier: 'D-1043', title: 'محاسبة', loc: 'البصرة', date: '2016-09-15' },
    { name: 'حيدر كريم جواد', gender: 'Male', job: '1044', card: 'K-1044', dossier: 'D-1044', title: 'فني', loc: 'بغداد', date: '2021-01-10' },
  ];
  for (let i = 0; i < people.length; i++) {
    const p = people[i];
    try {
      await typeInto('#emp-full-name', p.name);
      await win.selectOption('#emp-gender', p.gender);
      await win.fill('#emp-hire-date', p.date);
      await typeInto('#emp-job-title', p.title);
      await typeInto('#emp-work-location', p.loc);
      await win.selectOption('#emp-department', { index: 1 });
      await typeInto('#emp-job-number', p.job);
      await typeInto('#emp-dossier-number', p.dossier);
      await typeInto('#emp-leave-card-number', p.card);
      await pause(400);
      await win.click('#add-employee-btn');
      mark(`employees:added ${p.name}`);
    } catch (e) {
      mark(`employees:ERROR ${p.name}: ${e.message.split('\n')[0]}`);
    }
    await toast();
  }
  await safeClick('#btn-tab-all-employees');
  await pause(2000);

  // ---------- 2. REGISTER LEAVE (scene: register) ----------
  await at(rel('register') + 0.3);
  mark('register:start');
  await safeClick('#btn-tab-entry');
  await pause(700);
  const pickEmployeeAndType = async () => {
    await win.click('#employee-search-input');
    await win.locator('#employee-search-input').pressSequentially('علي', { delay: 130 });
    await win.locator('.picker-dropdown-item').first().waitFor({ timeout: 4000 });
    await pause(600);
    await win.locator('.picker-dropdown-item').first().click();
    await pause(500);
    const regularValue = await win.$eval('#leave-type', (s) => [...s.options].find((o) => o.text.includes('اعتيادية'))?.value);
    await win.selectOption('#leave-type', regularValue);
  };
  try {
    await pickEmployeeAndType();
    await win.fill('#start-date', '2026-12-01');
    await win.fill('#end-date', '2026-12-07');
    await pause(900);
    await win.click('#submit-btn');
    mark('register:saved first leave');
  } catch (e) {
    mark(`register:ERROR first: ${e.message.split('\n')[0]}`);
  }
  await pause(2000);
  try {
    // the form resets after a save: select the employee and type again, then overlap dates
    await pickEmployeeAndType();
    await win.fill('#start-date', '2026-12-05');
    await win.fill('#end-date', '2026-12-10');
    await pause(900);
    await win.click('#submit-btn', { timeout: 8000 }).catch(() => mark('overlap:submit click blocked'));
    await win.locator('#custom-confirm-modal[open]').waitFor({ timeout: 8000 });
    mark('register:overlap warning shown');
    await pause(3200);
    await win.click('#btn-confirm-yes');
    mark('register:overlap confirmed');
  } catch (e) {
    mark(`register:ERROR overlap: ${e.message.split('\n')[0]}`);
  }

  // ---------- 3. DASHBOARD (scene: dashboard) ----------
  await at(rel('dashboard') + 0.3);
  mark('dashboard:start');
  await safeClick('#btn-tab-dashboard');
  await pause(2500);
  try { await win.click('#btn-filter-urgent-resumption', { timeout: 3000 }); mark('dashboard:filter urgent'); }
  catch (e) { mark('dashboard:filter skipped'); }
  await pause(3500);

  // ---------- 4. REPORTS (scene: reports) ----------
  await at(rel('reports') + 0.3);
  mark('reports:start');
  await safeClick('#btn-tab-balance-report');
  await pause(1500);
  try { await win.click('#btn-refresh-balance-report', { timeout: 3000 }); } catch (e) { /* no-op */ }
  await pause(3000);
  await win.mouse.wheel(0, 500);
  await pause(2500);

  // ---------- 5. SECURITY / AUDIT (scene: security) ----------
  await at(rel('security') + 0.3);
  mark('security:start');
  await safeClick('#btn-tab-audit-logs');
  await pause(3000);
  await win.mouse.wheel(0, 400);
  await pause(3000);

  await at(rel('security') + byId.security.duration);
  mark('end');
  await Promise.race([app.close().catch(() => {}), pause(5000)]);

  ff.kill('SIGINT');
  await new Promise((r) => ff.on('close', r));
  fs.writeFileSync(LOG, JSON.stringify({ base, ffOffset: (T0 - FF_START) / 1000, events }, null, 2));
  console.log('DONE', RAW);
})().catch((e) => { console.error('DRIVER FAILED', e); process.exit(1); });
