import { randomBytes } from 'node:crypto';
import type { Pool } from 'pg';
import { digest } from './session.ts';

export type SendEmail = (email: { to: string; subject: string; text: string }) => Promise<void>;

export function resendTransport(key: string, from: string): SendEmail {
  return async (email) => {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, ...email }),
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) throw new Error(`Email delivery returned ${response.status}.`);
  };
}

export async function sendAccountLink(db: Pool, send: SendEmail, origin: string,
  user: { id: string; email: string }, purpose: 'verify' | 'reset') {
  const value = randomBytes(32).toString('base64url');
  const verify = purpose === 'verify';
  const subject = verify ? 'Verify your Taskly email' : 'Reset your Taskly password';
  const link = new URL(`/account/${purpose}#${value}`, origin);
  await db.query(
    `INSERT INTO account_email_tokens (token_hash, user_id, purpose, expires_at) VALUES ($1, $2, $3, now() + $4::interval)
     ON CONFLICT (user_id, purpose) DO UPDATE SET token_hash = EXCLUDED.token_hash, expires_at = EXCLUDED.expires_at`,
    [digest(value), user.id, purpose, verify ? '24 hours' : '30 minutes'],
  );
  await send({ to: user.email, subject, text: `${subject}\n\n${link}\n\nYou can ignore this email if you did not request it.` });
}
