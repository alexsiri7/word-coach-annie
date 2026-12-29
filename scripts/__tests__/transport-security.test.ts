import { X509Certificate } from 'crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import os from 'os';
import { join } from 'path';
import { createRequire } from 'module';
import { databaseConnectionString, transportSecurityProblems } from '../transport-security.mjs';

// The parser pg itself applies to DATABASE_URL, resolved from pg's own location.
const requireFromPg = createRequire(createRequire(import.meta.url).resolve('pg'));
const parsePgUrl: (url: string) => {
  ssl?: { ca?: string; rejectUnauthorized?: boolean; checkServerIdentity?: unknown };
  password?: string;
} = requireFromPg('pg-connection-string').parse;

const DB = 'postgresql://postgres.ref:s3%23cret@aws-0-eu.pooler.supabase.com:6543/postgres';
const SUPABASE_CA = 'certs/supabase-prod-ca-2021.crt';
const VERIFYING_DB = `${DB}?sslmode=verify-full&sslrootcert=${SUPABASE_CA}`;
const EXPECTED_CA = readFileSync(SUPABASE_CA, 'utf8');

describe('transportSecurityProblems()', () => {
  it.each([
    ['nothing set', {}],
    ['the documented verify-full URL', { DATABASE_URL: VERIFYING_DB }],
    ['libpq-compatible require', { DATABASE_URL: `${DB}?sslmode=require&uselibpqcompat=true` }],
    ['verify-full after another param', { DATABASE_URL: `${DB}?uselibpqcompat=true&sslmode=verify-full` }],
    ['a rediss:// Redis URL', { REDIS_URL: 'rediss://u:p@h:6380' }],
    ['an empty Redis URL', { REDIS_URL: '' }],
  ])('accepts %s', (_, env) => {
    expect(transportSecurityProblems(env)).toEqual([]);
  });

  it.each([
    VERIFYING_DB,
    `${DB}?sslmode=require&uselibpqcompat=true`,
    `${DB}?uselibpqcompat=true&sslmode=verify-full`,
    `${DB}?sslmode=verify-ca&uselibpqcompat=true`,
    `${DB}?sslmode=no-verify`,
    `${DB}?sslmode=NO-VERIFY`,
    `${DB}?sslmode=no-verify#x`,
    `${DB}?sslmode=disable&sslmode=require`,
  ])('only accepts database URLs pg connects to over TLS and verifies in production: %s', (url) => {
    expect(transportSecurityProblems({ DATABASE_URL: url })).toEqual([]);
    const upgraded = databaseConnectionString({ NODE_ENV: 'production', DATABASE_URL: url });
    expect(upgraded).toBeDefined();
    const parsed = parsePgUrl(upgraded!);
    expect(parsed.ssl).toBeTruthy();
    expect(parsed.ssl?.rejectUnauthorized).not.toBe(false);
    expect(parsed.ssl?.checkServerIdentity).toBeUndefined();
    expect(parsed.ssl?.ca).toBe(EXPECTED_CA);
  });

  it.each([
    ['a database URL with no query string', { DATABASE_URL: DB }],
    ['sslmode=disable', { DATABASE_URL: `${DB}?sslmode=disable` }],
    ['sslmode=prefer, which can fall back to plaintext', { DATABASE_URL: `${DB}?sslmode=prefer` }],
    ['a repeated sslmode whose last value is disable', { DATABASE_URL: `${DB}?sslmode=require&sslmode=disable` }],
    ['an sslmode=require hidden in the fragment', { DATABASE_URL: `${DB}?sslmode=disable#&sslmode=require` }],
    ['a redis:// Redis URL', { REDIS_URL: 'redis://localhost:6379' }],
    ['a whitespace-only Redis URL, which the rate limiter treats as set', { REDIS_URL: ' ' }],
  ])('rejects %s', (_, env) => {
    expect(transportSecurityProblems(env)).toHaveLength(1);
  });

  it('reports both URLs when both are plaintext', () => {
    expect(
      transportSecurityProblems({ DATABASE_URL: DB, REDIS_URL: 'redis://localhost:6379' }),
    ).toHaveLength(2);
  });

  it('never echoes the password', () => {
    const problems = transportSecurityProblems({
      DATABASE_URL: `${DB}?sslmode=disable`,
      REDIS_URL: 'redis://u:s3%23cret@h:6379',
    });
    expect(problems).toHaveLength(2);
    for (const problem of problems) expect(problem).not.toContain('s3%23cret');
  });
});

