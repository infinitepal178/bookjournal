// Commitments tab (prototype option B + a habit board):
// - your focus habits (3 to start, up to 5) at the top
// - "Review N now": one commitment per screen, then one commit
// - the next 15 days as a strip, what's coming up, and what's closed
// - #commitments/habits: pick and manage your focus habits

import { useEffect, useMemo, useState } from 'react';
import type { Go, UpdateOverview } from '../App';
import { type ToastState } from '../components/ui';
import {
  CADENCES,
  HABIT_GOAL,
  MAX_SLOTS,
  RESULT_LABEL,
  applyAnswer,
  boardPreview,
  buildHabit,
  cadenceLabel,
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
  type Answer,
  type Next,
} from '../lib/commitments';
import { addDays, dateKey, daysBetween, formatDay } from '../lib/dates';
import { classifyPath } from '../lib/entries';
import { STATUS_LABEL, calendarLink, describeDue, type Adherence, type FollowUp, type FollowUpFile } from '../lib/followups';
import { explainError } from '../lib/github';
import type { Journal, Overview } from '../lib/journal';
import { clearDraft, loadDraft, saveDraft } from '../lib/store';

interface Props {
  journal: Journal;
  overview: Overview;
  sub: string;
  update: UpdateOverview;
  toast: (t: ToastState) => void;
  go: Go;
}

const DAYS = 15;
const pl = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** "from The Patient Mind" / "from your weekly review, week 47" */
function sourceLabel(f: FollowUp, o: Overview): string {
  if (!f.source) return '';
  const c = classifyPath(f.source);
  if (c?.kind === 'learning') {
    const e = o.index.entries[`${c.date}/${c.slug}`];
    const s = e && o.index.sources[e.source];
    return s ? s.title : '';
  }
  if (c?.kind === 'weekly') return `weekly review, week ${Number(c.week.slice(6))}`;
  return '';
}

function Kind({ f }: { f: FollowUp }) {
  const { kind } = kindOf(f);
  return kind === 'other' ? null : <span className={`kind ${kind}`}>{kind}</span>;
}

function Dots({ f, last = 6 }: { f: FollowUp; last?: number }) {
  const checks = (f.checks ?? []).slice(-last);
  if (!checks.length) return null;
  return (
    <span className="dots" aria-label={`Last answers: ${checks.map((c) => RESULT_LABEL[c.r]).join(', ')}`}>
      {checks.map((c, i) => (
        <i key={i} className={`d ${c.r}`} />
      ))}
    </span>
  );
}

export function Commitments(props: Props) {
  const [mode, ...rest] = props.sub.split('/');
  if (mode === 'review') return <ReviewFlow {...props} only={rest.join('/') || undefined} />;
  if (mode === 'habits') return <HabitBoard {...props} />;
  return <Home {...props} />;
}

// ---------- the tab ----------

