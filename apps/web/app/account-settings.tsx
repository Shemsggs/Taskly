'use client';

import { useEffect, useRef, useState } from 'react';
import { Bell, LayoutGrid, LogOut, Settings, UserRound, X } from 'lucide-react';
import { SlidingSelection } from './board-controls';
import { statuses, type Status } from './kanban';

export type AccountPreferences = { name: string; inboxEnabled: boolean };
type ProfileTask = { id: string; title: string; status: Status };
type Appearance = { density: 'comfortable' | 'compact'; showIds: boolean };
type SaveResult = { target: 'profile' | 'inbox'; message: string; ok: boolean };
const defaultAppearance: Appearance = { density: 'comfortable', showIds: true };
const appearanceKey = 'taskly-board-appearance';
const settingsSections = [
  { id: 'appearance', label: 'Appearance', icon: <LayoutGrid size={16} aria-hidden /> },
  { id: 'notifications', label: 'Notifications', icon: <Bell size={16} aria-hidden /> },
  { id: 'account', label: 'Account', icon: <UserRound size={16} aria-hidden /> },
] as const;

function applyAppearance({ density, showIds }: Appearance) {
  document.documentElement.dataset.boardDensity = density;
  document.documentElement.dataset.showTaskIds = String(showIds);
}

export function AccountSettings({ name, email, inboxEnabled, onSave, onSignOut, loadTasks }: AccountPreferences & {
  email: string;
  onSave: (changes: Partial<AccountPreferences>) => Promise<void>;
  onSignOut: () => void;
  loadTasks?: (signal: AbortSignal) => Promise<ProfileTask[]>;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [surface, setSurface] = useState<'profile' | 'settings'>('profile');
  const [selected, setSelected] = useState<typeof settingsSections[number]['id']>('appearance');
  const [draft, setDraft] = useState(name);
  const [appearance, setAppearance] = useState(defaultAppearance);
  const [work, setWork] = useState<ProfileTask[]>();
  const [taskError, setTaskError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<SaveResult>();
  const [appearanceError, setAppearanceError] = useState('');
  const menuButton = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const taskRequest = useRef<AbortController>(null);
  const initials = name.split(/\s+/).slice(0, 2).map((word) => Array.from(word)[0]).join('').toUpperCase();

  useEffect(() => {
    let stored = defaultAppearance;
    try {
      const value = JSON.parse(localStorage.getItem(appearanceKey) ?? 'null');
      if (value) stored = { density: value.density === 'compact' ? 'compact' : 'comfortable', showIds: value.showIds !== false };
    } catch {}
    setAppearance(stored);
    applyAppearance(stored);
    return () => taskRequest.current?.abort();
  }, []);

  function updateAppearance(changes: Partial<Appearance>) {
    const next = { ...appearance, ...changes };
    setAppearance(next);
    applyAppearance(next);
    try {
      localStorage.setItem(appearanceKey, JSON.stringify(next));
      setAppearanceError('');
    } catch { setAppearanceError('Appearance changes will reset when you reload.'); }
  }

  function openSurface(next: typeof surface) {
    taskRequest.current?.abort();
    setDraft(name);
    setSurface(next);
    setSelected('appearance');
    setResult(undefined);
    if (next === 'profile' && loadTasks) {
      const controller = new AbortController();
      taskRequest.current = controller;
      setWork(undefined);
      setTaskError(false);
      loadTasks(controller.signal).then((items) => {
        if (!controller.signal.aborted) setWork(items);
      }).catch(() => {
        if (!controller.signal.aborted) setTaskError(true);
      });
    }
    if (dialog.current) {
      if (content.current) content.current.scrollTop = 0;
      if (!dialog.current.open) dialog.current.showModal();
      else dialog.current.querySelector<HTMLButtonElement>('header button')?.focus({ preventScroll: true });
    }
    setMenuOpen(false);
  }

  async function save(changes: Partial<AccountPreferences>) {
    if (saving) return;
    const target = changes.name === undefined ? 'inbox' : 'profile';
    const submittedDraft = draft;
    setSaving(true);
    setResult(undefined);
    try {
      await onSave(changes);
      const savedName = changes.name;
      if (savedName !== undefined) setDraft((current) => current === submittedDraft ? savedName : current);
      setResult({ target, ok: true, message: target === 'profile' ? 'Profile saved.' : 'Notification preference saved.' });
    } catch (cause) {
      setResult({ target, ok: false, message: cause instanceof Error ? cause.message : 'Changes could not be saved. Try again.' });
    } finally { setSaving(false); }
  }

  return <div className="account-profile" onBlur={(event) => {
    if (!event.currentTarget.contains(event.relatedTarget)) setMenuOpen(false);
  }} onKeyDown={(event) => {
    if (event.key === 'Escape' && menuOpen) {
      setMenuOpen(false);
      menuButton.current?.focus();
    }
  }}>
    <button ref={menuButton} className="icon-button" aria-label="Profile" aria-expanded={menuOpen}
      aria-controls="taskly-profile-menu" onClick={() => setMenuOpen(!menuOpen)}>
      <span className="avatar" aria-hidden>{initials}</span>
    </button>
    <div id="taskly-profile-menu" className="account-profile-menu" hidden={!menuOpen}>
      <p><strong>{name}</strong></p>
      <button className="secondary" aria-haspopup="dialog" aria-controls="taskly-settings" onClick={() => openSurface('profile')}><UserRound size={16} aria-hidden />My profile</button>
      <button className="secondary" aria-haspopup="dialog" aria-controls="taskly-settings" onClick={() => openSurface('settings')}><Settings size={16} aria-hidden />Settings</button>
      <button className="secondary" type="button" onClick={() => {
        setMenuOpen(false);
        menuButton.current?.focus({ preventScroll: true });
        onSignOut();
      }}><LogOut size={16} aria-hidden />Sign out</button>
    </div>
    <dialog ref={dialog} className="account-settings" id="taskly-settings" aria-labelledby="taskly-settings-title"
      onClose={() => {
        taskRequest.current?.abort();
        menuButton.current?.focus({ preventScroll: true });
      }} onClick={(event) => {
        if (event.target === event.currentTarget) event.currentTarget.close();
      }}>
      <div className="account-settings-shell" data-surface={surface}>
        <header className="account-settings-heading">
          <div><h2 id="taskly-settings-title">{surface === 'profile' ? 'Profile' : 'Settings'}</h2>
            <p className="hint">{surface === 'profile' ? 'How you appear on shared boards.' : 'Board appearance, Inbox preferences, and account.'}</p></div>
          <button className="icon-button" type="button" aria-label={surface === 'profile' ? 'Close profile' : 'Close settings'}
            onClick={() => dialog.current?.close()}><X size={19} aria-hidden /></button>
        </header>
        {surface === 'profile' ? <div ref={content} className="profile-content settings-section">
          <div className="settings-identity"><span className="avatar" aria-hidden>{initials}</span>
            <div><h3>{name}</h3><p className="hint">{email}</p></div>
          </div>
          {work && <dl className="profile-metrics">
            <div><dt>Assigned</dt><dd>{work.length}</dd></div>
            <div><dt>In progress</dt><dd>{work.filter(({ status }) => status === 'in_progress').length}</dd></div>
            <div><dt>Completed</dt><dd>{work.filter(({ status }) => status === 'done').length}</dd></div>
          </dl>}
          <div className="profile-grid">
            <section className="settings-card">
              <h3>Personal info</h3>
              <form className="action-form settings-profile-form" onSubmit={(event) => {
                event.preventDefault();
                if (draft.trim() && draft.trim() !== name) void save({ name: draft.trim() });
              }}>
                <div className="profile-fields">
                  <label>Display name<input value={draft} onChange={(event) => setDraft(event.target.value)}
                    required maxLength={80} autoComplete="name" /></label>
                  <label>Email<input type="email" value={email} readOnly /></label>
                </div>
                <div className="toolbar-actions">
                  <button type="submit" className="primary" disabled={saving || !draft.trim() || draft.trim() === name}>Save profile</button>
                  <button type="button" className="secondary" onClick={() => setDraft(name)} disabled={saving || draft === name}>Cancel</button>
                </div>
              </form>
              <p className="hint settings-feedback" role="status">{result?.target === 'profile' && result.ok
                ? draft.trim() === name ? result.message : 'Previous edit saved. You have unsaved changes.'
                : ''}</p>
              {result?.target === 'profile' && !result.ok && <p className="error" role="alert">{result.message}</p>}
            </section>
            <section className="settings-card">
              <h3>Assigned to you</h3>
              {work?.length ? <ul className="profile-task-list">{work.slice(0, 5).map((task) => <li key={task.id}>
                <span><i data-status={task.status} aria-hidden />{task.title}</span>
                <small>{statuses.find(({ id }) => id === task.status)?.label}</small>
              </li>)}</ul> : <p className="hint profile-empty">{taskError ? 'Assignments could not be loaded.' : work ? 'No assigned tasks in this workspace.' : loadTasks ? 'Loading assignments…' : 'Choose a workspace to see your assignments.'}</p>}
            </section>
          </div>
        </div> : <div className="account-settings-layout">
          <SlidingSelection as="div" label="Settings sections" className="account-settings-nav"
            options={settingsSections} value={selected} onChange={setSelected} />
          <div ref={content} key={selected} className="account-settings-pane">
            {selected === 'appearance' && <section className="settings-card settings-section" aria-labelledby="taskly-settings-appearance">
              <h3 id="taskly-settings-appearance">Appearance</h3>
              <div className="setting-row">
                <div><label htmlFor="taskly-density">Density</label><p className="hint">Controls spacing between cards and columns.</p></div>
                <select id="taskly-density" value={appearance.density} onChange={(event) => {
                  updateAppearance({ density: event.currentTarget.value === 'compact' ? 'compact' : 'comfortable' });
                }}><option value="comfortable">Comfortable</option><option value="compact">Compact</option></select>
              </div>
              <div className="setting-row">
                <div><label htmlFor="taskly-task-ids">Show task IDs</label><p className="hint">Display codes such as WEB-1 on cards.</p></div>
                <input id="taskly-task-ids" type="checkbox" role="switch" checked={appearance.showIds}
                  onChange={(event) => updateAppearance({ showIds: event.currentTarget.checked })} />
              </div>
              {appearanceError && <p className="error" role="alert">{appearanceError}</p>}
            </section>}
            {selected === 'notifications' && <section className="settings-card settings-section" aria-labelledby="taskly-settings-notifications">
              <h3 id="taskly-settings-notifications">Notifications</h3>
              <div className="setting-row">
                <div><label htmlFor="taskly-inbox-enabled">Inbox notifications</label>
                  <p className="hint" id="taskly-inbox-description">Receive new assignment and project automation notifications.</p></div>
                <input type="checkbox" role="switch" id="taskly-inbox-enabled" aria-describedby="taskly-inbox-description"
                  checked={inboxEnabled} disabled={saving} onChange={(event) => { void save({ inboxEnabled: event.currentTarget.checked }); }} />
              </div>
              <p className="hint settings-feedback" role="status">{result?.target === 'inbox' && result.ok ? result.message : ''}</p>
              {result?.target === 'inbox' && !result.ok && <p className="error" role="alert">{result.message}</p>}
            </section>}
            {selected === 'account' && <section className="settings-card settings-section" aria-labelledby="taskly-settings-account">
              <h3 id="taskly-settings-account">Account</h3>
              <div className="setting-row">
                <div><strong>Signed in as</strong><p className="hint">{email}</p></div>
                <button className="secondary" onClick={() => openSurface('profile')}>Edit profile</button>
              </div>
            </section>}
          </div>
        </div>}
      </div>
    </dialog>
  </div>;
}
