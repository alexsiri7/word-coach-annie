import { spawnSync } from 'child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const SCRIPT = join(__dirname, '..', 'punland-validator.mjs');
const COPY = join(__dirname, '..', '..', 'src', 'lib', 'game', 'punland');

/** The check against Punland sources at `src`, a frontend/src folder, instead of GitHub. */
const check = (src: string) => spawnSync(process.execPath, [SCRIPT], { env: { ...process.env, PUNLAND_SRC: src }, encoding: 'utf8' });

describe('punland-validator.mjs', () => {
  it('passes when the copy is the sources byte for byte', () => {
    const result = check(COPY);
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  describe('with other sources', () => {
    let src: string;
    beforeEach(() => {
      src = mkdtempSync(join(tmpdir(), 'punland-src-'));
      mkdirSync(join(src, 'content'));
      mkdirSync(join(src, 'domain'));
      writeFileSync(join(src, 'content', 'manifest.ts'), "import type { ContentIssue } from './validate';\n");
      writeFileSync(join(src, 'domain', 'index.ts'), 'export const VERBS = [];\n');
    });
    afterEach(() => rmSync(src, { recursive: true, force: true }));

    it('fails when the validator imports a package, which would bring it into Annie', () => {
      writeFileSync(join(src, 'content', 'validate.ts'), "import { Vector3 } from 'three';\nimport { VERBS } from '../domain';\n");
      const result = check(src);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('content/validate.ts: imports "three", a package');
    });

    it('fails when the validator imports app code outside content/ and domain/', () => {
      writeFileSync(join(src, 'content', 'validate.ts'), "import { scene } from '../render/scene';\n");
      const result = check(src);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('outside content/ and domain/');
    });

    it('names each file that differs from the copy', () => {
      writeFileSync(join(src, 'content', 'validate.ts'), "import { VERBS } from '../domain';\n");
      const result = check(src);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('content/validate.ts: differs');
      expect(result.stderr).toContain('domain/geometry.ts: no longer in Punland');
      expect(result.stderr).toContain('npm run punland:sync');
    });
  });
});
