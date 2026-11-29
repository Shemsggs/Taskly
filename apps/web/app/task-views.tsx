'use client';

import { useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, UserRound } from 'lucide-react';
import { statuses, type Status } from './kanban';

export const priorities = ['none', 'low', 'medium', 'high', 'urgent'] as const;
type Priority = typeof priorities[number];
export type Person = { id: string; name: string };
export type Task = {
  id: string; number: number; title: string; description: string; status: Status; version: number;
  priority: Priority; start_on: string | null; due_on: string | null; labels: string[]; assignees: Person[];
};
export type ProjectTask = Task & { project_id: string; project_name: string; project_key: string };
export const capitalize = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);
const dateLabel = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });
export const displayDate = (value: string) => dateLabel.format(new Date(`${value}T00:00:00Z`));

export function TaskMetadata({ task }: { task: Task }) {
  if (task.priority === 'none' && !task.due_on && !task.assignees.length && !task.labels.length) return null;
  const today = new Date();
  const days = task.due_on ? (Date.parse(`${task.due_on}T00:00:00Z`) -
    Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())) / 86_400_000 : 0;
  const overdue = task.status !== 'done' && days < 0;
  const due = overdue ? 'Overdue' : days === 0 ? 'Due today' : days === 1 ? 'Due tomorrow' : `Due in ${days} days`;
  return <div className="task-metadata">
    {task.priority !== 'none' && <span className="metadata-pill" data-priority={task.priority}>{capitalize(task.priority)}</span>}
    {task.due_on && <span className="metadata-pill" data-overdue={overdue || undefined}><CalendarDays size={14} aria-hidden />
      <time dateTime={task.due_on} title={displayDate(task.due_on)}>{task.status === 'done' ? displayDate(task.due_on) : due}</time></span>}
    {task.assignees.length > 0 && <span><UserRound size={14} aria-hidden />{task.assignees.map(({ name }) => name).join(', ')}</span>}
    {task.labels.map((label) => <span className="metadata-pill" key={label}>{label}</span>)}
  </div>;
}

const monthLabel = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });
const dayLabel = new Intl.DateTimeFormat(undefined, { weekday: 'short', timeZone: 'UTC' });
const iso = (date: Date) => date.toISOString().slice(0, 10);

export function Schedule({ tasks, kind, openTask }: { tasks: Task[]; kind: 'calendar' | 'timeline'; openTask: (id: string) => void }) {
  const [month, setMonth] = useState(() => {
    const now = new Date();
    return new Date(Date.UTC(now.getFullYear(), now.getMonth(), 1));
  });
  const year = month.getUTCFullYear();
  const index = month.getUTCMonth();
  const days = new Date(Date.UTC(year, index + 1, 0)).getUTCDate();
  const date = (day: number) => iso(new Date(Date.UTC(year, index, day)));
  const offset = (month.getUTCDay() + 6) % 7;
  const calendarTasks = new Map<string, Task[]>();
  for (const task of tasks) {
    const on = task.due_on ?? task.start_on;
    if (on && on >= date(1) && on <= date(days)) calendarTasks.set(on, [...(calendarTasks.get(on) ?? []), task]);
  }
  const scheduled = tasks.filter((task) => {
    const start = task.start_on ?? task.due_on;
    const end = task.due_on ?? task.start_on;
    return start && end && start <= date(days) && end >= date(1);
  });
  const taskButton = (task: Task) => <button className="calendar-task" key={task.id} onClick={() => openTask(task.id)}>{task.title}</button>;
  return <section className="schedule" aria-label={capitalize(kind)}>
    <header className="schedule-header">
      <h2>{monthLabel.format(month)}</h2>
      <div className="toolbar-actions">
        <button className="icon-button" aria-label="Previous month" onClick={() => setMonth(new Date(Date.UTC(year, index - 1, 1)))}><ChevronLeft size={20} aria-hidden /></button>
        <button className="icon-button" aria-label="Next month" onClick={() => setMonth(new Date(Date.UTC(year, index + 1, 1)))}><ChevronRight size={20} aria-hidden /></button>
      </div>
    </header>
    {kind === 'calendar' ? <>
      <div className="calendar-grid">
        {Array.from({ length: 7 }, (_, day) => <div className="calendar-weekday" key={day}>{dayLabel.format(new Date(Date.UTC(2024, 0, day + 1)))}</div>)}
        {Array.from({ length: Math.ceil((offset + days) / 7) * 7 }, (_, cell) => {
          const day = cell - offset + 1;
          return <div className="calendar-day" key={cell}>{day > 0 && day <= days && <>
            <time dateTime={date(day)}>{day}</time>{calendarTasks.get(date(day))?.map(taskButton)}
          </>}</div>;
        })}
      </div>
      <div className="calendar-agenda">
        {calendarTasks.size ? [...calendarTasks].sort(([a], [b]) => a.localeCompare(b)).map(([on, entries]) => <section key={on}>
          <h3><time dateTime={on}>{displayDate(on)}</time></h3>{entries.map(taskButton)}
        </section>) : <p className="muted">No scheduled tasks this month.</p>}
      </div>
    </> : scheduled.length ? <ul className="timeline">
      {scheduled.map((task) => {
        const start = task.start_on ?? task.due_on!;
        const end = task.due_on ?? task.start_on!;
        const first = start < date(1) ? 1 : Number(start.slice(-2));
        const last = end > date(days) ? days : Number(end.slice(-2));
        return <li key={task.id}>{taskButton(task)}<p className="hint">{displayDate(start)} – {displayDate(end)}</p>
          <div className="timeline-track" aria-hidden><div style={{ marginLeft: `${(first - 1) / days * 100}%`, width: `${(last - first + 1) / days * 100}%` }} /></div>
        </li>;
      })}
    </ul> : <p className="muted">No scheduled tasks this month.</p>}
  </section>;
}

export function ProjectAnalytics({ tasks }: { tasks: Task[] }) {
  const complete = tasks.filter(({ status }) => status === 'done').length;
  const now = new Date();
  const today = iso(new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())));
  const overdue = tasks.filter(({ status, due_on }) => status !== 'done' && due_on && due_on < today).length;
  const workload = new Map<string, { name: string; count: number }>();
  for (const task of tasks) {
    if (task.status === 'done') continue;
    for (const person of task.assignees) workload.set(person.id, { name: person.name, count: (workload.get(person.id)?.count ?? 0) + 1 });
  }
  return <section className="analytics" aria-label="Project analytics">
    <dl className="analytics-summary"><div><dt>Tasks</dt><dd>{tasks.length}</dd></div><div><dt>Complete</dt><dd>{complete}</dd></div><div><dt>Overdue</dt><dd>{overdue}</dd></div></dl>
    <h2>Tasks by status</h2>
    {statuses.map(({ id, label }) => {
      const count = tasks.filter(({ status }) => status === id).length;
      return <div className="analytics-row" key={id}><span>{label}</span><progress aria-label={label} value={count} max={Math.max(1, tasks.length)} /><span>{count}</span></div>;
    })}
    <h2>Open tasks by assignee</h2>
    {workload.size ? <ul className="report-list">
      {[...workload].sort(([, left], [, right]) => right.count - left.count || left.name.localeCompare(right.name)).map(([id, person]) => <li key={id}><span>{person.name}</span><span>{person.count}</span></li>)}
    </ul> : <p className="muted">No assigned open tasks.</p>}
  </section>;
}
