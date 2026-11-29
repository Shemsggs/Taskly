'use client';

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Bell, CalendarDays, Check, ChevronDown, Columns3, Eye, EyeOff, Folder, History, LayoutGrid, List, ListChecks, LogOut, Paperclip, Plus, Search, UserPlus, X } from 'lucide-react';
import { io } from 'socket.io-client';
import { Kanban, statuses, type Placement, type Status } from './kanban';
import { capitalize, displayDate, priorities, ProjectAnalytics, Schedule, TaskMetadata, type Person, type ProjectTask, type Task } from './task-views';

type User = { id: string; name: string; email: string; verificationRequired: boolean };
type Workspace = { id: string; name: string; kind: 'personal' | 'team'; role: 'owner' | 'member' | 'viewer' };
type Project = { id: string; name: string; key: string };
type TaskComment = { id: string; body: string; author: string; created_at: string };
const notificationLabels = {
  assigned: 'Assigned to you', completed: 'Task completed',
  moved_to_todo: 'Moved to To do', moved_to_in_progress: 'Moved to In progress',
};
const commentDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

class RequestError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(`/api/v1${path}`, options);
  if (response.status === 204) return undefined as T;
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new RequestError(response.status, result?.error?.message ?? 'Taskly could not reach the API. Try again.');
  return result.data;
}

function send<T>(path: string, data?: object, method = 'POST') {
  return api<T>(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
}

const message = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong. Try again.';

function Brand() {
  return <div className="brand"><span className="brand-mark"><Columns3 size={19} aria-hidden /></span>Taskly</div>;
}

function ActionForm({ children, label, onSubmit }: {
  children?: ReactNode;
  label: string;
  onSubmit: (fields: FormData) => Promise<void>;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setError('');
    setPending(true);
    try { await onSubmit(new FormData(event.currentTarget)); }
    catch (cause) { setError(message(cause)); }
    finally { setPending(false); }
  }
  return <form onSubmit={submit} className="action-form">
    {children}
    {error && <p className="error" role="alert">{error}</p>}
    <button className="primary" type="submit" disabled={pending}>{pending ? 'Working…' : label}</button>
  </form>;
}

function Auth({ onSignIn, invitation }: { onSignIn: (user: User) => void; invitation: boolean }) {
  const [register, setRegister] = useState(false);
  const [recovery, setRecovery] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    api<{ passwordRecovery: boolean }>('/auth/options', { signal: controller.signal }).then((options) => {
      if (!controller.signal.aborted) setRecovery(options.passwordRecovery);
    }).catch(() => {});
    return () => controller.abort();
  }, []);
  return <main className="auth-layout">
    <div className="auth-main">
      <Brand />
      <div className="auth-form">
        <h1>{register ? 'Create your account' : 'Sign in to Taskly'}</h1>
        <p className="muted">{invitation ? 'Use the email address on your invitation.' : register ? 'Start with a personal workspace.' : 'Open your projects and team workspaces.'}</p>
        <ActionForm key={String(register)} label={register ? 'Create account' : 'Sign in'} onSubmit={async (fields) => {
          onSignIn(await send<User>(`/auth/${register ? 'register' : 'login'}`, Object.fromEntries(fields)));
        }}>
          {register && <label>Name<input name="name" autoComplete="name" maxLength={80} required /></label>}
          <label>Email<input type="email" name="email" autoComplete="email" maxLength={254} required /></label>
          <div className="auth-field">
            <div className="auth-password-heading">
              <label htmlFor="auth-password">Password</label>
              {!register && recovery && <a className="account-link" href="/account/recover">Forgot password?</a>}
            </div>
            <div className="auth-password">
              <input id="auth-password" name="password" type={showPassword ? 'text' : 'password'} autoComplete={register ? 'new-password' : 'current-password'}
                aria-describedby={register ? 'auth-password-hint' : undefined} minLength={register ? 12 : undefined} maxLength={128} required />
              <button type="button" className="icon-button" aria-label={showPassword ? 'Hide password' : 'Show password'}
                aria-controls="auth-password" onClick={() => setShowPassword(!showPassword)}>
                {showPassword ? <EyeOff size={19} aria-hidden /> : <Eye size={19} aria-hidden />}
              </button>
            </div>
            {register && <p id="auth-password-hint" className="hint">At least 12 characters.</p>}
          </div>
        </ActionForm>
        <div className="auth-switch">
          <span>{register ? 'Already have an account?' : 'New to Taskly?'}</span>
          <button type="button" className="text-button" onClick={() => { setShowPassword(false); setRegister(!register); }}>{register ? 'Sign in' : 'Create an account'}</button>
        </div>
      </div>
    </div>
    <AuthPreview />
  </main>;
}

const previewTasks = {
  todo: [
    { number: 1, title: 'Draft release notes', label: 'Launch' },
    { number: 4, title: 'Check signup flow', label: 'QA' },
  ],
  in_progress: [{ number: 2, title: 'Review the landing page', label: 'Design' }],
  done: [
    { number: 3, title: 'Confirm the release window', label: 'Launch' },
    { number: 5, title: 'Prepare product screenshots', label: 'Design' },
  ],
};

