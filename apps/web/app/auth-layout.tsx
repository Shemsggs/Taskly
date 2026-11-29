'use client';

import type { ReactNode } from 'react';
import { Check, Folder } from 'lucide-react';
import { Brand } from './brand';
import { statuses } from './kanban';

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

export function AuthLayout({ children }: { children: ReactNode }) {
  return <main className="auth-layout">
    <div className="auth-main"><Brand /><div className="auth-form">{children}</div></div>
    <aside className="auth-aside" aria-hidden="true">
      <div className="auth-plates"><span /><span /><span /><span /></div>
      <div className="auth-preview">
        <h2>See the work move.</h2>
        <p>Plan the launch, move work across the board, and keep everyone on the same page.</p>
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
    </aside>
  </main>;
}
