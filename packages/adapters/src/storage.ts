import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { AdapterDescriptor, StorageAdapter } from './contracts.ts';

export class S3StorageAdapter implements StorageAdapter {
  readonly descriptor: AdapterDescriptor = {
    id: 's3-storage',
    family: 'storage',
    name: 'S3-Compatible Object Storage',
    description: 'Stores envelope-encrypted evidence documents in AWS S3, Cloudflare R2, or MinIO.',
    costTier: 'low_cost',
    requiresCredentials: true,
  };

  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(options: {
    bucket: string;
    region: string;
    endpoint?: string;
    accessKeyId: string;
    secretAccessKey: string;
    forcePathStyle?: boolean;
  }) {
    this.bucket = options.bucket;
    this.client = new S3Client({
      region: options.region,
      endpoint: options.endpoint,
      forcePathStyle: options.forcePathStyle ?? Boolean(options.endpoint),
      credentials: {
        accessKeyId: options.accessKeyId,
        secretAccessKey: options.secretAccessKey,
      },
    });
  }

  async putObject(key: string, data: Buffer, contentType: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: data,
        ContentType: contentType,
      }),
    );
  }

  async getObject(key: string): Promise<Buffer> {
    const res = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    if (!res.Body) throw new Error('Storage object body empty.');
    const chunks: Uint8Array[] = [];
    for await (const chunk of res.Body as AsyncIterable<Uint8Array>) {
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }

  async deleteObject(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }
}

export class LocalEncryptedStorageAdapter implements StorageAdapter {
  readonly descriptor: AdapterDescriptor = {
    id: 'local-storage',
    family: 'storage',
    name: 'Local Encrypted Disk Volume',
    description: 'Single-host encrypted blob storage for minimal self-hosted deployments.',
    costTier: 'free',
    requiresCredentials: false,
  };

  private readonly rootDir: string;

  constructor(rootDir: string) {
    this.rootDir = resolve(rootDir);
  }

  private safePath(key: string): string {
    if (key.includes('..') || key.startsWith('/') || key.includes('\\')) {
      throw new Error('Invalid storage key.');
    }
    const target = resolve(join(this.rootDir, key));
    if (!target.startsWith(`${this.rootDir}/`) && target !== this.rootDir) {
      throw new Error('Storage key escapes root directory.');
    }
    return target;
  }

  async putObject(key: string, data: Buffer): Promise<void> {
    const target = this.safePath(key);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, data, { mode: 0o600 });
  }

  async getObject(key: string): Promise<Buffer> {
    return readFile(this.safePath(key));
  }

  async deleteObject(key: string): Promise<void> {
    await rm(this.safePath(key), { force: true });
  }
}

/**
 * The evidence store the environment configures: any S3-compatible bucket when its bucket and
 * keys are set, otherwise a directory on a local volume. Files are encrypted before either sees them.
 */
export function storageFromEnv(env: NodeJS.ProcessEnv = process.env): StorageAdapter {
  const bucket = env['S3_BUCKET'];
  const accessKeyId = env['S3_ACCESS_KEY_ID'];
  const secretAccessKey = env['S3_SECRET_ACCESS_KEY'];
  if (bucket && accessKeyId && secretAccessKey) {
    return new S3StorageAdapter({
      bucket,
      region: env['S3_REGION'] || 'us-east-1',
      endpoint: env['S3_ENDPOINT'] || undefined,
      accessKeyId,
      secretAccessKey,
    });
  }
  return new LocalEncryptedStorageAdapter(resolve(env['OPENKYC_STORAGE_DIR'] || './data/storage'));
}
