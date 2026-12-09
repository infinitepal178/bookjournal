// Follow-ups: things you said you'd do, and when to ask you about them.
// Stored in .journal/followups.json, with a readable copy in followups.md.

import { addDays, formatDay, formatShort, isoWeek, weekRange } from './dates';

export type FollowUpStatus = 'open' | 'done' | 'partly' | 'not-done' | 'dropped' | 'habit';
export type Adherence = 'full' | 'partial' | 'none';

/** One answer to "Did you do it?". */
export interface Check {
  d: string;
  r: Adherence;
  note?: string;
}

export interface FollowUp {
  /** Stable id; reminders made from the same answer reuse it so edits don't duplicate. */
  id: string;
  text: string;
  people: string[];
  /** Day the promise was made. */
  created: string;
  /** Day to ask about it. */
  due: string;
  /** File it came from, if any. */
  source?: string;
  status: FollowUpStatus;
  /** What actually happened, in your words. */
  outcome?: string;
  closed?: string;
  /** How many times it was pushed back. */
  snoozed?: number;
  /** Renews every N days until it becomes a habit. */
  repeat?: number;
  /** Every answer so far, oldest first. */
  checks?: Check[];
}

/** The habit board: a few focus habits at a time, the rest wait their turn. */
export interface Habits {
  /** How many habits to work on at once (3 to start, up to 5). */
  slots: number;
  /** Follow-up IDs being worked on now, in order. */
  focus: string[];
  /** Follow-up IDs waiting for a free slot, in order. No reminders while waiting. */
  queue: string[];
}

export interface FollowUpFile {
  version: 1;
  items: FollowUp[];
  habits?: Habits;
}

export const FOLLOWUPS_PATH = '.journal/followups.json';
export const FOLLOWUPS_MD_PATH = 'followups.md';

export const STATUS_LABEL: Record<FollowUpStatus, string> = {
  open: 'Open',
  done: 'Done',
  partly: 'Partly',
  'not-done': "Didn't happen",
  dropped: 'Dropped',
  habit: 'Habit built',
};

export const emptyFollowUps = (): FollowUpFile => ({ version: 1, items: [] });

export function parseFollowUps(text: string | null): FollowUpFile {
  if (!text) return emptyFollowUps();
  try {
    const j = JSON.parse(text);
    if (j && Array.isArray(j.items)) {
      const items = j.items.filter((x: Partial<FollowUp>) => x && typeof x.id === 'string' && typeof x.text === 'string' && typeof x.due === 'string');
      const out: FollowUpFile = {
        version: 1,
        items: items.map((x: FollowUp) => ({
          ...x,
          people: Array.isArray(x.people) ? x.people : [],
          status: x.status ?? 'open',
          checks: Array.isArray(x.checks) ? x.checks.filter((c) => c && typeof c.d === 'string' && ['full', 'partial', 'none'].includes(c.r)) : undefined,
          repeat: typeof x.repeat === 'number' && x.repeat >= 1 ? Math.round(x.repeat) : undefined,
        })),
      };
      const h = j.habits;
      if (h && typeof h === 'object') {
        const ids = new Set(out.items.map((i) => i.id));
        const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && ids.has(x)) : []);
        const slots = typeof h.slots === 'number' ? Math.min(5, Math.max(1, Math.round(h.slots))) : 3;
        out.habits = { slots, focus: list(h.focus), queue: list(h.queue) };
      }
      return out;
    }
  } catch {
    /* fall through */
  }
  return emptyFollowUps();
}

const byDue = (a: FollowUp, b: FollowUp) => a.due.localeCompare(b.due) || a.created.localeCompare(b.created);

export function serializeFollowUps(f: FollowUpFile): string {
  const out: FollowUpFile = { version: 1, items: [...f.items].sort(byDue) };
  if (f.habits) out.habits = f.habits;
  return JSON.stringify(out, null, 2) + '\n';
}

/** Apply new or changed follow-ups (matched by id) on top of the latest file. `habits`, when given, replaces the board. */
export function mergeFollowUps(base: FollowUpFile, changes: FollowUp[], habits?: Habits): FollowUpFile {
  const map = new Map(base.items.map((i) => [i.id, i]));
  for (const c of changes) map.set(c.id, c);
  const out: FollowUpFile = { version: 1, items: [...map.values()] };
  const h = habits ?? base.habits;
  if (h) out.habits = h;
  return out;
}

/** Habits waiting for a free slot get no reminders. */
export const isWaiting = (f: FollowUpFile, id: string) => !!f.habits?.queue.includes(id);

/** Open follow-ups whose day has come (or passed), oldest first. */
export const dueFollowUps = (f: FollowUpFile, today: string) => f.items.filter((i) => i.status === 'open' && i.due <= today && !isWaiting(f, i.id)).sort(byDue);
export const upcomingFollowUps = (f: FollowUpFile, today: string) => f.items.filter((i) => i.status === 'open' && i.due > today && !isWaiting(f, i.id)).sort(byDue);
export const closedFollowUps = (f: FollowUpFile) =>
  f.items.filter((i) => i.status !== 'open').sort((a, b) => (b.closed ?? '').localeCompare(a.closed ?? ''));

// ---------- timing ----------

export type When = 'tomorrow' | 'this-week' | 'next-week' | 'two-weeks';

