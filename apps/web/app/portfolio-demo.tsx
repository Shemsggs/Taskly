'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowUpRight, Bell, Check, RotateCcw, Settings, UserRound, X } from 'lucide-react';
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
type DemoState = { cards: DemoCard[]; inbox: string[]; inboxEnabled: boolean };
const initialDemo: DemoState = { cards: samples.map(({ id, status }) => ({ id, status })), inbox: [], inboxEnabled: true };
const settingsSections = [
  { id: 'profile', label: 'Profile', icon: UserRound },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'data', label: 'Demo data', icon: RotateCcw },
] as const;

function readDemo(): DemoState {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null') as DemoState | null;
    if (!saved || !Array.isArray(saved.cards) || !Array.isArray(saved.inbox)) return initialDemo;
    const { cards, inbox } = saved;
    if (cards.length !== samples.length || new Set(cards.map((card) => card?.id)).size !== samples.length) return initialDemo;
    if (cards.some((card) => !card || !sampleById.has(card.id) || !statuses.some(({ id }) => id === card.status))) return initialDemo;
    return { cards, inbox: inbox.filter((id) => sampleById.has(id)).slice(0, 10), inboxEnabled: saved.inboxEnabled !== false };
  } catch { return initialDemo; }
}

export function PortfolioDemo() {
  const [saved, setSaved] = useState<DemoState | null>(null);
  const [storageError, setStorageError] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<typeof settingsSections[number]['id']>('profile');
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetMessage, setResetMessage] = useState('');
  const resetButton = useRef<HTMLButtonElement>(null);
  const profileToggle = useRef<HTMLButtonElement>(null);
  const settingsDialog = useRef<HTMLDialogElement>(null);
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
  function closeSettings() {
    setConfirmReset(false);
    setResetMessage('');
    profileToggle.current?.focus();
  }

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
      <div className="demo-profile" onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setProfileOpen(false);
      }} onKeyDown={(event) => {
        if (event.key === 'Escape' && profileOpen) {
          setProfileOpen(false);
          profileToggle.current?.focus();
        }
      }}>
        <button ref={profileToggle} className="icon-button" aria-label="Profile" aria-expanded={profileOpen}
          aria-controls="demo-profile-menu" onClick={() => setProfileOpen(!profileOpen)}>
          <span className="avatar" aria-hidden>PR</span>
        </button>
        <div id="demo-profile-menu" className="demo-profile-menu" hidden={!profileOpen}>
          <p><strong>Portfolio reviewer</strong></p>
          <button className="secondary" aria-haspopup="dialog" aria-controls="demo-settings" onClick={() => {
            setSettingsSection('profile');
            settingsDialog.current?.showModal();
            setProfileOpen(false);
          }}><Settings size={16} aria-hidden />Settings</button>
        </div>
      </div>
    </header>
    <main className="demo-content" id="demo-content" tabIndex={-1}>
      <h1>Taskly portfolio demo</h1>
      <p className="muted">{storageError ? 'Demo changes will reset when you reload.' : 'Try a sample board. Changes stay in this browser.'}</p>
      <dialog ref={settingsDialog} className="demo-settings" id="demo-settings" aria-labelledby="demo-settings-title"
        onClose={closeSettings} onClick={(event) => {
          if (event.target === event.currentTarget) event.currentTarget.close();
        }}>
        <div className="demo-settings-shell">
          <header className="demo-settings-heading">
            <h2 id="demo-settings-title">Settings</h2>
            <button className="icon-button" type="button" aria-label="Close settings" onClick={() => settingsDialog.current?.close()}><X size={19} aria-hidden /></button>
          </header>
          <div className="demo-settings-layout">
            <div className="demo-settings-nav" role="group" aria-label="Settings sections">
              {settingsSections.map(({ id, label, icon: Icon }) => <button key={id} className="secondary"
                aria-pressed={settingsSection === id} onClick={() => {
                  setSettingsSection(id);
                  setConfirmReset(false);
                }}><Icon size={16} aria-hidden />{label}</button>)}
            </div>
            <section className="demo-settings-pane" hidden={settingsSection !== 'profile'}>
              <h3>Sample profile</h3>
              <div className="demo-settings-avatar"><span className="avatar" aria-hidden>PR</span></div>
              <dl className="demo-settings-account">
                <div><dt>Name</dt><dd>Portfolio reviewer</dd></div>
                <div><dt>Email</dt><dd>reviewer@example.test</dd></div>
              </dl>
            </section>
            <section className="demo-settings-pane" hidden={settingsSection !== 'notifications'}>
              <h3>Notifications</h3>
              <div className="demo-setting">
                <div><label htmlFor="demo-inbox-enabled">Inbox notifications</label>
                  <p className="hint" id="demo-inbox-description">Notify when a task moves to In progress.</p></div>
                <input type="checkbox" role="switch" id="demo-inbox-enabled" aria-describedby="demo-inbox-description"
                  checked={demo.inboxEnabled} onChange={(event) => {
                    const inboxEnabled = event.currentTarget.checked;
                    setSaved((current) => ({ ...(current ?? initialDemo), inboxEnabled }));
                    setResetMessage('');
                  }} />
              </div>
            </section>
            <section className="demo-settings-pane" hidden={settingsSection !== 'data'}>
              <h3>Demo data</h3>
              <div className="demo-setting">
                <p className="hint" id="demo-reset-description">Restore the sample board, clear the Inbox, and turn notifications back on.</p>
                <div className="toolbar-actions">
                  <button ref={resetButton} className="secondary" aria-describedby="demo-reset-description" onClick={() => {
                    if (!confirmReset) {
                      setResetMessage('');
                      setConfirmReset(true);
                      return;
                    }
                    setSaved(initialDemo);
                    setConfirmReset(false);
                    setResetMessage('Demo reset.');
                  }}><RotateCcw size={16} aria-hidden />{confirmReset ? 'Confirm reset' : 'Reset demo'}</button>
                  {confirmReset && <button className="text-button" onClick={() => {
                    setConfirmReset(false);
                    resetButton.current?.focus();
                  }}>Cancel</button>}
                </div>
              </div>
              <p className="hint demo-reset-message" role="status">{resetMessage}</p>
            </section>
          </div>
        </div>
      </dialog>
      <section aria-labelledby="demo-project">
        <header className="project-title demo-project">
          <div><h2 id="demo-project">Website launch</h2><p className="progress"><Check size={15} aria-hidden />{completed} of {tasks.length} complete</p></div>
          <a className="secondary demo-inbox-link" href="#demo-inbox"><Bell size={16} aria-hidden />Inbox</a>
        </header>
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
