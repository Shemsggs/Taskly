import { createConnection } from 'node:net';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { z } from 'zod';

export type CloudAttachments = {
  scan(bytes: Buffer): Promise<boolean>;
  put(key: string, bytes: Buffer, contentType: string): Promise<void>;
  get(key: string, size: number): Promise<Buffer>;
  remove(key: string): Promise<void>;
};

export function scanAttachment(host: string, port: number, bytes: Buffer): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host, port });
    const timeout = setTimeout(() => socket.destroy(new Error('Attachment scan timed out.')), 15_000);
    socket.once('error', reject);
    socket.once('close', () => {
      clearTimeout(timeout);
      reject(new Error('Attachment scan ended without a result.'));
    });
    socket.once('connect', () => {
      const length = Buffer.alloc(4);
      length.writeUInt32BE(bytes.length);
      socket.write('zINSTREAM\0');
      socket.write(length);
      socket.write(bytes);
      socket.write(Buffer.alloc(4));
    });

    let reply = '';
    socket.setEncoding('utf8');
    socket.on('data', (part: string) => {
      reply += part;
      if (reply.length > 1024) return socket.destroy(new Error('Invalid attachment scan response.'));
      if (!reply.endsWith('\0')) return;
      if (reply === 'stream: OK\0') resolve(true);
      else if (/^stream: [^\0\r\n]+ FOUND\0$/.test(reply)) resolve(false);
      else reject(new Error('Attachment scanner could not finish.'));
      socket.destroy();
    });
  });
}

const settings = z.object({
  ATTACHMENT_S3_ENDPOINT: z.url({ protocol: /^https?$/ }),
  ATTACHMENT_S3_BUCKET: z.string().min(1),
  ATTACHMENT_S3_REGION: z.string().min(1),
  ATTACHMENT_S3_ACCESS_KEY_ID: z.string().min(1),
  ATTACHMENT_S3_SECRET_ACCESS_KEY: z.string().min(1),
  ATTACHMENT_CLAMD_HOST: z.string().min(1),
  ATTACHMENT_CLAMD_PORT: z.coerce.number().int().min(1).max(65535).default(3310),
  ATTACHMENT_S3_PATH_STYLE: z.enum(['true', 'false']).default('false'),
});

export function configureCloudAttachments(env: NodeJS.ProcessEnv): CloudAttachments | undefined {
  const hasSettings = Object.keys(settings.shape).some((key) => env[key] !== undefined && env[key] !== '');
  if (!hasSettings) return;
  const result = settings.safeParse(env);
  if (!result.success) throw new Error('Configure all required attachment bucket and scanner settings together.');
  const config = result.data;
  const endpoint = new URL(config.ATTACHMENT_S3_ENDPOINT);
  if (env.NODE_ENV === 'production' && endpoint.protocol !== 'https:') throw new Error('Production attachment storage requires HTTPS.');

  const client = new S3Client({
    endpoint: endpoint.href, region: config.ATTACHMENT_S3_REGION,
    forcePathStyle: config.ATTACHMENT_S3_PATH_STYLE === 'true',
    credentials: { accessKeyId: config.ATTACHMENT_S3_ACCESS_KEY_ID, secretAccessKey: config.ATTACHMENT_S3_SECRET_ACCESS_KEY },
    requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED',
  });
  const Bucket = config.ATTACHMENT_S3_BUCKET;
  const requestOptions = () => ({ abortSignal: AbortSignal.timeout(10_000) });
  return {
    scan: (bytes) => scanAttachment(config.ATTACHMENT_CLAMD_HOST, config.ATTACHMENT_CLAMD_PORT, bytes),
    async put(Key, Body, ContentType) {
      await client.send(new PutObjectCommand({ Bucket, Key, Body, ContentType }), requestOptions());
    },
    async get(Key, size) {
      const response = await client.send(new GetObjectCommand({ Bucket, Key }), requestOptions());
      if (!response.Body || response.ContentLength !== size) {
        if (response.Body && 'destroy' in response.Body) response.Body.destroy();
        throw new Error('Invalid attachment object size.');
      }
      const bytes = Buffer.from(await response.Body.transformToByteArray());
      if (bytes.length !== size) throw new Error('Incomplete attachment object.');
      return bytes;
    },
    async remove(Key) {
      await client.send(new DeleteObjectCommand({ Bucket, Key }), requestOptions());
    },
  };
}
