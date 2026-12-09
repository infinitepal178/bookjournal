// Commitments: answering "Did you do it?" and the habit board.
//
// Every "start" / "stop" you write is a commitment. When it comes due you say
// how it went (full / partial / none) and what happens next:
//   resolve  – a one-time thing: close it
//   again    – ask me once more in N days
//   renew    – always renew: it becomes a habit you're working on
//   keep     – (habits) keep renewing on its cadence
//   habit    – (habits) it's a habit now: it moves to "built" and the next
//              habit waiting in "Up next" takes its slot
// The board holds `slots` focus habits (3 to start, up to 5). Habits waiting in
// the queue get no reminders until a slot frees up.

import { addDays } from './dates';
import { newFollowUp, type Adherence, type FollowUp, type FollowUpFile, type FollowUpStatus, type Habits } from './followups';

export type Kind = 'start' | 'stop' | 'other';
export type Next = 'resolve' | 'again' | 'renew' | 'keep' | 'habit';

export interface Answer {
  result: Adherence;
  note?: string;
  next: Next;
  /** Days until the next ask (again), or the cadence (renew). */
  days?: number;
}

/** Full answers in a row that suggest "it's a habit now". */
export const HABIT_GOAL = 5;
export const DEFAULT_SLOTS = 3;
export const MAX_SLOTS = 5;
export const CADENCES = [1, 3, 7];

export const RESULT_LABEL: Record<Adherence, string> = { full: 'Full', partial: 'Partial', none: 'None' };

/** "Start: Phone in another room" → { kind: 'start', what: 'Phone in another room' } */
export function kindOf(f: Pick<FollowUp, 'text'>): { kind: Kind; what: string } {
  const m = /^(start|stop)\s*:\s*/i.exec(f.text);
  return m ? { kind: m[1].toLowerCase() as Kind, what: f.text.slice(m[0].length) } : { kind: 'other', what: f.text };
}

export const cadenceLabel = (days: number) => (days === 1 ? 'every day' : days === 7 ? 'every week' : days === 14 ? 'every 2 weeks' : `every ${days} days`);

/** Full answers at the end of the history. */
export function streak(f: Pick<FollowUp, 'checks'>): number {
  let n = 0;
  for (const c of [...(f.checks ?? [])].reverse()) {
    if (c.r !== 'full') break;
    n++;
  }
  return n;
}

export const emptyHabits = (slots = DEFAULT_SLOTS): Habits => ({ slots, focus: [], queue: [] });

const without = (h: Habits, id: string): Habits => ({ ...h, focus: h.focus.filter((x) => x !== id), queue: h.queue.filter((x) => x !== id) });

function setItem(file: FollowUpFile, item: FollowUp): FollowUpFile {
  return { ...file, items: file.items.map((i) => (i.id === item.id ? item : i)) };
}

/** Move habits from Up next into free focus slots. They start counting from today. */
export function fillSlots(file: FollowUpFile, today: string): FollowUpFile {
  if (!file.habits) return file;
  const h = { ...file.habits, focus: [...file.habits.focus], queue: [...file.habits.queue] };
  let out = file;
  while (h.focus.length < h.slots && h.queue.length) {
    const id = h.queue.shift()!;
    h.focus.push(id);
    const item = out.items.find((i) => i.id === id);
    if (item) out = setItem(out, { ...item, status: 'open', closed: undefined, due: addDays(today, item.repeat ?? 3) });
  }
  return { ...out, habits: h };
}

/** Put a renewing commitment on the board: into focus if there's room, else at the end of Up next. */
export function addToBoard(file: FollowUpFile, id: string, front = false): { file: FollowUpFile; where: 'focus' | 'queue'; position: number } {
  const h = without(file.habits ?? emptyHabits(), id);
  if (h.focus.length < h.slots) {
    h.focus = [...h.focus, id];
    return { file: { ...file, habits: h }, where: 'focus', position: h.focus.length };
  }
  h.queue = front ? [id, ...h.queue] : [...h.queue, id];
  return { file: { ...file, habits: h }, where: 'queue', position: front ? 1 : h.queue.length };
}