export const WHEN_LABEL: Record<When, string> = {
  tomorrow: 'Tomorrow',
  'this-week': 'End of this week',
  'next-week': 'End of next week',
  'two-weeks': 'In two weeks',
};

/** Sunday that ends the week containing `date`. */
export const endOfWeek = (date: string) => weekRange(isoWeek(date).id).end;

export function dueDate(from: string, when: When): string {
  switch (when) {
    case 'tomorrow':
      return addDays(from, 1);
    case 'this-week': {
      const end = endOfWeek(from);
      return end === from ? addDays(from, 7) : end; // on Sunday, "this week" means the coming one
    }
    case 'next-week':
      return addDays(endOfWeek(from), 7);
    case 'two-weeks':
      return addDays(from, 14);
  }
}

/** "tomorrow", "Sun 30 Nov", "2 days ago" … */
export function describeDue(due: string, today: string): string {
  if (due === today) return 'today';
  if (due === addDays(today, 1)) return 'tomorrow';
  if (due === addDays(today, -1)) return 'yesterday';
  return formatDay(due);
}

// ---------- helpers ----------

export function newFollowUp(text: string, created: string, due: string, people: string[], source?: string, id?: string): FollowUp {
  return {
    id: id ?? `${created}-${Math.random().toString(36).slice(2, 8)}`,
    text: text.trim(),
    people,
    created,
    due,
    source,
    status: 'open',
  };
}

/** Names from your people list that appear in the text, e.g. "Call Priya" → [Priya]. */
export function detectPeople(text: string, known: string[]): string[] {
  return known.filter((p) => new RegExp(`(^|[^\\p{L}])${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}])`, 'iu').test(text));
}

export const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);

/** Link that opens Google Calendar with an all-day reminder filled in. */
export function calendarLink(f: FollowUp): string {
  const d = f.due.replace(/-/g, '');
  const next = addDays(f.due, 1).replace(/-/g, '');
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: `Follow up: ${f.text}`,
    dates: `${d}/${next}`,
    details: `From your journal on ${formatShort(f.created)}. Open your learning journal to note how it went.`,
  });
  return `https://calendar.google.com/calendar/render?${params}`;
}

/** Human-readable followups.md, regenerated on every change. */
export function renderFollowUpsMd(f: FollowUpFile): string {
  const byId = new Map(f.items.map((i) => [i.id, i]));
  const h = f.habits;
  const inBoard = new Set([...(h?.focus ?? []), ...(h?.queue ?? [])]);
  const open = f.items.filter((i) => i.status === 'open' && !inBoard.has(i.id)).sort(byDue);
  const closed = closedFollowUps(f).filter((i) => i.status !== 'habit');
  const built = f.items.filter((i) => i.status === 'habit').sort((a, b) => (b.closed ?? '').localeCompare(a.closed ?? ''));
  const who = (i: FollowUp) => (i.people.length ? ` (with ${i.people.join(', ')})` : '');
  const marks = (i: FollowUp) => (i.checks?.length ? ` · ${i.checks.map((c) => (c.r === 'full' ? '●' : c.r === 'partial' ? '◐' : '○')).join('')}` : '');
  const every = (i: FollowUp) => (i.repeat ? `every ${i.repeat === 1 ? 'day' : i.repeat === 7 ? 'week' : `${i.repeat} days`}` : '');
  const lines = ['# Follow-ups', '', '_Written by the Learning journal app. Things I said I would do, and what happened. ● full · ◐ partial · ○ none._', ''];
  if (h) {
    lines.push(`## Focus habits (${h.focus.length} of ${h.slots})`, '');
    if (!h.focus.length) lines.push('None yet.');
    for (const id of h.focus) {
      const i = byId.get(id);
      if (i) lines.push(`- [ ] ${i.text}: ${every(i)}, next ${formatShort(i.due)}${marks(i)}`);
    }
    lines.push('', '## Up next', '');
    if (!h.queue.length) lines.push('Nothing waiting.');
    h.queue.forEach((id, n) => {
      const i = byId.get(id);
      if (i) lines.push(`${n + 1}. ${i.text}${i.repeat ? ` (${every(i)})` : ''}`);
    });
    lines.push('', '## Habits built', '');
    if (!built.length) lines.push('None yet.');
    for (const i of built) lines.push(`- [x] ${i.text}: built ${i.closed ? formatShort(i.closed) : ''}${marks(i)}`);
    lines.push('');
  }
  lines.push('## Open', '');
  if (!open.length) lines.push('Nothing open.');
  for (const i of open) lines.push(`- [ ] ${i.text}${who(i)}: ask on ${formatShort(i.due)}${i.repeat ? ` · renews ${every(i)}` : ''} · from ${formatShort(i.created)}${marks(i)}`);
  lines.push('', '## Closed', '');
  if (!closed.length) lines.push('Nothing closed yet.');
  for (const i of closed) {
    const mark = i.status === 'done' ? 'x' : ' ';
    lines.push(`- [${mark}] ${i.text}${who(i)}: **${STATUS_LABEL[i.status]}**${i.closed ? ` on ${formatShort(i.closed)}` : ''}${i.outcome ? `. ${i.outcome.replace(/\s*\n\s*/g, ' ')}` : ''}${marks(i)}`);
  }
  if (!h && built.length) {
    lines.push('', '## Habits built', '');
    for (const i of built) lines.push(`- [x] ${i.text}${marks(i)}`);
  }
  return lines.join('\n') + '\n';
}
