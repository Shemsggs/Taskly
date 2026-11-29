'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { ArrowUpRight, Bell, Check, RotateCcw } from 'lucide-react';
import { Brand } from './brand';
import { Kanban, statuses, type Placement, type Status } from './kanban';

const samples = [
  { id: 'DEMO-1', title: 'Draft release notes', description: 'List the changes users will see.', label: 'Launch', status: 'todo' },
  { id: 'DEMO-2', title: 'Review the landing page', description: 'Check the page on mobile and desktop.', label: 'Design', status: 'in_progress' },
  { id: 'DEMO-3', title: 'Confirm the release window', description: 'Share the launch time with the team.', label: 'Launch', status: 'done' },
  { id: 'DEMO-4', title: 'Check the signup flow', description: 'Walk through account creation on a fresh browser.', label: 'QA', status: 'todo' },
  { id: 'DEMO-5', title: 'Prepare product screenshots', description: 'Capture the board and task details for the release.', label: 'Design', status: 'done' },
] as const;
const sampleById = new Map<string, typeof samples[number]>(samples.map((sample) => [sample.id, sample]));
const storageKey = 'taskly-portfolio-v1';
type DemoCard = { id: string; status: Status };
type DemoState = { cards: DemoCard[]; inbox: string[] };
const initialDemo: DemoState = { cards: samples.map(({ id, status }) => ({ id, status })), inbox: [] };

function readDemo(): DemoState {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null') as DemoState | null;
    if (!saved || !Array.isArray(saved.cards) || !Array.isArray(saved.inbox)) return initialDemo;
    const { cards, inbox } = saved;
    if (cards.length !== samples.length || new Set(cards.map((card) => card?.id)).size !== samples.length) return initialDemo;
    if (cards.some((card) => !card || !sampleById.has(card.id) || !statuses.some(({ id }) => id === card.status))) return initialDemo;
    return { cards, inbox: inbox.filter((id) => sampleById.has(id)).slice(0, 10) };
  } catch { return initialDemo; }
}

export function PortfolioDemo() {
  const [saved, setSaved] = useState<DemoState | null>(null);
  const [storageError, setStorageError] = useState(false);
  const demo = saved ?? initialDemo;
  const tasks = demo.cards.map(({ id, status }) => ({ ...sampleById.get(id)!, status }));
  const completed = tasks.filter(({ status }) => status === 'done').length;

  useEffect(() => { setSaved(readDemo()); }, []);
  useEffect(() => {
    if (!saved) return;
    try { localStorage.setItem(storageKey, JSON.stringify(saved)); }
    catch { setStorageError(true); }
  }, [saved]);

  function moveTask(taskId: string, status: Status, placement?: Placement) {
    setSaved((current) => {
      const { cards, inbox } = current ?? initialDemo;
      const previous = cards.find(({ id }) => id === taskId);
      if (!previous || (!placement && previous.status === status)) return current;
      const remaining = cards.filter(({ id }) => id !== taskId);
      const next = remaining.findIndex(({ id }) => id === placement?.nextId);
      remaining.splice(next < 0 ? remaining.length : next, 0, { id: taskId, status });
      return {
        cards: remaining,
        inbox: status === 'in_progress' && previous.status !== status ? [taskId, ...inbox].slice(0, 10) : inbox,
      };
    });
  }

  function renderCard(task: typeof tasks[number], handle?: ReactNode) {
    return <article className="task-card">
      <div className="task-card-top"><span className="task-id">{task.id}</span>{handle}</div>
      <h3>{task.title}</h3>
      <p>{task.description}</p>
      <div className="task-metadata"><span className="metadata-pill">{task.label}</span></div>
      <label className="move-control"><span className="sr-only">Move {task.title}</span>
        <select value={task.status} onChange={(event) => moveTask(task.id, event.target.value as Status)}>
          {statuses.map(({ id, label }) => <option value={id} key={id}>{label}</option>)}
        </select>
      </label>
    </article>;
  }

  return <div className="demo-page">
    <a className="skip" href="#demo-content">Skip to demo</a>
    <header className="app-header demo-header">
      <Brand />
      <nav className="toolbar-actions" aria-label="Portfolio links">
        <a className="account-link" href="/demo/login">Preview login</a>
        <a className="account-link" href="https://github.com/Shemsggs/Taskly">Source code <ArrowUpRight size={15} aria-hidden /></a>
      </nav>
    </header>
    <main className="demo-content" id="demo-content" tabIndex={-1}>
      <h1>Taskly portfolio demo</h1>
      <p className="muted">{storageError ? 'Demo changes will reset when you reload.' : 'Try a sample board. Changes stay in this browser.'}</p>
      <section aria-labelledby="demo-project">
        <header className="project-title demo-project">
          <div><h2 id="demo-project">Website launch</h2><p className="progress"><Check size={15} aria-hidden />{completed} of {tasks.length} complete</p></div>
          <div className="toolbar-actions">
            <a className="secondary demo-inbox-link" href="#demo-inbox"><Bell size={16} aria-hidden />Inbox</a>
            <button className="secondary" onClick={() => setSaved(initialDemo)}><RotateCcw size={16} aria-hidden />Reset demo</button>
          </div>
        </header>
        <div className="demo-workspace">
          <Kanban tasks={tasks} readOnly={false} saving={false} renderTask={renderCard}
            onMove={(task, status, placement) => moveTask(task.id, status, placement)} />
          <section className="demo-inbox" id="demo-inbox" aria-labelledby="demo-inbox-title" tabIndex={-1}>
            <h2 id="demo-inbox-title"><Bell size={17} aria-hidden />Inbox</h2>
            <p className="muted">Move a task to <strong>In progress</strong> to see a demo notification.</p>
            <div aria-live="polite">
              {demo.inbox.length ? <ol className="demo-notices">{demo.inbox.map((id, index) => <li key={`${id}-${index}`}>
                <p className="hint">Moved to In progress</p><strong>{sampleById.get(id)?.title}</strong>
              </li>)}</ol> : <p className="hint demo-inbox-empty">No notifications yet.</p>}
            </div>
          </section>
        </div>
      </section>
    </main>
  </div>;
}
