import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { ORG, auto, crew, isSafe, loadPlan, parseDeadline, pluginDir, route, skillsFor } from '../plugins/crew/scripts/crew.mjs';

const CHECK = `node -e "process.exit(require('fs').readFileSync('out.txt','utf8').startsWith('good')?0:1)"`;
process.env.CREW_CLAUDE = JSON.stringify([process.execPath, resolve('tests/fake-claude.mjs')]);

function repo() {
  delete process.env.NODE_TEST_CONTEXT; // otherwise nested `node --test` checks always pass
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'crew test-'))); // the space is deliberate
  const dir = join(root, 'app'); mkdirSync(dir);
  const git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main'); git('config', 'user.email', 't@example.com'); git('config', 'user.name', 't');
  writeFileSync(join(dir, 'out.txt'), 'old'); git('add', '-A'); git('commit', '-qm', 'init');
  process.env.FAKE_LOG = join(root, 'calls.jsonl'); writeFileSync(process.env.FAKE_LOG, '');
  return { dir, git, calls: () => readFileSync(process.env.FAKE_LOG, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) };
}
const T = (id, mode, extra = {}) => ({ id, prompt: `FAKE:${mode}`, done: [CHECK], ...extra });
const go = (r, tasks, plan = {}, ms = 3600_000) => crew({ repo: r.dir, plan: loadPlan({ tasks, minStartMin: 0.001, ...plan }), deadline: new Date(Date.now() + ms), log: () => {} });
const statuses = (x) => Object.fromEntries(x.results.map((r) => [r.id, r.status]));

test('every outcome gets the right status, and the main checkout is untouched', async () => {
  const r = repo();
  const x = await go(r, [T('ok', 'ok'), T('second', 'second-try'), T('rejected', 'rejected-once'), T('stuck', 'stuck'), T('lazy', 'lazy'), T('fixture', 'no-fixture'), T('silent', 'silent'), T('tamper', 'verifier-edits'),
    T('child', 'ok', { after: 'ok', prompt: 'FAKE:ok', done: ['node -e "0"'] }), T('orphan', 'ok', { after: 'stuck' })]);
  assert.deepEqual(statuses(x), { ok: 'PASSED', second: 'PASSED', rejected: 'PASSED', stuck: 'BLOCKED', lazy: 'FAILED', fixture: 'BLOCKED', silent: 'BLOCKED', tamper: 'BLOCKED', child: 'PASSED', orphan: 'BLOCKED' });
  const by = Object.fromEntries(x.results.map((y) => [y.id, y]));
  assert.equal(by.second.attempts, 2); assert.equal(by.rejected.attempts, 2); assert.equal(by.lazy.attempts, 3);
  assert.equal(by.child.from, by.ok.sha);
  assert.equal(r.git('show', `${by.tamper.branch}:out.txt`), 'good');
  assert.equal(r.git('status', '--porcelain'), ''); assert.equal(r.git('log', '--oneline', 'main').split('\n').length, 1);
  assert.match(readFileSync(x.report, 'utf8'), /4 of 10 tasks passed/);
  const v = r.calls().find((c) => c.role === 'crew:verifier');
  assert.ok(v.args.includes('dontAsk') && v.args.includes('none') && v.args.includes('--json-schema'));
});

test('the deadline kills a hanging agent, keeps its work and skips the rest', async () => {
  const r = repo(); const t = Date.now();
  const x = await go(r, [T('hang', 'hang'), T('later', 'ok')], { baseline: false }, 5000);
  assert.ok(Date.now() - t < 9000, `took ${Date.now() - t}ms`);
  assert.equal(x.results[0].status, 'TIMEBOX');
  assert.equal(r.git('show', `${x.results[0].branch}:out.txt`), 'partial');
  const y = await go(r, [T('late', 'ok')], { minStartMin: 5 }, 60_000);
  assert.equal(y.results[0].status, 'NOT_STARTED');
});

test('two failed agent calls stop the run instead of burning the queue', async () => {
  const r = repo();
  const x = await go(r, [T('a', 'auth'), T('b', 'auth'), T('c', 'ok')]);
  assert.deepEqual(statuses(x), { a: 'BLOCKED', b: 'BLOCKED', c: 'NOT_STARTED' });
  assert.equal(r.calls().length, 2);
});

test('the budget stops the run', async () => {
  const x = await go(repo(), [T('a', 'ok'), T('b', 'ok')], { budgetUsd: 0.22, perCallUsd: 1 });
  assert.equal(x.results[0].status, 'PASSED');
  assert.notEqual(x.results[1].status, 'PASSED'); assert.match(x.halt, /budget/);
});

test('parallel tasks overlap', async () => {
  const r = repo();
  const x = await go(r, [T('a', 'ok'), T('b', 'ok'), T('c', 'ok')], { parallel: 3 });
  assert.deepEqual(Object.values(statuses(x)), ['PASSED', 'PASSED', 'PASSED']);
  assert.deepEqual(r.calls().slice(0, 3).map((c) => c.role), Array(3).fill('crew:builder'));
});

