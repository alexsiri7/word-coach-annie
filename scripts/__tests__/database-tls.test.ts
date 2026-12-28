import { execFileSync, spawn } from 'child_process';
import { mkdtempSync, readFileSync, rmSync } from 'fs';
import net from 'net';
import os from 'os';
import { join } from 'path';
import tls from 'tls';

const MIGRATE_SCRIPT = join(__dirname, '../migrate.mjs');
const REENCRYPT_SCRIPT = join(__dirname, '../reencrypt.mjs');

function spawnNode(script: string, env: NodeJS.ProcessEnv): Promise<{ code: number | null; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn('node', [script], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stderr }));
  });
}

function startTlsPostgresServer(ctx: tls.SecureContext) {
  let sslRequests = 0;
  let startupMessages = 0;
  const server = net.createServer((socket) => {
    socket.on('error', () => {});
    socket.once('data', (chunk) => {
      const isSslRequest = chunk.length === 8 && chunk.readInt32BE(4) === 80877103;
      if (!isSslRequest) {
        startupMessages++;
        socket.destroy();
        return;
      }
      sslRequests++;
      socket.write('S');
      const tlsSocket = new tls.TLSSocket(socket, { isServer: true, secureContext: ctx });
      tlsSocket.on('error', () => {});
      tlsSocket.on('data', () => {
        startupMessages++;
        tlsSocket.destroy();
      });
    });
  });
  return {
    listen: () =>
      new Promise<number>((resolve) => {
        server.listen(0, '127.0.0.1', () => resolve((server.address() as net.AddressInfo).port));
      }),
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    counts: () => ({ sslRequests, startupMessages }),
  };
}

describe('production database TLS verification', () => {
  let tmpDir: string;
  let certPath: string;
  let secureContext: tls.SecureContext;

  beforeAll(() => {
    tmpDir = mkdtempSync(join(os.tmpdir(), 'annie-db-tls-'));
    const keyPath = join(tmpDir, 'key.pem');
    certPath = join(tmpDir, 'cert.pem');
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-keyout',
        keyPath,
        '-out',
        certPath,
        '-days',
        '1',
        '-subj',
        '/CN=localhost',
        '-addext',
        'subjectAltName=DNS:localhost,IP:127.0.0.1',
      ],
      { stdio: 'ignore' },
    );
    secureContext = tls.createSecureContext({
      key: readFileSync(keyPath),
      cert: readFileSync(certPath),
    });
  });

  afterAll(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it('refuses an untrusted certificate in migrate.mjs even with sslmode=no-verify', async () => {
    const server = startTlsPostgresServer(secureContext);
    const port = await server.listen();
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      NODE_ENV: 'production',
      API_TOKEN: 'a'.repeat(64),
      DATABASE_URL: `postgresql://u:p@127.0.0.1:${port}/annie_test?sslmode=no-verify`,
    };
    for (const key of ['REDIS_URL', 'GOOGLE_CLIENT_ID', 'JWT_SECRET', 'ENCRYPTION_KEY', 'ALLOW_PLAINTEXT_STORAGE']) {
      delete env[key];
    }

    try {
      const result = await spawnNode(MIGRATE_SCRIPT, env);
      expect(result.code).toBe(1);
      expect(result.stderr).not.toContain('Startup refused');
      expect(server.counts().sslRequests).toBeGreaterThan(0);
      expect(server.counts().startupMessages).toBe(0);
    } finally {
      await server.close();
    }
  }, 30_000);

  it('refuses an untrusted certificate in reencrypt.mjs even with sslmode=no-verify', async () => {
    const server = startTlsPostgresServer(secureContext);
    const port = await server.listen();
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      NODE_ENV: 'production',
      ENCRYPTION_KEY: 'a'.repeat(64),
      DATABASE_URL: `postgresql://u:p@127.0.0.1:${port}/annie_test?sslmode=no-verify`,
    };
    delete env.ENCRYPTION_KEY_PREVIOUS;

    try {
      const result = await spawnNode(REENCRYPT_SCRIPT, env);
      expect(result.code).toBe(1);
      expect(server.counts().sslRequests).toBeGreaterThan(0);
      expect(server.counts().startupMessages).toBe(0);
    } finally {
      await server.close();
    }
  });

  it('refuses an untrusted certificate in src/lib/db.ts even with sslmode=no-verify', async () => {
    const server = startTlsPostgresServer(secureContext);
    const port = await server.listen();

    const globalForPrisma = globalThis as unknown as { prisma?: unknown };
    const cachedClient = globalForPrisma.prisma;
    const databaseUrl = process.env.DATABASE_URL;
    delete globalForPrisma.prisma;
    vi.stubEnv('NODE_ENV', 'production');
    process.env.DATABASE_URL = `postgresql://u:p@127.0.0.1:${port}/annie_test?sslmode=no-verify`;
    vi.resetModules();

    let disconnect: (() => Promise<void>) | undefined;
    try {
      const { prisma } = await import('@/lib/db');
      disconnect = () => prisma.$disconnect();
      await expect(prisma.project.findMany()).rejects.toThrow();
      expect(server.counts().sslRequests).toBeGreaterThan(0);
      expect(server.counts().startupMessages).toBe(0);
    } finally {
      await disconnect?.();
      globalForPrisma.prisma = cachedClient;
      process.env.DATABASE_URL = databaseUrl;
      vi.unstubAllEnvs();
      vi.resetModules();
      await server.close();
    }
  });

  it('completes TLS handshake and sends startup message when sslrootcert trusts the server certificate', async () => {
    const server = startTlsPostgresServer(secureContext);
    const port = await server.listen();
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      NODE_ENV: 'production',
      ENCRYPTION_KEY: 'a'.repeat(64),
      DATABASE_URL: `postgresql://u:p@127.0.0.1:${port}/annie_test?sslmode=no-verify&sslrootcert=${certPath}`,
    };
    delete env.ENCRYPTION_KEY_PREVIOUS;

    try {
      await spawnNode(REENCRYPT_SCRIPT, env);
      expect(server.counts().sslRequests).toBeGreaterThan(0);
      expect(server.counts().startupMessages).toBeGreaterThan(0);
    } finally {
      await server.close();
    }
  });
});
