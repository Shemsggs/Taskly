import type { PoolClient } from 'pg';

export async function recordActivity(db: PoolClient, workspaceId: string, taskId: string, actorId: string,
  action: 'created' | 'edited' | 'planned' | 'moved' | 'commented' | 'attached') {
  await db.query('INSERT INTO task_activity (workspace_id, task_id, actor_id, action) VALUES ($1, $2, $3, $4)',
    [workspaceId, taskId, actorId, action]);
}
