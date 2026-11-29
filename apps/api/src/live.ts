import { createServer } from 'node:http';
import type { Pool } from 'pg';
import { Server } from 'socket.io';
import { z } from 'zod';
import { createApp } from './app.ts';
import { sessionHash } from './session.ts';
import type { SendEmail } from './account-email.ts';
import type { CloudAttachments } from './cloud-attachments.ts';

const subscription = z.object({ workspaceId: z.uuid(), projectId: z.uuid().optional() });
const projectRoom = (workspaceId: string, projectId: string) => `project:${workspaceId}:${projectId}`;
const workspaceRoom = (workspaceId: string) => `workspace:${workspaceId}`;
type ClientData = { session: string };

export function createTasklyServer(db: Pool, origin: string, trustProxy: string | boolean = false, mail?: SendEmail, cloudFiles?: CloudAttachments) {
  const io = new Server<never, { 'project:changed': () => void }, never, ClientData>({
    path: '/api/v1/live',
    transports: ['polling'],
    serveClient: false,
    maxHttpBufferSize: 4096,
    allowRequest(req, done) {
      const from = req.headers.origin;
      const site = req.headers['sec-fetch-site'];
      done(null, (!from || from === origin) && (!site || site === 'same-origin') && !!sessionHash(req.headers.cookie));
    },
  });

  async function authorizedSessions(workspaceId: string, projectId: string | null, sessions: string[]) {
    const { rows } = await db.query<{ token_hash: string }>(
      `SELECT s.token_hash FROM sessions s
       JOIN workspace_members m ON m.user_id = s.user_id AND m.workspace_id = $1
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ANY($3::text[]) AND s.expires_at > now() AND s.idle_until > now()
         AND ($2::uuid IS NULL OR EXISTS (SELECT 1 FROM projects p WHERE p.workspace_id = m.workspace_id AND p.id = $2))
         AND (NOT $4::boolean OR u.email_verified_at IS NOT NULL)`,
      [workspaceId, projectId, sessions, !!mail],
    );
    return new Set(rows.map(({ token_hash }) => token_hash));
  }

  io.use(async (socket, next) => {
    const scope = subscription.safeParse(socket.handshake.auth);
    const session = sessionHash(socket.request.headers.cookie);
    if (!scope.success || !session) return next(new Error('Project unavailable.'));
    const { workspaceId, projectId } = scope.data;
    try {
      const allowed = await authorizedSessions(workspaceId, projectId ?? null, [session]);
      if (!allowed.has(session)) return next(new Error('Project unavailable.'));
      socket.data = { session };
      await socket.join(projectId ? projectRoom(workspaceId, projectId) : workspaceRoom(workspaceId));
      next();
    } catch {
      next(new Error('Live updates unavailable.'));
    }
  });

  async function publish(workspaceId: string, projectId: string) {
    const clients = await io.in([projectRoom(workspaceId, projectId), workspaceRoom(workspaceId)]).fetchSockets();
    if (!clients.length) return;
    const sessions = await authorizedSessions(workspaceId, projectId, clients.map(({ data }) => data.session));
    for (const client of clients) {
      if (sessions.has(client.data.session)) client.emit('project:changed');
      else client.disconnect(true);
    }
  }

  const server = createServer(createApp(db, origin, trustProxy, (workspaceId, projectId) => {
    void publish(workspaceId, projectId).catch(() => console.error('Taskly live update delivery failed'));
  }, mail, cloudFiles));
  io.attach(server, { addTrailingSlash: false });
  return server;
}
