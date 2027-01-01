import { type ChildProcess, spawn, spawnSync } from 'child_process';
import { createHash } from 'crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { pathToFileURL } from 'url';

const SCRIPT = join(__dirname, '..', 'punland-validator.mjs');

const COMMIT = 'a'.repeat(40);

/** The fetch, into `out` (and `fixturesOut` when --with-fixtures is used), with the environment given. */
const fetchInto = (out: string, env: Record<string, string>, args: string[] = [], fixturesOut = `${out}-fixtures`) => {
  const base = { ...process.env, PUNLAND_OUT: out, PUNLAND_FIXTURES_OUT: fixturesOut };
  for (const name of [
    'PUNLAND_SRC',
    'PUNLAND_RAW_BASE',
    'PUNLAND_API_BASE',
    'PUNLAND_LOCK',
    'PUNLAND_PROMPT_OUT',
    'PUNLAND_PROMPT_PUBLIC_OUT',
    'PUNLAND_PYODIDE_DIR',
    'PUNLAND_PYODIDE_CDN',
    'PUNLAND_PROMPT_SCRIPTS_DIR',
    'CI',
    'GITHUB_TOKEN',
  ]) delete base[name];
  return spawnSync(process.execPath, [SCRIPT, ...args], { env: { ...base, ...env }, encoding: 'utf8' });
};

/**
 * The environment that makes fetch answer HTTP 503 until the script has waited `ms` in all, by a file
 * preloaded from `dir`. Until then waits are counted, not slept, so the real wait lengths are tested at once.
 */
function outageOf(ms: number, dir: string): Record<string, string> {
  const preload = join(dir, 'outage.mjs');
  writeFileSync(preload, `
    const { fetch, setTimeout } = globalThis;
    let waited = 0;
    globalThis.fetch = async (...args) => (waited < ${ms} ? new Response(null, { status: 503 }) : fetch(...args));
    globalThis.setTimeout = (run, wait, ...args) => {
      if (waited >= ${ms}) return setTimeout(run, wait, ...args);
      waited += wait;
      return setTimeout(run, 0, ...args);
    };
  `);
  return { NODE_OPTIONS: `--import=${pathToFileURL(preload)}` };
}

/**
 * A stand-in for GitHub in another process: raw files of `frontend` at COMMIT, and main naming COMMIT.
 * Resolves to its base URL.
 */
function fakeGitHub(frontend: string): Promise<{ base: string; server: ChildProcess }> {
  const code = `
    const http = require('http'), fs = require('fs'), path = require('path');
    const frontend = ${JSON.stringify(frontend)}, commit = ${JSON.stringify(COMMIT)};
    const raw = '/alexsiri7/punland/' + commit + '/frontend/';
    http.createServer((req, res) => {
      if (req.url === '/repos/alexsiri7/punland/commits/main') return res.end(commit);
      if (req.url.startsWith(raw)) {
        const file = path.join(frontend, req.url.slice(raw.length));
        if (fs.existsSync(file)) return res.end(fs.readFileSync(file));
      }
      res.statusCode = 404;
      res.end();
    }).listen(0, '127.0.0.1', function () { console.log(this.address().port); });
  `;
  const server = spawn(process.execPath, ['-e', code]);
  return new Promise((resolve) => {
    server.stdout!.once('data', (port) => resolve({ base: `http://127.0.0.1:${String(port).trim()}`, server }));
  });
}

