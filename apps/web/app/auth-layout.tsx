import type { ReactNode } from 'react';
import { ProjectProgress } from './kanban';
import { Brand } from './brand';

export function AuthLayout({ children }: { children: ReactNode }) {
  return <main className="auth-layout">
    <div className="auth-main"><Brand /><div className="auth-form">{children}</div></div>
    <aside className="auth-aside" aria-hidden="true">
      <div className="auth-preview">
        <h2>Keep the project <span>moving.</span></h2>
        <p>Plan tasks, track deadlines, and keep your team on the same board.</p>
        <div className="auth-showcase">
          <div className="preview-task preview-task-back">
            <div className="preview-task-meta"><span>WEB-1</span><span className="metadata-pill">Launch</span></div>
            <strong>Draft release notes</strong>
            <span className="hint">To do</span>
          </div>
          <div className="preview-task preview-task-front">
            <div className="preview-task-meta"><span>WEB-2</span><span className="metadata-pill">Design</span></div>
            <strong>Review the landing page</strong>
            <span className="preview-task-status"><i data-status="in_progress" />In progress</span>
          </div>
          <div className="preview-summary"><ProjectProgress completed={2} total={5} /></div>
        </div>
      </div>
    </aside>
  </main>;
}
