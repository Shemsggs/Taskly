# Taskly

Taskly is a project board for personal and team workspaces. It uses a Next.js client, an Express API, and PostgreSQL in a pnpm workspace.

![Taskly login page on desktop](docs/screenshots/taskly-login.png)

<details>
<summary>Project views</summary>

![Taskly board with task cards, filters, and progress totals](docs/screenshots/taskly-board.png)

![Taskly project list](docs/screenshots/taskly-list.png)

![Taskly project calendar](docs/screenshots/taskly-calendar.png)

![Taskly project timeline](docs/screenshots/taskly-timeline.png)

![Taskly project analytics](docs/screenshots/taskly-analytics.png)

![Taskly project automation rules](docs/screenshots/taskly-automations.png)

</details>

<details>
<summary>Task details on desktop and mobile</summary>

![Taskly task details on desktop](docs/screenshots/taskly-task-details.png)

![Taskly task details on mobile](docs/screenshots/taskly-mobile.png)

</details>

<details>
<summary>Workspace views</summary>

![Taskly My Tasks view](docs/screenshots/taskly-my-tasks.png)

![Taskly workspace search results](docs/screenshots/taskly-search.png)

![Taskly workspace activity](docs/screenshots/taskly-activity.png)

![Taskly workspace inbox](docs/screenshots/taskly-inbox.png)

</details>

<details>
<summary>Account, profile, and settings</summary>

![Taskly create account page](docs/screenshots/taskly-signup.png)

![Taskly profile with assigned tasks](docs/screenshots/taskly-profile.png)

![Taskly appearance settings](docs/screenshots/taskly-settings.png)

![Taskly notification settings](docs/screenshots/taskly-settings-notifications.png)

![Taskly account settings](docs/screenshots/taskly-settings-account.png)

</details>

## Run locally

Use Node.js 24, pnpm 10, and Docker with Compose. Copy `.env.example` to `.env`, then run:

```sh
pnpm install --frozen-lockfile
docker compose up -d --wait postgres
pnpm db:migrate
pnpm dev
```

