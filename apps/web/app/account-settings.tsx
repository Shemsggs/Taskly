'use client';

import { useRef, useState } from 'react';
import { Bell, RotateCcw, Settings, UserRound, X } from 'lucide-react';

const sections = [
  { id: 'profile', label: 'Profile', icon: UserRound },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'data', label: 'Demo data', icon: RotateCcw },
] as const;

export type AccountPreferences = { name: string; inboxEnabled: boolean };

export function AccountSettings({ name, email, inboxEnabled, onSave, onReset }: AccountPreferences & {
  email: string;
  onSave: (changes: Partial<AccountPreferences>) => Promise<void>;
  onReset?: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [section, setSection] = useState<typeof sections[number]['id']>('profile');
  const [draft, setDraft] = useState(name);
  const [confirmReset, setConfirmReset] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const menuButton = useRef<HTMLButtonElement>(null);
  const resetButton = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const initials = name.split(/\s+/).slice(0, 2).map((word) => Array.from(word)[0]).join('').toUpperCase();

  async function save(changes: Partial<AccountPreferences>) {
    if (saving) return;
    setSaving(true);
    setFeedback('');
    setError('');
    try {
      await onSave(changes);
      if (changes.name !== undefined) setDraft(changes.name);
      setFeedback(changes.name !== undefined ? 'Profile saved.' : 'Notification preference saved.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Changes could not be saved. Try again.');
    } finally { setSaving(false); }
  }

  return <div className="demo-profile" onBlur={(event) => {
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
    <div id="taskly-profile-menu" className="demo-profile-menu" hidden={!menuOpen}>
      <p><strong>{name}</strong></p>
      <button className="secondary" aria-haspopup="dialog" aria-controls="taskly-settings" onClick={() => {
        setDraft(name);
        setSection('profile');
        setFeedback('');
        setError('');
        dialog.current?.showModal();
        setMenuOpen(false);
      }}><Settings size={16} aria-hidden />Settings</button>
    </div>
    <dialog ref={dialog} className="demo-settings" id="taskly-settings" aria-labelledby="taskly-settings-title"
      onClose={() => {
        setConfirmReset(false);
        menuButton.current?.focus();
      }} onClick={(event) => {
        if (event.target === event.currentTarget) event.currentTarget.close();
      }}>
      <div className="demo-settings-shell">
        <header className="demo-settings-heading">
          <h2 id="taskly-settings-title">Settings</h2>
          <button className="icon-button" type="button" aria-label="Close settings" onClick={() => dialog.current?.close()}><X size={19} aria-hidden /></button>
        </header>
        <div className="demo-settings-layout">
          <div className="demo-settings-nav" role="group" aria-label="Settings sections">
            {sections.filter(({ id }) => id !== 'data' || onReset).map(({ id, label, icon: Icon }) =>
              <button key={id} className="secondary" aria-pressed={section === id} onClick={() => {
                setSection(id);
                if (id === 'profile') setDraft(name);
                setConfirmReset(false);
                setFeedback('');
                setError('');
              }}><Icon size={16} aria-hidden />{label}</button>)}
          </div>
          <div className="demo-settings-pane">
            {section === 'profile' && <section className="settings-section">
              <div className="settings-identity"><span className="avatar" aria-hidden>{initials}</span>
                <div><h3>{onReset ? 'Sample profile' : 'Your profile'}</h3><p className="hint">{email}</p></div>
              </div>
              <form className="action-form settings-profile-form" onSubmit={(event) => {
                event.preventDefault();
                if (draft.trim() && draft.trim() !== name) void save({ name: draft.trim() });
              }}>
                <label>Display name<input value={draft} onChange={(event) => setDraft(event.target.value)}
                  required maxLength={80} autoComplete="name" /></label>
                <button type="submit" className="primary" disabled={saving || !draft.trim() || draft.trim() === name}>Save profile</button>
              </form>
            </section>}
            {section === 'notifications' && <section className="settings-section">
              <h3>Notifications</h3>
              <div className="demo-setting">
                <div><label htmlFor="taskly-inbox-enabled">Inbox notifications</label>
                  <p className="hint" id="taskly-inbox-description">{onReset
                    ? 'Notify when a task moves to In progress.'
                    : 'Receive new assignment and project automation notifications.'}</p></div>
                <input type="checkbox" role="switch" id="taskly-inbox-enabled" aria-describedby="taskly-inbox-description"
                  checked={inboxEnabled} disabled={saving} onChange={(event) => { void save({ inboxEnabled: event.currentTarget.checked }); }} />
              </div>
            </section>}
            {section === 'data' && onReset && <section className="settings-section">
              <h3>Demo data</h3>
              <div className="demo-setting">
                <p className="hint" id="demo-reset-description">Restore the sample board and profile, clear the Inbox, and turn notifications back on.</p>
                <div className="toolbar-actions">
                  <button ref={resetButton} className="secondary" disabled={saving} aria-describedby="demo-reset-description" onClick={() => {
                    if (confirmReset) {
                      onReset();
                      setFeedback('Demo reset.');
                    } else {
                      setFeedback('');
                    }
                    setConfirmReset(!confirmReset);
                  }}><RotateCcw size={16} aria-hidden />{confirmReset ? 'Confirm reset' : 'Reset demo'}</button>
                  {confirmReset && <button className="text-button" onClick={() => {
                    setConfirmReset(false);
                    resetButton.current?.focus();
                  }}>Cancel</button>}
                </div>
              </div>
            </section>}
            <p className="hint demo-reset-message" role="status">{feedback}</p>
            {error && <p className="error" role="alert">{error}</p>}
          </div>
        </div>
      </div>
    </dialog>
  </div>;
}
