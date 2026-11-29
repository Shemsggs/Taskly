import { createHash } from 'node:crypto';

export const sessionName = 'taskly_session';
export const digest = (value: string) => createHash('sha256').update(value).digest('hex');

export function sessionHash(cookie: string | undefined) {
  const value = cookie?.match(/(?:^|;\s*)taskly_session=([\w-]{43})(?:;|$)/)?.[1];
  return value ? digest(value) : undefined;
}
