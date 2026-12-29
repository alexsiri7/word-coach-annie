import { spawnSync } from 'child_process';
import { createCipheriv, createHash, randomBytes } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import { testPrisma } from '../../src/__tests__/setup';
import { decryptWithKeys, deriveKey, encryptWithKey } from '../encryption-keyring.mjs';
import { reencryptStoredValues } from '../reencrypt.mjs';

const REENCRYPT_SCRIPT = join(__dirname, '../reencrypt.mjs');
const KEY_A = 'reencrypt-key-a';
const KEY_B = 'reencrypt-key-b';
const KEY_C = 'reencrypt-key-unknown';
const env = { ENCRYPTION_KEY: KEY_B, ENCRYPTION_KEY_PREVIOUS: KEY_A };
const quietLog = { warn: vi.fn() };

function decryptUnderOnly(key: string, value: string) {
  return decryptWithKeys(value, [deriveKey(key)])?.plaintext;
}

/** A value in the pre-#1323 "enc:v1:<iv>:<payload>" format, which carries no key id. */
function encryptV1(key: string, plaintext: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', deriveKey(key), iv);
  const payload = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final(), cipher.getAuthTag()]);
  return `enc:v1:${iv.toString('hex')}:${payload.toString('hex')}`;
}

describe('reencryptStoredValues()', () => {
  it('rewrites previous-key values under the current key, leaves unknown ones, and is idempotent', async () => {
    const a = deriveKey(KEY_A);
    await testPrisma.googleCredential.create({
      data: {
        userId: 'local',
        accessToken: encryptWithKey(a, 'access'),
        refreshToken: encryptWithKey(a, 'refresh'),
        expiresAt: new Date(),
        scope: '',
      },
    });
    await testPrisma.aiSettings.create({ data: { id: 'default', apiKey: encryptWithKey(a, 'sk-global') } });
    const unknown = encryptWithKey(deriveKey(KEY_C), 'hashnode-token');
    await testPrisma.hashnodeCredential.create({
      data: { userId: 'local', accessToken: unknown, publicationId: 'p', username: 'u' },
    });

    await expect(reencryptStoredValues(testPrisma, { qschema: 'public', env, log: quietLog })).resolves.toEqual({
      rewritten: 3,
      encrypted: 0,
      current: 0,
      undecryptable: 1,
    });

    const cred = await testPrisma.googleCredential.findUniqueOrThrow({ where: { userId: 'local' } });
    expect(decryptUnderOnly(KEY_B, cred.accessToken)).toBe('access');
    expect(decryptUnderOnly(KEY_B, cred.refreshToken)).toBe('refresh');
    const settings = await testPrisma.aiSettings.findUniqueOrThrow({ where: { id: 'default' } });
    expect(decryptUnderOnly(KEY_B, settings.apiKey)).toBe('sk-global');
    const hashnode = await testPrisma.hashnodeCredential.findUniqueOrThrow({ where: { userId: 'local' } });
    expect(hashnode.accessToken).toBe(unknown);
    expect(JSON.stringify(quietLog.warn.mock.calls)).not.toContain(unknown);

    await expect(reencryptStoredValues(testPrisma, { qschema: 'public', env, log: quietLog })).resolves.toEqual({
      rewritten: 0,
      encrypted: 0,
      current: 3,
      undecryptable: 1,
    });
  });

  it('leaves a value replaced between its read and its rewrite alone', async () => {
    const a = deriveKey(KEY_A);
    const user = await testPrisma.user.create({ data: { email: 'race@example.com', googleId: 'g-race' } });
    await testPrisma.userAiSettings.create({ data: { userId: user.id, apiKey: encryptWithKey(a, 'sk-stale') } });
    const concurrent = encryptWithKey(a, 'sk-saved-meanwhile');
    // A settings save lands after the sweep's SELECT and before its UPDATE.
    const racing = {
      $queryRawUnsafe: async (sql: string) => {
        const rows = await testPrisma.$queryRawUnsafe(sql);
        if (sql.includes('"UserAiSettings"')) {
          await testPrisma.userAiSettings.update({ where: { userId: user.id }, data: { apiKey: concurrent } });
        }
        return rows;
      },
      $executeRawUnsafe: testPrisma.$executeRawUnsafe.bind(testPrisma),
    };

    await expect(reencryptStoredValues(racing, { qschema: 'public', env, log: quietLog })).resolves.toEqual({
      rewritten: 0,
      encrypted: 0,
      current: 0,
      undecryptable: 0,
    });
    const settings = await testPrisma.userAiSettings.findUniqueOrThrow({ where: { userId: user.id } });
    expect(settings.apiKey).toBe(concurrent);
  });

  it('rewrites v1 values under a previous key in the key-id format and leaves those under the current key', async () => {
    const v1Current = encryptV1(KEY_B, 'sk-v1-current');
    await testPrisma.aiSettings.create({ data: { id: 'default', apiKey: v1Current } });
    await testPrisma.hashnodeCredential.create({
      data: { userId: 'local', accessToken: encryptV1(KEY_A, 'hashnode-v1-previous'), publicationId: 'p', username: 'u' },
    });

    await expect(reencryptStoredValues(testPrisma, { qschema: 'public', env, log: quietLog })).resolves.toEqual({
      rewritten: 1,
      encrypted: 0,
      current: 1,
      undecryptable: 0,
    });

    // The release before #1323 reads only v1, so it must still read this after a rollback.
    const settings = await testPrisma.aiSettings.findUniqueOrThrow({ where: { id: 'default' } });
    expect(settings.apiKey).toBe(v1Current);
    const hashnode = await testPrisma.hashnodeCredential.findUniqueOrThrow({ where: { userId: 'local' } });
    expect(hashnode.accessToken.startsWith('enc:v2:')).toBe(true);
    expect(decryptUnderOnly(KEY_B, hashnode.accessToken)).toBe('hashnode-v1-previous');

    await expect(reencryptStoredValues(testPrisma, { qschema: 'public', env, log: quietLog })).resolves.toEqual({
      rewritten: 0,
      encrypted: 0,
      current: 2,
      undecryptable: 0,
    });
  });

  it('encrypts plaintext values under the current key, leaves empty ones, and is idempotent', async () => {
    const onlyCurrent = { ENCRYPTION_KEY: KEY_B };
    await testPrisma.googleCredential.create({
      data: { userId: 'local', accessToken: 'access-plain', refreshToken: 'refresh-plain', expiresAt: new Date(), scope: '' },
    });
    await testPrisma.hashnodeCredential.create({
      data: { userId: 'local', accessToken: 'hashnode-plain', publicationId: 'p', username: 'u' },
    });
    await testPrisma.aiSettings.create({ data: { id: 'default', apiKey: 'sk-legacy-plaintext' } });
    const user = await testPrisma.user.create({ data: { email: 'u@example.com', googleId: 'g-1', calendarFeedToken: 'feed-plain' } });
    await testPrisma.userAiSettings.create({ data: { userId: user.id, apiKey: '' } });

    await expect(reencryptStoredValues(testPrisma, { qschema: 'public', env: onlyCurrent, log: quietLog })).resolves.toEqual({
      rewritten: 0,
      encrypted: 5,
      current: 0,
      undecryptable: 0,
    });

    const cred = await testPrisma.googleCredential.findUniqueOrThrow({ where: { userId: 'local' } });
    expect(decryptUnderOnly(KEY_B, cred.accessToken)).toBe('access-plain');
    expect(decryptUnderOnly(KEY_B, cred.refreshToken)).toBe('refresh-plain');
    const hashnode = await testPrisma.hashnodeCredential.findUniqueOrThrow({ where: { userId: 'local' } });
    expect(decryptUnderOnly(KEY_B, hashnode.accessToken)).toBe('hashnode-plain');
    const settings = await testPrisma.aiSettings.findUniqueOrThrow({ where: { id: 'default' } });
    expect(settings.apiKey.startsWith('enc:v2:')).toBe(true);
    expect(decryptUnderOnly(KEY_B, settings.apiKey)).toBe('sk-legacy-plaintext');
    const userSettings = await testPrisma.userAiSettings.findUniqueOrThrow({ where: { userId: user.id } });
    expect(userSettings.apiKey).toBe('');
    const { calendarFeedToken } = await testPrisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(decryptUnderOnly(KEY_B, calendarFeedToken!)).toBe('feed-plain');
    expect(JSON.stringify(quietLog.warn.mock.calls)).not.toContain('plain');

    await expect(reencryptStoredValues(testPrisma, { qschema: 'public', env: onlyCurrent, log: quietLog })).resolves.toEqual({
      rewritten: 0,
      encrypted: 0,
      current: 5,
      undecryptable: 0,
    });
  });
});