test('plan and deadline validation', () => {
  assert.throws(() => loadPlan({ tasks: [{ id: 'a', prompt: 'x' }] }), /at least one "done"/);
  assert.throws(() => loadPlan({ tasks: [T('../x', 'ok')] }), /id must be/);
  assert.throws(() => loadPlan({ tasks: [T('a', 'ok', { after: 'b' }), T('b', 'ok')] }), /earlier task/);
  const now = new Date(2026, 11, 28, 23, 16);
  assert.equal(parseDeadline({ until: '06:30' }, now).getTime(), new Date(2026, 11, 29, 6, 30).getTime());
  assert.equal(parseDeadline({ for: '1h30m' }, now) - now, 90 * 60_000);
  for (const bad of [{ for: 'soon' }, { until: '25:00' }, {}, { for: '1h', until: '06:30' }]) assert.throws(() => parseDeadline(bad, now));
});

test('the example plan is valid', () => {
  const x = spawnSync(process.execPath, ['plugins/crew/scripts/crew.mjs', 'run', 'examples/dotnet.tasks.json', '--for', '6h', '--check'], { encoding: 'utf8' });
  assert.equal(x.status, 0, x.stderr); assert.ok(existsSync('examples/dotnet.tasks.json'));
});

test('code decides the size and the agents', () => {
  const f = (files, areas, unknowns, risk = []) => ({ files, areas, unknowns, risk });
  const size = (facts, x) => route({ facts, ...x }).size;
  assert.equal(size(f(2, 1, 0)), 'small'); assert.equal(size(f(3, 1, 0)), 'medium'); assert.equal(size(f(1, 1, 0, ['schema'])), 'medium');
  assert.equal(size(f(11, 1, 0)), 'large'); assert.equal(size(f(2, 3, 0)), 'large'); assert.equal(size(f(2, 1, 3)), 'large'); assert.equal(size(f(6, 1, 0, ['schema', 'money'])), 'large'); assert.equal(size(undefined), 'medium');
  assert.deepEqual(route({ facts: f(1, 1, 0), kind: 'bug' }).agents, ['crew:builder']);
  assert.deepEqual(route({ facts: f(12, 1, 0, ['auth']), kind: 'bug', role: 'frontend' }).agents, ['bugfix:reproducer', 'crew:architect', 'crew:frontend', 'crew:verifier', 'guard:security-reviewer']);
  for (const good of ['dotnet test', 'dotnet test tests/A --filter "X~Y"']) assert.ok(isSafe(good, ['dotnet test']), good);
  for (const bad of ['dotnet testx', 'rm -rf /', 'dotnet test && x', 'dotnet test | x', 'dotnet test $(x)', 'dotnet test\nx', 'dotnet test %PATH%', 'dotnet test > x']) assert.ok(!isSafe(bad, ['dotnet test']), bad);
});