/** Where "always renew" would put this commitment, for the label on the choice. */
export function boardPreview(file: FollowUpFile, id: string): { where: 'focus' | 'queue' | 'already'; position: number } {
  const h = file.habits ?? emptyHabits();
  if (h.focus.includes(id)) return { where: 'already', position: h.focus.indexOf(id) + 1 };
  if (h.focus.length < h.slots) return { where: 'focus', position: h.focus.length + 1 };
  return { where: 'queue', position: h.queue.length + 1 };
}

const closedStatus = (r: Adherence): FollowUpStatus => (r === 'full' ? 'done' : r === 'partial' ? 'partly' : 'not-done');

/** Apply one answer. Returns the whole updated file (board included). */
export function applyAnswer(file: FollowUpFile, id: string, a: Answer, today: string): FollowUpFile {
  const item = file.items.find((i) => i.id === id);
  if (!item) return file;
  const base: FollowUp = { ...item, checks: [...(item.checks ?? []), { d: today, r: a.result, ...(a.note?.trim() ? { note: a.note.trim() } : {}) }] };
  const outcome = a.note?.trim() || item.outcome;
  switch (a.next) {
    case 'resolve':
    case 'habit': {
      const done: FollowUp = { ...base, status: a.next === 'habit' ? 'habit' : closedStatus(a.result), closed: today, outcome };
      const out = setItem(file, done);
      return out.habits ? fillSlots({ ...out, habits: without(out.habits, id) }, today) : out;
    }
    case 'again':
      return setItem(file, { ...base, due: addDays(today, a.days ?? 7), snoozed: (item.snoozed ?? 0) + 1 });
    case 'keep':
      return setItem(file, { ...base, due: addDays(today, item.repeat ?? a.days ?? 3) });
    case 'renew': {
      const days = a.days ?? item.repeat ?? 3;
      const out = setItem(file, { ...base, repeat: days, due: addDays(today, days) });
      return file.habits?.focus.includes(id) ? out : addToBoard(out, id).file;
    }
  }
}

/** Items whose JSON differs between two versions of the file (what a save must write). */
export function changedItems(before: FollowUpFile, after: FollowUpFile): FollowUp[] {
  const old = new Map(before.items.map((i) => [i.id, JSON.stringify(i)]));
  return after.items.filter((i) => old.get(i.id) !== JSON.stringify(i));
}

// ---------- board editing (the Habits screen) ----------

/** Change how many habits you work on at once. Extras go back to the front of Up next. */
export function setSlots(file: FollowUpFile, slots: number, today: string): FollowUpFile {
  const n = Math.min(MAX_SLOTS, Math.max(1, slots));
  const h = file.habits ?? emptyHabits(n);
  const keep = h.focus.slice(0, n);
  const extra = h.focus.slice(n);
  return fillSlots({ ...file, habits: { slots: n, focus: keep, queue: [...extra, ...h.queue] } }, today);
}

/** Move an ID one place up or down within its list. */
export function move(file: FollowUpFile, id: string, dir: -1 | 1): FollowUpFile {
  if (!file.habits) return file;
  const h = { ...file.habits };
  for (const key of ['focus', 'queue'] as const) {
    const list = [...h[key]];
    const i = list.indexOf(id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) continue;
    [list[i], list[j]] = [list[j], list[i]];
    h[key] = list;
  }
  return { ...file, habits: h };
}

