# Taskly

Taskly is a project board for personal and team workspaces. It uses a Next.js client, an Express API, and PostgreSQL in a pnpm workspace.

![Taskly project board on desktop](docs/screenshots/taskly-board.png)

<details>
<summary>Mobile task details</summary>

![Taskly task details on mobile](docs/screenshots/taskly-mobile.png)

</details>

## Portfolio demo

Run `pnpm install --frozen-lockfile` and `pnpm --filter @taskly/web dev`, then open [Try Demo](http://localhost:3000/demo). Select **Preview login** to see the Graphite sign-in screen with sample fields, or move a card to **In progress** on the board to get a sample Inbox notification. Select the **PR** profile avatar, then **Settings**, to open the settings panel. Use **Profile** to view the sample account, **Notifications** to toggle Inbox notifications, or **Demo data** to reset the board and Inbox. Changes stay in the browser.

For Vercel, import the repository on the Hobby plan, choose `apps/web` as the **Root Directory**, and select the **Next.js** framework preset. The Vercel build shows the portfolio demo at `/`. If system environment variables are disabled, set `TASKLY_PORTFOLIO=1` in the project settings. The portfolio needs no API, database, or email environment variables. [Vercel project settings](https://vercel.com/docs/project-configuration/project-settings)

## Run locally

Use Node.js 24, pnpm 10, and Docker with Compose. Copy `.env.example` to `.env`, then run:

```sh
pnpm install --frozen-lockfile
docker compose up -d --wait postgres
pnpm db:migrate
pnpm dev
```

Open [Taskly](http://localhost:3000) and create an account. Open your profile avatar and select **Settings** to change your display name or pause new Inbox notifications. These settings are saved to your account and apply across workspaces.

The browser accesses the API through the Next.js `/api/v1` rewrite. The local defaults are `http://localhost:3000` for Next.js and `http://127.0.0.1:4000` for Express. If you change the API address, set `TASKLY_API_URL` for the Next.js process. `APP_ORIGIN` must match the browser origin.

## Try the demo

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
- The board has three fixed statuses. Drag a card with its grip to reorder it or move it to another column. For keyboard reordering, focus the grip, pick up the card with Space, move it with the arrow keys, and press Space to drop. The status dropdown appends a card to the destination. A stale card or destination receives `409` and the client fetches the latest order.
- Open a task by selecting its title on the board or list. Owners and members can edit its title and description and post comments. Viewers can follow the discussion. Editing checks the same task version as moving a card, so a stale form cannot overwrite a teammate’s changes.
- Live updates use Socket.IO over same-origin HTTP long-polling through the Next.js rewrite. The API sends a project invalidation after a committed change. The browser refreshes the board and open discussion on receipt and after reconnect. Use a single API instance for this milestone.
- Use **Edit planning** in task details to assign workspace members and set priority, labels, and dates. **My Tasks** shows assigned work across projects in the selected workspace. The calendar uses due dates, or start dates for tasks without a deadline. The timeline shows start-to-due spans. Clear board filters before dragging so drops use the full column order.
- Workspace search matches task IDs, titles, descriptions, project names, and labels. Activity records task mutations. In **Automations**, workspace owners can notify task assignees or workspace owners in the Inbox when a task enters a board status. Existing completion rules appear as Done rules for assignees.
- Attachments support PDF, PNG, and JPEG up to 5 MB per file and 10 per task. The API authorizes downloads by workspace. Local development stores files in PostgreSQL by default.

## Prepare a public demo

1. Set `NODE_ENV=production` on the API and configure `DATABASE_URL`, HTTPS `APP_ORIGIN`, `RESEND_API_KEY`, and `MAIL_FROM`. Use a verified sending domain. Production requires account email settings and gates workspace access on verification. The verification link must be opened while signed in to the matching account. Reset links expire after 30 minutes and revoke existing sessions when used. [Resend email API](https://resend.com/docs/api-reference/emails/send-email)
2. Install from the workspace root with `pnpm install --frozen-lockfile`. Run `pnpm db:migrate` against the target database, then start the Express service with `pnpm --filter @taskly/api start`. When Next.js and Express run on separate hosts, set `HOST` for Express and configure `TRUST_PROXY` with the trusted proxy's address or CIDR. Keep the API on a private network.
3. Set `TASKLY_API_URL` to the private API origin before running `pnpm --filter @taskly/web build`. If an HTTPS proxy runs on the same host, start the web service with `pnpm --filter @taskly/web start`. If the hosting platform needs a network listener, use `pnpm --filter @taskly/web exec next start --hostname 0.0.0.0`. Route browser requests through Next.js so sessions and live updates share the frontend origin.
4. Confirm the API returns HTTP `204` from `/health/ready`. Open the hosted app in two browser profiles and confirm registration email delivery, password recovery, invitation acceptance, task changes, and live reconnect. In a verified demo account, use **Add sample project** in an empty workspace to check that visitors can create sample data and explore the board and calendar.

The current demo setup targets a single API instance. The public demo needs a verified Resend sending domain.

## Enable cloud attachments

Run `pnpm db:migrate`, then set the attachment variables from `.env.example` on the API. Use a private S3-compatible bucket with HTTPS in production. For a Railway bucket, use its endpoint, bucket name, region, and access keys. Set path-style addressing only if the bucket requires it.

Point `ATTACHMENT_CLAMD_HOST` at a ClamAV daemon on a trusted private network. Keep its signatures current and set `StreamMaxLength` to at least 5 MB. Use `AlertExceedsMax yes` and `AlertEncrypted yes` so scans that hit limits or encounter encrypted content are rejected. The API scans each upload before writing it to the bucket and rejects uploads when the scanner is unavailable. Downloads go through the existing workspace authorization check. [ClamAV settings](https://github.com/Cisco-Talos/clamav/blob/main/docs/man/clamd.conf.5.in)

Production attachments stay disabled until cloud settings are configured. Existing PostgreSQL files remain available in local mode. Cloud mode lists files uploaded through the scanner and leaves existing local files in PostgreSQL.
