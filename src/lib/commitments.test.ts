import { describe, expect, it } from 'vitest';
import { createFakeGitHub } from '../../tests/fake-github.mjs';
import {
  addToBoard,
  applyAnswer,
  boardPreview,
  changedItems,
  dropHabit,
  emptyHabits,
  groupsFor,
  kindOf,
  makeHabit,
  move,
  newHabit,
  recycle,
  setSlots,
  streak,
  toggleFocus,
} from './commitments';
import { dueFollowUps, emptyFollowUps, newFollowUp, parseFollowUps, renderFollowUpsMd, serializeFollowUps, type FollowUpFile } from './followups';
import { GitHub } from './github';
import { Journal } from './journal';

// Made-up commitments.
const T = '2026-12-09';
const f = (id: string, text: string, due: string, extra = {}) => ({ ...newFollowUp(text, '2026-12-01', due, [], undefined, id), ...extra });
const file = (...items: ReturnType<typeof f>[]): FollowUpFile => ({ version: 1, items });

describe('commitments', () => {
  it('reads the kind from the text', () => {
    expect(kindOf({ text: 'Start: Phone in another room' })).toEqual({ kind: 'start', what: 'Phone in another room' });
    expect(kindOf({ text: 'stop:checking chat' })).toEqual({ kind: 'stop', what: 'checking chat' });
    expect(kindOf({ text: 'Call the bank' }).kind).toBe('other');
  });

  it('resolves a one-time commitment with how it went', () => {
    const out = applyAnswer(file(f('a', 'Stop: chat first hour', '2026-12-07')), 'a', { result: 'partial', note: 'Two of five days.', next: 'resolve' }, T);
    expect(out.items[0]).toMatchObject({ status: 'partly', closed: T, outcome: 'Two of five days.', checks: [{ d: T, r: 'partial', note: 'Two of five days.' }] });
    expect(dueFollowUps(out, T)).toEqual([]);
  });

  it('asks once more after N days', () => {
    const out = applyAnswer(file(f('a', 'Start: x', T)), 'a', { result: 'none', next: 'again', days: 3 }, T);
    expect(out.items[0]).toMatchObject({ status: 'open', due: '2026-12-12', snoozed: 1 });
  });

  it('always renew puts it on the board: focus while there is room, then Up next', () => {
    let fl = file(f('a', 'Start: a', T), f('b', 'Start: b', T), f('c', 'Start: c', T), f('d', 'Start: d', T));
    for (const id of ['a', 'b', 'c']) fl = applyAnswer(fl, id, { result: 'full', next: 'renew', days: 1 }, T);
    expect(boardPreview(fl, 'd')).toEqual({ where: 'queue', position: 1 });
    fl = applyAnswer(fl, 'd', { result: 'partial', next: 'renew', days: 7 }, T);
    expect(fl.habits).toEqual({ slots: 3, focus: ['a', 'b', 'c'], queue: ['d'] });
    expect(fl.items.find((i) => i.id === 'a')).toMatchObject({ repeat: 1, due: '2026-12-10' });
    // Waiting habits get no reminders.
    expect(dueFollowUps({ ...fl, items: fl.items.map((i) => ({ ...i, due: T })) }, T).map((i) => i.id)).toEqual(['a', 'b', 'c']);
    expect(groupsFor(fl, T).soon.map((i) => i.id)).toEqual(['a', 'b', 'c']);
  });

  it('building a habit frees its slot for the next one waiting', () => {
    let fl: FollowUpFile = { ...file(f('a', 'Start: a', T, { repeat: 1 }), f('b', 'Start: b', T, { repeat: 1 }), f('c', 'Start: c', '2026-12-20', { repeat: 7 })), habits: { slots: 2, focus: ['a', 'b'], queue: ['c'] } };
    fl = applyAnswer(fl, 'a', { result: 'full', next: 'habit' }, T);
    expect(fl.items.find((i) => i.id === 'a')).toMatchObject({ status: 'habit', closed: T });
    expect(fl.habits).toEqual({ slots: 2, focus: ['b', 'c'], queue: [] });
    expect(fl.items.find((i) => i.id === 'c')?.due).toBe('2026-12-16'); // starts counting today
    fl = applyAnswer(fl, 'b', { result: 'full', next: 'keep' }, T);
    expect(fl.items.find((i) => i.id === 'b')?.due).toBe('2026-12-10');
  });

  it('counts full answers in a row', () => {
    expect(streak({ checks: [{ d: '1', r: 'none' }, { d: '2', r: 'full' }, { d: '3', r: 'full' }] })).toBe(2);
    expect(streak({ checks: [{ d: '1', r: 'full' }, { d: '2', r: 'partial' }] })).toBe(0);
    expect(streak({})).toBe(0);
  });

  it('edits the board: slots, order, swap, recycle, drop, new habits', () => {
    let fl: FollowUpFile = { ...file(f('a', 'Start: a', T, { repeat: 1 }), f('b', 'Start: b', T, { repeat: 1 }), f('c', 'Start: c', T, { repeat: 1 }), f('d', 'Start: d', T)), habits: { slots: 3, focus: ['a', 'b', 'c'], queue: [] } };
    fl = setSlots(fl, 2, T);
    expect(fl.habits).toEqual({ slots: 2, focus: ['a', 'b'], queue: ['c'] });
    fl = setSlots(fl, 5, T);
    expect(fl.habits).toEqual({ slots: 5, focus: ['a', 'b', 'c'], queue: [] });
    fl = setSlots(fl, 3, T);
    fl = move(fl, 'c', -1);
    expect(fl.habits!.focus).toEqual(['a', 'c', 'b']);
    fl = makeHabit(fl, 'd', 3, T);
    expect(fl.habits!.queue).toEqual(['d']);
    fl = toggleFocus(fl, 'd', T); // full: swaps out the last focus habit
    expect(fl.habits).toEqual({ slots: 3, focus: ['a', 'c', 'd'], queue: ['b'] });
    fl = toggleFocus(fl, 'a', T); // out of focus: b moves in, a waits first in line
    expect(fl.habits).toEqual({ slots: 3, focus: ['c', 'd', 'b'], queue: ['a'] });
    fl = applyAnswer(fl, 'c', { result: 'full', next: 'habit' }, T);
    expect(fl.habits!.focus).toEqual(['d', 'b', 'a']);
    fl = recycle(fl, 'c', T); // a built habit that slipped goes back, first in line
    expect(fl.items.find((i) => i.id === 'c')).toMatchObject({ status: 'open', closed: undefined });
    expect(fl.habits!.queue).toEqual(['c']);
    fl = dropHabit(fl, 'b', T);
    expect(fl.habits).toEqual({ slots: 3, focus: ['d', 'a', 'c'], queue: [] });
    fl = newHabit(fl, 'Recall before re-reading', 'start', 7, T);
    const added = fl.items[fl.items.length - 1];
    expect(added).toMatchObject({ text: 'Start: Recall before re-reading', repeat: 7, due: '2026-12-16' });
    expect(fl.habits!.queue).toEqual([added.id]);
  });

  it('starts a board the first time something is renewed', () => {
    const out = addToBoard(emptyFollowUps(), 'x');
    expect(out).toMatchObject({ where: 'focus', position: 1 });
    expect(out.file.habits).toEqual({ ...emptyHabits(), focus: ['x'] });
  });

  it('round-trips the board and history, and keeps old files readable', () => {
    let fl = file(f('a', 'Start: a', T), f('b', 'Stop: b', T));
    fl = applyAnswer(fl, 'a', { result: 'full', next: 'renew', days: 3 }, T);
    fl = applyAnswer(fl, 'b', { result: 'none', note: 'Slipped.', next: 'resolve' }, T);
    const back = parseFollowUps(serializeFollowUps(fl));
    const byId = (x: FollowUpFile) => ({ ...x, items: [...x.items].sort((p, q) => p.id.localeCompare(q.id)) });
    expect(byId(back)).toEqual(byId(JSON.parse(JSON.stringify(fl))));
    expect(parseFollowUps('{"items":[{"id":"x","text":"t","due":"2026-01-01"}],"habits":{"slots":9,"focus":["x","ghost"]}}').habits).toEqual({ slots: 5, focus: ['x'], queue: [] });
    const md = renderFollowUpsMd(fl);
    expect(md).toContain('## Focus habits (1 of 3)');
    expect(md).toContain('- [ ] Start: a: every 3 days, next Sat 12 Dec 2026 · ●');
    expect(md).toContain("- [ ] Stop: b: **Didn't happen** on Wed 9 Dec 2026. Slipped. · ○");
    expect(changedItems(file(f('a', 'Start: a', T), f('b', 'Stop: b', T)), fl).map((i) => i.id)).toEqual(['a', 'b']);
  });

  it('saves answers and the board in one commit', async () => {
    const fake = createFakeGitHub();
    const gh = new GitHub('me', 'bookjournal-data', 'tok', fake.fetch);
    const j = new Journal(gh, 'main', 'https://github.com/me/bookjournal-data');
    const before = file(f('a', 'Start: a', T));
    await j.saveFollowUps(before.items);
    const after = applyAnswer(before, 'a', { result: 'full', next: 'renew', days: 1 }, T);
    const saved = await j.saveFollowUps(changedItems(before, after), 'commitments: 1 reviewed', after.habits);
    expect(saved.habits?.focus).toEqual(['a']);
    expect(fake.commitMessages()[0]).toBe('commitments: 1 reviewed');
    expect(parseFollowUps(fake.file('.journal/followups.json')).items[0]).toMatchObject({ repeat: 1, checks: [{ d: T, r: 'full' }] });
    expect(fake.file('followups.md')).toContain('## Focus habits (1 of 3)');
  });
});
