const DAY = 86_400_000;

// Date-only deadlines count until the end of that day, local time.
export function deadlineMs(h) {
  if (!h.deadline) return NaN;
  if (!h.dateOnly) return Date.parse(h.deadline);
  const [y, m, d] = h.deadline.split('-').map(Number);
  return new Date(y, m - 1, d, 23, 59, 59).getTime();
}

// Updates db.items with a site's full current list. Returns the hackathons never seen before.
// The first ever list from a site is the starting point, so nothing in it counts as new.
export function mergeSource(db, source, items, now) {
  const firstRun = !db.sources[source]?.lastOk;
  const listed = new Set(items.map(h => h.id));
  const added = [];
  for (const h of items) {
    const old = db.items[h.id];
    const item = { ...h, firstSeen: old ? old.firstSeen : now, baseline: old ? old.baseline : firstRun };
    db.items[h.id] = item;
    if (!old && !firstRun) added.push(item);
  }
  for (const [id, h] of Object.entries(db.items)) {
    if (h.source !== source || listed.has(id)) continue;
    // Unlisted ones stay for 30 days so a brief disappearance doesn't re-announce them.
    h.gone ??= now;
    if (!db.marks[id] && now - h.gone > 30 * DAY) delete db.items[id];
  }
  return added;
}

export function matchesAlerts(h, alerts) {
  if (alerts.mode === 'online' && h.mode === 'in-person') return false;
  if (alerts.mode === 'in-person' && h.mode === 'online') return false;
  const words = alerts.keywords.toLowerCase().split(',').map(w => w.trim()).filter(Boolean);
  if (!words.length) return true;
  const text = [h.title, h.organizer, h.location, ...h.tags].join(' ').toLowerCase();
  // Whole words only, so "ai" doesn't match "Mumbai".
  return words.some(w => new RegExp(`(?<![\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'u').test(text));
}

// Saved (not yet applied) hackathons get one reminder at 3 days and one at 1 day.
export function dueReminders(db, now) {
  const due = [];
  const what = { registration: 'Registration closes', submission: 'Submissions close', start: 'Event starts' };
  for (const [id, mark] of Object.entries(db.marks)) {
    const item = db.items[id];
    if (mark !== 'saved' || !item) continue;
    const left = deadlineMs(item) - now;
    if (!(left > 0 && left <= 3 * DAY)) continue;
    const stage = left <= DAY ? 1 : 3;
    const key = `${id}|${item.deadline}`; // a moved deadline gets fresh reminders
    if (db.reminded[key] && db.reminded[key] <= stage) continue;
    db.reminded[key] = stage;
    const hours = Math.max(1, Math.round(left / 3_600_000));
    due.push({ item, text: `${what[item.deadlineKind]} in ${hours < 48 ? `about ${hours} hour${hours === 1 ? '' : 's'}` : `${Math.round(hours / 24)} days`}` });
  }
  return due;
}
