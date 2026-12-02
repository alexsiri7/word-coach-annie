import { spawnSync } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const SCRIPT = join(__dirname, '..', 'punland-validator.mjs');

/** The fetch, into `out`, with the environment given (PUNLAND_SRC, PUNLAND_RAW_BASE, CI). */
const fetchInto = (out: string, env: Record<string, string>) => {
  const base = { ...process.env, PUNLAND_OUT: out };
  delete base.PUNLAND_SRC;
  delete base.PUNLAND_RAW_BASE;
  delete base.CI;
  return spawnSync(process.execPath, [SCRIPT], { env: { ...base, ...env }, encoding: 'utf8' });
};

describe('punland-validator.mjs', () => {
  let src: string;
  let out: string;
  beforeEach(() => {
    const root = mkdtempSync(join(tmpdir(), 'punland-'));
    src = join(root, 'src');
    out = join(root, 'out');
    mkdirSync(join(src, 'content'), { recursive: true });
    mkdirSync(join(src, 'domain'));
    writeFileSync(join(src, 'content', 'manifest.ts'), "import type { ContentIssue } from './validate';\n");
    writeFileSync(join(src, 'content', 'validate.ts'), "import { VERBS } from '../domain';\n");
    writeFileSync(join(src, 'domain', 'index.ts'), "export * from './verbs';\n");
    writeFileSync(join(src, 'domain', 'verbs.ts'), 'export const VERBS = [];\n');
    writeFileSync(join(src, 'domain', 'render.ts'), 'not imported\n');
  });
  afterEach(() => rmSync(join(src, '..'), { recursive: true, force: true }));

  it('writes the entry points and every file they import, and nothing else', () => {
    const result = fetchInto(out, { PUNLAND_SRC: src });
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    for (const path of ['content/manifest.ts', 'content/validate.ts', 'domain/index.ts', 'domain/verbs.ts']) {
      expect(readFileSync(join(out, path), 'utf8')).toBe(readFileSync(join(src, path), 'utf8'));
    }
    expect(existsSync(join(out, 'domain', 'render.ts'))).toBe(false);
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
    const OFFLINE = { PUNLAND_RAW_BASE: 'http://127.0.0.1:9' };

    it('fails, naming the URL, when there is no copy yet', () => {
      const result = fetchInto(out, OFFLINE);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("can't fetch Punland's content validator from GitHub");
      expect(result.stderr).toContain('http://127.0.0.1:9/alexsiri7/punland/main/frontend/src/content/validate.ts');
    }, 20_000);

    it('keeps an existing copy with a warning in local dev', () => {
      expect(fetchInto(out, { PUNLAND_SRC: src }).status).toBe(0);
      const result = fetchInto(out, OFFLINE);
      expect(result.status).toBe(0);
      expect(result.stderr).toContain('may be older than Punland main');
      expect(existsSync(join(out, 'content', 'validate.ts'))).toBe(true);
    }, 20_000);

    it('fails in CI even with an existing copy', () => {
      expect(fetchInto(out, { PUNLAND_SRC: src }).status).toBe(0);
      const result = fetchInto(out, { ...OFFLINE, CI: 'true' });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("can't fetch Punland's content validator from GitHub");
    }, 20_000);
  });
});