function AuthPreview() {
  return <aside className="auth-aside" aria-hidden="true">
    <div className="auth-plates"><span /><span /><span /><span /></div>
    <div className="auth-preview">
      <h2>A shared project board</h2>
      <p>Organize tasks, keep track of deadlines, and see what’s moving.</p>
      <div className="preview-board">
        <div className="preview-heading">
          <div><p className="preview-breadcrumb"><Folder size={14} />Projects</p><h3>Website launch</h3></div>
          <span className="preview-progress"><Check size={15} />2 of 5 complete</span>
        </div>
        <div className="preview-grid">
          {statuses.map(({ id, label }) => <div className="preview-column" key={id}>
            <div className="preview-column-title"><span><i data-status={id} />{label}</span><span>{previewTasks[id].length}</span></div>
            {previewTasks[id].map((task) => <div className="preview-task" data-featured={id === 'in_progress'} key={task.number}>
              <span className="preview-task-key">DEMO-{task.number}</span>
              <strong>{task.title}</strong>
              <span className="preview-task-label">{task.label}</span>
            </div>)}
          </div>)}
        </div>
      </div>
    </div>
  </aside>;
}

function AccountShell({ children }: { children: ReactNode }) {
  return <main className="account-layout"><div className="centered"><Brand />{children}</div></main>;
}

export function AccountPage({ purpose }: { purpose: 'recover' | 'verify' | 'reset' }) {
  const [complete, setComplete] = useState(false);
  const heading = { recover: 'Reset your password', verify: 'Verify your email', reset: 'Choose a new password' }[purpose];
  const instruction = purpose === 'verify' ? 'Sign in to the account that requested this link, then confirm here.'
    : 'Use the email address associated with your Taskly account.';
  return <AccountShell>
    <h1>{heading}</h1>
    {complete ? <p role="status">{purpose === 'recover' ? 'If an account matches, you’ll receive a password reset link.'
      : purpose === 'verify' ? 'Email verified. You can open Taskly.' : 'Password updated. Sign in with your new password.'}</p>
      : <>
        {purpose !== 'reset' && <p className="muted">{instruction}</p>}
        <ActionForm label={purpose === 'recover' ? 'Send reset link' : purpose === 'verify' ? 'Verify email' : 'Save new password'} onSubmit={async (fields) => {
          if (purpose === 'recover') await send('/auth/forgot-password', { email: fields.get('email') });
          else await send(`/auth/${purpose === 'verify' ? 'verify-email' : 'reset-password'}`, {
            token: window.location.hash.slice(1), ...(purpose === 'reset' && { password: fields.get('password') }),
          });
          if (purpose !== 'recover') window.history.replaceState(null, '', window.location.pathname);
          setComplete(true);
        }}>
          {purpose === 'recover' && <label>Email<input name="email" type="email" autoComplete="email" maxLength={254} required /></label>}
          {purpose === 'reset' && <label>New password<input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required />
            <span className="hint">At least 12 characters.</span></label>}
        </ActionForm>
      </>}
    <a className="account-link" href="/">Back to Taskly</a>
  </AccountShell>;
}

function VerifyAccount({ user, onSignOut }: { user: User; onSignOut: () => Promise<void> }) {
  const [requested, setRequested] = useState(false);
  return <AccountShell><h1>Check your email</h1>
    <p className="muted">Open the verification link sent to {user.email}, then return here.</p>
    <ActionForm label="Resend verification link" onSubmit={async () => { await send('/auth/resend-verification'); setRequested(true); }} />
    {requested && <p role="status">Verification link requested.</p>}
    <button className="secondary" onClick={() => window.location.reload()}>Check verification</button>
    <ActionForm label="Sign out" onSubmit={onSignOut} />
  </AccountShell>;
}

function Invite({ user, onSignOut }: { user: User; onSignOut: () => Promise<void> }) {
  return <AccountShell>
    <h1>Join your team</h1>
    <p className="muted">Signed in as {user.email}.</p>
    <ActionForm label="Accept invitation" onSubmit={async () => {
      const { workspaceId } = await send<{ workspaceId: string }>('/invitations/accept', { token: window.location.hash.slice(1) });
      window.location.replace(`/?workspace=${encodeURIComponent(workspaceId)}`);
    }} />
    <ActionForm label="Sign out" onSubmit={onSignOut} />
  </AccountShell>;
}

export function Taskly({ invitation = false }: { invitation?: boolean }) {
  const [user, setUser] = useState<User | null>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    api<User>('/auth/me', { signal: controller.signal }).then(setUser).catch((cause: unknown) => {
      if (controller.signal.aborted) return;
      if (cause instanceof RequestError && cause.status === 401) setUser(null);
      else setError(message(cause));
    });
    return () => controller.abort();
  }, [attempt]);

  async function signOut() {
    await send('/auth/logout');
    setUser(null);
  }

  if (error) return <AccountShell><p className="error" role="alert">{error}</p>
    <button className="secondary" onClick={() => { setError(''); setAttempt(attempt + 1); }}>Try again</button></AccountShell>;
  if (user === undefined) return <AccountShell><p role="status">Opening Taskly…</p></AccountShell>;
  if (user === null) return <Auth onSignIn={setUser} invitation={invitation} />;
  if (user.verificationRequired) return <VerifyAccount user={user} onSignOut={signOut} />;
  if (invitation) return <Invite user={user} onSignOut={signOut} />;
  return <Dashboard user={user} onSignOut={signOut} />;
}