/** Move a focus habit to the front of Up next (and fill its slot), or an Up next habit into focus (swapping out the last focus habit if full). */
export function toggleFocus(file: FollowUpFile, id: string, today: string): FollowUpFile {
  const h = file.habits ?? emptyHabits();
  if (h.focus.includes(id)) {
    const rest = { ...h, focus: h.focus.filter((x) => x !== id), queue: [id, ...h.queue.filter((x) => x !== id)] };
    // Fill from the queue, skipping the one we just moved out.
    const queue = rest.queue.slice(1);
    const filled = fillSlots({ ...file, habits: { ...rest, queue } }, today);
    return { ...filled, habits: { ...filled.habits!, queue: [id, ...filled.habits!.queue] } };
  }
  const q = h.queue.filter((x) => x !== id);
  let focus = [...h.focus, id];
  let queue = q;
  if (focus.length > h.slots) {
    const out = focus[focus.length - 2];
    focus = focus.filter((x) => x !== out);
    queue = [out, ...q];
  }
  const item = file.items.find((i) => i.id === id);
  const items = item ? setItem(file, { ...item, due: addDays(today, item.repeat ?? 3) }).items : file.items;
  return { ...file, items, habits: { ...h, focus, queue } };
}

/** Start working on a habit again (a built one that's slipping, or a closed commitment). */
export function recycle(file: FollowUpFile, id: string, today: string, days?: number): FollowUpFile {
  const item = file.items.find((i) => i.id === id);
  if (!item) return file;
  const repeat = days ?? item.repeat ?? 3;
  const out = setItem(file, { ...item, status: 'open', closed: undefined, repeat, due: addDays(today, repeat) });
  return addToBoard(out, id, true).file;
}

/** Mark a habit as built without a check-in (from the Habits screen). Its slot goes to the next one waiting. */
export function buildHabit(file: FollowUpFile, id: string, today: string): FollowUpFile {
  const item = file.items.find((i) => i.id === id);
  if (!item) return file;
  const out = setItem(file, { ...item, status: 'habit', closed: today });
  return out.habits ? fillSlots({ ...out, habits: without(out.habits, id) }, today) : out;
}

/** Take a habit off the board without building it ("stop working on this"). */
export function dropHabit(file: FollowUpFile, id: string, today: string): FollowUpFile {
  const item = file.items.find((i) => i.id === id);
  if (!item) return file;
  const out = setItem(file, { ...item, status: 'dropped', closed: today });
  return out.habits ? fillSlots({ ...out, habits: without(out.habits, id) }, today) : out;
}

/** A brand-new habit you type in. */
export function newHabit(file: FollowUpFile, text: string, kind: 'start' | 'stop', days: number, today: string): FollowUpFile {
  const f = { ...newFollowUp(`${kind === 'stop' ? 'Stop' : 'Start'}: ${text.trim()}`, today, addDays(today, days), [], undefined, `habit-${today}-${Math.random().toString(36).slice(2, 6)}`), repeat: days };
  return addToBoard({ ...file, items: [...file.items, f] }, f.id).file;
}

/** Turn an open one-time commitment into a habit on the board. */
export function makeHabit(file: FollowUpFile, id: string, days: number, today: string): FollowUpFile {
  const item = file.items.find((i) => i.id === id);
  if (!item) return file;
  return addToBoard(setItem(file, { ...item, repeat: days, due: addDays(today, days) }), id).file;
}

// ---------- the 15-day view ----------

export interface Groups {
  late: FollowUp[];
  today: FollowUp[];
  soon: FollowUp[];
  later: FollowUp[];
  closed: FollowUp[];
}

export function groupsFor(file: FollowUpFile, today: string, days = 15): Groups {
  const waiting = new Set(file.habits?.queue ?? []);
  const open = file.items.filter((i) => i.status === 'open' && !waiting.has(i.id)).sort((a, b) => a.due.localeCompare(b.due) || a.created.localeCompare(b.created));
  const end = addDays(today, days);
  return {
    late: open.filter((i) => i.due < today),
    today: open.filter((i) => i.due === today),
    soon: open.filter((i) => i.due > today && i.due <= end),
    later: open.filter((i) => i.due > end),
    closed: file.items.filter((i) => i.status !== 'open').sort((a, b) => (b.closed ?? '').localeCompare(a.closed ?? '')),
  };
}