describe('databaseConnectionString()', () => {
  it('keeps an explicit sslrootcert', () => {
    const tmpDir = mkdtempSync(join(os.tmpdir(), 'transport-ca-'));
    const customCaPath = join(tmpDir, 'custom-ca.pem');
    writeFileSync(customCaPath, 'custom-ca-contents');
    try {
      const upgraded = databaseConnectionString({
        NODE_ENV: 'production',
        DATABASE_URL: `${DB}?sslmode=require&sslrootcert=${customCaPath}`,
      })!;
      expect(upgraded).not.toContain(SUPABASE_CA);
      const parsed = parsePgUrl(upgraded);
      expect(parsed.ssl?.ca).toBe('custom-ca-contents');
      expect(parsed.ssl?.rejectUnauthorized).not.toBe(false);
      expect(parsed.ssl?.checkServerIdentity).toBeUndefined();
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('does not attach the Supabase CA to a non-Supabase host', () => {
    const upgraded = databaseConnectionString({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://u:p@db.example.com:5432/postgres?sslmode=no-verify',
    })!;
    expect(upgraded).not.toContain(SUPABASE_CA);
    const parsed = parsePgUrl(upgraded);
    expect(parsed.ssl?.ca).toBeUndefined();
    expect(parsed.ssl?.rejectUnauthorized).not.toBe(false);
    expect(parsed.ssl?.checkServerIdentity).toBeUndefined();
  });

  it('resolves the host from a host query parameter before checking for Supabase', () => {
    const withSupabaseQueryHost = databaseConnectionString({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://u:p@/postgres?host=db.ref.supabase.co&sslmode=require',
    })!;
    expect(parsePgUrl(withSupabaseQueryHost).ssl?.ca).toBe(EXPECTED_CA);

    const withLocalQueryHost = databaseConnectionString({
      NODE_ENV: 'production',
      DATABASE_URL: `${DB}?sslmode=require&host=localhost`,
    })!;
    expect(parsePgUrl(withLocalQueryHost).ssl?.ca).toBeUndefined();
  });

  it('preserves an encoded password', () => {
    const upgraded = databaseConnectionString({
      NODE_ENV: 'production',
      DATABASE_URL: `${DB}?sslmode=require&uselibpqcompat=true`,
    })!;
    expect(parsePgUrl(upgraded).password).toBe('s3#cret');
  });

  it.each([
    ['development', { NODE_ENV: 'development', DATABASE_URL: `${DB}?sslmode=no-verify` }],
    ['test', { NODE_ENV: 'test', DATABASE_URL: `${DB}?sslmode=no-verify` }],
    ['unset NODE_ENV', { DATABASE_URL: `${DB}?sslmode=no-verify` }],
    ['production without sslmode', { NODE_ENV: 'production', DATABASE_URL: 'postgresql://u:p@localhost:5432/db' }],
    ['production with sslmode=disable', { NODE_ENV: 'production', DATABASE_URL: `${DB}?sslmode=disable` }],
  ])('leaves DATABASE_URL unchanged in %s', (_, env) => {
    expect(databaseConnectionString(env)).toBe(env.DATABASE_URL);
  });

  it('returns undefined when DATABASE_URL is unset', () => {
    expect(databaseConnectionString({ NODE_ENV: 'production' })).toBeUndefined();
  });
});

describe('the Supabase root CA in certs/', () => {
  it('is the root Supabase publishes and its pooler chains to', () => {
    const cert = new X509Certificate(readFileSync(SUPABASE_CA));
    expect(cert.fingerprint256).toBe(
      '80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA',
    );
  });

  it('ships in the Docker image', () => {
    expect(readFileSync('Dockerfile', 'utf8')).toContain('COPY --from=builder /app/certs ./certs');
  });
});
