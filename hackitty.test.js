import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDateRange } from './sources.js';
import { mergeSource, matchesAlerts, dueReminders, deadlineMs } from './logic.js';
import { assess, dailyPick, skipPick } from './public/pick.js';

const item = (id, extra = {}) => ({ id, source: 'X', title: id, organizer: '', location: '', tags: [], mode: 'online', deadline: null, deadlineKind: 'registration', ...extra });
const emptyDb = () => ({ sources: {}, items: {}, marks: {}, reminded: {} });
const HOUR = 3_600_000, DAY = 24 * HOUR;

test('date range formats', () => {
  assert.deepEqual(parseDateRange('Oct 27 - Dec 22, 2026'), { start: '2026-10-27', end: '2026-12-22' });
  assert.deepEqual(parseDateRange('Nov 11, 2026 - Jan 11, 2027'), { start: '2026-11-11', end: '2027-01-11' });
  assert.deepEqual(parseDateRange('Dec 20 - 27, 2026'), { start: '2026-12-20', end: '2026-12-27' });
  assert.deepEqual(parseDateRange('Mar 20, 2027'), { start: '2027-03-20', end: '2027-03-20' });
  assert.deepEqual(parseDateRange('Jan 8 – 10, 2027'), { start: '2027-01-08', end: '2027-01-10' });
  assert.deepEqual(parseDateRange('TBA'), { start: null, end: null });
});

test('first list is the baseline, later arrivals are new, reappearing ones are not', () => {
  const db = emptyDb();
  assert.equal(mergeSource(db, 'X', [item('a')], 1).length, 0);
  db.sources.X = { lastOk: 1 };
  assert.deepEqual(mergeSource(db, 'X', [item('b')], 2).map(h => h.id), ['b']);
  assert.ok(db.items.a.gone);
  assert.equal(mergeSource(db, 'X', [item('a'), item('b')], 3).length, 0);
  assert.equal(db.items.a.gone, undefined);
});

test('alert keywords match whole words', () => {
  const alerts = { keywords: 'ai, web3', mode: 'any' };
  assert.equal(matchesAlerts(item('Hack', { location: 'Mumbai' }), alerts), false);
  assert.equal(matchesAlerts(item('AI Hack'), alerts), true);
  assert.equal(matchesAlerts(item('Hack'), { keywords: '', mode: 'in-person' }), false);
  assert.equal(matchesAlerts(item('C++ jam'), { keywords: 'c++', mode: 'any' }), true);
});

test('saved hackathons are reminded once at 3 days and once at 1 day', () => {
  const now = Date.parse('2027-01-01T00:00:00Z');
  const db = emptyDb();
  db.items.a = item('a', { deadline: new Date(now + 2.5 * DAY).toISOString() });
  assert.equal(dueReminders(db, now).length, 0);
  db.marks.a = 'saved';
  assert.equal(dueReminders(db, now).length, 1);
  assert.equal(dueReminders(db, now + HOUR).length, 0);
  assert.equal(dueReminders(db, now + 2 * DAY).length, 1);
  assert.equal(dueReminders(db, now + 2 * DAY + HOUR).length, 0);
  assert.equal(dueReminders(db, now + 3 * DAY).length, 0);
});

test('date-only deadlines last until the end of the day', () => {
  assert.equal(deadlineMs({ deadline: '2026-12-22', dateOnly: true }), new Date(2026, 11, 22, 23, 59, 59).getTime());
});

test('daily pick skips what you cannot realistically enter', () => {
  const now = Date.parse('2027-01-01T00:00:00Z');
  const soon = new Date(now + 5 * DAY).toISOString();
  assert.ok(assess(item('ok', { deadline: soon }), now));
  assert.equal(assess(item('fee', { deadline: soon, fee: true }), now), null);
  assert.equal(assess(item('abroad', { deadline: soon, mode: 'in-person', location: 'Toronto, Canada' }), now), null);
  assert.ok(assess(item('home', { deadline: soon, mode: 'in-person', location: 'Pune, Maharashtra, India' }), now));
  assert.equal(assess(item('rushed', { deadline: new Date(now + 12 * HOUR).toISOString() }), now), null);
  assert.equal(assess(item('notyet', { deadline: soon, regOpens: new Date(now + DAY).toISOString() }), now), null);
  assert.equal(assess(item('done', { deadline: soon, mark: 'applied' }), now), null);
});

test('daily pick prefers the easy one, keeps it all day, and moves on', () => {
  const now = Date.parse('2027-01-01T06:00:00Z');
  const at = days => new Date(now + days * DAY).toISOString();
  const items = [
    item('hard', { deadline: at(60), mode: 'in-person', location: 'Delhi, India', team: 'Team of 3–4' }),
    item('easy', { title: 'AI Ideathon', deadline: at(6), team: 'Solo', tags: ['Machine Learning/AI'] }),
    item('mid', { deadline: at(10) }),
  ];
  const first = dailyPick(items, {}, now);
  assert.equal(first.pick.h.id, 'easy');
  assert.ok(first.pick.why.some(w => /solo/.test(w)) && first.pick.why.some(w => /ideathon/.test(w)));
  assert.equal(dailyPick(items, first.state, now + 3 * HOUR).pick.h.id, 'easy');
  const another = dailyPick(items, skipPick(first.state), now + 3 * HOUR);
  assert.equal(another.pick.h.id, 'mid');
  assert.equal(dailyPick(items, another.state, now + DAY).pick.h.id, 'hard');
});
