import { connect, migrate } from './db.ts';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('Set DATABASE_URL before running migrations.');

const db = connect(url);
try {
  await migrate(db);
  console.log('Taskly database is up to date.');
} finally {
  await db.end();
}
