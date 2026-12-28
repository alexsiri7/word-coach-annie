const DB_TLS_MODES = new Set(['require', 'verify-ca', 'verify-full', 'no-verify']);
const SUPABASE_CA = 'certs/supabase-prod-ca-2021.crt';

function parseDatabaseQuery(url) {
  // Read query params the way pg does: the fragment is not part of the query,
  // and a repeated parameter takes its last value.
  const [beforeFragment] = url.split('#');
  const queryStart = beforeFragment.indexOf('?');
  const query = queryStart === -1 ? '' : beforeFragment.slice(queryStart + 1);
  return { beforeFragment, params: new URLSearchParams(query) };
}

/**
 * Return the DATABASE_URL to connect with.
 *
 * In production, any URL with an accepted sslmode is upgraded to
 * `uselibpqcompat=false&sslmode=verify-full` so pg always verifies the server's
 * certificate chain and hostname, regardless of whether the URL names
 * `no-verify`, `require`, `verify-ca`, or `uselibpqcompat=true`. When targeting
 * a Supabase host without an explicit `sslrootcert`, the shipped Supabase root
 * CA in `certs/` is also appended.
 *
 * @param {Record<string, string | undefined>} env - Usually process.env
 * @returns {string | undefined}
 */
export function databaseConnectionString(env) {
  const url = env.DATABASE_URL;
  if (!url || env.NODE_ENV !== 'production') return url;
  const { beforeFragment, params } = parseDatabaseQuery(url);
  const last = (name) => params.getAll(name).at(-1);
  if (!DB_TLS_MODES.has(last('sslmode')?.toLowerCase())) return url;
  let upgraded = `${beforeFragment}&uselibpqcompat=false&sslmode=verify-full`;
  const host = last('host') || URL.parse(beforeFragment)?.hostname || '';
  if (!last('sslrootcert') && /\.supabase\.(com|co)$/i.test(host)) {
    upgraded += `&sslrootcert=${SUPABASE_CA}`;
  }
  return upgraded;
}

/**
 * Report the production database and Redis URLs that would carry traffic
 * unencrypted (#1251).
 *
 * DATABASE_URL must name an encrypting sslmode; in production,
 * `databaseConnectionString` ensures every accepted mode connects with
 * `sslmode=verify-full` (and Supabase's root CA shipped in `certs/` when no
 * `sslrootcert` is given, #1585, #2125). REDIS_URL, when set, must use the
 * `rediss://` scheme.
 *
 * Messages name only the offending sslmode or scheme, never the URL, which
 * carries the password.
 *
 * @param {Record<string, string | undefined>} env - Usually process.env
 * @returns {string[]} One message per problem; empty when both are acceptable
 */
export function transportSecurityProblems(env) {
  const problems = [];

  if (env.DATABASE_URL) {
    const { params } = parseDatabaseQuery(env.DATABASE_URL);
    const sslmode = params.getAll('sslmode').at(-1)?.toLowerCase();
    if (!DB_TLS_MODES.has(sslmode)) {
      const found = sslmode === undefined ? 'has no sslmode' : `has sslmode=${sslmode}`;
      problems.push(
        `DATABASE_URL ${found}; production requires TLS. ` +
          `Append sslmode=verify-full&sslrootcert=${SUPABASE_CA} (Supabase) — see .env.example.`,
      );
    }
  }

  // "Set" means what src/lib/rate-limit.ts means by it: any non-empty value.
  const redisUrl = env.REDIS_URL;
  if (redisUrl && !/^rediss:\/\//i.test(redisUrl)) {
    const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(redisUrl)?.[1];
    const found = scheme === undefined ? 'has no scheme' : `uses ${scheme}://`;
    problems.push(
      `REDIS_URL ${found}; production requires rediss:// (TLS). ` +
        'Use a rediss:// URL, or unset REDIS_URL to use the in-memory rate limiter.',
    );
  }

  return problems;
}
