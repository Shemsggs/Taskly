import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { Pool } from 'pg';
import { io, type Socket } from 'socket.io-client';
import { migrate } from './db.ts';
import { createTasklyServer } from './live.ts';
import type { SendEmail } from './account-email.ts';

const origin = 'http://localhost:3000';
const password = 'a long test passphrase';

test('workspace permissions and live task collaboration', { timeout: 30_000 }, async (t) => {
  const engine = await PGlite.create();
  const postgres = new PGLiteSocketServer({ db: engine, port: 0 });
  await postgres.start();
  const db = new Pool({ connectionString: `postgresql://taskly@${postgres.getServerConn()}/taskly`, max: 1 });
  const server = createTasklyServer(db, origin).listen(0, '127.0.0.1');
  const sockets: Socket[] = [];
  t.after(async () => {
    for (const socket of sockets) socket.disconnect();
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    });
    await db.end();
    await postgres.stop();
    await engine.close();
  });
  await once(server, 'listening');
  await migrate(db);
  await migrate(db);
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  const endpoint = `${base}/api/v1`;

  function request(path: string, options: { cookie?: string; method?: string; body?: object; from?: string } = {}) {
    return fetch(`${endpoint}${path}`, {
      method: options.method ?? 'GET',
      headers: { origin: options.from ?? origin, cookie: options.cookie ?? '', 'content-type': 'application/json' },
      body: JSON.stringify(options.body),
    });
  }

  async function register(name: string) {
    const email = `${name.toLowerCase()}@example.com`;
    const result = await request('/auth/register', { method: 'POST', body: { name, email, password } });
    assert.equal(result.status, 201, await result.clone().text());
    const cookie = result.headers.get('set-cookie')?.split(';')[0];
    assert.ok(cookie);
    return { cookie, email };
  }

  const owner = await register('Owner');
  const member = await register('Member');
  const viewer = await register('Viewer');
  const outsider = await register('Outsider');
  const personal = await request('/workspaces', owner);
  assert.equal(personal.status, 200);
  assert.equal((await personal.json()).data[0].kind, 'personal');

  const rejectedOrigin = await request('/workspaces', { ...owner, method: 'POST', from: 'https://other.example', body: { name: 'Team' } });
  assert.equal(rejectedOrigin.status, 403);

  const created = await request('/workspaces', { ...owner, method: 'POST', body: { name: 'Team' } });
  assert.equal(created.status, 201);
  const { data: workspace } = await created.json();
  const scope = `/workspaces/${workspace.id}`;
  const projectResult = await request(`${scope}/projects`, { ...owner, method: 'POST', body: { name: 'Launch', key: 'WEB' } });
  assert.equal(projectResult.status, 201);
  const { data: project } = await projectResult.json();
  const tasks = `${scope}/projects/${project.id}/tasks`;

  for (const [account, role] of [[member, 'member'], [viewer, 'viewer']] as const) {
    const invitation = await request(`${scope}/invitations`, { ...owner, method: 'POST', body: { email: account.email, role } });
    assert.equal(invitation.status, 201);
    const { data: link } = await invitation.json();
    const body = { token: new URL(link.url).hash.slice(1) };
    assert.equal((await request('/invitations/accept', { ...outsider, method: 'POST', body })).status, 404);
    assert.equal((await request('/invitations/accept', { ...account, method: 'POST', body })).status, 200);
    assert.equal((await request('/invitations/accept', { ...account, method: 'POST', body })).status, 404);
  }

  const deniedInvite = await request(`${scope}/invitations`, { ...member, method: 'POST', body: { email: outsider.email, role: 'member' } });
  assert.equal(deniedInvite.status, 403);
  const add = await request(tasks, { ...member, method: 'POST', body: { title: 'Publish release notes' } });
  assert.equal(add.status, 201, await add.clone().text());
  const { data: task } = await add.json();
  assert.equal(task.number, 1);
  assert.equal((await request(tasks, viewer)).status, 200);
  assert.equal((await request(tasks, outsider)).status, 404);
  const outsiderWorkspaces = await request('/workspaces', outsider);
  const { data: [outsiderWorkspace] } = await outsiderWorkspaces.json();
  assert.equal((await request(`/workspaces/${outsiderWorkspace.id}/projects/${project.id}/tasks`, outsider)).status, 404);
  function subscribe(cookie: string, workspaceId = workspace.id) {
    const socket = io(base, { path: '/api/v1/live', addTrailingSlash: false, transports: ['polling'], autoConnect: false,
      reconnection: false, extraHeaders: { cookie, origin }, auth: { workspaceId, projectId: project.id } });
    sockets.push(socket);
    return socket;
  }
  function event(socket: Socket, name: string) {
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        socket.off(name, receive);
        reject(new Error(`Timed out waiting for ${name}.`));
      }, 5_000);
      function receive(payload: unknown) {
        clearTimeout(timer);
        resolve(payload);
      }
      socket.once(name, receive);
    });
  }
  const unrelated = subscribe(outsider.cookie);
  const denied = event(unrelated, 'connect_error');
  unrelated.connect();
  const denial = await denied;
  assert.ok(denial instanceof Error);
  assert.match(denial.message, /Project unavailable/);

  const mismatched = subscribe(outsider.cookie, outsiderWorkspace.id);
  const deniedMismatch = event(mismatched, 'connect_error');
  mismatched.connect();
  const mismatch = await deniedMismatch;
  assert.ok(mismatch instanceof Error);
  assert.match(mismatch.message, /Project unavailable/);

  const viewerSocket = subscribe(viewer.cookie);
  const connected = event(viewerSocket, 'connect');
  viewerSocket.connect();
  await connected;

  const move = `${scope}/tasks/${task.id}/move`;
  const change = { method: 'PATCH', body: { status: 'done', version: task.version } };
  assert.equal((await request(move, { ...change, ...viewer })).status, 403);
  const moveEvent = event(viewerSocket, 'project:changed');
  const moved = await request(move, { ...change, ...member });
  assert.equal(moved.status, 200);
  const { data: latestTask } = await moved.json();
  assert.equal(latestTask.status, 'done');
  await moveEvent;
  assert.equal((await request(move, { ...change, ...owner })).status, 409);

  const taskPath = `${scope}/tasks/${task.id}`;
  const comments = `${taskPath}/comments`;
  const edit = { method: 'PATCH', body: { title: 'Release notes', description: 'Ready for review', version: latestTask.version } };
  assert.equal((await request(taskPath, { ...viewer, ...edit })).status, 403);
  const editEvent = event(viewerSocket, 'project:changed');
  const updated = await request(taskPath, { ...member, ...edit });
  assert.equal(updated.status, 200);
  const { data: editedTask } = await updated.json();
  assert.equal(editedTask.description, 'Ready for review');
  assert.equal(editedTask.version, latestTask.version + 1);
  await editEvent;
  assert.equal((await request(taskPath, { ...owner, ...edit })).status, 409);

  const comment = { method: 'POST', body: { body: 'I checked this against the launch plan.' } };
  assert.equal((await request(comments, { ...viewer, ...comment })).status, 403);
  assert.equal((await request(comments, outsider)).status, 404);
  const outsideTask = `/workspaces/${outsiderWorkspace.id}/tasks/${task.id}`;
  assert.equal((await request(`${outsideTask}/comments`, { ...outsider, ...comment })).status, 404);
  assert.equal((await request(outsideTask, { ...outsider, ...edit })).status, 404);
  const commentEvent = event(viewerSocket, 'project:changed');
  const posted = await request(comments, { ...member, ...comment });
  assert.equal(posted.status, 201);
  const { data: saved } = await posted.json();
  await commentEvent;
  const thread = await request(comments, viewer);
  assert.equal(thread.status, 200);
  assert.deepEqual((await thread.json()).data, [saved]);
  assert.equal(saved.author, 'Member');

  assert.equal((await request('/auth/logout', { ...viewer, method: 'POST' })).status, 204);
  let leakedUpdate = false;
  viewerSocket.once('project:changed', () => { leakedUpdate = true; });
  const disconnected = event(viewerSocket, 'disconnect');
  assert.equal((await request(comments, { ...member, ...comment })).status, 201);
  await disconnected;
  assert.equal(leakedUpdate, false);

  async function addCard(title: string) {
    const result = await request(tasks, { ...member, method: 'POST', body: { title } });
    assert.equal(result.status, 201);
    return (await result.json()).data as { id: string; version: number };
  }

  const first = await addCard('First');
  const middle = await addCard('Middle');
  const last = await addCard('Last');
  const place = (account: typeof owner, card: { id: string; version: number }, status: string, previousId: string | null, nextId: string | null) =>
    request(`${scope}/tasks/${card.id}/move`, { ...account, method: 'PATCH', body: { status, version: card.version, placement: { previousId, nextId } } });
  async function column(status: string) {
    const result = await request(tasks, owner);
    assert.equal(result.status, 200);
    const { data } = await result.json() as { data: { id: string; status: string }[] };
    return data.filter((card) => card.status === status).map((card) => card.id);
  }

  assert.equal((await place(owner, last, 'todo', null, first.id)).status, 200);
  assert.deepEqual(await column('todo'), [last.id, first.id, middle.id]);
  assert.equal((await place(member, middle, 'todo', null, task.id)).status, 409);
  assert.deepEqual(await column('todo'), [last.id, first.id, middle.id]);
  assert.equal((await place(member, middle, 'done', null, task.id)).status, 200);
  assert.deepEqual(await column('done'), [middle.id, task.id]);
  assert.deepEqual(await column('todo'), [last.id, first.id]);

  const moves = await Promise.all([
    place(owner, first, 'in_progress', null, null),
    place(member, { ...last, version: last.version + 1 }, 'in_progress', null, null),
  ]);
  assert.deepEqual(moves.map((result) => result.status).sort(), [200, 409]);
  const winner = moves[0].status === 200 ? first.id : last.id;
  assert.deepEqual(await column('in_progress'), [winner]);
  assert.deepEqual(await column('todo'), [last.id, first.id].filter((id) => id !== winner));

  const membersResponse = await request(`${scope}/members`, owner);
  assert.equal(membersResponse.status, 200);
  const { data: members } = await membersResponse.json() as { data: { id: string; name: string }[] };
  const memberId = members.find(({ name }) => name === 'Member')!.id;
  const outsiderMe = await request('/auth/me', outsider);
  const { data: stranger } = await outsiderMe.json();
  const planning = { method: 'PUT', body: {
    version: editedTask.version, priority: 'urgent', start_on: '2026-11-25', due_on: '2026-11-28',
    labels: ['Release', 'release'], assignee_ids: [memberId, memberId],
  } };
  assert.equal((await request(`${taskPath}/planning`, { ...owner, ...planning, body: { ...planning.body, assignee_ids: [stranger.id] } })).status, 422);
  assert.equal((await request(`${taskPath}/planning`, { ...owner, ...planning, body: { ...planning.body, due_on: '2026-11-24' } })).status, 422);
  assert.equal((await request(`${taskPath}/planning`, { ...owner, ...planning })).status, 204);
  assert.equal((await request(`${taskPath}/planning`, { ...owner, ...planning })).status, 409);
  const ownTasks = await request(`${scope}/my-tasks`, member);
  const { data: assigned } = await ownTasks.json();
  assert.equal(assigned.length, 1);
  assert.equal(assigned[0].title, 'Release notes');
  assert.equal(assigned[0].due_on, '2026-11-28');
  assert.equal(assigned[0].priority, 'urgent');
  assert.equal(assigned[0].labels.length, 1);
  assert.deepEqual(assigned[0].assignees, [{ id: memberId, name: 'Member' }]);
  assert.equal((await request(`${scope}/my-tasks`, outsider)).status, 404);

  const search = await request(`${scope}/search?q=web-1`, member);
  assert.deepEqual((await search.json()).data.map((item: { id: string }) => item.id), [task.id]);
  const activity = await request(`${scope}/activity`, member);
  assert.ok((await activity.json()).data.some((item: { task_id: string; action: string }) => item.task_id === task.id && item.action === 'planned'));
  const rule = `${scope}/projects/${project.id}/automation`;
  assert.equal((await request(rule, { ...member, method: 'PUT', body: { enabled: true } })).status, 403);
  assert.equal((await request(rule, { ...owner, method: 'PUT', body: { enabled: true } })).status, 204);
  const reopened = await request(move, { ...owner, method: 'PATCH', body: { status: 'todo', version: assigned[0].version } });
  assert.equal(reopened.status, 200);
  const { data: reopenedTask } = await reopened.json();
  assert.equal((await request(move, { ...owner, method: 'PATCH', body: { status: 'done', version: reopenedTask.version } })).status, 200);
  const inbox = await request(`${scope}/notifications`, member);
  const { data: notifications } = await inbox.json();
  assert.deepEqual(notifications.map((item: { kind: string }) => item.kind), ['completed', 'assigned']);
  const markRead = `${scope}/notifications/${notifications[0].id}/read`;
  assert.equal((await request(markRead, { ...owner, method: 'PATCH' })).status, 404);
  assert.equal((await request(markRead, { ...member, method: 'PATCH' })).status, 204);

  const rules = `${rule}/rules`;
  const assigneeRule = `${rules}/in_progress/assignees`;
  const ownerRule = `${rules}/in_progress/owners`;
  const enable = { method: 'PUT', body: { enabled: true } };
  assert.equal((await request(rules, outsider)).status, 404);
  assert.equal((await request(assigneeRule, { ...member, ...enable })).status, 403);
  assert.equal((await request(`${rules}/in_progress/everyone`, { ...owner, ...enable })).status, 422);
  assert.equal((await request(assigneeRule, { ...owner, ...enable })).status, 204);
  assert.equal((await request(assigneeRule, { ...owner, ...enable })).status, 204);
  assert.equal((await request(ownerRule, { ...owner, ...enable })).status, 204);
  assert.deepEqual((await (await request(rules, member)).json()).data, [
    { status: 'done', recipient: 'assignees' },
    { status: 'in_progress', recipient: 'assignees' },
    { status: 'in_progress', recipient: 'owners' },
  ]);

  const ownerId = members.find(({ name }) => name === 'Owner')!.id;
  assert.equal((await request(`${taskPath}/planning`, { ...owner, ...planning, body: {
    ...planning.body, version: reopenedTask.version + 1, assignee_ids: [memberId, ownerId],
  } })).status, 204);
  const enterProgress = { method: 'PATCH', body: { status: 'in_progress', version: reopenedTask.version + 2 } };
  assert.equal((await request(move, { ...member, ...enterProgress })).status, 200);
  assert.equal((await request(move, { ...member, ...enterProgress })).status, 409);
  assert.equal((await request(move, { ...member, ...enterProgress, body: { ...enterProgress.body, version: enterProgress.body.version + 1 } })).status, 200);
  for (const recipient of [owner, member]) {
    const { data: received } = await (await request(`${scope}/notifications`, recipient)).json();
    assert.equal(received.filter((item: { kind: string }) => item.kind === 'moved_to_in_progress').length, 1);
  }

  const updateAccount = (body: object) => request('/auth/me', { ...member, method: 'PATCH', body });
  assert.equal((await request('/auth/me', { method: 'PATCH', body: { inboxEnabled: false } })).status, 401);
  assert.equal((await updateAccount({ email: 'other@example.com' })).status, 422);
  const savedAccount = await updateAccount({ name: '  Board reviewer ', inboxEnabled: false });
  assert.equal(savedAccount.status, 200);
  const { data: account } = await (await request('/auth/me', member)).json();
  assert.equal(account.name, 'Board reviewer');
  assert.equal(account.email, member.email);
  assert.equal(account.inboxEnabled, false);
  const { data: otherAccount } = await (await request('/auth/me', owner)).json();
  assert.equal(otherAccount.inboxEnabled, true);

  const muted = await request(tasks, { ...owner, method: 'POST', body: { title: 'Review preferences' } });
  assert.equal(muted.status, 201);
  const { data: mutedTask } = await muted.json();
  const mutedPath = `${scope}/tasks/${mutedTask.id}`;
  assert.equal((await request(`${mutedPath}/planning`, { ...owner, ...planning, body: {
    ...planning.body, version: mutedTask.version, assignee_ids: [memberId],
  } })).status, 204);
  assert.equal((await request(`${mutedPath}/move`, { ...owner, method: 'PATCH', body: {
    version: mutedTask.version + 1, status: 'in_progress',
  } })).status, 200);
  for (const [recipient, expected] of [[member, false], [owner, true]] as const) {
    const { data: received } = await (await request(`${scope}/notifications`, recipient)).json();
    assert.equal(received.some((item: { task_id: string }) => item.task_id === mutedTask.id), expected);
  }
  assert.equal((await request(ownerRule, { ...owner, method: 'PUT', body: { enabled: false } })).status, 204);
  assert.deepEqual((await (await request(rules, member)).json()).data, [
    { status: 'done', recipient: 'assignees' }, { status: 'in_progress', recipient: 'assignees' },
  ]);

  const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9skAAAAASUVORK5CYII=', 'base64');
  const file = await fetch(`${endpoint}${taskPath}/attachments?name=sample.png`, {
    method: 'POST', headers: { origin, cookie: member.cookie, 'content-type': 'application/octet-stream' }, body: bytes,
  });
  assert.equal(file.status, 201, await file.clone().text());
  const { data: attachment } = await file.json();
  const download = `${taskPath}/attachments/${attachment.id}/download`;
  assert.equal((await request(download, outsider)).status, 404);
  const authorizedFile = await request(download, owner);
  assert.equal(authorizedFile.status, 200);
  assert.match(authorizedFile.headers.get('content-disposition') ?? '', /attachment/);
  assert.deepEqual(Buffer.from(await authorizedFile.arrayBuffer()), bytes);

  const objects = new Map<string, Buffer>();
  let scanResult: 'clean' | 'infected' | 'offline' = 'infected';
  let storageOffline = false;
  const cloud = createTasklyServer(db, origin, false, undefined, {
    async scan() {
      if (scanResult === 'offline') throw new Error('Scanner unavailable');
      return scanResult === 'clean';
    },
    async put(key, file) {
      objects.set(key, file);
      if (storageOffline) throw new Error('Storage connection dropped');
    },
    async get(key) { return objects.get(key)!; },
    async remove(key) { objects.delete(key); },
  }).listen(0, '127.0.0.1');
  t.after(() => new Promise<void>((resolve, reject) => {
    cloud.close((error) => error ? reject(error) : resolve());
    cloud.closeAllConnections();
  }));
  await once(cloud, 'listening');
  const cloudAddress = cloud.address();
  assert.ok(cloudAddress && typeof cloudAddress !== 'string');
  const cloudEndpoint = `http://127.0.0.1:${cloudAddress.port}/api/v1${taskPath}/attachments`;
  const cloudUpload = () => fetch(`${cloudEndpoint}?name=cloud.png`, {
    method: 'POST', headers: { origin, cookie: member.cookie, 'content-type': 'application/octet-stream' }, body: bytes,
  });
  assert.equal((await cloudUpload()).status, 422);
  scanResult = 'offline';
  assert.equal((await cloudUpload()).status, 503);
  assert.equal(objects.size, 0);
  scanResult = 'clean';
  storageOffline = true;
  assert.equal((await cloudUpload()).status, 503);
  assert.equal(objects.size, 0);
  const cloudList = async () => (await (await fetch(cloudEndpoint, { headers: { cookie: owner.cookie } })).json()).data;
  assert.deepEqual(await cloudList(), { enabled: true, items: [] });
  storageOffline = false;
  const uploaded = await cloudUpload();
  assert.equal(uploaded.status, 201);
  const { data: cloudFile } = await uploaded.json();
  assert.equal(cloudFile.size, bytes.length);
  assert.equal((await cloudList()).items[0].id, cloudFile.id);
  assert.deepEqual((await db.query('SELECT contents, stored_size FROM task_attachments WHERE id = $1', [cloudFile.id])).rows,
    [{ contents: null, stored_size: bytes.length }]);
  const cloudDownload = `${cloudEndpoint}/${cloudFile.id}/download`;
  assert.equal((await fetch(cloudDownload, { headers: { cookie: outsider.cookie } })).status, 404);
  const cloudResponse = await fetch(cloudDownload, { headers: { cookie: owner.cookie } });
  assert.equal(cloudResponse.status, 200);
  assert.deepEqual(Buffer.from(await cloudResponse.arrayBuffer()), bytes);
  assert.equal((await fetch(`${cloudEndpoint}/${cloudFile.id.toUpperCase()}/download`, {
    headers: { cookie: owner.cookie },
  })).status, 200);

  const demo = await request(`${scope}/demo-project`, { ...owner, method: 'POST' });
  assert.equal(demo.status, 201);
  const { data: sample } = await demo.json();
  const repeated = await request(`${scope}/demo-project`, { ...owner, method: 'POST' });
  assert.equal((await repeated.json()).data.id, sample.id);
  assert.equal((await (await request(`${scope}/projects/${sample.id}/tasks`, member)).json()).data.length, 3);

  const archiveFixture = await request(tasks, { ...owner, method: 'POST', body: { title: 'Archive and restore', status: 'done' } });
  assert.equal(archiveFixture.status, 201);
  const { data: archivedTask } = await archiveFixture.json();
  assert.equal(archivedTask.status, 'done');
  const archivedPath = `${scope}/tasks/${archivedTask.id}`;
  const archive = (version: number, archived: boolean) =>
    request(`${archivedPath}/archive`, { ...owner, method: 'PATCH', body: { version, archived } });
  assert.equal((await request(`${archivedPath}/archive`, { ...outsider, method: 'PATCH',
    body: { version: archivedTask.version, archived: true } })).status, 404);
  const archived = await archive(archivedTask.version, true);
  assert.equal(archived.status, 200);
  const { data: archivedVersion } = await archived.json();
  assert.equal((await request(archivedPath, owner)).status, 404);
  assert.equal((await (await request(tasks, owner)).json()).data.some((item: { id: string }) => item.id === archivedTask.id), false);
  assert.equal((await archive(archivedTask.version, false)).status, 409);
  assert.equal((await archive(archivedVersion.version, false)).status, 200);
  const restored = await request(archivedPath, owner);
  assert.equal(restored.status, 200);
  assert.equal((await restored.json()).data.status, 'done');

  assert.equal((await request('/auth/logout', { ...owner, method: 'POST' })).status, 204);
  assert.equal((await request('/auth/me', owner)).status, 401);
  const login = await request('/auth/login', { method: 'POST', body: { email: owner.email, password } });
  assert.equal(login.status, 200);
  assert.ok(login.headers.get('set-cookie')?.includes('HttpOnly'));
});

