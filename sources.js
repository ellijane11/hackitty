// One function per site. Each returns a list of hackathons in the same shape:
// { id, source, title, url, organizer, logo, mode, location, deadline, deadlineKind,
//   dateOnly, regOpens, startsAt, endsAt, prize, team, fee, tags }
//
// deadlineKind says what the date really is, because sites publish different things:
//   registration - last moment to register
//   submission   - last moment to submit a project (site gives no separate registration date)
//   start        - the event's start date (site gives no deadline at all)

const HEADERS = { 'User-Agent': 'Mozilla/5.0 (compatible; Hackitty/1.0; personal use)' };
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function get(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: { ...HEADERS, ...options.headers },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res;
}

const iso = v => {
  if (!v) return null;
  const d = new Date(typeof v === 'string' ? v.replace(/^(\d{4}-\d\d-\d\d) /, '$1T') : v);
  return isNaN(d) ? null : d.toISOString();
};
const link = v => {
  if (typeof v !== 'string') return null;
  const s = v.startsWith('//') ? 'https:' + v : v;
  return /^https?:\/\//i.test(s) ? s : null;
};
const clean = v => String(v ?? '').replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });
const country = c => {
  if (!c) return '';
  try { return /^[A-Z]{2}$/.test(c) ? regionNames.of(c) : c; } catch { return c; }
};
const place = (...parts) => [...new Set(parts.map(clean).filter(Boolean))].join(', ');
const team = (min, max) => !max ? null : (max === 1 ? 'Solo' : !min || min === max ? `Team of ${max}` : `Team of ${min}–${max}`);

// Devpost and MLH write ranges as "Oct 27 - Dec 22, 2026", "Dec 20 - 27, 2026",
// "Nov 11, 2026 - Jan 11, 2027" or "Mar 20, 2027". Returns plain YYYY-MM-DD dates.
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
export function parseDateRange(text) {
  const [a, b] = String(text ?? '').split(/\s+[-–]\s+/);
  const read = s => {
    const m = s?.trim().match(/^(?:([A-Za-z]{3})[a-z]*\s+)?(\d{1,2})(?:,\s*(\d{4}))?$/);
    return m && { month: m[1] ? MONTHS.indexOf(m[1].toLowerCase()) : null, day: +m[2], year: m[3] ? +m[3] : null };
  };
  const start = read(a);
  const end = b === undefined ? start : read(b);
  if (!start || !end || start.month == null || start.month < 0 || !end.year) return { start: null, end: null };
  const endMonth = end.month ?? start.month;
  if (endMonth < 0) return { start: null, end: null };
  const fmt = (y, m, d) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return { start: fmt(start.year ?? end.year, start.month, start.day), end: fmt(end.year, endMonth, end.day) };
}

async function devpost() {
  const out = [];
  for (let page = 1, pages = 1; page <= pages && page <= 60; page++) {
    const data = await (await get(`https://devpost.com/api/hackathons?status[]=open&status[]=upcoming&page=${page}`)).json();
    pages = Math.ceil(data.meta.total_count / data.meta.per_page);
    for (const h of data.hackathons) {
      if (h.invite_only) continue;
      const { start, end } = parseDateRange(h.submission_period_dates);
      const online = h.displayed_location?.icon === 'globe';
      const prize = clean(h.prize_amount);
      out.push({
        id: `devpost:${h.id}`, source: 'Devpost', title: clean(h.title), url: link(h.url),
        organizer: clean(h.organization_name), logo: link(h.thumbnail_url),
        mode: online ? 'online' : 'in-person', location: online ? '' : clean(h.displayed_location?.location),
        deadline: end, deadlineKind: 'submission', dateOnly: true,
        regOpens: null, startsAt: start, endsAt: end,
        prize: /[1-9]/.test(prize) ? prize.replace(/\s+/g, ' ') : null,
        team: null, fee: false, tags: (h.themes ?? []).map(t => clean(t.name)),
      });
    }
    await sleep(250);
  }
  return out;
}

async function devfolio() {
  const seen = new Map();
  for (const type of ['application_open', 'upcoming']) {
    for (let from = 0, total = 1; from < total && from < 500; from += 50) {
      const data = await (await get('https://api.devfolio.co/api/search/hackathons', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type, from, size: 50 }),
      })).json();
      total = data.hits.total.value;
      for (const { _source: h } of data.hits.hits) {
        if (h.private) continue;
        const s = h.hackathon_setting ?? {};
        const deadline = iso(s.reg_ends_at);
        seen.set(h.uuid, {
          id: `devfolio:${h.uuid}`, source: 'Devfolio', title: clean(h.name),
          url: link(`https://${s.subdomain || h.slug}.devfolio.co/`),
          organizer: clean(h.hosted_by), logo: link(s.logo),
          mode: h.is_online ? 'online' : 'in-person',
          location: h.is_online ? '' : place(h.city, h.state, country(h.country)) || clean(h.location),
          deadline: deadline ?? iso(h.starts_at), deadlineKind: deadline ? 'registration' : 'start', dateOnly: false,
          regOpens: iso(s.reg_starts_at), startsAt: iso(h.starts_at), endsAt: iso(h.ends_at),
          prize: null, team: team(h.team_min, h.team_size), fee: false,
          tags: [...(h.themes ?? []).map(t => clean(t.name)), ...(s.women_only ? ['Women only'] : [])],
        });
      }
    }
  }
  return [...seen.values()];
}

