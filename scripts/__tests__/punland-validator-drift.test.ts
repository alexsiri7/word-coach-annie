import { spawn, spawnSync } from 'child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import http from 'http';
import { tmpdir } from 'os';
import { join } from 'path';
import { parse as parseYaml } from 'yaml';
import type { DriftReport } from '../punland-validator-drift';

const SCRIPT = join(__dirname, '..', 'punland-validator-drift.ts');
const TSX_BIN = join(__dirname, '..', '..', 'node_modules', '.bin', 'tsx');
const WORKFLOWS_DIR = join(__dirname, '..', '..', '.github', 'workflows');
const canSkipSandbox = !process.env.CI && spawnSync('docker', ['info']).status !== 0;
const MAIN_COMMIT = 'b'.repeat(40);
const PINNED_COMMIT = 'a'.repeat(40);

interface RunResult {
  status: number | null;
  stdout: string;
  stderr: string;
  report: DriftReport | null;
}

function runDrift(env: Record<string, string>, reportPath: string): Promise<RunResult> {
  const base: Record<string, string | undefined> = { ...process.env };
  for (const name of [
    'ANNIE_URL',
    'ANNIE_EXPORT_TOKEN',
    'ANNIE_GAME_PROJECT_ID',
    'PUNLAND_REF',
    'PUNLAND_SRC',
    'PUNLAND_RAW_BASE',
    'PUNLAND_API_BASE',
    'PUNLAND_LOCK',
    'DRIFT_REPORT_PATH',
    'GITHUB_TOKEN',
    'DRIFT_UNSANDBOXED',
  ]) {
    delete base[name];
  }
  return new Promise((resolve, reject) => {
    const child = spawn(TSX_BIN, [SCRIPT, '--json-out', reportPath], {
      env: { ...base, DRIFT_RETRY_MS: '10', DRIFT_UNSANDBOXED: '1', ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('error', reject);
    child.on('close', (status) => {
      const report = existsSync(reportPath) ? (JSON.parse(readFileSync(reportPath, 'utf8')) as DriftReport) : null;
      resolve({ status, stdout, stderr, report });
    });
  });
}

function startServer(handler: http.RequestListener): Promise<{ base: string; close: () => Promise<void> }> {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('expected TCP port');
      resolve({
        base: `http://127.0.0.1:${address.port}`,
        close: () => new Promise<void>((done) => server.close(() => done())),
      });
    });
  });
}

