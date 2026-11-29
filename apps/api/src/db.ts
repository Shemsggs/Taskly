import { readFile } from 'node:fs/promises';
import { Pool, type PoolClient } from 'pg';

const migrations = ['001_initial.sql', '002_task_comments.sql', '003_task_planning.sql', '004_workspace_workflows.sql', '005_account_email.sql', '006_project_automations.sql', '007_cloud_attachments.sql', '008_account_preferences.sql', '009_task_archive.sql'];
export const schemaVersion = migrations.length;

export function connect(connectionString: string) {
  return new Pool({ connectionString, connectionTimeoutMillis: 5_000 });
}

export async function transaction<T>(db: Pool, action: (client: PoolClient) => Promise<T>) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const result = await action(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function migrate(db: Pool) {
  await transaction(db, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(844275)');
    await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (version integer PRIMARY KEY)');
    const { rows } = await client.query<{ version: number }>('SELECT version FROM schema_migrations');
    const applied = new Set(rows.map(({ version }) => version));
    for (const [index, filename] of migrations.entries()) {
      const version = index + 1;
      if (applied.has(version)) continue;
      const sql = await readFile(new URL(`../sql/${filename}`, import.meta.url), 'utf8');
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations VALUES ($1)', [version]);
    }
  });
}
