/**
 * Fail the production build when it did not emit a working service worker (#1735).
 *
 * @ducanh2912/next-pwa generates public/sw.js from a webpack plugin, so a build that
 * ran under Turbopack (Next 16's default) finishes cleanly with no worker at all.
 * Production shipped that way for months unnoticed. Runs as npm's postbuild, so the
 * Dockerfile, CI's e2e job and CI's Docker build all stop on a missing worker.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * The root-relative script paths sw.js loads through importScripts("…", …).
 *
 * @param {string} source - The contents of sw.js
 * @returns {string[]}
 */
export function importedScripts(source) {
  const calls = source.matchAll(/importScripts\(([^)]*)\)/g);
  return [...calls].flatMap(([, args]) => [...args.matchAll(/["'](\/[^"']+\.js)["']/g)].map(([, path]) => path));
}

/**
 * Report what is wrong with the service worker a production build left in public/.
 *
 * @param {string} publicDir - The app's public/ directory after `next build`
 * @returns {string[]} One message per problem; empty when the worker is complete
 */
export function serviceWorkerProblems(publicDir) {
  const swPath = join(publicDir, 'sw.js');
  if (!existsSync(swPath)) {
    return [
      'public/sw.js is missing: next-pwa only generates the service worker under webpack. ' +
        'Build with `next build --webpack` (npm run build), not Turbopack.',
    ];
  }

  const problems = [];
  // next.config.ts rewrites version.json at the start of every build, so an older sw.js
  // was left behind by an earlier build rather than produced by this one.
  const versionPath = join(publicDir, 'version.json');
  if (existsSync(versionPath) && statSync(swPath).mtimeMs < statSync(versionPath).mtimeMs) {
    problems.push('public/sw.js is older than public/version.json: it is a stale worker from an earlier build.');
  }

  const source = readFileSync(swPath, 'utf8');
  const imports = importedScripts(source);
  for (const path of imports) {
    if (!existsSync(join(publicDir, path))) problems.push(`public/sw.js imports ${path}, which is missing from public/.`);
  }
  if (!imports.some((path) => path.startsWith('/worker-'))) {
    problems.push('public/sw.js does not import the custom worker (src/worker, worker-*.js).');
  }
  if (!source.includes('"/offline"')) {
    problems.push('public/sw.js has no "/offline" document fallback.');
  }
  if (/cacheName:\s*"apis"/.test(source)) {
    problems.push('public/sw.js caches authenticated API responses (cacheName "apis"); MED-17 forbids it.');
  }
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const publicDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
  const problems = serviceWorkerProblems(publicDir);
  if (problems.length > 0) {
    for (const problem of problems) console.error(`check-service-worker: ${problem}`);
    process.exit(1);
  }
  console.log(`check-service-worker: public/sw.js OK (imports ${importedScripts(readFileSync(join(publicDir, 'sw.js'), 'utf8')).join(', ')})`);
}
