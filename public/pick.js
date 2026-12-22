// Chooses one hackathon a day that is realistic to enter on short notice, and says why.
// Runs in the page and in the tests, so it has no imports.
const DAY = 86_400_000;

// Topics you already build in. A hackathon that lists one of these gets a boost. Edit freely.
export const INTERESTS = [
  'ai', 'artificial intelligence', 'machine learning', 'ml', 'genai', 'generative ai', 'llm',
  'web', 'web development', 'web dev', 'health', 'healthtech', 'healthcare', 'medical',
  'education', 'edtech', 'chatbot', 'productivity', 'social good', 'open innovation',
  'python', 'javascript', 'react',
];

const wholeWord = (word, text) =>
  new RegExp(`(?<![\\p{L}\\p{N}])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'iu').test(text);

function deadlineMs(h) {
  if (!h.deadline) return NaN;
  if (!h.dateOnly) return Date.parse(h.deadline);
  const [y, m, d] = h.deadline.split('-').map(Number);
  return new Date(y, m - 1, d, 23, 59, 59).getTime();
}

// "Solo" -> 1, "Team of 2–4" -> 2, "Team of 3" -> 3, unknown -> null
function smallestTeam(team) {
  if (!team) return null;
  if (team === 'Solo') return 1;
  const m = team.match(/(\d+)/);
  return m ? Number(m[1]) : null;
}

const ACTION = { registration: 'register', submission: 'submit', start: 'sign up before it starts' };

// Returns { score, why } for a hackathon you could still realistically enter, or null.
export function assess(h, now = Date.now()) {
  if (h.gone || h.fee || h.mark === 'hidden' || h.mark === 'applied') return null;
  const left = deadlineMs(h) - now;
  if (!(left > DAY)) return null; // less than a day is too rushed to do well
  if (h.regOpens && Date.parse(h.regOpens) > now) return null; // can't sign up yet
  const inIndia = /\bindia\b/i.test(h.location ?? '');
  if (h.mode !== 'online' && !inIndia) return null; // travel abroad isn't doable on short notice

  let score = 0;
  const why = [];
  const text = [h.title, ...(h.tags ?? [])].join(' ');

  if (h.mode === 'online') { score += 30; why.push('It\'s fully online, so you can take part from home.'); }
  else {
    score += h.mode === 'hybrid' ? 15 : 5;
    why.push(`It's ${h.mode === 'hybrid' ? 'hybrid' : 'in person'} in ${h.location.split(',')[0]}, so there's no travel abroad.`);
  }

  if (/\bidea(thon)?s?\b/i.test(h.title)) { score += 15; why.push('It\'s an ideathon, so a strong idea and a short pitch can be enough. You don\'t need a finished build.'); }

  const days = Math.floor(left / DAY);
  const action = ACTION[h.deadlineKind] ?? 'apply';
  if (days <= 2) { score += 5; why.push(`You have ${days} day${days === 1 ? '' : 's'} to ${action}. That's tight, but enough for one focused push.`); }
  else if (days <= 14) { score += 20; why.push(`You have ${days} days to ${action}. That's enough time to shape an idea without it dragging on.`); }
  else if (days <= 30) { score += 10; why.push(`You have ${days} days to ${action}, so there's no rush.`); }
  if (h.deadlineKind === 'registration') { score += 5; why.push('That date is only the registration cutoff, so you can sign up now and work on the idea after.'); }

  const team = smallestTeam(h.team);
  if (team === 1) { score += 10; why.push('You can enter solo, so you don\'t need to find a team first.'); }
  else if (team === null) score += 5;
  else score -= 5;

  if (/beginner|first.?timer|student|fresher/i.test(text)) { score += 8; why.push('It welcomes beginners and students.'); }

  const topics = [...new Set((h.tags ?? []).filter(t => INTERESTS.some(w => wholeWord(w, t))))].slice(0, 3);
  if (!topics.length) { const w = INTERESTS.find(w => wholeWord(w, h.title)); if (w) topics.push(w.length <= 3 ? w.toUpperCase() : w); }
  if (topics.length) { score += 8 * topics.length; why.push(`It's about things you already build: ${topics.join(', ')}.`); }

  if (h.prize) { score += 5; why.push(`There's ${h.prize} in prizes.`); }
  why.push('No entry fee.');

  return { score, why };
}

// state is kept in the browser: { day, id, skipped: [ids skipped today], shown: { id: when it was picked } }
// The same pick stays all day. A new day brings the best one not picked in the last 14 days.
export function dailyPick(items, state = {}, now = Date.now()) {
  const d = new Date(now);
  const today = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
  const skipped = state.day === today ? state.skipped ?? [] : [];
  const shown = Object.fromEntries(Object.entries(state.shown ?? {}).filter(([, t]) => now - t < 30 * DAY));
  const ranked = items
    .filter(h => !skipped.includes(h.id))
    .map(h => ({ h, ...assess(h, now) }))
    .filter(x => x.why);

  const kept = state.day === today && ranked.find(x => x.h.id === state.id);
  if (kept) return { pick: kept, state: { day: today, id: kept.h.id, skipped, shown } };

  const fresh = ranked.filter(x => !(now - (shown[x.h.id] ?? -Infinity) < 14 * DAY));
  const best = (fresh.length ? fresh : ranked).sort((a, b) => b.score - a.score || deadlineMs(a.h) - deadlineMs(b.h))[0];
  if (!best) return { pick: null, state: { day: today, id: null, skipped, shown } };
  return { pick: best, state: { day: today, id: best.h.id, skipped, shown: { ...shown, [best.h.id]: now } } };
}

// "Show another": set today's pick aside and choose again.
export const skipPick = state => ({ ...state, skipped: [...(state.skipped ?? []), state.id], id: null });
