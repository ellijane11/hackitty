import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { refresh } from './refresh.js';
import { deadlineMs, matchesAlerts, dueReminders } from './logic.js';

const ROOT = import.meta.dirname;
const PORT = Number(process.env.PORT) || 4321;
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
const DB_FILE = path.join(DATA_DIR, 'hackathons.json');
const CHECK_EVERY = 60 * 60_000;
const APP_URL = `http://localhost:${PORT}/`;

fs.mkdirSync(DATA_DIR, { recursive: true });
const db = {
  lastCheck: null, sources: {}, items: {}, marks: {}, reminded: {},
  alerts: { on: true, keywords: '', mode: 'any' },
};
if (fs.existsSync(DB_FILE)) {
  try {
    Object.assign(db, JSON.parse(fs.readFileSync(DB_FILE, 'utf8')));
  } catch {
    // Keep the unreadable file so saved hackathons can be recovered by hand.
    fs.renameSync(DB_FILE, `${DB_FILE}.broken-${Date.now()}`);
  }
}

function save() {
  const tmp = `${DB_FILE}.tmp`;
  const text = JSON.stringify(db);
  fs.writeFileSync(tmp, text);
  try { fs.renameSync(tmp, DB_FILE); }
  catch { fs.writeFileSync(DB_FILE, text); } // OneDrive can briefly lock the file against renames
}

// Windows notification. Titles come from the web, so they travel as environment
// variables and are XML-escaped, never pasted into the command.
function notify(title, body) {
  if (process.platform !== 'win32' || process.env.NO_TOAST) return;
  const script = `
    [Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime] | Out-Null
    [Windows.Data.Xml.Dom.XmlDocument,Windows.Data.Xml.Dom,ContentType=WindowsRuntime] | Out-Null
    $e = { param($s) [System.Security.SecurityElement]::Escape($s) }
    $x = New-Object Windows.Data.Xml.Dom.XmlDocument
    $x.LoadXml('<toast activationType="protocol" launch="' + (& $e $env:HF_URL) + '"><visual><binding template="ToastGeneric"><text>' + (& $e $env:HF_TITLE) + '</text><text>' + (& $e $env:HF_BODY) + '</text></binding></visual></toast>')
    $id = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe'
    [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($id).Show([Windows.UI.Notifications.ToastNotification]::new($x))`;
  execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
    { windowsHide: true, env: { ...process.env, HF_URL: APP_URL, HF_TITLE: title, HF_BODY: body } },
    err => err && console.error('Notification failed:', err.message));
}

let checking = null;
function check() {
  return checking ??= runCheck().finally(() => { checking = null; });
}

async function runCheck() {
  console.log(`[${new Date().toLocaleString()}] Checking for hackathons...`);
  const found = await refresh(db);
  save();

  const wanted = db.alerts.on ? found.filter(h => matchesAlerts(h, db.alerts)) : [];
  if (wanted.length) {
    const names = wanted.slice(0, 3).map(h => h.title).join('\n');
    notify(wanted.length === 1 ? 'New hackathon' : `${wanted.length} new hackathons`,
      wanted.length > 3 ? `${names}\nand ${wanted.length - 3} more` : names);
  }
}

function remind() {
  if (!db.alerts.on) return;
  const due = dueReminders(db, Date.now());
  for (const { item, text } of due) notify(item.title, text);
  if (due.length) save();
}

function tick() {
  if (!db.lastCheck || Date.now() - db.lastCheck >= CHECK_EVERY) check();
  remind();
}

const view = () => ({
  lastCheck: db.lastCheck, checking: Boolean(checking), sources: db.sources, alerts: db.alerts,
  items: Object.values(db.items)
    .filter(h => db.marks[h.id] || (!h.gone && !(deadlineMs(h) < Date.now())))
    .map(h => ({ ...h, mark: db.marks[h.id] ?? null })),
});

async function readJson(req) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 10_000) throw new Error('too large');
  }
  return JSON.parse(body || '{}');
}

const server = http.createServer(async (req, res) => {
  const send = (status, data) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(data));
  };
  try {
    // Only answer this computer's own page, so other websites can't read or change anything.
    const hosts = [`localhost:${PORT}`, `127.0.0.1:${PORT}`];
    if (!hosts.includes(req.headers.host)) return send(403, { error: 'forbidden' });
    const origin = req.headers.origin;
    if (req.method !== 'GET' && origin && !hosts.some(h => origin === `http://${h}`)) return send(403, { error: 'forbidden' });

    const route = `${req.method} ${req.url.split('?')[0]}`;
    if (route === 'GET /') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      return res.end(fs.readFileSync(path.join(ROOT, 'public', 'index.html')));
    }
    if (route === 'GET /pick.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' });
      return res.end(fs.readFileSync(path.join(ROOT, 'public', 'pick.js')));
    }
    if (route === 'GET /api/hackathons') return send(200, view());
    if (route === 'POST /api/check') { await check(); return send(200, view()); }
    if (route === 'POST /api/mark') {
      const { id, mark } = await readJson(req);
      if (!Object.hasOwn(db.items, id)) return send(404, { error: 'unknown hackathon' });
      if (mark === null) delete db.marks[id];
      else if (['saved', 'applied', 'hidden'].includes(mark)) db.marks[id] = mark;
      else return send(400, { error: 'bad mark' });
      save();
      return send(200, { ok: true });
    }
    if (route === 'POST /api/alerts') {
      const a = await readJson(req);
      db.alerts = {
        on: Boolean(a.on), keywords: String(a.keywords ?? '').slice(0, 500),
        mode: ['any', 'online', 'in-person'].includes(a.mode) ? a.mode : 'any',
      };
      save();
      return send(200, db.alerts);
    }
    if (route === 'POST /api/test-alert') {
      notify('Alerts are working', 'New hackathons will show up here.');
      return send(200, { ok: true });
    }
    send(404, { error: 'not found' });
  } catch (err) {
    send(400, { error: err.message });
  }
});

const openBrowser = () => {
  if (process.argv.includes('--open') && process.platform === 'win32') execFile('cmd', ['/c', 'start', '', APP_URL]);
};
server.on('error', err => {
  if (err.code !== 'EADDRINUSE') throw err;
  console.log(`Already running at ${APP_URL}`);
  openBrowser();
});
server.listen(PORT, '127.0.0.1', () => {
  console.log(`Hackitty is running at ${APP_URL}`);
  openBrowser();
  tick();
  setInterval(tick, 60_000); // checked every minute so it catches up after the laptop sleeps
});
