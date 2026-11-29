import { randomBytes, randomUUID } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import express, { type ErrorRequestHandler, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { Pool } from 'pg';
import { z } from 'zod';
import { schemaVersion, transaction } from './db.ts';
import { digest, sessionHash, sessionName } from './session.ts';
import { recordActivity } from './task-activity.ts';
import { sendAccountLink, type SendEmail } from './account-email.ts';
import type { CloudAttachments } from './cloud-attachments.ts';

const sessionAge = 7 * 24 * 60 * 60 * 1_000;
const token = () => randomBytes(32).toString('base64url');
const passwordOptions = { memoryCost: 19_456, timeCost: 2, parallelism: 1 };
const email = z.email().max(254).transform((value) => value.toLowerCase());
const password = z.string().min(12).max(128);
const name = z.string().trim().min(1).max(80);
const credentials = z.object({ email, password: z.string().min(1).max(128) });
const registration = z.object({ name, email, password });
const accountUpdate = z.strictObject({ name: name.optional(), inboxEnabled: z.boolean().optional() })
  .refine(({ name, inboxEnabled }) => name !== undefined || inboxEnabled !== undefined);
type Account = { id: string; name: string; email: string; inbox_enabled: boolean; email_verified_at: Date | null };
const projectInput = z.object({ name, key: z.string().trim().regex(/^[a-z][a-z0-9]{1,7}$/i).transform((key) => key.toUpperCase()) });
const taskInput = z.object({ title: z.string().trim().min(1).max(200), description: z.string().trim().max(5_000).default('') });
const version = z.number().int().positive().max(2_147_483_646);
const taskEdit = taskInput.required().extend({ version });
const taskStatus = z.enum(['todo', 'in_progress', 'done']);
const taskCreate = taskInput.extend({ status: taskStatus.default('todo') });
const taskArchive = z.object({ archived: z.boolean(), version });
const taskMove = z.object({
  status: taskStatus,
  version,
  placement: z.object({ previousId: z.uuid().nullable(), nextId: z.uuid().nullable() }).optional(),
});
const automationRule = z.object({ status: taskStatus, recipient: z.enum(['assignees', 'owners']) });
const automationEnabled = z.object({ enabled: z.boolean() });
const completionRule = { status: 'done', recipient: 'assignees' } as const;
const statusNotification = { todo: 'moved_to_todo', in_progress: 'moved_to_in_progress', done: 'completed' } as const;
const commentInput = z.object({ body: z.string().trim().min(1).max(4000) });
const taskPlanning = z.object({
  version,
  priority: z.enum(['none', 'low', 'medium', 'high', 'urgent']),
  start_on: z.iso.date().nullable(),
  due_on: z.iso.date().nullable(),
  labels: z.array(z.string().trim().min(1).max(30)).max(8),
  assignee_ids: z.array(z.uuid()).max(20),
}).refine(({ start_on, due_on }) => !start_on || !due_on || start_on <= due_on, {
  path: ['due_on'], message: 'Due date must be on or after the start date.',
});
const inviteInput = z.object({ email, role: z.enum(['member', 'viewer']) });
const inviteToken = z.object({ token: z.string().regex(/^[\w-]{43}$/) });

class HttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function id(value: string) {
  const parsed = z.uuid().safeParse(value);
  if (!parsed.success) throw new HttpError(404, 'Resource unavailable.');
  return parsed.data;
}

function isDuplicate(error: unknown) {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '23505';
}

export function createApp(db: Pool, origin: string, trustProxy: string | boolean = false, publish?: (workspaceId: string, projectId: string) => void, mail?: SendEmail, cloudFiles?: CloudAttachments) {
  const app = express();
  const api = express.Router();
  const cookie = { httpOnly: true, secure: origin.startsWith('https:'), sameSite: 'lax' as const, path: '/' };
  const dummyHash = hash(token(), passwordOptions);
  app.disable('x-powered-by');
  if (trustProxy) app.set('trust proxy', typeof trustProxy === 'string' ? trustProxy : 'loopback');
  app.get('/health/live', (_req, res) => { res.sendStatus(204); });
  app.get('/health/ready', async (_req, res) => {
    const result = await db.query('SELECT 1 FROM schema_migrations WHERE version = $1', [schemaVersion]).catch(() => null);
    if (!result?.rowCount) throw new HttpError(503, 'Database is not ready.');
    res.sendStatus(204);
  });
  app.use('/api/v1', api);
  api.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.get('origin') !== origin) {
      throw new HttpError(403, 'Request origin is not allowed.');
    }
    next();
  });
  api.use(express.json({ limit: '32kb' }));
  api.use(rateLimit({ windowMs: 60_000, limit: 240, standardHeaders: 'draft-8', legacyHeaders: false,
    handler: (_req, _res, next) => next(new HttpError(429, 'Too many requests. Try again shortly.')) }));
  const limitAuth = rateLimit({ windowMs: 15 * 60_000, limit: 15, standardHeaders: 'draft-8', legacyHeaders: false,
    handler: (_req, _res, next) => next(new HttpError(429, 'Too many sign-in attempts. Try again later.')) });

  const publicUser = (user: Account) => ({
    id: user.id, name: user.name, email: user.email, inboxEnabled: user.inbox_enabled,
    verificationRequired: !!mail && !user.email_verified_at,
  });

  async function emailLink(user: { id: string; email: string }, purpose: 'verify' | 'reset') {
    if (!mail) return;
    try { await sendAccountLink(db, mail, origin, user, purpose); }
    catch { console.error('Taskly account email delivery failed'); }
  }

  async function setSession(req: Request, res: Response, userId: string, expectedPasswordHash?: string) {
    const previous = sessionHash(req.headers.cookie);
    const value = token();
    await transaction(db, async (client) => {
      if (expectedPasswordHash) {
        const current = await client.query('SELECT 1 FROM users WHERE id = $1 AND password_hash = $2 FOR UPDATE', [userId, expectedPasswordHash]);
        if (!current.rowCount) throw new HttpError(401, 'Email or password is incorrect.');
      }
      if (previous) await client.query('DELETE FROM sessions WHERE token_hash = $1', [previous]);
      await client.query(`INSERT INTO sessions VALUES ($1, $2, now() + interval '7 days', now() + interval '24 hours')`, [digest(value), userId]);
    });
    res.cookie(sessionName, value, { ...cookie, maxAge: sessionAge });
  }

  api.post('/auth/register', limitAuth, async (req, res) => {
    const input = registration.parse(req.body);
    const passwordHash = await hash(input.password, passwordOptions);
    let user;
    try {
      user = await transaction(db, async (client) => {
        const { rows: [created] } = await client.query<Account>(
          'INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3) RETURNING id, name, email, inbox_enabled, email_verified_at',
          [input.name, input.email, passwordHash],
        );
        const { rows: [workspace] } = await client.query<{ id: string }>(
          "INSERT INTO workspaces (name, kind, personal_user_id) VALUES ('Personal workspace', 'personal', $1) RETURNING id", [created.id],
        );
        await client.query("INSERT INTO workspace_members VALUES ($1, $2, 'owner')", [workspace.id, created.id]);
        return created;
      });
    } catch (error) {
      if (isDuplicate(error)) throw new HttpError(409, 'An account already uses that email.');
      throw error;
    }
    await setSession(req, res, user.id);
    await emailLink(user, 'verify');
    res.status(201).json({ data: publicUser(user) });
  });

  api.post('/auth/login', limitAuth, async (req, res) => {
    const input = credentials.parse(req.body);
    const { rows: [user] } = await db.query<Account & { password_hash: string }>(
      'SELECT id, name, email, password_hash, email_verified_at, inbox_enabled FROM users WHERE email = $1', [input.email],
    );
    const valid = await verify(user?.password_hash ?? await dummyHash, input.password);
    if (!user || !valid) throw new HttpError(401, 'Email or password is incorrect.');
    await setSession(req, res, user.id, user.password_hash);
    res.json({ data: publicUser(user) });
  });

  api.get('/auth/options', (_req, res) => { res.json({ data: { passwordRecovery: !!mail } }); });

  api.post('/auth/forgot-password', limitAuth, async (req, res) => {
    const input = z.object({ email }).parse(req.body);
    if (mail) {
      const { rows: [user] } = await db.query<{ id: string; email: string }>('SELECT id, email FROM users WHERE email = $1', [input.email]);
      // Both known and unknown addresses receive the same immediate response.
      if (user) void emailLink(user, 'reset');
    }
    res.sendStatus(204);
  });

  api.post('/auth/reset-password', limitAuth, async (req, res) => {
    const input = inviteToken.extend({ password }).parse(req.body);
    const passwordHash = await hash(input.password, passwordOptions);
    await transaction(db, async (client) => {
      const { rows: [account] } = await client.query<{ user_id: string }>(
        `DELETE FROM account_email_tokens WHERE token_hash = $1 AND purpose = 'reset' AND expires_at > now()
         RETURNING user_id`, [digest(input.token)],
      );
      if (!account) throw new HttpError(422, 'This reset link is unavailable. Request a new one.');
      await client.query('UPDATE users SET password_hash = $2 WHERE id = $1', [account.user_id, passwordHash]);
      await client.query('DELETE FROM sessions WHERE user_id = $1', [account.user_id]);
    });
    res.clearCookie(sessionName, cookie).sendStatus(204);
  });

  api.post('/auth/verify-email', limitAuth, async (req, res) => {
    const input = inviteToken.parse(req.body);
    const session = sessionHash(req.headers.cookie);
    if (!session) throw new HttpError(401, 'Sign in with this email address before verifying it.');
    const result = await db.query(
      `WITH matched AS (
        DELETE FROM account_email_tokens t USING sessions s
        WHERE t.token_hash = $1 AND t.purpose = 'verify' AND t.expires_at > now() AND t.user_id = s.user_id
          AND s.token_hash = $2 AND s.expires_at > now() AND s.idle_until > now() RETURNING t.user_id
       ) UPDATE users SET email_verified_at = COALESCE(email_verified_at, now()) FROM matched WHERE id = matched.user_id`,
      [digest(input.token), session],
    );
    if (!result.rowCount) throw new HttpError(422, 'This verification link is unavailable. Request a new one from Taskly.');
    res.sendStatus(204);
  });

  api.post('/auth/logout', async (req, res) => {
    const value = sessionHash(req.headers.cookie);
    if (value) await db.query('DELETE FROM sessions WHERE token_hash = $1', [value]);
    res.clearCookie(sessionName, cookie).sendStatus(204);
  });

  api.use(async (req, res, next) => {
    const value = sessionHash(req.headers.cookie);
    if (!value) throw new HttpError(401, 'Sign in to continue.');
    const { rows: [user] } = await db.query<Account>(
      `UPDATE sessions s SET idle_until = LEAST(s.expires_at, now() + interval '24 hours')
       FROM users u WHERE s.token_hash = $1 AND s.user_id = u.id AND s.expires_at > now() AND s.idle_until > now()
       RETURNING u.id, u.name, u.email, u.email_verified_at, u.inbox_enabled`, [value],
    );
    if (!user) throw new HttpError(401, 'Your session expired. Sign in to continue.');
    res.locals.user = publicUser(user);
    next();
  });

  api.get('/auth/me', (_req, res) => { res.json({ data: res.locals.user }); });
  api.post('/auth/resend-verification', limitAuth, async (_req, res) => {
    if (res.locals.user.verificationRequired) await emailLink(res.locals.user, 'verify');
    res.sendStatus(204);
  });
  api.use((_req, res, next) => {
    if (res.locals.user.verificationRequired) throw new HttpError(403, 'Verify your email to open a workspace.');
    next();
  });
  api.patch('/auth/me', async (req, res) => {
    const input = accountUpdate.parse(req.body);
    const { rows: [user] } = await db.query<Account>(
      `UPDATE users SET name = COALESCE($2, name), inbox_enabled = COALESCE($3, inbox_enabled)
       WHERE id = $1 RETURNING id, name, email, inbox_enabled, email_verified_at`,
      [res.locals.user.id, input.name ?? null, input.inboxEnabled ?? null],
    );
    if (!user) throw new HttpError(401, 'Your session expired. Sign in to continue.');
    res.json({ data: publicUser(user) });
  });
  api.get('/workspaces', async (_req, res) => {
    const { rows } = await db.query(
      `SELECT w.id, w.name, w.kind, m.role FROM workspace_members m JOIN workspaces w ON w.id = m.workspace_id
       WHERE m.user_id = $1 ORDER BY w.kind, w.name, w.id`, [res.locals.user.id],
    );
    res.json({ data: rows });
  });

  api.post('/workspaces', async (req, res) => {
    const input = z.object({ name }).parse(req.body);
    const workspace = await transaction(db, async (client) => {
      const { rows: [created] } = await client.query<{ id: string; name: string; kind: string }>(
        "INSERT INTO workspaces (name, kind) VALUES ($1, 'team') RETURNING id, name, kind", [input.name],
      );
      await client.query("INSERT INTO workspace_members VALUES ($1, $2, 'owner')", [created.id, res.locals.user.id]);
      return created;
    });
    res.status(201).json({ data: { ...workspace, role: 'owner' } });
  });

  api.post('/invitations/accept', async (req, res) => {
    const input = inviteToken.parse(req.body);
    const workspaceId = await transaction(db, async (client) => {
      const { rows: [invite] } = await client.query<{ workspace_id: string; role: string }>(
        `UPDATE invitations SET accepted_at = now() WHERE token_hash = $1 AND email = $2
         AND accepted_at IS NULL AND expires_at > now() RETURNING workspace_id, role`, [digest(input.token), res.locals.user.email],
      );
      if (!invite) throw new HttpError(404, 'This invitation is unavailable for your account.');
      await client.query('INSERT INTO workspace_members VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
        [invite.workspace_id, res.locals.user.id, invite.role]);
      return invite.workspace_id;
    });
    res.json({ data: { workspaceId } });
  });

  const workspace = express.Router({ mergeParams: true });
  api.use('/workspaces/:workspaceId', workspace);
  workspace.use(async (req, res, next) => {
    const workspaceId = id(String(req.params.workspaceId));
    const { rows: [membership] } = await db.query<{ kind: string; role: string }>(
      `SELECT w.kind, m.role FROM workspace_members m JOIN workspaces w ON w.id = m.workspace_id
       WHERE m.workspace_id = $1 AND m.user_id = $2`, [workspaceId, res.locals.user.id],
    );
    if (!membership) throw new HttpError(404, 'Workspace unavailable.');
    res.locals.workspaceId = workspaceId;
    res.locals.membership = membership;
    next();
  });

  workspace.post('/invitations', async (req, res) => {
    const { membership, workspaceId } = res.locals;
    if (membership.kind !== 'team' || membership.role !== 'owner') throw new HttpError(403, 'Only team owners can invite people.');
    const input = inviteInput.parse(req.body);
    const value = token();
    await db.query("INSERT INTO invitations (token_hash, workspace_id, email, role, expires_at) VALUES ($1, $2, $3, $4, now() + interval '72 hours')",
      [digest(value), workspaceId, input.email, input.role]);
    res.status(201).json({ data: { url: new URL(`#${value}`, `${origin}/invite`).toString() } });
  });

  workspace.get('/projects', async (_req, res) => {
    const { rows } = await db.query('SELECT id, name, key FROM projects WHERE workspace_id = $1 ORDER BY name, id', [res.locals.workspaceId]);
    res.json({ data: rows });
  });

  workspace.post('/projects', async (req, res) => {
    if (res.locals.membership.role !== 'owner') throw new HttpError(403, 'Only workspace owners can create projects.');
    const input = projectInput.parse(req.body);
    try {
      const { rows: [project] } = await db.query('INSERT INTO projects (workspace_id, name, key) VALUES ($1, $2, $3) RETURNING id, name, key',
        [res.locals.workspaceId, input.name, input.key]);
      res.status(201).json({ data: project });
    } catch (error) {
      if (isDuplicate(error)) throw new HttpError(409, 'That project key is already in use.');
      throw error;
    }
  });

  workspace.post('/demo-project', async (_req, res) => {
    const { membership, workspaceId, user } = res.locals;
    if (membership.role !== 'owner') throw new HttpError(403, 'Only owners can add a sample project.');
    const project = await transaction(db, async (client) => {
      const { rows: [created] } = await client.query<{ id: string; name: string; key: string }>(
        `INSERT INTO projects (workspace_id, name, key, next_task_number) VALUES ($1, 'Website launch', 'DEMO', 4)
         ON CONFLICT (workspace_id, key) DO NOTHING RETURNING id, name, key`, [workspaceId],
      );
      if (!created) {
        const { rows: [existing] } = await client.query('SELECT id, name, key FROM projects WHERE workspace_id = $1 AND key = $2', [workspaceId, 'DEMO']);
        return existing;
      }
      const { rows } = await client.query<{ id: string; number: number }>(
        `INSERT INTO tasks (workspace_id, project_id, number, title, description, status, priority, start_on, due_on, labels)
         VALUES ($1, $2, 1, 'Draft release notes', 'List the changes users will see.', 'todo', 'high', current_date, current_date + 2, ARRAY['Launch']),
         ($1, $2, 2, 'Review the landing page', 'Check the page on mobile and desktop.', 'in_progress', 'medium', current_date, current_date + 4, ARRAY['Design']),
         ($1, $2, 3, 'Confirm the release window', 'Share the launch time with the team.', 'done', 'none', current_date, current_date, ARRAY['Launch'])
         RETURNING id, number`, [workspaceId, created.id],
      );
      for (const task of rows) await recordActivity(client, workspaceId, task.id, user.id, 'created');
      await client.query('INSERT INTO task_assignees (workspace_id, task_id, user_id) VALUES ($1, $2, $3)',
        [workspaceId, rows.find(({ number }) => number === 1)!.id, user.id]);
      return created;
    });
    res.status(201).json({ data: project });
    publish?.(workspaceId, project.id);
  });

  const taskFields = 'id, number, title, description, status, version';
  const plannedTaskFields = `t.id, t.number, t.title, t.description, t.status, t.version, t.priority,
    t.start_on::text, t.due_on::text, t.labels,
    COALESCE((SELECT json_agg(json_build_object('id', u.id, 'name', u.name) ORDER BY u.name, u.id)
      FROM task_assignees a JOIN users u ON u.id = a.user_id WHERE a.task_id = t.id), '[]'::json) AS assignees`;

  workspace.get('/members', async (_req, res) => {
    const { rows } = await db.query(
      `SELECT u.id, u.name, m.role FROM workspace_members m JOIN users u ON u.id = m.user_id
       WHERE m.workspace_id = $1 ORDER BY u.name, u.id`, [res.locals.workspaceId],
    );
    res.json({ data: rows });
  });

  workspace.get('/my-tasks', async (_req, res) => {
    const { workspaceId, user } = res.locals;
    const { rows } = await db.query(
      `SELECT ${plannedTaskFields}, p.id AS project_id, p.name AS project_name, p.key AS project_key
       FROM task_assignees mine JOIN tasks t ON t.id = mine.task_id
       JOIN projects p ON p.id = t.project_id
       WHERE mine.workspace_id = $1 AND mine.user_id = $2 AND NOT t.archived
       ORDER BY (t.status = 'done'), t.due_on NULLS LAST, t.position`, [workspaceId, user.id],
    );
    res.json({ data: rows });
  });

  workspace.get('/search', async (req, res) => {
    const query = z.string().trim().min(1).max(120).parse(req.query.q);
    const { rows } = await db.query(
      `SELECT ${plannedTaskFields}, p.id AS project_id, p.name AS project_name, p.key AS project_key
       FROM tasks t JOIN projects p ON p.id = t.project_id
       WHERE t.workspace_id = $1 AND NOT t.archived AND strpos(lower(concat_ws(' ', p.name, p.key || '-' || t.number,
         t.title, t.description, array_to_string(t.labels, ' '))), lower($2)) > 0
       ORDER BY (lower(t.title) = lower($2)) DESC, t.position LIMIT 50`, [res.locals.workspaceId, query],
    );
    res.json({ data: rows });
  });

  workspace.get('/activity', async (_req, res) => {
    const { rows } = await db.query(
      `SELECT a.id, a.task_id, a.action, a.created_at, u.name AS actor, t.title
       FROM task_activity a JOIN tasks t ON t.id = a.task_id JOIN users u ON u.id = a.actor_id
       WHERE a.workspace_id = $1 AND NOT t.archived ORDER BY a.created_at DESC, a.id DESC LIMIT 100`, [res.locals.workspaceId],
    );
    res.json({ data: rows });
  });

  workspace.get('/notifications', async (_req, res) => {
    const { rows } = await db.query(
      `SELECT n.id, n.task_id, n.kind, n.read_at, n.created_at, t.title
       FROM notifications n JOIN tasks t ON t.id = n.task_id
       WHERE n.workspace_id = $1 AND n.user_id = $2 AND NOT t.archived ORDER BY n.created_at DESC, n.id DESC LIMIT 100`,
      [res.locals.workspaceId, res.locals.user.id],
    );
    res.json({ data: rows });
  });

  workspace.patch('/notifications/:notificationId/read', async (req, res) => {
    const { rowCount } = await db.query(
      'UPDATE notifications SET read_at = COALESCE(read_at, now()) WHERE workspace_id = $1 AND user_id = $2 AND id = $3',
      [res.locals.workspaceId, res.locals.user.id, id(req.params.notificationId)],
    );
    if (!rowCount) throw new HttpError(404, 'Notification unavailable.');
    res.sendStatus(204);
  });

  workspace.get('/projects/:projectId/automation', async (req, res) => {
    const { workspaceId } = res.locals;
    const rules = await projectRules(workspaceId, id(req.params.projectId));
    res.json({ data: { enabled: rules.some((rule) => rule.status === completionRule.status && rule.recipient === completionRule.recipient) } });
  });

  async function projectRules(workspaceId: string, projectId: string) {
    const { rows: [project] } = await db.query<{ rules: z.infer<typeof automationRule>[] }>(
      `SELECT COALESCE((
         SELECT json_agg(json_build_object('status', status, 'recipient', recipient) ORDER BY status, recipient)
         FROM automation_rules WHERE workspace_id = p.workspace_id AND project_id = p.id
       ), '[]'::json) AS rules FROM projects p WHERE p.workspace_id = $1 AND p.id = $2`, [workspaceId, projectId],
    );
    if (!project) throw new HttpError(404, 'Project unavailable.');
    return project.rules;
  }

  async function saveAutomation(req: Request<{ projectId: string }>, res: Response, parseRule: () => z.infer<typeof automationRule>) {
    const { workspaceId, membership } = res.locals;
    if (membership.role !== 'owner') throw new HttpError(403, 'Only owners can change project automation.');
    const projectId = id(req.params.projectId);
    const { status, recipient } = parseRule();
    const { enabled } = automationEnabled.parse(req.body);
    await transaction(db, async (client) => {
      const project = await client.query('SELECT 1 FROM projects WHERE workspace_id = $1 AND id = $2 FOR UPDATE', [workspaceId, projectId]);
      if (!project.rowCount) throw new HttpError(404, 'Project unavailable.');
      const key = [workspaceId, projectId, status, recipient];
      if (enabled) await client.query(
        'INSERT INTO automation_rules (workspace_id, project_id, status, recipient) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING', key,
      );
      else await client.query('DELETE FROM automation_rules WHERE workspace_id = $1 AND project_id = $2 AND status = $3 AND recipient = $4', key);
    });
    res.sendStatus(204);
    publish?.(workspaceId, projectId);
  }

  workspace.put('/projects/:projectId/automation', (req, res) => saveAutomation(req, res, () => completionRule));

  workspace.get('/projects/:projectId/automation/rules', async (req, res) => {
    res.json({ data: await projectRules(res.locals.workspaceId, id(req.params.projectId)) });
  });

  workspace.put('/projects/:projectId/automation/rules/:status/:recipient', (req, res) =>
    saveAutomation(req, res, () => automationRule.parse(req.params)));
  workspace.get('/projects/:projectId/tasks', async (req, res) => {
    const projectId = id(req.params.projectId);
    const { workspaceId } = res.locals;
    const { rowCount } = await db.query('SELECT 1 FROM projects WHERE workspace_id = $1 AND id = $2', [workspaceId, projectId]);
    if (!rowCount) throw new HttpError(404, 'Project unavailable.');
    const { rows } = await db.query(`SELECT ${plannedTaskFields} FROM tasks t WHERE t.workspace_id = $1 AND t.project_id = $2 AND NOT t.archived ORDER BY t.position`, [workspaceId, projectId]);
    res.json({ data: rows });
  });

  workspace.post('/projects/:projectId/tasks', async (req, res) => {
    const { membership, workspaceId } = res.locals;
    if (membership.role === 'viewer') throw new HttpError(403, 'Viewers cannot create tasks.');
    const projectId = id(req.params.projectId);
    const input = taskCreate.parse(req.body);
    const task = await transaction(db, async (client) => {
      const { rows: [created] } = await client.query(
      `WITH allocated AS (
        UPDATE projects SET next_task_number = next_task_number + 1 WHERE workspace_id = $1 AND id = $2
        RETURNING next_task_number - 1 AS number
       ) INSERT INTO tasks (workspace_id, project_id, number, title, description, status)
       SELECT $1, $2, number, $3, $4, $5 FROM allocated RETURNING ${taskFields}`,
        [workspaceId, projectId, input.title, input.description, input.status],
      );
      if (!created) throw new HttpError(404, 'Project unavailable.');
      await recordActivity(client, workspaceId, created.id, res.locals.user.id, 'created');
      return created;
    });
    res.status(201).json({ data: task });
    publish?.(workspaceId, projectId);
  });

  async function scopedTask(workspaceId: string, taskId: string) {
    const { rows: [task] } = await db.query<{ project_id: string }>(
      'SELECT project_id FROM tasks WHERE workspace_id = $1 AND id = $2 AND NOT archived', [workspaceId, taskId],
    );
    if (!task) throw new HttpError(404, 'Task unavailable.');
    return task;
  }

  workspace.get('/tasks/:taskId', async (req, res) => {
    const { rows: [task] } = await db.query(
      `SELECT ${plannedTaskFields}, p.id AS project_id, p.name AS project_name, p.key AS project_key
       FROM tasks t JOIN projects p ON p.id = t.project_id WHERE t.workspace_id = $1 AND t.id = $2 AND NOT t.archived`,
      [res.locals.workspaceId, id(req.params.taskId)],
    );
    if (!task) throw new HttpError(404, 'Task unavailable.');
    res.json({ data: task });
  });

  workspace.put('/tasks/:taskId/planning', async (req, res) => {
    const { workspaceId, membership } = res.locals;
    if (membership.role === 'viewer') throw new HttpError(403, 'Viewers cannot plan tasks.');
    const taskId = id(req.params.taskId);
    const input = taskPlanning.parse(req.body);
    const labels = [...new Map(input.labels.map((label) => [label.toLowerCase(), label])).values()];
    const assignees = [...new Set(input.assignee_ids.map((userId) => userId.toLowerCase()))];
    const projectId = await transaction(db, async (client) => {
      const { rows: [current] } = await client.query<{ project_id: string; version: number }>(
        'SELECT project_id, version FROM tasks WHERE workspace_id = $1 AND id = $2 AND NOT archived FOR UPDATE', [workspaceId, taskId],
      );
      if (!current) throw new HttpError(404, 'Task unavailable.');
      if (current.version !== input.version) throw new HttpError(409, 'The task changed. Reopen planning to use the latest version.');
      const allowed = await client.query(
        'SELECT user_id FROM workspace_members WHERE workspace_id = $1 AND user_id = ANY($2::uuid[]) FOR KEY SHARE',
        [workspaceId, assignees],
      );
      if (allowed.rowCount !== assignees.length) throw new HttpError(422, 'Assignees must belong to this workspace.');
      await client.query(
        `UPDATE tasks SET priority = $3, start_on = $4, due_on = $5, labels = $6, version = version + 1
         WHERE workspace_id = $1 AND id = $2`, [workspaceId, taskId, input.priority, input.start_on, input.due_on, labels],
      );
      await client.query('DELETE FROM task_assignees WHERE task_id = $1 AND user_id <> ALL($2::uuid[])', [taskId, assignees]);
      await client.query(
        `WITH added AS (
           INSERT INTO task_assignees (workspace_id, task_id, user_id)
           SELECT $1, $2, assignee FROM unnest($3::uuid[]) AS assignee ON CONFLICT DO NOTHING RETURNING user_id
         ) INSERT INTO notifications (workspace_id, task_id, user_id, kind)
         SELECT $1, $2, added.user_id, 'assigned' FROM added JOIN users u ON u.id = added.user_id
         WHERE added.user_id <> $4 AND u.inbox_enabled`, [workspaceId, taskId, assignees, res.locals.user.id],
      );
      await recordActivity(client, workspaceId, taskId, res.locals.user.id, 'planned');
      return current.project_id;
    });
    res.sendStatus(204);
    publish?.(workspaceId, projectId);
  });

  workspace.patch('/tasks/:taskId', async (req, res) => {
    const { membership, workspaceId } = res.locals;
    if (membership.role === 'viewer') throw new HttpError(403, 'Viewers cannot edit tasks.');
    const taskId = id(req.params.taskId);
    const input = taskEdit.parse(req.body);
    const task = await transaction(db, async (client) => {
      const { rows: [updated] } = await client.query(
        `UPDATE tasks SET title = $3, description = $4, version = version + 1
         WHERE workspace_id = $1 AND id = $2 AND version = $5 AND NOT archived RETURNING ${taskFields}, project_id`,
        [workspaceId, taskId, input.title, input.description, input.version],
      );
      if (updated) await recordActivity(client, workspaceId, taskId, res.locals.user.id, 'edited');
      return updated;
    });
    if (!task) {
      await scopedTask(workspaceId, taskId);
      throw new HttpError(409, 'The task has changed. Review the latest version before saving.');
    }
    const { project_id, ...data } = task;
    res.json({ data });
    publish?.(workspaceId, project_id);
  });

  workspace.patch('/tasks/:taskId/archive', async (req, res) => {
    const { workspaceId, membership } = res.locals;
    if (membership.role === 'viewer') throw new HttpError(403, 'Viewers cannot archive tasks.');
    const input = taskArchive.parse(req.body);
    const taskId = id(req.params.taskId);
    const { rows: [task] } = await db.query<{ project_id: string; version: number }>(
      `WITH scope AS (
         SELECT p.id FROM projects p JOIN tasks t ON t.project_id = p.id
         WHERE p.workspace_id = $1 AND t.id = $2 FOR UPDATE OF p
       )
       UPDATE tasks t SET archived = $3, version = t.version + 1 FROM scope
       WHERE t.workspace_id = $1 AND t.id = $2 AND t.project_id = scope.id AND t.version = $4
       RETURNING t.project_id, t.version`, [workspaceId, taskId, input.archived, input.version],
    );
    if (!task) throw new HttpError(409, 'The task changed or is no longer available.');
    res.json({ data: { version: task.version } });
    publish?.(workspaceId, task.project_id);
  });

  workspace.patch('/tasks/:taskId/move', async (req, res) => {
    const { membership, workspaceId } = res.locals;
    if (membership.role === 'viewer') throw new HttpError(403, 'Viewers cannot move tasks.');
    const taskId = id(req.params.taskId);
    const input = taskMove.parse(req.body);
    const task = await transaction(db, async (client) => {
      // Task creation updates this same project row when allocating a task number.
      const { rows: [project] } = await client.query<{ id: string }>(
        `SELECT p.id FROM projects p JOIN tasks t ON t.workspace_id = p.workspace_id AND t.project_id = p.id
         WHERE p.workspace_id = $1 AND t.id = $2 FOR UPDATE OF p`, [workspaceId, taskId],
      );
      if (!project) throw new HttpError(404, 'Task unavailable.');
      const { rows: [current] } = await client.query<{ version: number; status: string }>(
        'SELECT version, status FROM tasks WHERE workspace_id = $1 AND id = $2 AND NOT archived FOR UPDATE', [workspaceId, taskId],
      );
      if (!current) throw new HttpError(404, 'Task unavailable.');
      if (current.version !== input.version) throw new HttpError(409, 'The task has changed. Refresh it and try again.');

      let position: string | null = null;
      if (input.placement) {
        const { previousId, nextId } = input.placement;
        const { rows: destination } = await client.query<{ id: string; position: string }>(
          `SELECT id, position FROM tasks WHERE workspace_id = $1 AND project_id = $2 AND status = $3 AND id <> $4 AND NOT archived
           ORDER BY position`, [workspaceId, project.id, input.status, taskId],
        );
        const index = nextId === null ? destination.length : destination.findIndex((item) => item.id === nextId);
        if (index < 0 || (destination[index - 1]?.id ?? null) !== previousId) {
          throw new HttpError(409, 'The destination column changed. Refresh the board and try again.');
        }
        position = destination[index]?.position ?? null;
      }

      if (position !== null) {
        await client.query(
          `WITH suffix AS (
             SELECT id, lead(position) OVER (ORDER BY position) AS next_position FROM tasks
             WHERE workspace_id = $1 AND project_id = $2 AND status = $3 AND id <> $4 AND position >= $5 AND NOT archived
           ) UPDATE tasks t SET position = COALESCE(suffix.next_position, nextval('task_position'))
           FROM suffix WHERE t.id = suffix.id`, [workspaceId, project.id, input.status, taskId, position],
        );
      }

      const { rows: [moved] } = await client.query(
        `UPDATE tasks SET status = $3, version = version + 1, position = COALESCE($4::bigint, nextval('task_position'))
         WHERE workspace_id = $1 AND id = $2 RETURNING ${taskFields}, project_id`,
        [workspaceId, taskId, input.status, position],
      );
      await recordActivity(client, workspaceId, taskId, res.locals.user.id, 'moved');
      if (current.status !== input.status) await client.query(
        `INSERT INTO notifications (workspace_id, task_id, user_id, kind)
         SELECT $1, $2, recipients.user_id, $5 FROM (
           SELECT a.user_id FROM task_assignees a
           JOIN automation_rules r ON r.workspace_id = a.workspace_id AND r.recipient = 'assignees'
           WHERE a.workspace_id = $1 AND a.task_id = $2 AND r.project_id = $3 AND r.status = $4
           UNION
           SELECT m.user_id FROM workspace_members m
           JOIN automation_rules r ON r.workspace_id = m.workspace_id AND r.recipient = 'owners'
           WHERE m.workspace_id = $1 AND m.role = 'owner' AND r.project_id = $3 AND r.status = $4
         ) recipients JOIN users u ON u.id = recipients.user_id WHERE u.inbox_enabled`,
        [workspaceId, taskId, project.id, input.status, statusNotification[input.status]],
      );
      return moved;
    });
    const { project_id, ...data } = task;
    res.json({ data });
    publish?.(workspaceId, project_id);
  });

  workspace.get('/tasks/:taskId/comments', async (req, res) => {
    const taskId = id(req.params.taskId);
    const { workspaceId } = res.locals;
    await scopedTask(workspaceId, taskId);
    const { rows } = await db.query(
      `SELECT c.id, c.body, c.created_at, u.name AS author
       FROM task_comments c JOIN users u ON u.id = c.author_id
       JOIN tasks t ON t.id = c.task_id
       WHERE t.workspace_id = $1 AND t.id = $2 ORDER BY c.created_at, c.id`, [workspaceId, taskId],
    );
    res.json({ data: rows });
  });

  workspace.post('/tasks/:taskId/comments', async (req, res) => {
    const { membership, workspaceId, user } = res.locals;
    if (membership.role === 'viewer') throw new HttpError(403, 'Viewers cannot post comments.');
    const taskId = id(req.params.taskId);
    const { body } = commentInput.parse(req.body);
    const comment = await transaction(db, async (client) => {
      const { rows: [created] } = await client.query(
      `WITH added AS (
        INSERT INTO task_comments (task_id, author_id, body)
        SELECT id, $3, $4 FROM tasks WHERE workspace_id = $1 AND id = $2 AND NOT archived FOR KEY SHARE
        RETURNING id, body, created_at
        ) SELECT added.*, t.project_id FROM added JOIN tasks t ON t.id = $2`, [workspaceId, taskId, user.id, body],
      );
      if (!created) throw new HttpError(404, 'Task unavailable.');
      await recordActivity(client, workspaceId, taskId, user.id, 'commented');
      return created;
    });
    const { project_id, ...data } = comment;
    res.status(201).json({ data: { ...data, author: user.name } });
    publish?.(workspaceId, project_id);
  });

  const attachmentsEnabled = !!cloudFiles || process.env.NODE_ENV !== 'production';
  const attachmentFields = 'id, name, content_type, COALESCE(stored_size, octet_length(contents)) AS size, created_at';
  workspace.get('/tasks/:taskId/attachments', async (req, res) => {
    const taskId = id(req.params.taskId);
    const { workspaceId } = res.locals;
    await scopedTask(workspaceId, taskId);
    const { rows } = attachmentsEnabled ? await db.query(
      `SELECT ${attachmentFields} FROM task_attachments WHERE workspace_id = $1 AND task_id = $2
       AND (contents IS NULL) = $3 ORDER BY created_at, id`, [workspaceId, taskId, !!cloudFiles],
    ) : { rows: [] };
    res.json({ data: { enabled: attachmentsEnabled, items: rows } });
  });

  workspace.post('/tasks/:taskId/attachments', (req, res, next) => {
    if (!attachmentsEnabled) throw new HttpError(404, 'Attachments are unavailable.');
    if (res.locals.membership.role === 'viewer') throw new HttpError(403, 'Viewers cannot upload attachments.');
    next();
  }, express.raw({ type: 'application/octet-stream', limit: '5mb', inflate: false }), async (req, res) => {
    const { workspaceId, user } = res.locals;
    const taskId = id(req.params.taskId);
    const filename = z.string().trim().min(1).max(160).parse(req.query.name).replace(/[\\/\x00-\x1f\x7f]/g, '_');
    const bytes: unknown = req.body;
    if (!Buffer.isBuffer(bytes)) throw new HttpError(422, 'Choose a PDF, PNG, or JPEG file.');
    const fileType = bytes.subarray(0, 5).toString() === '%PDF-' ? 'application/pdf'
      : bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' ? 'image/png'
      : bytes.subarray(0, 3).toString('hex') === 'ffd8ff' ? 'image/jpeg' : null;
    if (!fileType) throw new HttpError(422, 'Choose a PDF, PNG, or JPEG file.');
    if (cloudFiles) {
      await scopedTask(workspaceId, taskId);
      const clean = await cloudFiles.scan(bytes).catch(() => { throw new HttpError(503, 'File scanning is unavailable. Try again.'); });
      if (!clean) throw new HttpError(422, 'The file did not pass the security scan.');
    }

    const attachmentId = randomUUID();
    const objectKey = `attachments/${attachmentId}`;
    let rollbackUpload = false;
    const result = await transaction(db, async (client) => {
      const { rows: [task] } = await client.query<{ project_id: string }>(
        'SELECT project_id FROM tasks WHERE workspace_id = $1 AND id = $2 AND NOT archived FOR UPDATE', [workspaceId, taskId],
      );
      if (!task) throw new HttpError(404, 'Task unavailable.');
      const count = await client.query<{ total: number }>('SELECT count(*)::int AS total FROM task_attachments WHERE task_id = $1', [taskId]);
      if (count.rows[0].total >= 10) throw new HttpError(422, 'A task can have up to 10 attachments.');
      if (cloudFiles) {
        rollbackUpload = true;
        await cloudFiles.put(objectKey, bytes, fileType).catch(() => { throw new HttpError(503, 'Attachment storage is unavailable. Try again.'); });
      }
      const { rows: [attachment] } = await client.query(
        `INSERT INTO task_attachments (id, workspace_id, task_id, uploader_id, name, content_type, contents, stored_size)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING ${attachmentFields}`,
        [attachmentId, workspaceId, taskId, user.id, filename, fileType, cloudFiles ? null : bytes, cloudFiles ? bytes.length : null],
      );
      await recordActivity(client, workspaceId, taskId, user.id, 'attached');
      // A failed COMMIT can leave its outcome unknown. Only clean up objects when the transaction body failed.
      rollbackUpload = false;
      return { projectId: task.project_id, attachment };
    }).catch(async (error: unknown) => {
      if (rollbackUpload && cloudFiles) {
        await cloudFiles.remove(objectKey).catch(() => console.error('Attachment object cleanup failed', objectKey));
      }
      throw error;
    });
    res.status(201).json({ data: result.attachment });
    publish?.(workspaceId, result.projectId);
  });

  workspace.get('/tasks/:taskId/attachments/:attachmentId/download', async (req, res) => {
    if (!attachmentsEnabled) throw new HttpError(404, 'Attachments are unavailable.');
    const { workspaceId } = res.locals;
    const taskId = id(req.params.taskId);
    const attachmentId = id(req.params.attachmentId);
    const { rows: [file] } = await db.query<{ name: string; contents: Buffer | null; stored_size: number | null }>(
      `SELECT name, contents, stored_size FROM task_attachments WHERE workspace_id = $1 AND task_id = $2 AND id = $3
       AND (contents IS NULL) = $4`, [workspaceId, taskId, attachmentId, !!cloudFiles],
    );
    if (!file) throw new HttpError(404, 'Attachment unavailable.');
    const bytes = cloudFiles && file.stored_size !== null
      ? await cloudFiles.get(`attachments/${attachmentId.toLowerCase()}`, file.stored_size)
        .catch(() => { throw new HttpError(503, 'Attachment storage is unavailable. Try again.'); })
      : file.contents;
    res.set('X-Content-Type-Options', 'nosniff').attachment(file.name).type('application/octet-stream').send(bytes);
  });

  api.use(() => { throw new HttpError(404, 'Endpoint unavailable.'); });
  const handleError: ErrorRequestHandler = (error, _req, res, _next) => {
    if (error instanceof HttpError) {
      res.status(error.status).json({ error: { message: error.message } });
    } else if (error instanceof z.ZodError) {
      const issue = error.issues[0];
      const field = issue?.path.join('.');
      res.status(422).json({ error: { message: field ? `${field}: ${issue.message}` : 'Check the submitted fields.' } });
    } else if (error?.type === 'entity.parse.failed' || error?.type === 'entity.too.large' || error?.type === 'encoding.unsupported') {
      res.status(error.status).json({ error: { message: 'Invalid request body.' } });
    } else {
      console.error('Taskly request failed', error instanceof Error ? error.name : 'Unknown error');
      res.status(500).json({ error: { message: 'Something went wrong. Try again shortly.' } });
    }
  };
  app.use(handleError);
  return app;
}
