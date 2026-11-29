'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { ArrowUpRight, Bell, Columns3, Folder } from 'lucide-react';
import { AccountSettings } from './account-settings';
import { Brand } from './brand';
import { Kanban, ProjectProgress, statuses, type Placement, type Status } from './kanban';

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
type DemoState = { cards: DemoCard[]; inbox: string[]; inboxEnabled: boolean; displayName: string };
const initialDemo: DemoState = { cards: samples.map(({ id, status }) => ({ id, status })), inbox: [], inboxEnabled: true, displayName: 'Portfolio reviewer' };
function readDemo(): DemoState {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null') as DemoState | null;
    if (!saved || !Array.isArray(saved.cards) || !Array.isArray(saved.inbox)) return initialDemo;
    const { cards, inbox } = saved;
    if (cards.length !== samples.length || new Set(cards.map((card) => card?.id)).size !== samples.length) return initialDemo;
    if (cards.some((card) => !card || !sampleById.has(card.id) || !statuses.some(({ id }) => id === card.status))) return initialDemo;
    const displayName = typeof saved.displayName === 'string' ? saved.displayName.trim().slice(0, 80) : '';
    return { cards, inbox: inbox.filter((id) => sampleById.has(id)).slice(0, 10),
      inboxEnabled: saved.inboxEnabled !== false, displayName: displayName || initialDemo.displayName };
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
    try {
      localStorage.setItem(storageKey, JSON.stringify(saved));
      setStorageError(false);
    }
    catch { setStorageError(true); }
  }, [saved]);
  function moveTask(taskId: string, status: Status, placement?: Placement) {
    setSaved((current) => {
      const state = current ?? initialDemo;
      const previous = state.cards.find(({ id }) => id === taskId);
      if (!previous || (!placement && previous.status === status)) return current;
      const remaining = state.cards.filter(({ id }) => id !== taskId);
      const next = remaining.findIndex(({ id }) => id === placement?.nextId);
      remaining.splice(next < 0 ? remaining.length : next, 0, { id: taskId, status });
      const notify = state.inboxEnabled && status === 'in_progress' && previous.status !== status;
      return {
        ...state,
        cards: remaining,
        inbox: notify ? [taskId, ...state.inbox].slice(0, 10) : state.inbox,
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
      <AccountSettings inboxEnabled={demo.inboxEnabled} name={demo.displayName} email="reviewer@example.test"
        onSave={async ({ name, inboxEnabled }) => {
          setSaved((current) => {
            const state = current ?? initialDemo;
            return { ...state, displayName: name ?? state.displayName, inboxEnabled: inboxEnabled ?? state.inboxEnabled };
          });
        }} onReset={() => setSaved(initialDemo)} />
    </header>
    <aside className="sidebar demo-sidebar" aria-label="Demo workspace">
      <div className="side-heading"><h2>Personal workspace</h2></div>
      <a className="workspace-button" href="#demo-project"><Folder size={17} aria-hidden />Website launch</a>
      <a className="workspace-button" href="#demo-inbox"><Bell size={17} aria-hidden />Inbox</a>
    </aside>
    <main className="demo-content" id="demo-content" tabIndex={-1}>
      <h1>Taskly portfolio demo</h1>
      <p className="muted">{storageError ? 'Demo changes will reset when you reload.' : 'Try a sample board. Changes stay in this browser.'}</p>
      <section aria-labelledby="demo-project">
        <header className="project-title demo-project">
          <div><h2 id="demo-project">Website launch</h2></div>
          <ProjectProgress completed={completed} total={tasks.length} />
        </header>
        <div className="board-toolbar demo-board-toolbar">
          <span className="demo-board-view"><Columns3 size={16} aria-hidden />Board</span>
          <a className="secondary demo-inbox-link" href="#demo-inbox"><Bell size={16} aria-hidden />Inbox</a>
        </div>
        <div className="demo-workspace">
          <Kanban tasks={tasks} readOnly={false} saving={false} renderTask={renderCard}
            onMove={(task, status, placement) => moveTask(task.id, status, placement)} />
          <section className="demo-inbox" id="demo-inbox" aria-labelledby="demo-inbox-title" tabIndex={-1}>
            <h2 id="demo-inbox-title"><Bell size={17} aria-hidden />Inbox</h2>
            <p className="muted">{demo.inboxEnabled ? <>Move a task to <strong>In progress</strong> to see a demo notification.</> : 'Inbox notifications are off. Turn them on in Settings.'}</p>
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
