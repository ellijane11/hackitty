// Builds the hosted version into dist/: the page plus a data.json snapshot.
// SITE_URL is the live site. Its current data.json is the memory of what was already seen.
import fs from 'node:fs';
import path from 'node:path';
import { refresh } from './refresh.js';

const ROOT = import.meta.dirname;
const DIST = path.join(ROOT, 'dist');
const db = { lastCheck: null, sources: {}, items: {}, marks: {} };

if (process.env.SITE_URL) {
  const res = await fetch(`${process.env.SITE_URL.replace(/\/$/, '')}/data.json?t=${Date.now()}`, { signal: AbortSignal.timeout(30_000) });
  if (res.ok) {
    const old = await res.json();
    db.sources = old.sources;
    db.items = Object.fromEntries(old.items.map(h => [h.id, h]));
  } else if (res.status !== 404) {
    // Stop here rather than publish a version that forgot what was new.
    throw new Error(`Could not read the live data: HTTP ${res.status}`);
  }
}

const found = await refresh(db);
if (!Object.values(db.sources).some(s => s.ok)) throw new Error('Every site failed, so the live version was left alone');

fs.rmSync(DIST, { recursive: true, force: true });
fs.cpSync(path.join(ROOT, 'public'), DIST, { recursive: true });
fs.writeFileSync(path.join(DIST, 'data.json'), JSON.stringify({ lastCheck: db.lastCheck, sources: db.sources, items: Object.values(db.items) }));
console.log(`${Object.keys(db.items).length} hackathons, ${found.length} new`);