async function unstop() {
  const seen = new Map();
  for (let page = 1, last = 1; page <= last && page <= 20; page++) {
    const { data } = await (await get(`https://unstop.com/api/public/opportunity/search-result?opportunity=hackathons&oppstatus=open&per_page=100&page=${page}`)).json();
    last = data.last_page;
    for (const h of data.data) {
      const r = h.regnRequirements ?? {};
      const a = h.address_with_country_logo ?? {};
      const online = h.region === 'online';
      const deadline = iso(r.end_regn_dt);
      const cash = (h.prizes ?? []).filter(p => p.cash > 0);
      const oneCurrency = new Set(cash.map(p => p.currencyCode)).size === 1;
      let prize = null;
      if (oneCurrency) {
        const total = cash.reduce((n, p) => n + Number(p.cash), 0);
        try {
          prize = new Intl.NumberFormat('en-IN', { style: 'currency', currency: cash[0].currencyCode, maximumFractionDigits: 0 }).format(total);
        } catch { /* unknown currency code: leave the prize out */ }
      }
      seen.set(h.id, {
        id: `unstop:${h.id}`, source: 'Unstop', title: clean(h.title), url: link(h.seo_url),
        organizer: clean(h.organisation?.name), logo: link(h.logoUrl2),
        mode: online ? 'online' : h.region === 'hybrid' ? 'hybrid' : 'in-person',
        location: online ? '' : place(a.city, a.state, a.country?.name),
        deadline: deadline ?? iso(h.end_date), deadlineKind: deadline ? 'registration' : 'submission', dateOnly: false,
        regOpens: iso(r.start_regn_dt), startsAt: null, endsAt: iso(h.end_date),
        prize, team: team(r.min_team_size, r.max_team_size), fee: Boolean(h.isPaid),
        tags: (h.required_skills ?? []).slice(0, 4).map(s => clean(s.skill_name ?? s.skill)),
      });
    }
    await sleep(250);
  }
  return [...seen.values()];
}

async function mlh() {
  // Seasons are named after the year they end in and roll over in the middle of the year.
  const now = new Date();
  const season = now.getFullYear() + (now.getMonth() >= 6 ? 1 : 0);
  const page = `https://www.mlh.com/seasons/${season}/events`;
  const [html, text] = await Promise.all([page, `${page}.md`].map(async u => (await get(u)).text()));

  // The text version lists every event; the web page has richer details but only for the first few.
  const json = html.match(/<script data-page="app" type="application\/json">([\s\S]*?)<\/script>/);
  const details = new Map((json ? JSON.parse(json[1]).props?.upcomingEvents ?? [] : []).map(e => [e.slug, e]));
  const upcoming = text.split(/^## /m).find(s => s.startsWith('Upcoming Events'));
  if (!upcoming) throw new Error('page layout changed');

  const rows = upcoming.matchAll(/^\| \[(.+?)\]\(https:\/\/www\.mlh\.com\/events\/([^)]+?)(?:\.md)?\) \| (.*?) \| (.*?) \| (.*?) \|\s*$/gm);
  return [...rows].map(([, name, slug, dates, where, format]) => {
    const more = details.get(slug);
    const { start, end } = parseDateRange(dates);
    const online = /online|digital|virtual/i.test(format);
    return {
      id: `mlh:${slug}`, source: 'MLH', title: clean(name.replace(/\\(.)/g, '$1')),
      url: link(more?.websiteUrl) ?? link(`https://www.mlh.com/events/${slug}`),
      organizer: clean(more?.organizationName), logo: link(more?.logoUrl),
      mode: online ? 'online' : /hybrid/i.test(format) ? 'hybrid' : 'in-person',
      location: online ? '' : place(where, country(more?.venueAddress?.country)),
      deadline: start, deadlineKind: 'start', dateOnly: true,
      regOpens: null, startsAt: start, endsAt: end,
      prize: null, team: null, fee: false, tags: more?.customFields?.hackathon_focus ?? [],
    };
  });
}

async function hackerearth() {
  const { response } = await (await get('https://www.hackerearth.com/chrome-extension/events/')).json();
  return response.filter(h => h.url?.includes('/challenges/hackathon/')).map(h => ({
    id: `hackerearth:${new URL(h.url).pathname}`, source: 'HackerEarth', title: clean(h.title), url: link(h.url),
    organizer: '', logo: link(h.thumbnail), mode: 'online', location: '',
    deadline: iso(h.end_utc_tz), deadlineKind: 'submission', dateOnly: false,
    regOpens: null, startsAt: iso(h.start_utc_tz), endsAt: iso(h.end_utc_tz),
    prize: null, team: null, fee: false, tags: [],
  }));
}

export const SOURCES = { Devpost: devpost, Devfolio: devfolio, Unstop: unstop, MLH: mlh, HackerEarth: hackerearth };