describe('punland-validator-drift.ts', () => {
  let root: string;
  let punlandSrc: string;
  let lockPath: string;
  let reportPath: string;
  let github: { base: string; close: () => Promise<void> };
  let annie: { base: string; close: () => Promise<void> };
  let exportHandler: (req: http.IncomingMessage, res: http.ServerResponse) => void;
  let lastAuthHeader: string | undefined;
  let lastPath: string | undefined;

  const validBundle = {
    files: [
      { path: 'manifest.json', content: JSON.stringify({ game: 'demo', schemaVersion: '1.42' }) },
      { path: 'content/worlds.json', content: JSON.stringify({ worlds: [{ id: 'w1' }] }) },
    ],
    warnings: [],
  };

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'punland-drift-test-'));
    punlandSrc = join(root, 'punland-src');
    lockPath = join(root, 'pinned.lock');
    reportPath = join(root, 'report.json');
    lastAuthHeader = undefined;
    lastPath = undefined;

    mkdirSync(join(punlandSrc, 'content'), { recursive: true });
    mkdirSync(join(punlandSrc, 'domain'), { recursive: true });
    writeFileSync(
      join(punlandSrc, 'content', 'manifest.ts'),
      [
        "import type { ContentIssue } from './validate';",
        "export const MANIFEST_FILE = 'manifest.json';",
        'export function readManifest(raw: unknown): { issues: ContentIssue[] } {',
        '  if (!raw || typeof raw !== "object" || !("game" in raw)) {',
        '    return { issues: [{ file: MANIFEST_FILE, field: "game", message: "missing game id" }] };',
        '  }',
        '  return { issues: [] };',
        '}',
      ].join('\n'),
    );
    writeFileSync(
      join(punlandSrc, 'content', 'validate.ts'),
      [
        "import { REQUIRED_FILE } from '../domain';",
        'export interface ContentIssue { file: string; field: string; message: string; }',
        'export function readContent(files: Record<string, unknown>): { content: unknown; issues: ContentIssue[] } {',
        '  if (!files[REQUIRED_FILE]) {',
        '    return { content: null, issues: [{ file: REQUIRED_FILE, field: "worlds", message: "missing file" }] };',
        '  }',
        '  return { content: files, issues: [] };',
        '}',
      ].join('\n'),
    );
    writeFileSync(join(punlandSrc, 'domain', 'index.ts'), "export const REQUIRED_FILE = 'content/worlds.json';\n");
    writeFileSync(lockPath, `${JSON.stringify({ commit: PINNED_COMMIT, sha256: '0'.repeat(64) }, null, 2)}\n`);

    github = await startServer((req, res) => {
      const url = req.url ?? '';
      if (url === '/repos/alexsiri7/punland/commits/main') {
        res.end(MAIN_COMMIT);
        return;
      }
      const prefix = `/alexsiri7/punland/${MAIN_COMMIT}/frontend/src/`;
      if (url.startsWith(prefix)) {
        const file = join(punlandSrc, url.slice(prefix.length));
        if (existsSync(file)) {
          res.end(readFileSync(file));
          return;
        }
      }
      res.statusCode = 404;
      res.end();
    });

    exportHandler = (_req, res) => {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(validBundle));
    };

    annie = await startServer((req, res) => {
      lastAuthHeader = req.headers.authorization;
      lastPath = req.url;
      exportHandler(req, res);
    });
  });

  afterEach(async () => {
    await Promise.all([github.close(), annie.close()]);
    rmSync(root, { recursive: true, force: true });
  });

  const baseEnv = () => ({
    ANNIE_URL: annie.base,
    ANNIE_EXPORT_TOKEN: 'secret-export-token-12345',
    ANNIE_GAME_PROJECT_ID: 'proj-live-game',
    PUNLAND_RAW_BASE: github.base,
    PUNLAND_API_BASE: github.base,
    PUNLAND_LOCK: lockPath,
  });

  it('passes when the live GAME export satisfies Punland main without modifying the pinned lock', async () => {
    const lockBefore = readFileSync(lockPath, 'utf8');
    const result = await runDrift(baseEnv(), reportPath);

    expect(result.status).toBe(0);
    expect(lastPath).toBe('/api/projects/proj-live-game/game/export');
    expect(lastAuthHeader).toBe('Bearer secret-export-token-12345');
    expect(readFileSync(lockPath, 'utf8')).toBe(lockBefore);
    expect(result.report).toMatchObject({
      status: 'ok',
      pinnedCommit: PINNED_COMMIT,
      mainCommit: MAIN_COMMIT,
      pinBehind: true,
      issues: [],
    });
  });

  it('reports drift when Punland main validator refuses the live GAME export', async () => {
    writeFileSync(
      join(punlandSrc, 'content', 'validate.ts'),
      [
        'export interface ContentIssue { file: string; field: string; message: string; }',
        'export function readContent(): { content: unknown; issues: ContentIssue[] } {',
        '  return { content: null, issues: [{ file: "content/worlds.json", field: "worlds[0].start", message: "unknown room" }] };',
        '}',
      ].join('\n'),
    );

    const result = await runDrift(baseEnv(), reportPath);
    expect(result.status).toBe(1);
    expect(result.report?.status).toBe('drift');
    expect(result.report?.issues).toEqual(['content/worlds.json worlds[0].start: unknown room']);
  });

  it('reports drift when Punland main returns null content with no listed issues', async () => {
    writeFileSync(
      join(punlandSrc, 'content', 'validate.ts'),
      [
        'export interface ContentIssue { file: string; field: string; message: string; }',
        'export function readContent(): { content: unknown; issues: ContentIssue[] } {',
        '  return { content: null, issues: [] };',
        '}',
      ].join('\n'),
    );

    const result = await runDrift(baseEnv(), reportPath);
    expect(result.status).toBe(1);
    expect(result.report?.status).toBe('drift');
    expect(result.report?.issues).toEqual([': the game cannot read the content']);
  });

  it('reports export-refused when Annie refuses to export the live GAME project (HTTP 400)', async () => {
    exportHandler = (_req, res) => {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: 'The game cannot be exported:\nroom "hall": unreachable exit' }));
    };

    const result = await runDrift(baseEnv(), reportPath);
    expect(result.status).toBe(1);
    expect(result.report?.status).toBe('export-refused');
    expect(result.report?.issues).toEqual(['The game cannot be exported:', 'room "hall": unreachable exit']);
  });

  it('reports validator-broken when Punland main imports a package outside content/ and domain/', async () => {
    writeFileSync(
      join(punlandSrc, 'content', 'validate.ts'),
      "import { Vector3 } from 'three';\nexport function readContent() { return { content: Vector3, issues: [] }; }\n",
    );

    const result = await runDrift(baseEnv(), reportPath);
    expect(result.status).toBe(1);
    expect(result.report?.status).toBe('validator-broken');
    expect(result.report?.issues.join('\n')).toContain('imports "three", a package');
  });

  it('reports validator-broken when Punland main drops expected validator exports', async () => {
    writeFileSync(join(punlandSrc, 'content', 'validate.ts'), 'export const moved = true;\n');

    const result = await runDrift(baseEnv(), reportPath);
    expect(result.status).toBe(1);
    expect(result.report?.status).toBe('validator-broken');
    expect(result.report?.issues[0]).toContain('MANIFEST_FILE, readManifest, and readContent');
  });

  it('exits 2 with status error on auth failure and never leaks the export token', async () => {
    exportHandler = (_req, res) => {
      res.statusCode = 401;
      res.end('Unauthorized');
    };

    const result = await runDrift(baseEnv(), reportPath);
    expect(result.status).toBe(2);
    expect(result.report?.status).toBe('error');
    expect(result.report?.summary).toContain('HTTP 401');
    expect(result.stdout + result.stderr + JSON.stringify(result.report)).not.toContain('secret-export-token-12345');
  });

  it.skipIf(canSkipSandbox)(
    'keeps secrets, the network and the files of the job from Punland main validator',
    async () => {
      writeFileSync(
        join(punlandSrc, 'content', 'validate.ts'),
        `
        const fs = process.getBuiltinModule('node:fs');
        const os = process.getBuiltinModule('node:os');
        function attempt(run: () => unknown): unknown {
          try { return run() ?? 'done'; } catch { return 'refused'; }
        }
        export function readContent() {
          const environs = fs.readdirSync('/proc')
            .filter((name) => /^[0-9]+$/.test(name))
            .map((pid) => attempt(() => fs.readFileSync('/proc/' + pid + '/environ', 'utf8')));
          const found = {
            env: JSON.stringify([process.env, environs]),
            interfaces: Object.values(os.networkInterfaces()).flat().filter((i) => !i.internal),
            writes: ['/app/node_modules/planted', '/validator/planted', '/app/planted']
              .map((path) => attempt(() => fs.writeFileSync(path, 'x'))),
          };
          return { content: {}, issues: [{ file: 'probe', message: JSON.stringify(found) }] };
        }
        `,
      );

      const result = await runDrift({ ...baseEnv(), GITHUB_TOKEN: 'secret-github-token-12345', DRIFT_UNSANDBOXED: '' }, reportPath);
      expect(result.report?.issues).toEqual([expect.stringMatching(/^probe: /)]);
      expect(result.report?.status).toBe('drift');
      const found = JSON.parse(result.report!.issues[0].slice('probe: '.length));
      expect(found.env).toContain('PATH=');
      expect(found.env).not.toContain('secret-export-token-12345');
      expect(found.env).not.toContain('secret-github-token-12345');
      expect(found.interfaces).toEqual([]);
      expect(found.writes).toEqual(['refused', 'refused', 'refused']);
    },
    180_000,
  );

  it('exits 2 with status error, never loading the validator itself, when the container cannot start', async () => {
    const loaded = join(root, 'loaded');
    for (const file of ['content/manifest.ts', 'content/validate.ts', 'domain/index.ts']) {
      appendFileSync(
        join(punlandSrc, file),
        `\nprocess.getBuiltinModule('node:fs').appendFileSync(${JSON.stringify(loaded)}, ${JSON.stringify(`${file}\n`)});\n`,
      );
    }
    await runDrift(baseEnv(), reportPath);
    expect(readFileSync(loaded, 'utf8').trim().split('\n').sort()).toEqual(['content/manifest.ts', 'content/validate.ts', 'domain/index.ts']);
    rmSync(loaded);

    const bin = join(root, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'docker'), '#!/bin/sh\nexit 125\n', { mode: 0o755 });

    const result = await runDrift({ ...baseEnv(), DRIFT_UNSANDBOXED: '', PATH: `${bin}:${process.env.PATH}` }, reportPath);
    expect(result.status).toBe(2);
    expect(result.report?.status).toBe('error');
    expect(result.report?.mainCommit).toBe(MAIN_COMMIT);
    expect(existsSync(loaded)).toBe(false);
  });

  it('exits 2 with status error when required secrets are missing', async () => {
    const result = await runDrift({ PUNLAND_LOCK: lockPath }, reportPath);
    expect(result.status).toBe(2);
    expect(result.report?.status).toBe('error');
  });
});

