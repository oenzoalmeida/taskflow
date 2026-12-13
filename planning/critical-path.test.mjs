import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import test from 'node:test';
import { analyze } from './critical-path.mjs';

const project = JSON.parse(readFileSync(new URL('./examples/project.json', import.meta.url), 'utf8'));
const task = (id, duration, dependsOn = []) => ({ id, duration, dependsOn });

test('parallel project reports duration, one path and task float', () => {
  const result = analyze(project.tasks);
  assert.equal(result.duration, 10);
  assert.deepEqual(result.criticalPath, ['design', 'api', 'integration', 'release']);
  assert.deepEqual(result.criticalTaskIds, result.criticalPath);
  assert.deepEqual(result.schedule.find(x => x.id === 'ui'), {
    id: 'ui', earliestStart: 2, earliestFinish: 4, latestStart: 4, latestFinish: 6, slack: 2,
  });
  assert.equal(result.schedule.find(x => x.id === 'documentation').slack, 6);
});

test('a delay within the UI slack does not move the finish, a greater delay does', () => {
  const withDuration = duration => project.tasks.map(t => t.id === 'ui' ? { ...t, duration } : t);
  assert.equal(analyze(withDuration(4)).duration, 10);
  assert.equal(analyze(withDuration(5)).duration, 11);
});

test('ties report all critical tasks without enumerating paths', () => {
  const r = analyze([task('join', 2, ['a','b']), task('a', 3), task('b', 3)]);
  assert.deepEqual(r.criticalPath, ['a', 'join']);
  assert.deepEqual(new Set(r.criticalTaskIds), new Set(['a', 'b', 'join']));
});

test('independent tasks share a project finish', () => {
  const r = analyze([task('short', 1), task('long', 4)]);
  assert.equal(r.duration, 4);
  assert.deepEqual(r.criticalPath, ['long']);
  assert.equal(r.schedule[0].slack, 3);
});

test('rejects cycles, including a self loop and a separate cyclic component', () => {
  assert.throws(() => analyze([task('a', 1, ['a'])]), /circular/);
  assert.throws(() => analyze([task('root', 1), task('a', 1, ['b']), task('b', 2, ['a'])]), /circular/);
});

test('rejects missing or duplicate dependencies and repeated IDs', () => {
  assert.throws(() => analyze([task('a', 1, ['missing'])]), /unknown dependency/);
  assert.throws(() => analyze([task('a', 1), task('b', 1, ['a','a'])]), /duplicate dependency/);
  assert.throws(() => analyze([task('a', 1), task('a', 2)]), /duplicate task ID/);
});

test('rejects invalid durations, IDs, task list and overflow', () => {
  for (const value of [[], [null], [task('a', 0)], [task('a', -1)], [task('a', 1.5)], [task('a', '5')], [task(' a', 1)], [task('a', 1, null)]]) {
    assert.throws(() => analyze(value), TypeError);
  }
  assert.throws(() => analyze([task('a', Number.MAX_SAFE_INTEGER), task('b', 1, ['a'])]), /safe integer/);
});

test('long chain is iterative and does not mutate input', () => {
  const data = Array.from({length: 15000}, (_, i) =>
    Object.freeze(task('t' + i, 1, Object.freeze(i ? ['t' + (i - 1)] : []))));
  const r = analyze(Object.freeze(data));
  assert.equal(r.duration, 15000);
  assert.equal(r.criticalPath.length, 15000);
  assert.equal(r.schedule.at(-1).slack, 0);
});

test('deterministic DAGs agree with a path enumeration oracle for timing and criticality', () => {
  let rng = 127;
  const next = n => { rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0; return (rng >>> 12) % n; };
  for (let sample = 0; sample < 100; sample++) {
    const data = [];
    for (let j = 0; j < 7; j++) data.push(task('t' + j, 1 + next(5), data.filter(() => next(3) === 0).map(t => t.id)));
    const paths = [];
    const visit = (t, path, total) => {
      const ids = [...path, t.id];
      const length = total + t.duration;
      paths.push({ ids, length });
      for (const child of data.filter(x => x.dependsOn.includes(t.id))) visit(child, ids, length);
    };
    data.filter(t => t.dependsOn.length === 0).forEach(t => visit(t, [], 0));
    const best = Math.max(...paths.map(p => p.length));
    const maximumPaths = paths.filter(p => p.length === best);
    const r = analyze(data);
    assert.equal(r.duration, best);
    assert.ok(maximumPaths.some(p => p.ids.join() === r.criticalPath.join()));
    assert.deepEqual(new Set(r.criticalTaskIds), new Set(maximumPaths.flatMap(p => p.ids)));
    for (const row of r.schedule) {
      assert.equal(row.earliestFinish, Math.max(...paths.filter(p => p.ids.at(-1) === row.id).map(p => p.length)));
      assert.equal(row.slack, best - Math.max(...paths.filter(p => p.ids.includes(row.id)).map(p => p.length)));
    }
  }
});

test('CLI runs the example and rejects a cyclic schedule without output', () => {
  const exe = new URL('./cli.mjs', import.meta.url);
  const fixture = new URL('./examples/project.json', import.meta.url);
  const path = fileURLToPath;
  const ok = spawnSync(process.execPath, [path(exe), path(fixture)], { encoding: 'utf8' });
  assert.equal(ok.status, 0);
  assert.equal(JSON.parse(ok.stdout).duration, 10);
  const tmp = mkdtempSync(join(tmpdir(), 'taskflow-planning-'));
  try {
    const bad = join(tmp, 'bad.json');
    writeFileSync(bad, JSON.stringify({tasks: [task('a', 1, ['b']), task('b', 1, ['a'])]}));
    const failed = spawnSync(process.execPath, [path(exe), bad], { encoding: 'utf8' });
    assert.equal(failed.status, 2);
    assert.equal(failed.stdout, '');
    assert.match(failed.stderr, /circular dependency/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