Open [Taskly](http://localhost:3000) and create an account. Select **My profile** from the avatar menu to see assignments in the current workspace or update your display name. Select **Settings** for board appearance and Inbox notifications. Board appearance is saved in this browser. Your display name and Inbox preferences are saved to your account.

The browser accesses the API through the Next.js `/api/v1` rewrite. The local defaults are `http://localhost:3000` for Next.js and `http://127.0.0.1:4000` for Express. If you change the API address, set `TASKLY_API_URL` for the Next.js process. `APP_ORIGIN` must match the browser origin.

## Explore with a sample project

1. In your **Personal workspace**, select **Add sample project** to create the **Website launch** board with three tasks. **Draft release notes** is assigned to you.
2. Open **Automations**. Choose **In progress** under **When a task moves to** and **Task assignees** under **Notify**, then select **Add rule**.
3. Return to **Board** and move **Draft release notes** from **To do** to **In progress** with the card's status dropdown.
4. Open **Inbox** to see the **Moved to In progress** notification for **Draft release notes**.

To try collaboration, create a team workspace and share an invite link privately. The invitee can open it in a separate browser profile and sign in with the invited email address. Invite links are single-use and expire in 72 hours.

## Verify

```sh
pnpm typecheck
pnpm test
pnpm build
```

The API integration test uses an isolated in-memory PostgreSQL engine over TCP. It exercises the migration, registration, invitations, workspace isolation, viewer permissions, and stale task moves. Run the application against the Compose database for local development.

For an existing checkout, run `pnpm db:migrate` before starting the updated app.

## Current features

- Team owners create projects and issue invites. Members can create and move tasks. Viewers can read the board. Personal workspaces are created atomically with registration.
- The board has three fixed statuses. Drag a card with its grip to reorder it or move it to another column. For keyboard reordering, focus the grip, pick up the card with Space, move it with the arrow keys, and press Space to drop. The status dropdown appends a card to the destination. If the board changed before your move saved, Taskly restores the card and fetches the latest order.
- Add a task directly to a column with **+ Add task**. Use the card’s actions menu to archive it. The confirmation toast lets you undo a move or archive.
- Open a task by selecting its title on the board or list. Owners and members can edit its title and description and post comments. Viewers can follow the discussion. Editing checks the same task version as moving a card, so a stale form cannot overwrite a teammate’s changes.
- Live updates use Socket.IO over same-origin HTTP long-polling through the Next.js rewrite. The API sends a project invalidation after a committed change. The browser refreshes the board and open discussion on receipt and after reconnect. Use a single API instance for this milestone.
- Use **Edit planning** in task details to assign workspace members and set priority, labels, and dates. **My Tasks** shows assigned work across projects in the selected workspace. The calendar uses due dates, or start dates for tasks without a deadline. The timeline shows start-to-due spans. Clear board filters before dragging so drops use the full column order.
- Workspace search matches task IDs, titles, descriptions, project names, and labels. **Activity** shows recent changes such as task edits, moves, and comments. In **Automations**, workspace owners can notify task assignees or workspace owners in the Inbox when a task enters a board status. Existing completion rules appear as Done rules for assignees.
- Attachments support PDF, PNG, and JPEG up to 5 MB per file and 10 per task. The API authorizes downloads by workspace. Local development stores files in PostgreSQL by default.

## Production setup

Use Node.js 24, pnpm 10, and PostgreSQL. Run one API instance and route browser requests through Next.js so sessions and Socket.IO polling share the HTTPS frontend origin.

1. Run `pnpm install --frozen-lockfile` from the workspace root.
2. In the API environment, set `NODE_ENV=production`, `DATABASE_URL`, `APP_ORIGIN` to the exact public HTTPS origin, and `RESEND_API_KEY` and `MAIL_FROM` for a verified sending domain. Keep these credentials in the API environment. Use `HOST` and `PORT` to configure the private listener. If the web proxy connects over a private network, configure `TRUST_PROXY` with its trusted address or CIDR. [Resend email API](https://resend.com/docs/api-reference/emails/send-email)
3. Run `pnpm db:migrate` using the target database URL, then run `pnpm --filter @taskly/api start`. The API's `/health/live` checks the process, and `/health/ready` returns HTTP `204` when the database is reachable and migrations are current.
4. Set `TASKLY_API_URL` to the private API origin in the web environment before running `pnpm --filter @taskly/web build`. Run `pnpm --filter @taskly/web start` on the web service's assigned port. For an HTTPS proxy on the same host, bind the web service locally using `pnpm --filter @taskly/web start --hostname 127.0.0.1`.
5. Over HTTPS, verify sign-up email delivery, password reset, invite acceptance, and live board changes from two browser sessions.

## Enable cloud attachments

Run `pnpm db:migrate`, then set the attachment variables from `.env.example` on the API. Use a private S3-compatible bucket with HTTPS in production. For a Railway bucket, use its endpoint, bucket name, region, and access keys. Set path-style addressing only if the bucket requires it.

Point `ATTACHMENT_CLAMD_HOST` at a ClamAV daemon on a trusted private network. Keep its signatures current and set `StreamMaxLength` to at least 5 MB. Use `AlertExceedsMax yes` and `AlertEncrypted yes` so scans that hit limits or encounter encrypted content are rejected. The API scans each upload before writing it to the bucket and rejects uploads when the scanner is unavailable. Downloads go through the existing workspace authorization check. [ClamAV settings](https://github.com/Cisco-Talos/clamav/blob/main/docs/man/clamd.conf.5.in)

Production attachments stay disabled until cloud settings are configured. Existing PostgreSQL files remain available in local mode. Cloud mode lists files uploaded through the scanner and leaves existing local files in PostgreSQL.