describe('punland-validator.mjs', () => {
  let root: string;
  let src: string;
  let out: string;
  let fixturesOut: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'punland-'));
    src = join(root, 'src');
    out = join(root, 'out');
    fixturesOut = join(root, 'fixtures-out');
    mkdirSync(join(src, 'content'), { recursive: true });
    mkdirSync(join(src, 'domain'));
    mkdirSync(join(root, 'tests', 'unit', 'fixtures'), { recursive: true });
    writeFileSync(join(src, 'content', 'manifest.ts'), "import type { ContentIssue } from './validate';\n");
    writeFileSync(join(src, 'content', 'validate.ts'), "import { VERBS } from '../domain';\n");
    writeFileSync(join(src, 'domain', 'index.ts'), "export * from './verbs';\n");
    writeFileSync(join(src, 'domain', 'verbs.ts'), 'export const VERBS = [];\n');
    writeFileSync(join(src, 'domain', 'render.ts'), 'not imported\n');
    writeFileSync(join(root, 'tests', 'unit', 'fixtures', 'content.ts'), 'export const files = {};\n');
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('writes the entry points and every file they import, and nothing else (no test fixtures by default)', () => {
    const result = fetchInto(out, { PUNLAND_SRC: src }, [], fixturesOut);
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    for (const path of ['content/manifest.ts', 'content/validate.ts', 'domain/index.ts', 'domain/verbs.ts']) {
      expect(readFileSync(join(out, path), 'utf8')).toBe(readFileSync(join(src, path), 'utf8'));
    }
    expect(existsSync(join(out, 'domain', 'render.ts'))).toBe(false);
    expect(existsSync(join(out, 'fixtures'))).toBe(false);
    expect(existsSync(fixturesOut)).toBe(false);
  });

  it('succeeds without --with-fixtures even when Punland test fixtures are missing', () => {
    rmSync(join(root, 'tests', 'unit', 'fixtures', 'content.ts'));
    const result = fetchInto(out, { PUNLAND_SRC: src }, [], fixturesOut);
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(existsSync(join(out, 'content', 'validate.ts'))).toBe(true);
    expect(existsSync(fixturesOut)).toBe(false);
  });

  it('writes the test fixture to its own directory only when --with-fixtures is passed', () => {
    const result = fetchInto(out, { PUNLAND_SRC: src }, ['--with-fixtures'], fixturesOut);
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(readFileSync(join(fixturesOut, 'content.ts.raw'), 'utf8')).toBe('export const files = {};\n');
    expect(existsSync(join(out, 'fixtures'))).toBe(false);
  });

  it('fails with --with-fixtures when the fixture is missing and clears any stale fixture copy', () => {
    expect(fetchInto(out, { PUNLAND_SRC: src }, ['--with-fixtures'], fixturesOut).status).toBe(0);
    expect(existsSync(join(fixturesOut, 'content.ts.raw'))).toBe(true);

    rmSync(join(root, 'tests', 'unit', 'fixtures', 'content.ts'));
    const result = fetchInto(out, { PUNLAND_SRC: src }, ['--with-fixtures'], fixturesOut);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('frontend/tests/unit/fixtures/content.ts');
    expect(existsSync(join(fixturesOut, 'content.ts.raw'))).toBe(false);
  });

  it('removes files the validator no longer imports', () => {
    mkdirSync(join(out, 'domain'), { recursive: true });
    writeFileSync(join(out, 'domain', 'geometry.ts'), 'old\n');
    expect(fetchInto(out, { PUNLAND_SRC: src }, [], fixturesOut).status).toBe(0);
    expect(existsSync(join(out, 'domain', 'geometry.ts'))).toBe(false);
  });

  it('fails when the validator imports a package, which would bring it into Annie', () => {
    writeFileSync(join(src, 'content', 'validate.ts'), "import { Vector3 } from 'three';\nimport { VERBS } from '../domain';\n");
    const result = fetchInto(out, { PUNLAND_SRC: src }, [], fixturesOut);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('content/validate.ts: imports "three", a package');
    expect(existsSync(out)).toBe(false);
  });

  it('fails when the validator imports app code outside content/ and domain/', () => {
    writeFileSync(join(src, 'content', 'validate.ts'), "import { scene } from '../render/scene';\n");
    const result = fetchInto(out, { PUNLAND_SRC: src }, [], fixturesOut);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('outside content/ and domain/');
  });

  it('fails when the validator uses import.meta', () => {
    writeFileSync(join(src, 'content', 'validate.ts'), 'export const url = import.meta.url;\n');
    const result = fetchInto(out, { PUNLAND_SRC: src }, [], fixturesOut);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('uses import.meta');
  });

  describe('when GitHub cannot be reached', () => {
    // Nothing listens on port 9, so every request is refused at once.
    let OFFLINE: Record<string, string>;
    beforeEach(() => {
      const lock = join(src, '..', 'test.lock');
      writeFileSync(lock, JSON.stringify({ commit: COMMIT, sha256: '0'.repeat(64) }));
      OFFLINE = { PUNLAND_RAW_BASE: 'http://127.0.0.1:9', PUNLAND_LOCK: lock };
    });

    it('fails, naming the URL, when there is no copy yet', () => {
      const result = fetchInto(out, { ...OFFLINE, ...outageOf(Infinity, root) }, [], fixturesOut);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("can't fetch Punland's content validator from GitHub");
      expect(result.stderr).toContain(`http://127.0.0.1:9/alexsiri7/punland/${COMMIT}/frontend/src/content/validate.ts`);
    }, 20_000);

    // With the real waits: a developer offline must not wait the minute CI does.
    it('keeps an existing copy with a warning in local dev', () => {
      expect(fetchInto(out, { PUNLAND_SRC: src }, [], fixturesOut).status).toBe(0);
      const result = fetchInto(out, OFFLINE, [], fixturesOut);
      expect(result.status).toBe(0);
      expect(result.stderr).toContain('may not be the pinned Punland');
      expect(existsSync(join(out, 'content', 'validate.ts'))).toBe(true);
    }, 20_000);

    it('fails in CI even with an existing copy', () => {
      expect(fetchInto(out, { PUNLAND_SRC: src }, [], fixturesOut).status).toBe(0);
      const result = fetchInto(out, { ...OFFLINE, ...outageOf(Infinity, root), CI: 'true' }, [], fixturesOut);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("can't fetch Punland's content validator from GitHub");
    }, 20_000);
  });

  describe('at the pinned commit', () => {
    let github: { base: string; server: ChildProcess };
    let lock: string;
    let env: Record<string, string>;
    beforeEach(async () => {
      github = await fakeGitHub(root);
      lock = join(root, 'test.lock');
      env = { PUNLAND_RAW_BASE: github.base, PUNLAND_API_BASE: github.base, PUNLAND_LOCK: lock };
    });
    afterEach(() => github.server.kill());

    it('pins main with --bump (without touching fixtures), then fetches that commit and checks it against the lock', () => {
      rmSync(join(root, 'tests', 'unit', 'fixtures', 'content.ts'));
      const bumped = fetchInto(out, env, ['--bump'], fixturesOut);
      expect(bumped.stderr).toBe('');
      expect(bumped.status).toBe(0);
      const pinned = JSON.parse(readFileSync(lock, 'utf8'));
      expect(pinned.commit).toBe(COMMIT);
      expect(pinned.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(pinned.fixturesSha256).toBeUndefined();
      expect(existsSync(fixturesOut)).toBe(false);

      rmSync(out, { recursive: true });
      const fetched = fetchInto(out, { ...env, CI: 'true' }, [], fixturesOut);
      expect(fetched.stderr).toBe('');
      expect(fetched.status).toBe(0);
      expect(readFileSync(join(out, 'domain', 'verbs.ts'), 'utf8')).toBe('export const VERBS = [];\n');
      expect(existsSync(fixturesOut)).toBe(false);
    }, 20_000);

    it('fetches fixtures at the pinned commit with --with-fixtures even when the lock was created by --bump without fixturesSha256', () => {
      expect(fetchInto(out, env, ['--bump'], fixturesOut).status).toBe(0);
      expect(existsSync(fixturesOut)).toBe(false);

      const fetched = fetchInto(out, { ...env, CI: 'true' }, ['--with-fixtures'], fixturesOut);
      expect(fetched.stderr).toBe('');
      expect(fetched.status).toBe(0);
      expect(readFileSync(join(fixturesOut, 'content.ts.raw'), 'utf8')).toBe('export const files = {};\n');
    }, 20_000);

    it('pins and verifies fixtures separately with --bump --with-fixtures without changing the validator sha256', () => {
      expect(fetchInto(out, env, ['--bump'], fixturesOut).status).toBe(0);
      const validatorOnlySha = JSON.parse(readFileSync(lock, 'utf8')).sha256;

      const bumped = fetchInto(out, env, ['--bump', '--with-fixtures'], fixturesOut);
      expect(bumped.stderr).toBe('');
      expect(bumped.status).toBe(0);
      const pinned = JSON.parse(readFileSync(lock, 'utf8'));
      expect(pinned.sha256).toBe(validatorOnlySha);
      expect(pinned.fixturesSha256).toMatch(/^[0-9a-f]{64}$/);
      expect(pinned.fixturesSha256).not.toBe(pinned.sha256);

      // Cached copy matching both hashes needs no network.
      const cached = fetchInto(out, { ...env, PUNLAND_RAW_BASE: 'http://127.0.0.1:9', CI: 'true' }, ['--with-fixtures'], fixturesOut);
      expect(cached.status).toBe(0);
      expect(cached.stderr).toBe('');

      // Default fetch (without --with-fixtures) never requires or writes fixtures even if fixturesSha256 is in lock.
      rmSync(fixturesOut, { recursive: true });
      rmSync(join(root, 'tests', 'unit', 'fixtures', 'content.ts'));
      const buildFetch = fetchInto(out, { ...env, CI: 'true' }, [], fixturesOut);
      expect(buildFetch.status).toBe(0);
      expect(existsSync(fixturesOut)).toBe(false);
    }, 20_000);

    it('refuses fixtures that do not match fixturesSha256 and writes nothing', () => {
      expect(fetchInto(out, env, ['--bump', '--with-fixtures'], fixturesOut).status).toBe(0);
      rmSync(fixturesOut, { recursive: true });
      writeFileSync(join(root, 'tests', 'unit', 'fixtures', 'content.ts'), 'export const files = { tampered: true };\n');

      const result = fetchInto(out, { ...env, CI: 'true' }, ['--with-fixtures'], fixturesOut);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('fixtures do not match');
      expect(existsSync(fixturesOut)).toBe(false);
    }, 20_000);

    it('refuses files that do not match the lock and writes nothing', () => {
      expect(fetchInto(out, env, ['--bump'], fixturesOut).status).toBe(0);
      rmSync(out, { recursive: true });
      writeFileSync(join(src, 'domain', 'verbs.ts'), 'export const VERBS = ["changed"];\n');
      const result = fetchInto(out, { ...env, CI: 'true' }, [], fixturesOut);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('does not match');
      expect(existsSync(out)).toBe(false);
    }, 20_000);

    it('waits out 45 seconds of HTTP 503, then writes the verified files', () => {
      expect(fetchInto(out, env, ['--bump'], fixturesOut).status).toBe(0);
      rmSync(out, { recursive: true });
      const result = fetchInto(out, { ...env, ...outageOf(45_000, root), CI: 'true' }, [], fixturesOut);
      expect(result.status).toBe(0);
      expect(readFileSync(join(out, 'domain', 'verbs.ts'), 'utf8')).toBe('export const VERBS = [];\n');
    }, 20_000);

    it('keeps a copy that matches the lock without reaching GitHub', () => {
      expect(fetchInto(out, env, ['--bump'], fixturesOut).status).toBe(0);
      const result = fetchInto(out, { ...env, PUNLAND_RAW_BASE: 'http://127.0.0.1:9', CI: 'true' }, [], fixturesOut);
      expect(result.status).toBe(0);
      expect(result.stderr).toBe('');
    }, 20_000);

    it('replaces a copy that does not match the lock', () => {
      expect(fetchInto(out, env, ['--bump'], fixturesOut).status).toBe(0);
      writeFileSync(join(out, 'domain', 'verbs.ts'), 'tampered\n');
      expect(fetchInto(out, { ...env, CI: 'true' }, [], fixturesOut).status).toBe(0);
      expect(readFileSync(join(out, 'domain', 'verbs.ts'), 'utf8')).toBe('export const VERBS = [];\n');
    }, 20_000);

    it('fails without a lock', () => {
      const result = fetchInto(out, { ...env, PUNLAND_LOCK: join(src, '..', 'missing.lock') }, [], fixturesOut);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('punland:bump');
    });
  });

  describe('--with-prompt', () => {
    const PY_MODULES = ['config', 'limits', 'facts', 'eligibility', 'characters', 'model', 'conversation', 'bundles', 'annie'];
    const WHEEL_NAME = 'pydantic-1.0.0-py3-none-any.whl';
    const WHEEL_BYTES = Buffer.from('fake-wheel-bytes');
    const WHEEL_SHA = createHash('sha256').update(WHEEL_BYTES).digest('hex');

    let repoRoot: string;
    let promptOut: string;
    let promptPublicOut: string;
    let pyodideDir: string;
    let lockPath: string;
    let server: ChildProcess;
    let baseUrl: string;
    let promptEnv: Record<string, string>;

    beforeEach(async () => {
      repoRoot = mkdtempSync(join(tmpdir(), 'punland-prompt-repo-'));
      promptOut = join(repoRoot, 'prompt-out');
      promptPublicOut = join(repoRoot, 'prompt-public-out');
      pyodideDir = join(repoRoot, 'pyodide');
      lockPath = join(repoRoot, 'test.lock');

      const feSrc = join(repoRoot, 'frontend', 'src');
      const beSrc = join(repoRoot, 'backend', 'src', 'punland_api');
      mkdirSync(join(feSrc, 'content'), { recursive: true });
      mkdirSync(join(feSrc, 'domain'), { recursive: true });
      mkdirSync(join(feSrc, 'rules'), { recursive: true });
      mkdirSync(beSrc, { recursive: true });
      mkdirSync(pyodideDir, { recursive: true });

      writeFileSync(join(feSrc, 'content', 'manifest.ts'), "import type { ContentIssue } from './validate';\n");
      writeFileSync(join(feSrc, 'content', 'validate.ts'), "import { VERBS } from '../domain';\n");
      writeFileSync(join(feSrc, 'domain', 'index.ts'), "export * from './verbs';\n");
      writeFileSync(join(feSrc, 'domain', 'verbs.ts'), 'export const VERBS = [];\n');
      writeFileSync(join(feSrc, 'domain', 'prompt.ts'), "import { VERBS } from './verbs';\nexport const plan = () => VERBS;\n");
      writeFileSync(join(feSrc, 'domain', 'save.ts'), 'export const isSaveGame = () => false;\n');
      writeFileSync(join(feSrc, 'rules', 'index.ts'), "export * from './meeting';\n");
      writeFileSync(join(feSrc, 'rules', 'meeting.ts'), "import { VERBS } from '../domain';\nexport const meeting = () => VERBS;\n");
      for (const mod of PY_MODULES) {
        writeFileSync(join(beSrc, `${mod}.py`), `# ${mod}\n`);
      }

      writeFileSync(join(pyodideDir, 'package.json'), JSON.stringify({ version: '314.0.8' }));
      writeFileSync(
        join(pyodideDir, 'pyodide-lock.json'),
        JSON.stringify({
          packages: {
            pydantic: { file_name: WHEEL_NAME, sha256: WHEEL_SHA, depends: [] },
          },
        }),
      );
      for (const asset of ['pyodide.mjs', 'pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip']) {
        writeFileSync(join(pyodideDir, asset), asset);
      }

      const serverCode = `
        const http = require('http'), fs = require('fs'), path = require('path');
        const repoRoot = ${JSON.stringify(repoRoot)}, commit = ${JSON.stringify(COMMIT)};
        const wheelName = ${JSON.stringify(WHEEL_NAME)}, wheelBytes = Buffer.from(${JSON.stringify(WHEEL_BYTES.toString('base64'))}, 'base64');
        const raw = '/alexsiri7/punland/' + commit + '/';
        http.createServer((req, res) => {
          if (req.url === '/repos/alexsiri7/punland/commits/main') return res.end(commit);
          if (req.url === '/v314.0.8/full/' + wheelName) return res.end(wheelBytes);
          if (req.url.startsWith(raw)) {
            const file = path.join(repoRoot, req.url.slice(raw.length));
            if (fs.existsSync(file)) return res.end(fs.readFileSync(file));
          }
          res.statusCode = 404;
          res.end();
        }).listen(0, '127.0.0.1', function () { console.log(this.address().port); });
      `;
      server = spawn(process.execPath, ['-e', serverCode]);
      baseUrl = await new Promise((resolve) => {
        server.stdout!.once('data', (port) => resolve(`http://127.0.0.1:${String(port).trim()}`));
      });
      promptEnv = {
        PUNLAND_RAW_BASE: baseUrl,
        PUNLAND_API_BASE: baseUrl,
        PUNLAND_LOCK: lockPath,
        PUNLAND_PROMPT_OUT: promptOut,
        PUNLAND_PROMPT_PUBLIC_OUT: promptPublicOut,
        PUNLAND_PYODIDE_DIR: pyodideDir,
        PUNLAND_PYODIDE_CDN: baseUrl,
      };
    });

    afterEach(() => {
      server.kill();
      rmSync(repoRoot, { recursive: true, force: true });
    });

    it('writes the prompt TS closure, Python bundle, Pyodide assets, and wheel with --with-prompt, while plain fetch is unchanged', () => {
      const plainBump = fetchInto(out, promptEnv, ['--bump'], fixturesOut);
      expect(plainBump.status).toBe(0);
      expect(JSON.parse(readFileSync(lockPath, 'utf8')).promptSha256).toBeUndefined();
      expect(existsSync(promptOut)).toBe(false);
      expect(existsSync(promptPublicOut)).toBe(false);

      // Plain fetch ignores prompt and succeeds without promptSha256.
      rmSync(out, { recursive: true });
      expect(fetchInto(out, { ...promptEnv, CI: 'true' }, [], fixturesOut).status).toBe(0);
      expect(existsSync(promptOut)).toBe(false);

      // --bump --with-prompt pins promptSha256 without changing validator sha256.
      const validatorSha = JSON.parse(readFileSync(lockPath, 'utf8')).sha256;
      const bumped = fetchInto(out, promptEnv, ['--bump', '--with-prompt'], fixturesOut);
      expect(bumped.stderr).toBe('');
      expect(bumped.status).toBe(0);
      const pinned = JSON.parse(readFileSync(lockPath, 'utf8'));
      expect(pinned.sha256).toBe(validatorSha);
      expect(pinned.promptSha256).toMatch(/^[0-9a-f]{64}$/);

      // Fresh CI fetch with --with-prompt writes all expected outputs.
      rmSync(promptOut, { recursive: true });
      rmSync(promptPublicOut, { recursive: true });
      const fetched = fetchInto(out, { ...promptEnv, CI: 'true' }, ['--with-prompt'], fixturesOut);
      expect(fetched.stderr).toBe('');
      expect(fetched.status).toBe(0);
      expect(readFileSync(join(promptOut, 'rules', 'meeting.ts'), 'utf8')).toContain('meeting');
      const backend = JSON.parse(readFileSync(join(promptPublicOut, 'backend.json'), 'utf8'));
      expect(Object.keys(backend)).toHaveLength(PY_MODULES.length);
      expect(readFileSync(join(promptPublicOut, WHEEL_NAME))).toEqual(WHEEL_BYTES);
      expect(existsSync(join(promptPublicOut, 'worker.mjs'))).toBe(true);
    }, 20_000);

    it('fails when --with-prompt is passed with no promptSha256 and names punland:bump', () => {
      expect(fetchInto(out, promptEnv, ['--bump'], fixturesOut).status).toBe(0);
      const result = fetchInto(out, { ...promptEnv, CI: 'true' }, ['--with-prompt'], fixturesOut);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('punland:bump');
      expect(existsSync(promptOut)).toBe(false);
    }, 20_000);

    it('refuses prompt files that do not match promptSha256 and writes nothing', () => {
      expect(fetchInto(out, promptEnv, ['--bump', '--with-prompt'], fixturesOut).status).toBe(0);
      rmSync(promptOut, { recursive: true });
      rmSync(promptPublicOut, { recursive: true });
      writeFileSync(join(repoRoot, 'backend', 'src', 'punland_api', 'conversation.py'), '# tampered\n');

      const result = fetchInto(out, { ...promptEnv, CI: 'true' }, ['--with-prompt'], fixturesOut);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('prompt preview files do not match');
      expect(existsSync(promptOut)).toBe(false);
      expect(existsSync(promptPublicOut)).toBe(false);
    }, 20_000);

    it('refuses a Pyodide wheel whose sha256 does not match pyodide-lock.json and writes no public files', () => {
      expect(fetchInto(out, promptEnv, ['--bump', '--with-prompt'], fixturesOut).status).toBe(0);
      rmSync(promptOut, { recursive: true });
      rmSync(promptPublicOut, { recursive: true });
      writeFileSync(
        join(pyodideDir, 'pyodide-lock.json'),
        JSON.stringify({
          packages: {
            pydantic: { file_name: WHEEL_NAME, sha256: 'f'.repeat(64), depends: [] },
          },
        }),
      );

      const result = fetchInto(out, { ...promptEnv, CI: 'true' }, ['--with-prompt'], fixturesOut);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('sha256');
      expect(result.stderr).toContain('No public files were written.');
      expect(existsSync(promptPublicOut)).toBe(false);
      expect(existsSync(join(promptPublicOut, WHEEL_NAME))).toBe(false);
    }, 20_000);
  });
});