test('email verification and password reset with an in-memory mail transport', { timeout: 20_000 }, async (t) => {
  const engine = await PGlite.create();
  const postgres = new PGLiteSocketServer({ db: engine, port: 0 });
  await postgres.start();
  const db = new Pool({ connectionString: `postgresql://taskly@${postgres.getServerConn()}/taskly`, max: 1 });
  const mailbox: Parameters<SendEmail>[0][] = [];
  const server = createTasklyServer(db, origin, false, async (mail) => { mailbox.push(mail); }).listen(0, '127.0.0.1');
  t.after(async () => {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await db.end();
    await postgres.stop();
    await engine.close();
  });
  await once(server, 'listening');
  await migrate(db);
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}/api/v1`;
  const email = 'account@example.com';
  function request(path: string, body?: object, cookie = '') {
    return fetch(`${base}${path}`, { method: body ? 'POST' : 'GET',
      headers: { origin, cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  }
  function link(index: number) {
    const emailLink = mailbox[index]?.text.split('\n').find((line) => line.startsWith(origin));
    assert.ok(emailLink);
    return new URL(emailLink).hash.slice(1);
  }

  const registered = await request('/auth/register', { name: 'Account', email, password });
  assert.equal(registered.status, 201);
  const cookie = registered.headers.get('set-cookie')?.split(';')[0];
  assert.ok(cookie);
  assert.equal((await registered.json()).data.verificationRequired, true);
  assert.equal((await request('/workspaces', undefined, cookie)).status, 403);
  const token = link(0);
  assert.equal((await request('/auth/verify-email', { token })).status, 401);
  assert.equal((await request('/auth/verify-email', { token }, cookie)).status, 204);
  assert.equal((await request('/auth/verify-email', { token }, cookie)).status, 422);
  assert.equal((await request('/workspaces', undefined, cookie)).status, 200);

  assert.equal((await request('/auth/forgot-password', { email: 'unknown@example.com' })).status, 204);
  assert.equal(mailbox.length, 1);
  assert.equal((await request('/auth/forgot-password', { email })).status, 204);
  for (let attempt = 0; mailbox.length < 2 && attempt < 40; attempt++) await new Promise((resolve) => setTimeout(resolve, 25));
  const reset = { token: link(1), password: 'a replacement passphrase' };
  assert.equal((await request('/auth/reset-password', reset)).status, 204);
  assert.equal((await request('/auth/reset-password', reset)).status, 422);
  assert.equal((await request('/workspaces', undefined, cookie)).status, 401);
  assert.equal((await request('/auth/login', { email, password })).status, 401);
  assert.equal((await request('/auth/login', { email, password: reset.password })).status, 200);
});
