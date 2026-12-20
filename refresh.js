import { SOURCES } from './sources.js';
import { mergeSource } from './logic.js';

// Checks every site and updates db. Returns the hackathons never seen before.
export async function refresh(db) {
  const found = [];
  await Promise.all(Object.entries(SOURCES).map(async ([name, fetchSource]) => {
    const previous = db.sources[name];
    try {
      const items = (await fetchSource()).filter(h => h.url && h.title);
      if (!items.length && previous?.count > 3) throw new Error('returned an empty list');
      const now = Date.now();
      found.push(...mergeSource(db, name, items, now));
      db.sources[name] = { ok: true, count: items.length, lastOk: now };
      console.log(`  ${name}: ${items.length}`);
    } catch (err) {
      // Keep whatever we already had from this site.
      db.sources[name] = { ...previous, ok: false, error: err.message };
      console.log(`  ${name}: failed (${err.message})`);
    }
  }));
  db.lastCheck = Date.now();
  return found;
}
