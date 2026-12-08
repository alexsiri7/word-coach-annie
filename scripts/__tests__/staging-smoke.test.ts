import { spawnSync } from 'child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { parse } from 'yaml';

interface Step {
  id?: string;
  name?: string;
  env?: Record<string, string>;
  run?: string;
  with?: { script?: string };
}

interface Job {
  outputs?: Record<string, string>;
  steps: Step[];
}

const workflow = parse(
  readFileSync(join(__dirname, '../../.github/workflows/staging-smoke.yml'), 'utf-8'),
) as { jobs: Record<string, Job> };

const steps = Object.values(workflow.jobs).flatMap((job) => job.steps);

interface MockResponse {
  code: string;
  body?: string;
  exitCode?: number;
}

/**
 * Runs a workflow step's bash script with stubbed `curl` and no-op `sleep`,
 * replaying `responses` in sequence (repeating the last entry once exhausted).
 */
function runStepScript(
  script: string,
  responses: MockResponse[],
  extraEnv: Record<string, string> = {},
) {
  const dir = mkdtempSync(join(tmpdir(), 'staging-smoke-test-'));
  try {
    const githubOutput = join(dir, 'github-output');
    writeFileSync(githubOutput, '');

    const counterFile = join(dir, 'counter');
    writeFileSync(counterFile, '0');

    responses.forEach((resp, index) => {
      writeFileSync(join(dir, `body-${index}`), resp.body ?? '');
      writeFileSync(join(dir, `code-${index}`), resp.code);
      writeFileSync(join(dir, `exit-${index}`), String(resp.exitCode ?? 0));
    });

    const fakeCurl = join(dir, 'curl');
    writeFileSync(
      fakeCurl,
      `#!/usr/bin/env bash
set -euo pipefail
OUT=""
while [ $# -gt 0 ]; do
  case "$1" in
    -o) OUT="$2"; shift 2 ;;
    -w|--max-time|-H) shift 2 ;;
    *) shift ;;
  esac
done
ATTEMPT=$(cat "${counterFile}")
echo $((ATTEMPT + 1)) > "${counterFile}"
IDX=$ATTEMPT
MAX=${responses.length - 1}
if [ "$IDX" -gt "$MAX" ]; then IDX=$MAX; fi
if [ -n "$OUT" ]; then
  cp "${dir}/body-$IDX" "$OUT"
fi
EXIT_CODE=$(cat "${dir}/exit-$IDX")
if [ "$EXIT_CODE" -ne 0 ]; then
  exit "$EXIT_CODE"
fi
cat "${dir}/code-$IDX"
`,
    );
    chmodSync(fakeCurl, 0o755);

    const fakeSleep = join(dir, 'sleep');
    writeFileSync(fakeSleep, '#!/usr/bin/env bash\nexit 0\n');
    chmodSync(fakeSleep, 0o755);

    const result = spawnSync('bash', ['-euo', 'pipefail', '-c', script], {
      env: {
        ...process.env,
        PATH: `${dir}:${process.env.PATH ?? ''}`,
        GITHUB_OUTPUT: githubOutput,
        ...extraEnv,
      },
      encoding: 'utf-8',
    });

    const outputs: Record<string, string> = {};
    for (const line of readFileSync(githubOutput, 'utf-8').split('\n')) {
      const idx = line.indexOf('=');
      if (idx > 0) {
        outputs[line.slice(0, idx)] = line.slice(idx + 1);
      }
    }

    const attempts = Number(readFileSync(counterFile, 'utf-8').trim());
    return {
      status: result.status,
      stdout: result.stdout,
      stderr: result.stderr,
      outputs,
      attempts,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Actions expands ${{ }} into the script text before bash or github-script parses it, so a
// step output spliced there can rewrite the script; outputs must reach it through env (#1589).
describe('staging → production pipeline', () => {
  it.each(steps.filter((step) => step.run ?? step.with?.script))(
    'keeps expressions out of the "$name" script',
    (step) => {
      expect(step.run ?? step.with?.script).not.toContain('${{');
    },
  );

  it('covers the deploy, alert and failure-issue scripts', () => {
    expect(steps.filter((step) => step.run ?? step.with?.script).map((step) => step.name)).toEqual(
      expect.arrayContaining([
        'Deploy staging commit to production',
        'Send ntfy alert',
        'Create failure issue',
      ]),
    );
  });

  it('wires the deployed commit from deploy-production into health-check via env', () => {
    expect(workflow.jobs['deploy-production'].outputs?.commit).toBe(
      '${{ steps.staging-check.outputs.commit }}',
    );
    const prodCheck = workflow.jobs['health-check'].steps.find(
      (s) => s.name === 'Poll for healthy production deploy',
    );
    expect(prodCheck?.env?.COMMIT).toBe('${{ needs.deploy-production.outputs.commit }}');
  });

  describe('staging health wait', () => {
    const stagingWait = workflow.jobs['staging-e2e'].steps.find(
      (s) => s.name === 'Wait for healthy staging deploy',
    )?.run;

    it('finds the staging health wait script', () => {
      expect(stagingWait).toBeTruthy();
    });

    it('treats HTTP 503 as not ready and fails when staging stays degraded', () => {
      const res = runStepScript(stagingWait!, [
        { code: '503', body: JSON.stringify({ status: 'degraded', commit: 'abc123' }) },
      ]);
      expect(res.status).toBe(1);
      expect(res.attempts).toBe(20);
    });

    it('retries past HTTP 503 and passes once staging returns HTTP 200 with status ok', () => {
      const res = runStepScript(stagingWait!, [
        { code: '503', body: JSON.stringify({ status: 'degraded' }) },
        { code: '503', body: '<html>503 Service Unavailable</html>' },
        { code: '200', body: JSON.stringify({ status: 'ok', commit: 'abc123' }) },
      ]);
      expect(res.status).toBe(0);
      expect(res.attempts).toBe(3);
    });
  });

  describe('production health check', () => {
    const prodCheck = workflow.jobs['health-check'].steps.find(
      (s) => s.name === 'Poll for healthy production deploy',
    )?.run;
    const expectedCommit = '1111111111111111111111111111111111111111';
    const oldCommit = '0000000000000000000000000000000000000000';

    it('finds the production health check script', () => {
      expect(prodCheck).toBeTruthy();
    });

    it('fails with healthy=false when the old deploy keeps returning status ok', () => {
      const res = runStepScript(
        prodCheck!,
        [{ code: '200', body: JSON.stringify({ status: 'ok', commit: oldCommit }) }],
        { COMMIT: expectedCommit },
      );
      expect(res.status).toBe(0);
      expect(res.attempts).toBe(20);
      expect(res.outputs).toEqual({ healthy: 'false', status: 'commit-mismatch' });
    });

    it('fails with healthy=false when /api/health omits commit', () => {
      const res = runStepScript(
        prodCheck!,
        [{ code: '200', body: JSON.stringify({ status: 'ok' }) }],
        { COMMIT: expectedCommit },
      );
      expect(res.status).toBe(0);
      expect(res.attempts).toBe(20);
      expect(res.outputs).toEqual({ healthy: 'false', status: 'commit-mismatch' });
    });

    it('treats HTTP 503 as not ready even when the commit matches', () => {
      const res = runStepScript(
        prodCheck!,
        [{ code: '503', body: JSON.stringify({ status: 'degraded', commit: expectedCommit }) }],
        { COMMIT: expectedCommit },
      );
      expect(res.status).toBe(0);
      expect(res.attempts).toBe(20);
      expect(res.outputs).toEqual({ healthy: 'false', status: 'degraded' });
    });

    it('does not crash on non-JSON 503 responses so rollback still triggers', () => {
      const res = runStepScript(
        prodCheck!,
        [{ code: '503', body: '<html>Service Unavailable</html>' }],
        { COMMIT: expectedCommit },
      );
      expect(res.status).toBe(0);
      expect(res.attempts).toBe(20);
      expect(res.outputs).toEqual({ healthy: 'false', status: 'http-503' });
    });

    it('waits past the old commit and 503s, then passes when HTTP 200 ok matches COMMIT', () => {
      const res = runStepScript(
        prodCheck!,
        [
          { code: '200', body: JSON.stringify({ status: 'ok', commit: oldCommit }) },
          { code: '503', body: JSON.stringify({ status: 'degraded', commit: expectedCommit }) },
          { code: '000', body: '', exitCode: 7 },
          { code: '200', body: JSON.stringify({ status: 'ok', commit: expectedCommit }) },
        ],
        { COMMIT: expectedCommit },
      );
      expect(res.status).toBe(0);
      expect(res.attempts).toBe(4);
      expect(res.outputs).toEqual({ healthy: 'true', status: 'ok' });
    });

    it('fails with healthy=false immediately if COMMIT is empty', () => {
      const res = runStepScript(
        prodCheck!,
        [{ code: '200', body: JSON.stringify({ status: 'ok', commit: '' }) }],
        { COMMIT: '' },
      );
      expect(res.status).toBe(0);
      expect(res.attempts).toBe(0);
      expect(res.outputs).toEqual({ healthy: 'false', status: 'missing-commit' });
    });
  });
});
