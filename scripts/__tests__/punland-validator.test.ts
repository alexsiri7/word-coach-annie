import { type ChildProcess, spawn, spawnSync } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const SCRIPT = join(__dirname, '..', 'punland-validator.mjs');

const COMMIT = 'a'.repeat(40);

/** The fetch, into `out`, with the environment given (PUNLAND_SRC, PUNLAND_RAW_BASE, CI, ...). */
const fetchInto = (out: string, env: Record<string, string>, args: string[] = []) => {
  const base = { ...process.env, PUNLAND_OUT: out };
  for (const name of ['PUNLAND_SRC', 'PUNLAND_RAW_BASE', 'PUNLAND_API_BASE', 'PUNLAND_LOCK', 'CI', 'GITHUB_TOKEN']) delete base[name];
  return spawnSync(process.execPath, [SCRIPT, ...args], { env: { ...base, ...env }, encoding: 'utf8' });
};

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
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'punland-'));
    src = join(root, 'src');
    out = join(root, 'out');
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

  it('writes the entry points, every file they import, and the pinned fixture, and nothing else', () => {
    const result = fetchInto(out, { PUNLAND_SRC: src });
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    for (const path of ['content/manifest.ts', 'content/validate.ts', 'domain/index.ts', 'domain/verbs.ts']) {
      expect(readFileSync(join(out, path), 'utf8')).toBe(readFileSync(join(src, path), 'utf8'));
    }
    expect(readFileSync(join(out, 'fixtures', 'content.ts.raw'), 'utf8')).toBe('export const files = {};\n');
    expect(existsSync(join(out, 'domain', 'render.ts'))).toBe(false);
  });

  it('fails when the pinned fixture is missing', () => {
    rmSync(join(root, 'tests', 'unit', 'fixtures', 'content.ts'));
    const result = fetchInto(out, { PUNLAND_SRC: src });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('frontend/tests/unit/fixtures/content.ts');
    expect(existsSync(out)).toBe(false);
  });

  it('removes files the validator no longer imports', () => {
    mkdirSync(join(out, 'domain'), { recursive: true });
    writeFileSync(join(out, 'domain', 'geometry.ts'), 'old\n');
    expect(fetchInto(out, { PUNLAND_SRC: src }).status).toBe(0);
    expect(existsSync(join(out, 'domain', 'geometry.ts'))).toBe(false);
  });

  it('fails when the validator imports a package, which would bring it into Annie', () => {
    writeFileSync(join(src, 'content', 'validate.ts'), "import { Vector3 } from 'three';\nimport { VERBS } from '../domain';\n");
    const result = fetchInto(out, { PUNLAND_SRC: src });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('content/validate.ts: imports "three", a package');
    expect(existsSync(out)).toBe(false);
  });

  it('fails when the validator imports app code outside content/ and domain/', () => {
    writeFileSync(join(src, 'content', 'validate.ts'), "import { scene } from '../render/scene';\n");
    const result = fetchInto(out, { PUNLAND_SRC: src });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('outside content/ and domain/');
  });

  it('fails when the validator uses import.meta', () => {
    writeFileSync(join(src, 'content', 'validate.ts'), 'export const url = import.meta.url;\n');
    const result = fetchInto(out, { PUNLAND_SRC: src });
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
      const result = fetchInto(out, OFFLINE);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("can't fetch Punland's content validator from GitHub");
      expect(result.stderr).toContain(`http://127.0.0.1:9/alexsiri7/punland/${COMMIT}/frontend/src/content/validate.ts`);
    }, 20_000);

    it('keeps an existing copy with a warning in local dev', () => {
      expect(fetchInto(out, { PUNLAND_SRC: src }).status).toBe(0);
      const result = fetchInto(out, OFFLINE);
      expect(result.status).toBe(0);
      expect(result.stderr).toContain('may not be the pinned Punland');
      expect(existsSync(join(out, 'content', 'validate.ts'))).toBe(true);
    }, 20_000);

    it('fails in CI even with an existing copy', () => {
      expect(fetchInto(out, { PUNLAND_SRC: src }).status).toBe(0);
      const result = fetchInto(out, { ...OFFLINE, CI: 'true' });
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

    it('pins main with --bump, then fetches that commit and checks it against the lock', () => {
      const bumped = fetchInto(out, env, ['--bump']);
      expect(bumped.stderr).toBe('');
      expect(bumped.status).toBe(0);
      const pinned = JSON.parse(readFileSync(lock, 'utf8'));
      expect(pinned.commit).toBe(COMMIT);
      expect(pinned.sha256).toMatch(/^[0-9a-f]{64}$/);

      rmSync(out, { recursive: true });
      const fetched = fetchInto(out, { ...env, CI: 'true' });
      expect(fetched.stderr).toBe('');
      expect(fetched.status).toBe(0);
      expect(readFileSync(join(out, 'domain', 'verbs.ts'), 'utf8')).toBe('export const VERBS = [];\n');
    }, 20_000);

    it('refuses files that do not match the lock and writes nothing', () => {
      expect(fetchInto(out, env, ['--bump']).status).toBe(0);
      rmSync(out, { recursive: true });
      writeFileSync(join(src, 'domain', 'verbs.ts'), 'export const VERBS = ["changed"];\n');
      const result = fetchInto(out, { ...env, CI: 'true' });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('does not match');
      expect(existsSync(out)).toBe(false);
    }, 20_000);

    it('keeps a copy that matches the lock without reaching GitHub', () => {
      expect(fetchInto(out, env, ['--bump']).status).toBe(0);
      const result = fetchInto(out, { ...env, PUNLAND_RAW_BASE: 'http://127.0.0.1:9', CI: 'true' });
      expect(result.status).toBe(0);
      expect(result.stderr).toBe('');
    }, 20_000);

    it('replaces a copy that does not match the lock', () => {
      expect(fetchInto(out, env, ['--bump']).status).toBe(0);
      writeFileSync(join(out, 'domain', 'verbs.ts'), 'tampered\n');
      expect(fetchInto(out, { ...env, CI: 'true' }).status).toBe(0);
      expect(readFileSync(join(out, 'domain', 'verbs.ts'), 'utf8')).toBe('export const VERBS = [];\n');
    }, 20_000);

    it('fails without a lock', () => {
      const result = fetchInto(out, { ...env, PUNLAND_LOCK: join(src, '..', 'missing.lock') });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('punland:bump');
    });
  });
});