test('chain of command: every agent has a boss, its skills, and no way to start others', () => {
  const all = readdirSync('plugins').flatMap((p) => (existsSync(`plugins/${p}/agents`) ? readdirSync(`plugins/${p}/agents`).map((a) => [`${p}:${a.replace('.md', '')}`, readFileSync(`plugins/${p}/agents/${a}`, 'utf8')]) : []));
  assert.equal(all.length, 11);
  for (const [name, text] of all) {
    const tools = /^tools: (.*)$/m.exec(text)[1].split(', ');
    assert.ok(!tools.includes('Agent') && !tools.includes('SendMessage'), name);
    assert.match(text, /## Chain of command\n\nYou report to /, name);
    assert.match(skillsFor(name), /# Skill ponytail/, name);
    if (/^(crew:verifier|guard:|audit:|research:)/.test(name)) assert.ok(!tools.includes('Edit') && !tools.includes('Write'), name);
  }
  assert.deepEqual(Object.values(ORG).filter((b) => b === 'user').length, 1);
});

test('agents run in the order their size and role call for', async () => {
  const r = repo(); const facts = (files, risk = []) => ({ files, areas: 1, unknowns: 0, risk });
  const x = await go(r, [T('small', 'ok', { facts: facts(1) }), T('sec', 'insecure', { facts: facts(3, ['money']), role: 'database' }), T('big', 'ok', { facts: facts(20), kind: 'bug' }), T('norepro', 'norepro', { facts: facts(3), kind: 'bug' })]);
  assert.deepEqual(statuses(x), { small: 'PASSED', sec: 'PASSED', big: 'PASSED', norepro: 'BLOCKED' });
  const seq = r.calls().map((c) => c.role.split(':')[1]);
  assert.deepEqual(seq, ['builder', 'database', 'verifier', 'security-reviewer', 'database', 'verifier', 'security-reviewer', 'reproducer', 'architect', 'builder', 'verifier', 'reproducer']);
  const big = r.calls().filter((c) => c.role === 'crew:builder').at(-1);
  assert.match(big.prompt, /DESIGN: keep it simple/); assert.match(big.prompt, /REPRODUCED/);
  assert.throws(() => r.git('show', `${x.results[2].branch}:scribble.txt`)); // the architect may not leave files
  const i = big.args.indexOf('--append-system-prompt-file');
  assert.match(readFileSync(big.args[i + 1], 'utf8'), /lazy senior developer[\s\S]*Test-Driven Development[\s\S]*Fix Root Causes/);
});

const goal = async (g, plan = {}) => {
  const r = repo();
  writeFileSync(join(r.dir, 'old.test.mjs'), ''); writeFileSync(join(r.dir, 'broken.test.mjs'), 'process.exit(1)'); r.git('add', '-A'); r.git('commit', '-qm', 'tests');
  const x = await auto({ goal: `GOAL:${g}`, repo: r.dir, deadline: new Date(Date.now() + 3600_000), plan: { minStartMin: 0.001, ...plan }, log: () => {} });
  assert.equal(r.git('status', '--porcelain'), ''); assert.equal(r.git('rev-list', '--count', 'main'), '2');
  return { r, x, roles: r.calls().map((c) => c.role.split(':')[1]), has: (f) => { try { r.git('show', `${x.result.branch}:${f}.test.mjs`); return true; } catch { return false; } } };
};
test('auto: a small goal uses one builder and no reviewer', async () => {
  const { x, roles } = await goal('tiny');
  assert.equal(x.outcome, 'DONE', x.why); assert.deepEqual(roles, ['chief', 'builder']);
});
test('auto: gaps and blocked tasks go back to the chief, then get finished', async () => {
  for (const [g, files] of [['gap', ['first', 'second']], ['escalate', ['easy', 'hard']]]) {
    const { x, roles, has } = await goal(g);
    assert.equal(x.outcome, 'DONE', `${g}: ${x.why}`); assert.equal(roles.filter((q) => q === 'chief').length, 2); for (const f of files) assert.ok(has(f), f);
  }
});
test('auto: work that conflicts or breaks finished work is left out and redone', async () => {
  const a = await goal('clash'); assert.equal(a.x.outcome, 'DONE', a.x.why); assert.ok(a.has('a1') && a.has('b2') && !a.has('b1')); assert.equal(a.x.results[1].status, 'CONFLICT');
  const b = await goal('breaker'); assert.equal(b.x.outcome, 'DONE', b.x.why); assert.ok(b.has('good') && b.has('fixed') && !b.has('bad')); assert.match(b.x.results[1].detail, /good\.test/);
});
test('auto: stops and tells the user when it cannot or must not go on', async () => {
  const a = await goal('impossible'); assert.equal(a.x.outcome, 'NEEDS_YOU'); assert.match(a.x.why, /gateway key/); assert.deepEqual(a.roles, ['chief']);
  const b = await goal('unsafe'); assert.equal(b.x.outcome, 'NEEDS_YOU'); assert.deepEqual(b.roles, ['chief', 'chief']);
  const c = await goal('never'); assert.equal(c.x.outcome, 'NEEDS_YOU'); assert.match(c.x.why, /after 3 rounds/); assert.ok(!c.roles.includes('verifier'));
});
test('auto: a plan cannot grant itself tools, and tests that failed before are not used as a gate', async () => {
  const { x, r } = await goal('greedy');
  assert.equal(x.outcome, 'DONE', x.why); assert.ok(!JSON.stringify(r.calls().map((c) => c.args)).includes('Bash(*)'));
  assert.match(readFileSync(x.report, 'utf8'), /Already failing before any work[\s\S]*broken\.test/);
});

test('sibling plugins are found in every install layout', () => {
  const root = mkdtempSync(join(tmpdir(), 'layout-'));
  const put = (d, name) => { mkdirSync(join(root, d, '.claude-plugin'), { recursive: true }); writeFileSync(join(root, d, '.claude-plugin/plugin.json'), JSON.stringify({ name })); return join(root, d); };
  for (const [crewAt, coreAt] of [['clone/crew', 'clone/core'], ['cache/crew/0.1.0', 'cache/core/0.1.0'], ['synced/1f3a', 'synced/9c2b']]) {
    const c = put(crewAt, 'crew'); const k = put(coreAt, 'core');
    assert.equal(pluginDir('core', c), k); assert.throws(() => pluginDir('guard', c), /guard plugin is missing/);
  }
});

test('route names every skill and agent a user can pick, and none that does not exist', () => {
  const text = readFileSync('plugins/crew/skills/route/SKILL.md', 'utf8');
  const real = readdirSync('plugins').flatMap((p) => [
    ...readdirSync(`plugins/${p}/skills`).map((s) => `${p}:${s}`),
    ...(existsSync(`plugins/${p}/agents`) ? readdirSync(`plugins/${p}/agents`).map((a) => `${p}:${a.replace('.md', '')}`) : []),
  ]);
  const named = new Set([...text.matchAll(/`((?:core|crew|guard|slim|audit|bugfix|research|ship):[a-z-]+)`/g)].map((m) => m[1]));
  assert.deepEqual([...named].filter((n) => !real.includes(n)), []);
  assert.deepEqual(real.filter((n) => !n.startsWith('core:') && n !== 'crew:route' && !named.has(n)), []);
});