function Dashboard({ user, onSignOut }: { user: User; onSignOut: () => Promise<void> }) {
  const [workspaces, setWorkspaces] = useState<Workspace[]>();
  const [selected, setSelected] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    api<Workspace[]>('/workspaces', { signal: controller.signal }).then((items) => {
      if (controller.signal.aborted) return;
      const preferred = new URLSearchParams(window.location.search).get('workspace');
      setWorkspaces(items);
      setSelected(items.find((item) => item.id === preferred)?.id ?? items[0]?.id ?? '');
    }).catch((cause) => { if (!controller.signal.aborted) setError(message(cause)); });
    return () => controller.abort();
  }, []);
  const workspace = workspaces?.find((item) => item.id === selected);

  function selectWorkspace(id: string) {
    setSelected(id);
    const url = new URL(window.location.href);
    url.searchParams.set('workspace', id);
    window.history.replaceState(null, '', url);
  }

  return <div className="dashboard">
    <a className="skip" href="#workspace-content">Skip to workspace</a>
    <header className="app-header"><Brand /><div className="account"><span className="avatar" aria-hidden>{user.name.slice(0, 1).toUpperCase()}</span>
      <span className="account-name">{user.name}</span><button className="icon-button" aria-label="Sign out" title="Sign out" onClick={() => { onSignOut().catch((cause) => setError(message(cause))); }}><LogOut size={17} aria-hidden /></button></div></header>
    <aside className="sidebar" aria-label="Workspaces">
      <div className="side-heading"><h2>Workspaces</h2><button className="icon-button" aria-label="New team workspace" title="New team workspace" aria-expanded={creating} disabled={!workspaces} onClick={() => setCreating(!creating)}><Plus size={17} aria-hidden /></button></div>
      {workspaces?.map((item) => <button className="workspace-button" key={item.id} aria-pressed={selected === item.id} onClick={() => selectWorkspace(item.id)}>
        <Folder size={17} aria-hidden />{item.name}</button>)}
      {creating && <ActionForm label="Create workspace" onSubmit={async (fields) => {
        const created = await send<Workspace>('/workspaces', Object.fromEntries(fields));
        setWorkspaces((items) => [...(items ?? []), created]);
        selectWorkspace(created.id);
        setCreating(false);
      }}><label>Team name<input name="name" maxLength={80} required /></label></ActionForm>}
    </aside>
    <main id="workspace-content" className="workspace-content" tabIndex={-1}>
      {error && <p className="error" role="alert">{error}</p>}
      {workspace ? <Projects key={workspace.id} workspace={workspace} /> : !error && <p role="status">{workspaces ? 'Choose or create a workspace.' : 'Loading workspaces…'}</p>}
    </main>
  </div>;
}

