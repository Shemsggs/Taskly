import { createTasklyServer } from './live.ts';
import { connect } from './db.ts';
import { resendTransport } from './account-email.ts';
import { configureCloudAttachments } from './cloud-attachments.ts';

const { DATABASE_URL, APP_ORIGIN, NODE_ENV, PORT, HOST, TRUST_PROXY, RESEND_API_KEY, MAIL_FROM } = process.env;
if (!DATABASE_URL || !APP_ORIGIN) throw new Error('Set DATABASE_URL and APP_ORIGIN in .env.');
const origin = new URL(APP_ORIGIN);
if (NODE_ENV === 'production' && origin.protocol !== 'https:') {
  throw new Error('Production APP_ORIGIN must use HTTPS.');
}
const mail = RESEND_API_KEY && MAIL_FROM ? resendTransport(RESEND_API_KEY, MAIL_FROM) : undefined;
if (!!RESEND_API_KEY !== !!MAIL_FROM) throw new Error('Set RESEND_API_KEY and MAIL_FROM together.');
if (NODE_ENV === 'production' && !mail) throw new Error('Production requires RESEND_API_KEY and MAIL_FROM.');
const cloudFiles = configureCloudAttachments(process.env);

const db = connect(DATABASE_URL);
db.on('error', (error) => console.error('Database connection failed', error.message));
const port = Number(PORT ?? 4000);
createTasklyServer(db, origin.origin, TRUST_PROXY || !HOST, mail, cloudFiles).listen(port, HOST ?? '127.0.0.1', () => {
  console.log(`Taskly API listening on port ${port}`);
});