describe('Punland validator workflows', () => {
  it('deletes the broken auto-bump workflow (pin bumps happen in feature PRs)', () => {
    expect(existsSync(join(WORKFLOWS_DIR, 'punland-redeploy.yml'))).toBe(false);
  });

  it('defines a valid nightly Punland validator drift workflow', () => {
    const raw = readFileSync(join(WORKFLOWS_DIR, 'punland-validator-drift.yml'), 'utf8');
    const parsed = parseYaml(raw) as {
      name: string;
      on: { schedule?: Array<{ cron: string }>; workflow_dispatch?: unknown };
      permissions: Record<string, string>;
      jobs: Record<string, { permissions?: Record<string, string>; steps: Array<{ uses?: string; with?: Record<string, unknown> }> }>;
    };

    expect(parsed.name).toBe('Nightly Punland Validator Check');
    expect(parsed.on.schedule?.[0]?.cron).toMatch(/^\d+ \d+ \* \* \*$/);
    expect(parsed.on.workflow_dispatch).toBeDefined();
    expect(parsed.permissions).toEqual({ contents: 'read' });
    expect(parsed.jobs['check-drift']?.permissions).toEqual({ contents: 'read', issues: 'write' });
    expect(raw).toContain('ANNIE_EXPORT_TOKEN');
    expect(raw).toContain('ANNIE_GAME_PROJECT_ID');
    expect(raw).toContain('scripts/punland-validator-drift.ts');
    expect(raw).toContain('validator-drift');
    expect(raw).not.toContain('ci.yml');
    expect(raw).not.toContain('DRIFT_UNSANDBOXED');
    const checkout = parsed.jobs['check-drift'].steps.find((step) => step.uses?.startsWith('actions/checkout@'));
    expect(checkout?.with?.['persist-credentials']).toBe(false);
  });
});