describe('reencrypt.mjs as a script', () => {
  it('skips without connecting when ENCRYPTION_KEY is unset', () => {
    const result = spawnSync('node', [REENCRYPT_SCRIPT], {
      // Port 1 refuses connections, so any connection attempt would fail the run.
      env: { ...process.env, DATABASE_URL: 'postgresql://postgres:postgres@127.0.0.1:1/x', ENCRYPTION_KEY: '', ENCRYPTION_KEY_PREVIOUS: KEY_A },
      encoding: 'utf-8',
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('nothing to encrypt');
  });

  // Plaintext values need the sweep even when no key is being rotated out.
  it.each([
    ['with ENCRYPTION_KEY_PREVIOUS', env],
    ['without ENCRYPTION_KEY_PREVIOUS', { ENCRYPTION_KEY: KEY_B, ENCRYPTION_KEY_PREVIOUS: '' }],
  ])('sweeps, and exits non-zero when the sweep fails, %s', (_, keys) => {
    const result = spawnSync('node', [REENCRYPT_SCRIPT], {
      env: { ...process.env, DATABASE_URL: 'postgresql://postgres:postgres@127.0.0.1:1/x', ...keys },
      encoding: 'utf-8',
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('reencrypt failed');
  });

  it('pairs a plaintext feed token with its hash, replacing a stale or missing one', async () => {
    const hash = (token: string) => createHash('sha256').update(token).digest('hex');
    await testPrisma.user.create({
      data: { id: 'stale', email: 's@example.com', googleId: 'g-s', calendarFeedToken: 'new-token', calendarFeedTokenHash: hash('replaced-token') },
    });
    await testPrisma.user.create({
      data: { id: 'missing', email: 'm@example.com', googleId: 'g-m', calendarFeedToken: 'first-token' },
    });

    await reencryptStoredValues(testPrisma, { qschema: 'public', env, log: quietLog });

    for (const [id, token] of [['stale', 'new-token'], ['missing', 'first-token']]) {
      const user = await testPrisma.user.findUniqueOrThrow({ where: { id } });
      expect(user.calendarFeedTokenHash).toBe(hash(token));
      expect(decryptUnderOnly(KEY_B, user.calendarFeedToken!)).toBe(token);
    }
  });

  it('is shipped in the image with its local imports', () => {
    const dockerfile = readFileSync(join(__dirname, '../../Dockerfile'), 'utf-8');
    const imports = [...readFileSync(REENCRYPT_SCRIPT, 'utf-8').matchAll(/from '\.\/([\w-]+\.mjs)'/g)].map((m) => m[1]);
    expect(imports).toEqual(['encryption-keyring.mjs', 'database-schema.mjs', 'transport-security.mjs']);
    for (const file of ['reencrypt.mjs', ...imports]) {
      expect(dockerfile).toContain(`COPY --from=builder /app/scripts/${file}`);
    }
    expect(dockerfile).toMatch(/node scripts\/migrate\.mjs && node scripts\/reencrypt\.mjs && exec node server\.js/);
  });
});