function Home({ overview, go }: Props) {
  const today = dateKey();
  const file = overview.followUps;
  const g = useMemo(() => groupsFor(file, today, DAYS), [file, today]);
  const [sel, setSel] = useState<string | null>(null);
  const due = [...g.late, ...g.today];
  const upcoming = sel ? [...g.today, ...g.soon].filter((f) => f.due === sel) : g.soon;
  const byDay = new Map<string, number>();
  for (const f of [...g.today, ...g.soon]) byDay.set(f.due, (byDay.get(f.due) ?? 0) + 1);

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="page-head" style={{ marginBottom: 0 }}>
        <span className="kicker">Commitments</span>
        <h1 className="title">Your next 15 days</h1>
      </div>

      <div className="two-col">
        <div className="stack" style={{ gap: 16 }}>
          {/* When something is due, reviewing it is the tab's first job. */}
          {due.length > 0 && (
            <div className="card raised stack">
              <div>
                <h2 style={{ fontSize: 20 }}>{due.length} to review now</h2>
                <span className="small muted">
                  {[g.late.length && `${g.late.length} unresolved`, g.today.length && `${g.today.length} due today`].filter(Boolean).join(', ')} · about {Math.max(1, Math.round(due.length * 0.4))} min
                </span>
              </div>
              <button className="btn primary wide" onClick={() => go('commitments', 'review')}>
                Review {due.length} now
              </button>
            </div>
          )}
          <HabitWidget overview={overview} go={go} />
          {due.length === 0 && <div className="card small muted">Nothing to review right now.</div>}

          <div className="strip" role="group" aria-label="Next 15 days">
            {Array.from({ length: DAYS }, (_, i) => {
              const d = addDays(today, i);
              const n = byDay.get(d) ?? 0;
              return (
                <button key={d} className={`day${i === 0 ? ' today' : ''}`} aria-pressed={sel === d} aria-label={`${formatDay(d)}: ${n} due`} onClick={() => setSel(sel === d ? null : d)}>
                  <span className="w">{['S', 'M', 'T', 'W', 'T', 'F', 'S'][new Date(`${d}T12:00:00`).getDay()]}</span>
                  <span className="n">{Number(d.slice(8))}</span>
                  <i className={n ? undefined : 'none'} />
                </button>
              );
            })}
          </div>
        </div>

        <div className="stack" style={{ gap: 10 }}>
          <div className="spread">
            <h2 className="section-label">{sel ? `Due ${describeDue(sel, today)}` : `Coming up · to ${formatDay(addDays(today, DAYS))}`}</h2>
            {sel && (
              <button className="link" onClick={() => setSel(null)}>
                Show all
              </button>
            )}
          </div>
          {upcoming.length ? upcoming.map((f) => <Row key={f.id} f={f} overview={overview} go={go} />) : <p className="small muted" style={{ margin: 0 }}>Nothing due{sel ? ' that day' : ''}.</p>}
          {!sel && g.later.length > 0 && (
            <>
              <h2 className="section-label">Later</h2>
              {g.later.map((f) => (
                <Row key={f.id} f={f} overview={overview} go={go} />
              ))}
            </>
          )}
          <h2 className="section-label">Closed</h2>
          {g.closed.length ? (
            g.closed.slice(0, 40).map((f) => (
              <div key={f.id} className="card closed-row">
                <div className="spread" style={{ flexWrap: 'nowrap', alignItems: 'flex-start' }}>
                  <span className="small" style={{ overflowWrap: 'anywhere' }}>
                    <Kind f={f} /> {kindOf(f).what}
                  </span>
                  <span className={`status status-${f.status}`}>{STATUS_LABEL[f.status]}</span>
                </div>
                {f.outcome && <p className="small pre" style={{ margin: '4px 0 0' }}>{f.outcome}</p>}
                <div className="tiny muted" style={{ marginTop: 2 }}>
                  {f.closed ? `closed ${formatDay(f.closed)}` : ''} <Dots f={f} />
                </div>
              </div>
            ))
          ) : (
            <p className="small muted" style={{ margin: 0 }}>
              Answers you close appear here with what happened.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

function Row({ f, overview, go }: { f: FollowUp; overview: Overview; go: Go }) {
  const today = dateKey();
  const src = sourceLabel(f, overview);
  return (
    <div className="card stack" style={{ gap: 4, padding: 14 }}>
      <div className="spread" style={{ flexWrap: 'nowrap' }}>
        <span>
          <Kind f={f} /> {f.repeat ? <span className="renew">↻ {cadenceLabel(f.repeat)}</span> : null}
        </span>
        <Dots f={f} />
      </div>
      <div className="fu-text">{kindOf(f).what}</div>
      <div className="tiny muted">
        {src ? `from ${src} · ` : ''}ask {describeDue(f.due, today)}
      </div>
      <div className="row">
        <button className="link" onClick={() => go('commitments', `review/${f.id}`)}>
          Answer now
        </button>
        <a className="link" href={calendarLink(f)} target="_blank" rel="noreferrer noopener">
          Add to Google Calendar ↗
        </a>
      </div>
    </div>
  );
}

/** The small habit board at the top of the tab. */
export function HabitWidget({ overview, go }: { overview: Overview; go: Go }) {
  const today = dateKey();
  const file = overview.followUps;
  const h = file.habits;
  const byId = new Map(file.items.map((i) => [i.id, i]));
  if (!h)
    return (
      <div className="card habit-card stack" style={{ gap: 8 }}>
        <h2>Focus habits</h2>
        <p className="small muted" style={{ margin: 0 }}>
          Pick 3 habits to work on (you can go up to 5). Each comes back on its own cadence. When one sticks, mark it built and the next one in line moves in.
        </p>
        <button className="btn primary" onClick={() => go('commitments', 'habits')}>
          Choose your habits
        </button>
      </div>
    );
  const built = file.items.filter((i) => i.status === 'habit').length;
  const focus = h.focus.map((id) => byId.get(id)).filter((x): x is FollowUp => !!x);
  return (
    <div className="card habit-card stack" style={{ gap: 10 }}>
      <div className="spread">
        <h2>
          Focus habits · {focus.length} of {h.slots}
        </h2>
        <a className="link accent" href="#commitments/habits">
          Manage
        </a>
      </div>
      {focus.map((f) => {
        const s = streak(f);
        return (
          <div key={f.id} className="habit-row">
            <div className="spread" style={{ flexWrap: 'nowrap', alignItems: 'flex-start' }}>
              <b className="small" style={{ overflowWrap: 'anywhere' }}>
                {kindOf(f).what}
              </b>
              <Dots f={f} last={5} />
            </div>
            <div className="meter">
              <span className="tiny muted">
                {f.repeat ? cadenceLabel(f.repeat) : ''} · next {describeDue(f.due, today)}
              </span>
              <div className="progress" aria-hidden="true">
                <b style={{ width: `${Math.min(100, (s / HABIT_GOAL) * 100)}%` }} />
              </div>
              <span className="tiny" style={{ fontWeight: 650 }}>
                {s >= HABIT_GOAL ? 'built?' : `${s}/${HABIT_GOAL}`}
              </span>
            </div>
          </div>
        );
      })}
      {h.slots > focus.length && (
        <a className="habit-empty" href="#commitments/habits">
          + Pick {h.slots - focus.length === 1 ? 'a habit' : 'habits'} · {pl(h.slots - focus.length, 'slot')} free
        </a>
      )}
      <div className="tiny muted">
        Up next: {h.queue.length} · Built: {built} · {HABIT_GOAL} full in a row suggests it's built
      </div>
    </div>
  );
}

// ---------- review flow: one per screen ----------

interface Draft {
  ids: string[];
  i: number;
  answers: Record<string, Answer>;
}

function ReviewFlow({ journal, overview, update, toast, go, only }: Props & { only?: string }) {
  const today = dateKey();
  const file = overview.followUps;
  const draftKey = `commitments.${today}`;
  const [d, setD] = useState<Draft>(() => {
    const g = groupsFor(file, today, DAYS);
    const ids = only ? [only] : [...g.late, ...g.today].map((f) => f.id);
    const stored = loadDraft<Draft>(draftKey);
    if (stored && !only && stored.ids.join() === ids.join()) return stored;
    return { ids, i: 0, answers: {} };
  });
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<{ n: number; lines: string[] } | null>(null);

  useEffect(() => {
    if (!done && Object.keys(d.answers).length) saveDraft(draftKey, d);
  }, [d, done, draftKey]);

  // The board as it will be after the answers so far, so "always renew" can say where it lands.
  const preview = useMemo(() => {
    let f: FollowUpFile = file;
    for (const id of d.ids.slice(0, d.i)) if (d.answers[id]) f = applyAnswer(f, id, d.answers[id], today);
    return f;
  }, [file, d, today]);

  if (done)
    return (
      <div className="flow">
        <div className="done">
          <div className="big" aria-hidden="true">
            ✓
          </div>
          <h1 className="title">Reviewed {done.n}</h1>
          <div className="stack small" style={{ gap: 4, maxWidth: 420 }}>
            {done.lines.map((l, i) => (
              <span key={i} className="muted">
                {l}
              </span>
            ))}
          </div>
        </div>
        <div className="flow-foot">
          <button className="btn primary" onClick={() => go('commitments')}>
            Done
          </button>
        </div>
      </div>
    );

  const id = d.ids[d.i];
  const f = file.items.find((x) => x.id === id);
  if (!f)
    return (
      <div className="narrow stack">
        <p className="muted">Nothing to review.</p>
        <button className="btn" onClick={() => go('commitments')}>
          Back
        </button>
      </div>
    );

  const inFocus = !!preview.habits?.focus.includes(f.id);
  const a = d.answers[f.id];
  const setA = (patch: Partial<Answer>) =>
    setD((x) => {
      const cur: Partial<Answer> = x.answers[f.id] ?? (inFocus ? { next: 'keep' } : {});
      const nextA = { ...cur, ...patch } as Answer;
      if (patch.next === 'renew' && !nextA.days) nextA.days = f.repeat ?? 3;
      if (patch.next === 'again' && !nextA.days) nextA.days = 7;
      return { ...x, answers: { ...x.answers, [f.id]: nextA } };
    });
  const ready = !!a?.result && !!a.next && (a.next !== 'again' && a.next !== 'renew' ? true : !!a.days);
  const last = d.i + 1 >= d.ids.length;
  const { kind, what } = kindOf(f);
  const src = sourceLabel(f, overview);
  const late = daysBetween(f.due, today);
  const s = streak(f);
  const bp = boardPreview(preview, f.id);
  const nextUp = preview.habits?.queue[0] ? preview.items.find((x) => x.id === preview.habits!.queue[0]) : undefined;

  const choices: { v: Next; t: string; d: string }[] = inFocus
    ? [
        { v: 'keep', t: 'Keep renewing', d: `Ask again ${cadenceLabel(f.repeat ?? 3)}. ${s + (a?.result === 'full' ? 1 : 0)} of ${HABIT_GOAL} full in a row.` },
        { v: 'habit', t: "It's a habit now", d: `Move it to Built.${nextUp ? ` "${kindOf(nextUp).what}" moves into focus.` : ' Its slot opens for a new habit.'}` },
        { v: 'resolve', t: 'Close it', d: 'Stop working on it and take it off the board.' },
      ]
    : [
        { v: 'resolve', t: 'Resolve it', d: 'A one-time thing. Close it.' },
        { v: 'again', t: 'Remind me once more', d: 'Ask one more time, then decide.' },
        {
          v: 'renew',
          t: 'Always renew (make it a habit)',
          d: bp.where === 'focus' ? `Joins your focus habits (${bp.position} of ${preview.habits?.slots ?? 3}).` : `Waits in Up next (#${bp.position}) until a focus habit is built.`,
        },
      ];

  async function finish(answers: Record<string, Answer>) {
    setSaving(true);
    try {
      let after = file;
      const lines: string[] = [];
      for (const id of d.ids) {
        const ans = answers[id];
        if (!ans) continue;
        const item = after.items.find((x) => x.id === id)!;
        after = applyAnswer(after, id, ans, today);
        const now = after.items.find((x) => x.id === id)!;
        const w = kindOf(item).what.replace(/[.!?]+$/, '');
        if (ans.next === 'habit') lines.push(`Built: ${w}.`);
        else if (ans.next === 'resolve') lines.push(`Closed: ${w} (${RESULT_LABEL[ans.result].toLowerCase()}).`);
        else if (ans.next === 'renew' && after.habits?.queue.includes(id)) lines.push(`Up next: ${w}.`);
        else lines.push(`${w}: next ${describeDue(now.due, today)}.`);
      }
      const promoted = (after.habits?.focus ?? []).filter((x) => !(file.habits?.focus ?? []).includes(x) && file.habits?.queue.includes(x));
      for (const p of promoted) lines.push(`Now in focus: ${kindOf(after.items.find((x) => x.id === p)!).what.replace(/[.!?]+$/, '')}.`);
      const n = Object.keys(answers).length;
      const saved = await journal.saveFollowUps(changedItems(file, after), `commitments: ${n} reviewed · ${today}`, after.habits);
      update((o) => ({ ...o, followUps: saved }));
      clearDraft(draftKey);
      setDone({ n, lines });
    } catch (e) {
      toast({ text: explainError(e), error: true });
    } finally {
      setSaving(false);
    }
  }

  const back = () => (d.i === 0 ? go('commitments') : setD({ ...d, i: d.i - 1 }));
  return (
    <div className="flow">
      <div className="flow-top">
        <button className="iconbtn" onClick={back} aria-label={d.i === 0 ? 'Close' : 'Back'}>
          {d.i === 0 ? '×' : '‹'}
        </button>
        <div className="progress" aria-hidden="true">
          <b style={{ width: `${((d.i + 1) / d.ids.length) * 100}%` }} />
        </div>
        <span className="count-label">
          {d.i + 1}/{d.ids.length}
        </span>
      </div>
      <div className="flow-body">
        <div className="tiny muted row" style={{ gap: 6 }}>
          <Kind f={f} />
          {src && <span>from {src}</span>}
          {late > 0 ? <span className="late">· {pl(late, 'day')} late</span> : late === 0 ? <span>· due today</span> : <span>· due {describeDue(f.due, today)}</span>}
          {f.repeat ? <span className="renew">· ↻ {cadenceLabel(f.repeat)}</span> : null}
          <Dots f={f} />
        </div>
        <h1 className="q">{what}</h1>
        <p className="small muted" style={{ margin: '-8px 0 4px' }}>
          {kind === 'stop' ? 'Did you stop?' : 'Did you do it?'}
        </p>
        <div className="big3" role="group" aria-label="How did it go?">
          {(['full', 'partial', 'none'] as Adherence[]).map((r) => (
            <button key={r} className={r} aria-pressed={a?.result === r} onClick={() => setA({ result: r })}>
              {r === 'full' ? 'Yes, fully' : r === 'partial' ? 'Partly' : 'Not at all'}
            </button>
          ))}
        </div>
        {a?.result && (
          <>
            <input className="input" id="commit-note" aria-label="What happened?" placeholder="What happened? (optional)" value={a.note ?? ''} onChange={(e) => setA({ note: e.target.value })} />
            <span className="label">What next?</span>
            <div className="stack" style={{ gap: 6 }}>
              {choices.map((c) => (
                <button key={c.v} className="choice" aria-pressed={a.next === c.v} onClick={() => setA({ next: c.v })}>
                  <b>{c.t}</b>
                  <span className="tiny muted">{c.d}</span>
                </button>
              ))}
            </div>
            {(a.next === 'again' || a.next === 'renew') && (
              <div className="chips" role="group" aria-label={a.next === 'renew' ? 'How often?' : 'Ask me again'}>
                {(a.next === 'renew' ? CADENCES : [1, 3, 7, 14]).map((n) => (
                  <button key={n} className="chip" aria-pressed={a.days === n} onClick={() => setA({ days: n })}>
                    {a.next === 'renew' ? cadenceLabel(n).replace(/^e/, 'E') : n === 1 ? 'Tomorrow' : n === 7 ? 'In a week' : n === 14 ? 'In 2 weeks' : `In ${n} days`}
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </div>
      <div className="flow-foot">
        <button
          className="btn primary"
          disabled={!ready || saving}
          onClick={() => (last ? finish(d.answers) : setD({ ...d, i: d.i + 1 }))}
        >
          {saving ? 'Saving…' : last ? (d.ids.length === 1 ? 'Save' : 'Save all') : 'Next'}
        </button>
      </div>
    </div>
  );
}

// ---------- the habit board ----------

function HabitBoard({ journal, overview, update, toast, go }: Props) {
  const today = dateKey();
  const original = overview.followUps;
  const first = !original.habits;
  const [file, setFile] = useState<FollowUpFile>(() => (original.habits ? original : { ...original, habits: emptyHabits() }));
  const [text, setText] = useState('');
  const [kind, setKind] = useState<'start' | 'stop'>('start');
  const [days, setDays] = useState(3);
  const [saving, setSaving] = useState(false);
  const h = file.habits!;
  const byId = new Map(file.items.map((i) => [i.id, i]));
  const onBoard = new Set([...h.focus, ...h.queue]);
  const candidates = file.items.filter((i) => i.status === 'open' && !onBoard.has(i.id));
  const built = file.items.filter((i) => i.status === 'habit').sort((a, b) => (b.closed ?? '').localeCompare(a.closed ?? ''));
  const changed = changedItems(original, file).length > 0 || JSON.stringify(original.habits ?? null) !== JSON.stringify(h);

  async function save() {
    setSaving(true);
    try {
      const saved = await journal.saveFollowUps(changedItems(original, file), first ? 'habits: chose focus habits' : 'habits: updated board', h);
      update((o) => ({ ...o, followUps: saved }));
      toast({ text: 'Habit board saved' });
      go('commitments');
    } catch (e) {
      toast({ text: explainError(e), error: true });
    } finally {
      setSaving(false);
    }
  }

  const habitLine = (f: FollowUp) => (
    <>
      <div className="spread" style={{ flexWrap: 'nowrap', alignItems: 'flex-start' }}>
        <span className="fu-text small">
          <Kind f={f} /> {kindOf(f).what}
        </span>
        <Dots f={f} last={5} />
      </div>
      <div className="tiny muted">
        {f.repeat ? cadenceLabel(f.repeat) : 'no cadence yet'} · {streak(f)}/{HABIT_GOAL} full in a row
      </div>
    </>
  );

  return (
    <div className="narrow stack" style={{ gap: 18 }}>
      <div className="page-head" style={{ marginBottom: 0 }}>
        <a href="#commitments" className="back">
          ‹ Commitments
        </a>
        <h1 className="title">{first ? 'Pick your focus habits' : 'Your habit board'}</h1>
        <p className="small muted" style={{ margin: 0 }}>
          Work on a few habits at a time. Each comes back for review on its cadence. When one is built, the next one in Up next moves in, and built habits can come back if they slip.
        </p>
      </div>

      <div className="field">
        <span className="label">How many at a time?</span>
        <div className="chips" role="group" aria-label="How many at a time?">
          {[3, 4, MAX_SLOTS].map((n) => (
            <button key={n} className="chip" aria-pressed={h.slots === n} onClick={() => setFile(setSlots(file, n, today))}>
              {n} habits
            </button>
          ))}
        </div>
      </div>

      <section className="stack" style={{ gap: 8 }}>
        <h2 className="section-label">
          In focus · {h.focus.length} of {h.slots}
        </h2>
        {h.focus.map((id, i) => {
          const f = byId.get(id);
          if (!f) return null;
          return (
            <div key={id} className="card stack" style={{ gap: 6, padding: 14 }}>
              {habitLine(f)}
              <HabitActions
                name={kindOf(f).what}
                up={i === 0 ? undefined : () => setFile(move(file, id, -1))}
                down={i === h.focus.length - 1 ? undefined : () => setFile(move(file, id, 1))}
                items={[
                  { label: "It's a habit now ✓", run: () => setFile(buildHabit(file, id, today)) },
                  { label: 'Move to Up next', run: () => setFile(toggleFocus(file, id, today)) },
                  { label: 'Remove from board', run: () => setFile(dropHabit(file, id, today)), danger: true },
                ]}
              />
            </div>
          );
        })}
        {h.focus.length < h.slots && <p className="small muted" style={{ margin: 0 }}>{pl(h.slots - h.focus.length, 'slot')} free. Add a habit below.</p>}
      </section>

      <section className="stack" style={{ gap: 8 }}>
        <h2 className="section-label">Up next · {h.queue.length}</h2>
        {h.queue.length === 0 && <p className="small muted" style={{ margin: 0 }}>Habits you add when focus is full wait here, with no reminders, until a slot frees up.</p>}
        {h.queue.map((id, i) => {
          const f = byId.get(id);
          if (!f) return null;
          return (
            <div key={id} className="card stack" style={{ gap: 6, padding: 14 }}>
              {habitLine(f)}
              <HabitActions
                name={kindOf(f).what}
                position={i + 1}
                up={i === 0 ? undefined : () => setFile(move(file, id, -1))}
                down={i === h.queue.length - 1 ? undefined : () => setFile(move(file, id, 1))}
                items={[
                  { label: `Move into focus${h.focus.length >= h.slots ? ' (swap)' : ''}`, run: () => setFile(toggleFocus(file, id, today)) },
                  { label: 'Remove from board', run: () => setFile(dropHabit(file, id, today)), danger: true },
                ]}
              />
            </div>
          );
        })}
      </section>

      <section className="card stack">
        <h2>Add a habit</h2>
        <div className="field">
          <span className="label">How often should it come back?</span>
          <div className="chips" role="group" aria-label="How often?">
            {CADENCES.map((n) => (
              <button key={n} className="chip" aria-pressed={days === n} onClick={() => setDays(n)}>
                {cadenceLabel(n).replace(/^e/, 'E')}
              </button>
            ))}
          </div>
        </div>
        {candidates.length > 0 && (
          <div className="stack" style={{ gap: 6 }}>
            <span className="label">From your commitments</span>
            {candidates.map((f) => (
              <button key={f.id} className="choice" onClick={() => setFile(makeHabit(file, f.id, days, today))}>
                <b>
                  <Kind f={f} /> {kindOf(f).what}
                </b>
                <span className="tiny muted">
                  Add {h.focus.length < h.slots ? 'to focus' : 'to Up next'} · {cadenceLabel(days)}
                </span>
              </button>
            ))}
          </div>
        )}
        <div className="stack" style={{ gap: 8 }}>
          <span className="label">Or a new one</span>
          <div className="chips" role="group" aria-label="Start or stop">
            <button className="chip" aria-pressed={kind === 'start'} onClick={() => setKind('start')}>
              Start doing
            </button>
            <button className="chip" aria-pressed={kind === 'stop'} onClick={() => setKind('stop')}>
              Stop doing
            </button>
          </div>
          <input id="habit-text" className="input" placeholder={kind === 'stop' ? 'e.g. Checking chat in the first hour' : 'e.g. Phone in another room for the first hour'} value={text} onChange={(e) => setText(e.target.value)} />
          <button
            className="btn"
            disabled={!text.trim()}
            onClick={() => {
              setFile(newHabit(file, text, kind, days, today));
              setText('');
            }}
          >
            Add {h.focus.length < h.slots ? 'to focus' : 'to Up next'}
          </button>
        </div>
      </section>

      <section className="stack" style={{ gap: 8 }}>
        <h2 className="section-label">Built · {built.length}</h2>
        {built.length === 0 && <p className="small muted" style={{ margin: 0 }}>Habits you mark as built are kept here. Bring one back if it slips.</p>}
        {built.map((f) => (
          <div key={f.id} className="card stack" style={{ gap: 4, padding: 14 }}>
            {habitLine(f)}
            <div className="row small" style={{ gap: 14 }}>
              <span className="tiny muted">built {f.closed ? formatDay(f.closed) : ''}</span>
              <button className="link" onClick={() => setFile(recycle(file, f.id, today))}>
                Work on it again
              </button>
            </div>
          </div>
        ))}
      </section>

      <div className="flow-foot" style={{ paddingBottom: 'calc(var(--tabbar-h) + env(safe-area-inset-bottom, 0px) + 12px)' }}>
        <button className="btn ghost" onClick={() => go('commitments')}>
          Cancel
        </button>
        <button className="btn primary" disabled={(!changed && !first) || saving || (first && !h.focus.length)} onClick={save}>
          {saving ? 'Saving…' : 'Save board'}
        </button>
      </div>
    </div>
  );
}

/** ↑ / ↓ buttons and a "More" menu for one habit on the board (44px targets). */
function HabitActions({ name, position, up, down, items }: { name: string; position?: number; up?: () => void; down?: () => void; items: { label: string; run: () => void; danger?: boolean }[] }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !(e.target as HTMLElement).closest('.menu') && setOpen(false);
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [open]);
  return (
    <div className="row" style={{ gap: 8, flexWrap: 'nowrap' }}>
      {position !== undefined && <span className="tiny muted">#{position}</span>}
      <button className="btn sm" disabled={!up} onClick={up} aria-label={`Move ${name} up`}>
        ↑
      </button>
      <button className="btn sm" disabled={!down} onClick={down} aria-label={`Move ${name} down`}>
        ↓
      </button>
      <div className="menu">
        <button className="btn sm" aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen(!open)}>
          More ▾
        </button>
        {open && (
          <div className="menu-pop" role="menu" aria-label={`More for ${name}`}>
            {items.map((it) => (
              <button
                key={it.label}
                role="menuitem"
                className={it.danger ? 'danger' : undefined}
                onClick={() => {
                  setOpen(false);
                  it.run();
                }}
              >
                {it.label}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
