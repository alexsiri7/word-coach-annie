import { mkdtempSync, rmSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serviceWorkerProblems } from '../check-service-worker.mjs';

// The shape next-pwa emits: minified, imports the fallback and custom worker scripts.
const SW =
  'importScripts("/fallback-abc.js","/worker-def.js");' +
  'e.registerRoute(/\\/api\\/auth\\//,new e.NetworkOnly,"GET");' +
  'e.setCatchHandler(({request:e})=>"document"===e.destination?caches.match("/offline"):Response.error());';

describe('serviceWorkerProblems()', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'check-sw-'));
    writeFileSync(join(dir, 'version.json'), '{"version":"v"}');
    writeFileSync(join(dir, 'sw.js'), SW);
    writeFileSync(join(dir, 'fallback-abc.js'), '');
    writeFileSync(join(dir, 'worker-def.js'), '');
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('accepts a complete worker', () => {
    expect(serviceWorkerProblems(dir)).toEqual([]);
  });

  it('reports a missing sw.js, as a Turbopack build leaves it', () => {
    unlinkSync(join(dir, 'sw.js'));
    expect(serviceWorkerProblems(dir)).toEqual([expect.stringContaining('sw.js is missing')]);
  });

  it('reports an imported script missing from public/', () => {
    unlinkSync(join(dir, 'worker-def.js'));
    expect(serviceWorkerProblems(dir)).toEqual([expect.stringContaining('/worker-def.js')]);
  });

  it('reports a worker that does not import the custom worker', () => {
    writeFileSync(join(dir, 'sw.js'), SW.replace(',"/worker-def.js"', ''));
    expect(serviceWorkerProblems(dir)).toEqual([expect.stringContaining('custom worker')]);
  });

  it('reports a worker without the /offline fallback', () => {
    writeFileSync(join(dir, 'sw.js'), SW.replace('"/offline"', '"/"'));
    expect(serviceWorkerProblems(dir)).toEqual([expect.stringContaining('/offline')]);
  });

  it('reports an apis runtime cache (MED-17)', () => {
    writeFileSync(join(dir, 'sw.js'), `${SW}new e.NetworkFirst({cacheName: "apis"});`);
    expect(serviceWorkerProblems(dir)).toEqual([expect.stringContaining('MED-17')]);
  });

  it('reports a sw.js older than this build\'s version.json', () => {
    const past = new Date(Date.now() - 60_000);
    utimesSync(join(dir, 'sw.js'), past, past);
    expect(serviceWorkerProblems(dir)).toEqual([expect.stringContaining('stale worker')]);
  });
});