function Projects({ workspace }: { workspace: Workspace }) {
  const [projects, setProjects] = useState<Project[]>();
  const [selected, setSelected] = useState('');
  const [section, setSection] = useState<'projects' | 'my-tasks' | 'search' | 'activity' | 'inbox'>('projects');
  const [panel, setPanel] = useState<'project' | 'invite'>();
  const [inviteLink, setInviteLink] = useState('');
  const [error, setError] = useState('');
  const path = `/workspaces/${workspace.id}`;
  useEffect(() => {
    const controller = new AbortController();
    api<Project[]>(`${path}/projects`, { signal: controller.signal }).then((items) => {
      if (controller.signal.aborted) return;
      setProjects(items);
      setSelected(items[0]?.id ?? '');
    }).catch((cause) => { if (!controller.signal.aborted) setError(message(cause)); });
    return () => controller.abort();
  }, [path]);
  const project = projects?.find((item) => item.id === selected);
  return <>
    <div className="workspace-toolbar">
      <div className="breadcrumb"><Folder size={17} aria-hidden /><span>{workspace.name}</span></div>
      <div className="toolbar-actions">
        {workspace.role === 'owner' && workspace.kind === 'team' && <button className="secondary" aria-expanded={panel === 'invite'} onClick={() => { setInviteLink(''); setPanel(panel === 'invite' ? undefined : 'invite'); }}><UserPlus size={16} aria-hidden />Invite</button>}
        {workspace.role === 'owner' && <button className="secondary" aria-expanded={panel === 'project'} disabled={!projects} onClick={() => setPanel(panel === 'project' ? undefined : 'project')}><Plus size={16} aria-hidden />New project</button>}
      </div>
    </div>
    {panel === 'project' && <div className="inline-panel"><h2>New project</h2><ActionForm label="Create project" onSubmit={async (fields) => {
      const created = await send<Project>(`${path}/projects`, Object.fromEntries(fields));
      setProjects((items) => [...(items ?? []), created]);
      setSelected(created.id);
        setSection('projects');
      setPanel(undefined);
    }}><label>Project name<input name="name" maxLength={80} required /></label>
      <label>Project key<input name="key" placeholder="WEB" pattern="[A-Za-z][A-Za-z0-9]{1,7}" minLength={2} maxLength={8} required /><span className="hint">2–8 letters or numbers, starting with a letter.</span></label></ActionForm></div>}
    {panel === 'invite' && <div className="inline-panel"><h2>Invite to workspace</h2><ActionForm label="Generate invite link" onSubmit={async (fields) => {
      setInviteLink('');
      const result = await send<{ url: string }>(`${path}/invitations`, Object.fromEntries(fields));
      setInviteLink(result.url);
    }}><label>Email<input name="email" type="email" maxLength={254} required /></label>
      <label>Role<select name="role"><option value="member">Member</option><option value="viewer">Viewer</option></select></label></ActionForm>
      {inviteLink && <label className="invite-link">Share this link privately with the invitee<input readOnly value={inviteLink} onFocus={(event) => event.currentTarget.select()} /><span className="hint" role="status">Link created. It expires in 72 hours.</span></label>}
    </div>}
    {error && <p className="error" role="alert">{error}</p>}
    <nav className="workspace-nav" aria-label="Workspace views">
      <button className="secondary" aria-pressed={section === 'projects'} onClick={() => setSection('projects')}><Folder size={16} aria-hidden />Projects</button>
      <button className="secondary" aria-pressed={section === 'my-tasks'} onClick={() => setSection('my-tasks')}><ListChecks size={16} aria-hidden />My Tasks</button>
      <button className="secondary" aria-pressed={section === 'search'} onClick={() => setSection('search')}><Search size={16} aria-hidden />Search</button>
      <button className="secondary" aria-pressed={section === 'activity'} onClick={() => setSection('activity')}><History size={16} aria-hidden />Activity</button>
      <button className="secondary" aria-pressed={section === 'inbox'} onClick={() => setSection('inbox')}><Bell size={16} aria-hidden />Inbox</button>
    </nav>
    {section === 'my-tasks' || section === 'search' ? <WorkspaceTasks key={section} workspace={workspace} search={section === 'search'} />
      : section === 'activity' || section === 'inbox' ? <WorkspaceEvents key={section} workspace={workspace} view={section} /> : <>
    {!!projects?.length && <label className="project-picker">Project<span className="select-wrap"><select value={selected} onChange={(event) => setSelected(event.target.value)}>
      {projects.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select><ChevronDown size={16} aria-hidden /></span></label>}
    {project ? <Board key={project.id} project={project} workspaceId={workspace.id} role={workspace.role} /> : !error && (
      projects ? <div className="empty-project"><LayoutGrid size={28} aria-hidden /><h1>No projects yet</h1><p className="muted">{workspace.role === 'owner' ? 'Create a project to start tracking tasks.' : 'Projects will appear here when an owner creates one.'}</p>
        {workspace.role === 'owner' && <div className="sample-project"><ActionForm label="Add sample project" onSubmit={async () => {
          const sample = await send<Project>(`${path}/demo-project`);
          setProjects((items) => [...(items ?? []).filter(({ id }) => id !== sample.id), sample]);
          setSelected(sample.id);
        }} /></div>}</div> : <p role="status">Loading projects…</p>
    )}</>}
  </>;
}

function useWorkspaceRevision(workspaceId: string) {
  const [revision, setRevision] = useState(0);
  const refresh = () => setRevision((value) => value + 1);
  useEffect(() => {
    const socket = io({ path: '/api/v1/live', addTrailingSlash: false, transports: ['polling'], auth: { workspaceId } });
    const update = () => setRevision((value) => value + 1);
    socket.on('connect', update).on('project:changed', update);
    return () => { socket.disconnect(); };
  }, [workspaceId]);
  return { revision, refresh };
}

function WorkspaceTasks({ workspace, search }: { workspace: Workspace; search: boolean }) {
  const [tasks, setTasks] = useState<ProjectTask[]>();
  const [openId, setOpenId] = useState('');
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const { revision, refresh } = useWorkspaceRevision(workspace.id);
  const path = `/workspaces/${workspace.id}`;
  const openTask = tasks?.find(({ id }) => id === openId);
  const endpoint = search ? query && `${path}/search?q=${encodeURIComponent(query)}` : `${path}/my-tasks`;

  useEffect(() => {
    if (!endpoint) return;
    const controller = new AbortController();
    api<ProjectTask[]>(endpoint, { signal: controller.signal }).then((items) => {
      if (controller.signal.aborted) return;
      setTasks(items);
      setError('');
    }).catch((cause: unknown) => { if (!controller.signal.aborted) setError(message(cause)); });
    return () => controller.abort();
  }, [endpoint, revision]);

  return <section className="workspace-page">
    <div className="workspace-page-heading"><h1>{search ? 'Search' : 'My Tasks'}</h1>{!search && <button className="secondary" onClick={refresh}>Refresh</button>}</div>
    {search && <div className="search-form"><ActionForm label="Search tasks" onSubmit={async (fields) => {
      const next = String(fields.get('query')).trim();
      if (!next) throw new Error('Enter a search term.');
      setTasks(undefined);
      setQuery(next);
      refresh();
    }}><label>Search this workspace<input name="query" type="search" placeholder="Task title, ID, or label" maxLength={120} required /></label></ActionForm></div>}
    {error && <p className="error" role="alert">{error}</p>}
    {tasks ? tasks.length ? <ul className="assigned-list">
      {tasks.map((task) => <li key={task.id}>
        <div><span className="task-id">{task.project_key}-{task.number} · {task.project_name}</span><h2><button className="task-title-button" onClick={() => setOpenId(task.id)}>{task.title}</button></h2><TaskMetadata task={task} /></div>
        <span className="column-name"><i data-status={task.status} aria-hidden />{statuses.find(({ id }) => id === task.status)?.label}</span>
      </li>)}
    </ul> : <div className="empty-project"><ListChecks size={28} aria-hidden /><h2>{search ? 'No matching tasks' : 'No assigned tasks'}</h2>
      <p className="muted">{search ? 'Try a different title, project, or label.' : 'Tasks assigned to you in this workspace appear here.'}</p></div>
      : !error && endpoint && <p role="status">Loading tasks…</p>}
    {openTask && <TaskDetails key={openTask.id} task={openTask} taskKey={`${openTask.project_key}-${openTask.number}`}
      path={`${path}/tasks/${openTask.id}`} workspacePath={path} readOnly={workspace.role === 'viewer'} revision={revision}
      onRefresh={refresh} onClose={() => setOpenId('')} />}
  </section>;
}

function WorkspaceEvents({ workspace, view }: { workspace: Workspace; view: 'activity' | 'inbox' }) {
  type Entry = { id: string; task_id: string; title: string; created_at: string; action?: string; actor?: string; kind?: keyof typeof notificationLabels; read_at?: string | null };
  const [items, setItems] = useState<Entry[]>();
  const [openId, setOpenId] = useState('');
  const [openTask, setOpenTask] = useState<ProjectTask>();
  const [error, setError] = useState('');
  const { revision, refresh } = useWorkspaceRevision(workspace.id);
  const path = `/workspaces/${workspace.id}`;
  const inbox = view === 'inbox';
  const endpoint = inbox ? 'notifications' : 'activity';

  useEffect(() => {
    const controller = new AbortController();
    api<Entry[]>(`${path}/${endpoint}`, { signal: controller.signal }).then((data) => {
      if (!controller.signal.aborted) { setItems(data); setError(''); }
    }).catch((cause: unknown) => { if (!controller.signal.aborted) setError(message(cause)); });
    return () => controller.abort();
  }, [endpoint, path, revision]);

  useEffect(() => {
    if (!openId) return;
    const controller = new AbortController();
    api<ProjectTask>(`${path}/tasks/${openId}`, { signal: controller.signal }).then((task) => {
      if (!controller.signal.aborted) setOpenTask(task);
    }).catch((cause: unknown) => { if (!controller.signal.aborted) setError(message(cause)); });
    return () => controller.abort();
  }, [openId, path, revision]);

  return <section className="workspace-page">
    <div className="workspace-page-heading"><h1>{inbox ? 'Inbox' : 'Activity'}</h1><button className="secondary" onClick={refresh}>Refresh</button></div>
    {error && <p role="alert" className="error">{error}</p>}
    {items?.length ? <ul className="assigned-list">
      {items.map((item) => <li key={item.id}>
        <div><p className="hint">{item.kind ? notificationLabels[item.kind] : `${item.actor} ${item.action === 'planned' ? 'updated planning for' : item.action === 'commented' ? 'commented on' : item.action === 'attached' ? 'added a file to' : item.action}`}</p>
          <h2><button className="task-title-button" onClick={() => { setOpenTask(undefined); setOpenId(item.task_id); }}>{item.title}</button></h2>
          <time className="hint" dateTime={item.created_at}>{commentDate.format(new Date(item.created_at))}</time></div>
        {inbox && !item.read_at && <button className="secondary" onClick={() => {
          send(`${path}/notifications/${item.id}/read`, undefined, 'PATCH').then(refresh).catch((cause: unknown) => setError(message(cause)));
        }}>Mark as read</button>}
      </li>)}
    </ul> : !error && <p className="muted">{items ? inbox ? 'No notifications yet.' : 'No task activity yet.' : 'Loading…'}</p>}
    {openTask && <TaskDetails key={openTask.id} task={openTask} taskKey={`${openTask.project_key}-${openTask.number}`}
      path={`${path}/tasks/${openTask.id}`} workspacePath={path} readOnly={workspace.role === 'viewer'} revision={revision}
      onRefresh={refresh} onClose={() => { setOpenId(''); setOpenTask(undefined); }} />}
  </section>;
}

function Board({ project, workspaceId, role }: { project: Project; workspaceId: string; role: Workspace['role'] }) {
  const readOnly = role === 'viewer';
  const [tasks, setTasks] = useState<Task[]>();
  const [creating, setCreating] = useState(false);
  const [view, setView] = useState<'board' | 'list' | 'calendar' | 'timeline' | 'analytics' | 'automations'>('board');
  const [priority, setPriority] = useState('');
  const [label, setLabel] = useState('');
  const [assignee, setAssignee] = useState('');
  const [moving, setMoving] = useState<string>();
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [openTaskId, setOpenTaskId] = useState('');
  const [revision, setRevision] = useState(0);
  const [live, setLive] = useState<'connecting' | 'live' | 'offline'>('connecting');
  const path = `/workspaces/${workspaceId}`;
  const taskPath = `${path}/projects/${project.id}/tasks`;
  const openTask = tasks?.find((task) => task.id === openTaskId);
  const refresh = () => setRevision((value) => value + 1);

  useEffect(() => {
    const socket = io({
      path: '/api/v1/live',
      addTrailingSlash: false,
      transports: ['polling'],
      auth: { workspaceId, projectId: project.id },
    });
    socket.on('connect', () => { setLive('live'); setRevision((value) => value + 1); });
    socket.on('project:changed', () => setRevision((value) => value + 1));
    socket.on('disconnect', () => setLive('offline'));
    socket.on('connect_error', () => setLive('offline'));
    return () => { socket.disconnect(); };
  }, [workspaceId, project.id]);

  useEffect(() => {
    const controller = new AbortController();
    api<Task[]>(taskPath, { signal: controller.signal }).then((data) => {
      if (controller.signal.aborted) return;
      setTasks(data);
      setLoadError('');
    })
      .catch((cause) => { if (!controller.signal.aborted) setLoadError(message(cause)); });
    return () => controller.abort();
  }, [taskPath, revision]);

  async function move(task: Task, status: Status, placement?: Placement) {
    setMoving(task.id);
    setError('');
    try {
      await send<Task>(`${path}/tasks/${task.id}/move`, { status, version: task.version, placement }, 'PATCH');
      refresh();
    } catch (cause) {
      if (cause instanceof RequestError && cause.status === 409) {
        refresh();
        setError('The board changed before your move. Review the latest order and try again.');
      } else setError(message(cause));
    } finally { setMoving(undefined); }
  }

  const completed = tasks?.filter((task) => task.status === 'done').length ?? 0;
  const labels = [...new Set((tasks ?? []).flatMap((task) => task.labels.map((name) => name.toLowerCase())))].sort();
  const assignees = [...new Map((tasks ?? []).flatMap((task) => task.assignees.map((person) => [person.id, person] as const))).values()]
    .sort((a, b) => a.name.localeCompare(b.name));
  const filtered = !!(priority || label || assignee);
  const visible = (tasks ?? []).filter((task) => (!priority || task.priority === priority)
    && (!label || task.labels.some((item) => item.toLowerCase() === label))
    && (!assignee || task.assignees.some(({ id }) => id === assignee)));
  const taskCard = (task: Task, handle?: ReactNode) => <article className="task-card" key={task.id}>
    <div className="task-card-top"><span className="task-id">{project.key}-{task.number}</span>{handle}</div>
    <h3><button className="task-title-button" onClick={() => setOpenTaskId(task.id)}>{task.title}</button></h3>
    {task.description && <p>{task.description}</p>}
    <TaskMetadata task={task} />
    {readOnly ? <span className="task-status">{statuses.find(({ id }) => id === task.status)?.label}</span> : <div className="move-control">
      <span className="select-wrap"><select aria-label={`Move ${task.title}`} value={task.status} disabled={!!moving} onChange={(event) => { void move(task, event.target.value as Status); }}>
        {statuses.map(({ id, label }) => <option value={id} key={id}>{label}</option>)}
      </select><ChevronDown size={14} aria-hidden /></span></div>}
  </article>;
  return <section aria-label="Project tasks">
    <div className="project-title"><div><h1>{project.name}</h1>
      {tasks && <p className="progress"><Check size={15} aria-hidden />{completed} of {tasks.length} complete</p>}
    </div>{!readOnly && <button className="primary" aria-expanded={creating} disabled={!tasks} onClick={() => setCreating(!creating)}><Plus size={17} aria-hidden />New task</button>}</div>
    {creating && <div className="inline-panel"><h2>New task</h2><ActionForm label="Create task" onSubmit={async (fields) => {
      await send<Task>(taskPath, Object.fromEntries(fields));
      refresh();
      setCreating(false);
    }}><label>Title<input name="title" maxLength={200} required /></label>
      <label>Description<textarea name="description" rows={3} maxLength={5_000} /></label></ActionForm></div>}
    <div className="board-toolbar">
      <div className="view-switch" role="group" aria-label="Project view">
        <button aria-pressed={view === 'board'} onClick={() => setView('board')}><Columns3 size={16} aria-hidden />Board</button>
        <button aria-pressed={view === 'list'} onClick={() => setView('list')}><List size={16} aria-hidden />List</button>
        <button aria-pressed={view === 'calendar'} onClick={() => setView('calendar')}><CalendarDays size={16} aria-hidden />Calendar</button>
        <button aria-pressed={view === 'timeline'} onClick={() => setView('timeline')}>Timeline</button>
        <button aria-pressed={view === 'analytics'} onClick={() => setView('analytics')}>Analytics</button>
        <button aria-pressed={view === 'automations'} onClick={() => setView('automations')}>Automations</button>
      </div>
      <span className="live-status" data-live={live} role="status">{live === 'live' ? 'Live updates on' : live === 'offline' ? 'Live updates offline' : 'Connecting…'}</span>
      {live === 'offline' && <button className="secondary" onClick={() => { setError(''); refresh(); }}>Refresh board</button>}
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    {loadError && <p className="error" role="alert">{loadError} <button className="text-button" onClick={refresh}>Retry</button></p>}
    {tasks && view !== 'analytics' && view !== 'automations' && <div className="task-filters" aria-label="Task filters" role="group">
      <label>Priority<select value={priority} onChange={(event) => setPriority(event.target.value)}><option value="">All priorities</option>{priorities.map((value) => <option key={value} value={value}>{capitalize(value)}</option>)}</select></label>
      <label>Label<select value={label} onChange={(event) => setLabel(event.target.value)}><option value="">All labels</option>{labels.map((value) => <option key={value}>{value}</option>)}</select></label>
      <label>Assignee<select value={assignee} onChange={(event) => setAssignee(event.target.value)}><option value="">All assignees</option>{assignees.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label>
      {filtered && <button className="secondary" onClick={() => { setPriority(''); setLabel(''); setAssignee(''); }}>Clear filters</button>}
    </div>}
    {tasks && filtered && !readOnly && view === 'board' && <p className="hint drag-hint">Clear filters to drag and reorder cards.</p>}
    {!tasks && !loadError && <p role="status">Loading tasks…</p>}
    {tasks && view === 'board' && <Kanban tasks={visible} readOnly={readOnly || filtered} saving={!!moving} renderTask={taskCard} onMove={move} />}
    {tasks && view === 'list' && <div className="task-list"><h2 className="sr-only">All tasks</h2>{visible.length ? visible.map((task) => taskCard(task)) : <p className="muted">No matching tasks.</p>}</div>}
    {tasks && (view === 'calendar' || view === 'timeline') && <Schedule tasks={visible} kind={view} openTask={setOpenTaskId} />}
    {tasks && view === 'analytics' && <ProjectAnalytics tasks={tasks} />}
    {view === 'automations' && <ProjectAutomations path={`${path}/projects/${project.id}/automation/rules`} canEdit={role === 'owner'} revision={revision} onRefresh={refresh} />}
    {openTask && <TaskDetails key={openTask.id} task={openTask} taskKey={`${project.key}-${openTask.number}`}
      path={`${path}/tasks/${openTask.id}`} workspacePath={path} readOnly={readOnly} revision={revision}
      onRefresh={refresh} onClose={() => setOpenTaskId('')} />}
  </section>;
}

const automationRecipients = { assignees: 'Task assignees', owners: 'Workspace owners' };
type AutomationRule = { status: Status; recipient: keyof typeof automationRecipients };

function ProjectAutomations({ path, canEdit, revision, onRefresh }: { path: string; canEdit: boolean; revision: number; onRefresh: () => void }) {
  const [rules, setRules] = useState<AutomationRule[]>();
  const [loadError, setLoadError] = useState('');
  const [removeError, setRemoveError] = useState('');
  const [removing, setRemoving] = useState('');
  const statusSelect = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    api<AutomationRule[]>(path, { signal: controller.signal }).then((data) => {
      if (!controller.signal.aborted) { setRules(data); setLoadError(''); }
    }).catch((cause: unknown) => { if (!controller.signal.aborted) setLoadError(message(cause)); });
    return () => controller.abort();
  }, [path, revision]);

  async function removeRule(key: string) {
    setRemoving(key);
    setRemoveError('');
    try {
      await send(`${path}/${key}`, { enabled: false }, 'PUT');
      statusSelect.current?.focus();
      onRefresh();
    } catch (cause) { setRemoveError(message(cause)); }
    finally { setRemoving(''); }
  }

  return <section className="automation-panel" aria-labelledby="automation-title">
    <h2 id="automation-title">Project automations</h2>
    <p className="muted">Send an Inbox notification when a task moves into a status.</p>
    {loadError && <p className="error" role="alert">{loadError} <button className="text-button" onClick={onRefresh}>Retry</button></p>}
    {!rules && !loadError && <p className="muted" role="status">Loading rules…</p>}
    {rules && <>
      {rules.length ? <ul className="automation-rules" aria-label="Active rules">{rules.map(({ status, recipient }) => {
        const key = `${status}/${recipient}`;
        const statusLabel = statuses.find(({ id }) => id === status)?.label;
        return <li key={key}>
          <div><strong>Moves to {statusLabel}</strong><p className="hint">{automationRecipients[recipient]}</p></div>
          {canEdit && <button className="secondary" aria-label={`Remove ${statusLabel} rule for ${automationRecipients[recipient]}`}
            disabled={!!removing || !!loadError} onClick={() => void removeRule(key)}>{removing === key ? 'Removing…' : 'Remove'}</button>}
        </li>;
      })}</ul> : <p className="muted">No rules yet.</p>}
      {removeError && <p className="error" role="alert">{removeError}</p>}
      {canEdit && !loadError && <ActionForm label="Add rule" onSubmit={async (fields) => {
        const status = fields.get('status');
        const recipient = fields.get('recipient');
        if (rules.some((rule) => rule.status === status && rule.recipient === recipient)) throw new Error('This rule is already active.');
        await send(`${path}/${status}/${recipient}`, { enabled: true }, 'PUT');
        onRefresh();
      }}>
        <div className="automation-fields">
          <label>When a task moves to<select name="status" defaultValue="done" ref={statusSelect}>
            {statuses.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          </select></label>
          <label>Notify<select name="recipient">
            {Object.entries(automationRecipients).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
        </div>
      </ActionForm>}
    </>}
  </section>;
}

function TaskDetails({ task, taskKey, path, workspacePath, readOnly, revision, onRefresh, onClose }: {
  task: Task;
  taskKey: string;
  path: string;
  workspacePath: string;
  readOnly: boolean;
  revision: number;
  onRefresh: () => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState<Task>();
  const [planning, setPlanning] = useState<Task>();
  const [members, setMembers] = useState<Person[]>();
  const [memberError, setMemberError] = useState('');
  const [comments, setComments] = useState<TaskComment[]>();
  const [commentError, setCommentError] = useState('');
  const [comment, setComment] = useState('');

  function closeDetails() {
    dialog.current?.close();
    onClose();
  }

  useEffect(() => {
    if (!planning) return;
    const controller = new AbortController();
    api<Person[]>(`${workspacePath}/members`, { signal: controller.signal }).then((items) => {
      if (!controller.signal.aborted) setMembers(items);
    }).catch((cause: unknown) => { if (!controller.signal.aborted) setMemberError(message(cause)); });
    return () => controller.abort();
  }, [planning, workspacePath]);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { element?.close(); };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    api<TaskComment[]>(`${path}/comments`, { signal: controller.signal }).then((data) => {
      if (controller.signal.aborted) return;
      setComments(data);
      setCommentError('');
    }).catch((cause) => { if (!controller.signal.aborted) setCommentError(message(cause)); });
    return () => controller.abort();
  }, [path, revision]);

  return <dialog ref={dialog} className="task-details" aria-labelledby="task-details-heading"
    onCancel={(event) => { event.preventDefault(); closeDetails(); }}>
    <header className="details-header">
      <span className="task-id">{taskKey}</span>
      <button className="icon-button" aria-label="Close task details" onClick={closeDetails}><X size={20} aria-hidden /></button>
    </header>
    <div className="details-body">
      <h2 id="task-details-heading">{task.title}</h2>
      <span className="column-name"><i data-status={task.status} aria-hidden />{statuses.find(({ id }) => id === task.status)?.label}</span>
      {draft ? <div className="details-edit">
        {draft.version !== task.version && <p className="error" role="status">This task changed while you were editing. Cancel and reopen editing to use the latest version.</p>}
        <ActionForm label="Save changes" onSubmit={async (fields) => {
          try {
            await send<Task>(path, { ...Object.fromEntries(fields), version: draft.version }, 'PATCH');
            setDraft(undefined);
          } catch (cause) {
            if (cause instanceof RequestError && cause.status === 409) onRefresh();
            throw cause;
          }
          onRefresh();
        }}><label>Task title<input name="title" defaultValue={draft.title} maxLength={200} required /></label>
          <label>Description<textarea name="description" defaultValue={draft.description} rows={4} maxLength={5000} /></label>
        </ActionForm>
        <button className="secondary" onClick={() => setDraft(undefined)}>Cancel edit</button>
      </div> : <div className="details-description">
        <p className={task.description ? '' : 'muted'}>{task.description || 'No description yet.'}</p>
        {!readOnly && !planning && <button className="secondary" onClick={() => setDraft(task)}>Edit task</button>}
      </div>}
      <section className="details-planning" aria-label="Task planning">
        <h3>Planning</h3>
        <TaskMetadata task={task} />
        {task.start_on && <p className="hint">Starts {displayDate(task.start_on)}</p>}
        {!readOnly && !planning && !draft && <button className="secondary" onClick={() => { setMemberError(''); setPlanning(task); }}>Edit planning</button>}
        {planning && <>
          {planning.version !== task.version && <p className="error" role="status">The task changed. Cancel and reopen planning to use the latest version.</p>}
          {memberError && <p className="error" role="alert">{memberError}</p>}
          {members ? <ActionForm label="Save planning" onSubmit={async (fields) => {
            try {
              await send(`${path}/planning`, {
                version: planning.version, priority: fields.get('priority'),
                start_on: fields.get('start_on') || null, due_on: fields.get('due_on') || null,
                labels: String(fields.get('labels')).split(',').map((item) => item.trim()).filter(Boolean), assignee_ids: fields.getAll('assignee'),
              }, 'PUT');
              setPlanning(undefined);
            } catch (cause) {
              if (cause instanceof RequestError && cause.status === 409) onRefresh();
              throw cause;
            }
            onRefresh();
          }}>
            <label>Priority<select name="priority" defaultValue={planning.priority}>{priorities.map((value) => <option value={value} key={value}>{capitalize(value)}</option>)}</select></label>
            <div className="date-fields"><label>Start date<input name="start_on" type="date" defaultValue={planning.start_on ?? ''} /></label>
              <label>Due date<input name="due_on" type="date" defaultValue={planning.due_on ?? ''} /></label></div>
            <label>Labels<input name="labels" maxLength={248} defaultValue={planning.labels.join(', ')} /><span className="hint">Use commas between labels.</span></label>
            <fieldset className="assignee-list"><legend>Assignees</legend>{members.map((person) => <label key={person.id}>
              <input type="checkbox" name="assignee" value={person.id} defaultChecked={planning.assignees.some(({ id }) => id === person.id)} />{person.name}
            </label>)}</fieldset>
          </ActionForm> : !memberError && <p role="status">Loading members…</p>}
          <button className="secondary" onClick={() => setPlanning(undefined)}>Cancel planning</button>
        </>}
      </section>
      <TaskAttachments path={path} readOnly={readOnly} revision={revision} onRefresh={onRefresh} />
      <section className="details-comments" aria-labelledby="task-comments-heading">
        <h3 id="task-comments-heading">Comments</h3>
        {commentError && <p className="error" role="alert">{commentError}</p>}
        {comments ? comments.length ? <ol className="comment-thread">
          {comments.map((item) => <li key={item.id}>
            <div className="comment-meta"><strong>{item.author}</strong><time dateTime={item.created_at}>{commentDate.format(new Date(item.created_at))}</time></div>
            <p>{item.body}</p>
          </li>)}
        </ol> : <p className="muted">No comments yet.</p> : !commentError && <p role="status">Loading comments…</p>}
        {!readOnly && <ActionForm label="Post comment" onSubmit={async (fields) => {
          const saved = await send<TaskComment>(`${path}/comments`, Object.fromEntries(fields));
          setComments((items) => items?.some(({ id }) => id === saved.id) ? items : [...(items ?? []), saved]);
          setComment((current) => current === fields.get('body') ? '' : current);
          onRefresh();
        }}><label>Write a comment<textarea name="body" rows={3} maxLength={4000} required value={comment}
          onChange={(event) => setComment(event.target.value)} /></label></ActionForm>}
      </section>
    </div>
  </dialog>;
}

function TaskAttachments({ path, readOnly, revision, onRefresh }: { path: string; readOnly: boolean; revision: number; onRefresh: () => void }) {
  type Attachment = { id: string; name: string; size: number };
  const [data, setData] = useState<{ enabled: boolean; items: Attachment[] }>();
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const endpoint = `${path}/attachments`;
  useEffect(() => {
    const controller = new AbortController();
    api<{ enabled: boolean; items: Attachment[] }>(endpoint, { signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted) { setData(result); setError(''); }
    }).catch((cause: unknown) => { if (!controller.signal.aborted) setError(message(cause)); });
    return () => controller.abort();
  }, [endpoint, revision]);
  if (!data?.enabled && !error) return null;
  return <section className="details-planning" aria-label="Attachments">
    <h3>Attachments</h3>
    {error && <p className="error" role="alert">{error}</p>}
    {data?.items.length ? <ul className="attachment-list">{data.items.map((file) => <li key={file.id}>
      <a href={`/api/v1${endpoint}/${file.id}/download`} download><Paperclip size={16} aria-hidden />{file.name}</a><span className="hint">{Math.max(1, Math.ceil(file.size / 1024))} KB</span>
    </li>)}</ul> : <p className="muted">No attachments yet.</p>}
    {!readOnly && data?.enabled && <ActionForm label="Upload file" onSubmit={async (fields) => {
      const file = fields.get('file');
      if (!(file instanceof File) || !file.size || file.size > 5 * 1024 * 1024) throw new Error('Choose a file up to 5 MB.');
      const saved = await api<Attachment>(`${endpoint}?name=${encodeURIComponent(file.name)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file,
      });
      setData((current) => current && !current.items.some(({ id }) => id === saved.id) ? { ...current, items: [...current.items, saved] } : current);
      if (input.current) input.current.value = '';
      onRefresh();
    }}><label>Choose a file<input ref={input} type="file" name="file" accept="image/png,image/jpeg,application/pdf" required />
      <span className="hint">PDF, PNG, or JPEG up to 5 MB.</span></label></ActionForm>}
  </section>;
}
