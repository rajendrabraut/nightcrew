#!/usr/bin/env node
// Works to a deadline under one chain of command: user > chief > builders and reviewers.
//   run  : your tasks file. Per task: worktree -> the agents its size calls for -> your checks -> review.
//   auto : a goal. The chief plans, tasks run, passed work is combined and retested, gaps go back to the chief.
// Never merges into your branches, never pushes. No npm dependencies.
import { spawn, execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PLUGIN = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WIN = process.platform === 'win32';
const MIN = 60_000;

const VERDICT = {
  type: 'object',
  required: ['verdict', 'summary', 'evidence', 'findings'],
  properties: {
    verdict: { enum: ['PASS', 'FAIL', 'BLOCKED'] },
    summary: { type: 'string' },
    evidence: { type: 'array', items: { type: 'string' } },
    findings: { type: 'array', items: { type: 'string' } },
  },
};

const PLAN = {
  type: 'object',
  required: ['scope', 'requirements', 'feasibility', 'tasks', 'regression', 'left_out'],
  properties: {
    scope: { type: 'object', required: ['in', 'out'], properties: { in: { type: 'array', items: { type: 'string' } }, out: { type: 'array', items: { type: 'string' } } } },
    requirements: { type: 'array', items: { type: 'string' } },
    feasibility: { type: 'object', required: ['verdict', 'reasons', 'missing'], properties: { verdict: { enum: ['GO', 'PARTIAL', 'NO'] }, reasons: { type: 'array', items: { type: 'string' } }, missing: { type: 'array', items: { type: 'string' } } } },
    tasks: { type: 'array', items: { type: 'object', required: ['id', 'title', 'prompt', 'accept', 'done', 'role', 'kind', 'facts', 'timeboxMin'], properties: {
      id: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{0,29}$' }, title: { type: 'string' }, prompt: { type: 'string' }, accept: { type: 'string' }, done: { type: 'array', minItems: 1, items: { type: 'string' } },
      role: { enum: ['backend', 'database', 'frontend'] }, kind: { enum: ['feature', 'bug'] }, after: { type: 'string' }, timeboxMin: { type: 'number' },
      facts: { type: 'object', required: ['files', 'areas', 'unknowns', 'risk'], properties: { files: { type: 'number' }, areas: { type: 'number' }, unknowns: { type: 'number' }, risk: { type: 'array', items: { enum: ['auth', 'money', 'secrets', 'input', 'schema', 'data-loss', 'concurrency', 'public-api'] } } } },
    } } },
    regression: { type: 'array', items: { type: 'string' } },
    left_out: { type: 'array', items: { type: 'string' } },
  },
};

// The chain of command. Only the coordinator (this script, or /crew:do) starts agents.
export const ORG = {
  'crew:chief': 'user', 'crew:architect': 'crew:chief', 'crew:builder': 'crew:chief', 'crew:database': 'crew:chief', 'crew:frontend': 'crew:chief',
  'bugfix:reproducer': 'crew:chief', 'crew:verifier': 'crew:chief', 'guard:security-reviewer': 'crew:chief',
};
const ROLES = { backend: 'crew:builder', database: 'crew:database', frontend: 'crew:frontend' };
const EDITORS = new Set([...Object.values(ROLES), 'bugfix:reproducer']);
const REVIEWERS = new Set(['crew:verifier', 'guard:security-reviewer']);
const SECURITY = ['auth', 'money', 'secrets', 'input'];

// Agents report facts; this rule decides the size and who works on it.
export function route(t) {
  const f = t.facts, risk = f?.risk ?? [];
  let size = 'medium', why = 'in between';
  if (!f) why = 'no facts given';
  else if (f.files > 10) [size, why] = ['large', `${f.files} files`];
  else if (f.areas >= 3) [size, why] = ['large', `${f.areas} areas`];
  else if (f.unknowns >= 3) [size, why] = ['large', `${f.unknowns} unknowns`];
  else if (f.files > 5 && risk.length > 1) [size, why] = ['large', `${f.files} files with ${risk.length} risks`];
  else if (f.files <= 2 && f.areas <= 1 && !f.unknowns && !risk.length) [size, why] = ['small', 'few files, one area, no risk, no unknowns'];
  else if (risk.length) why = `risk: ${risk.join(', ')}`;
  const agents = [ROLES[t.role ?? 'backend']];
  if (size === 'large') agents.unshift('crew:architect');
  if (t.kind === 'bug' && size !== 'small') agents.unshift('bugfix:reproducer');
  if (size !== 'small') agents.push('crew:verifier');
  if (risk.some((r) => SECURITY.includes(r))) agents.push('guard:security-reviewer');
  return { size, why, agents };
}

const SAFE = ['dotnet build', 'dotnet test', 'npm test', 'npm run test', 'npm run build', 'npm run lint', 'node --test', 'npx tsc --noEmit', 'pytest', 'go test', 'cargo test'];
// In auto mode a model writes these commands and they run without a prompt, so only plain test and build commands pass.
export const isSafe = (cmd, starts) => !/[&|;<>`$%^\r\n]/.test(cmd) && starts.some((s) => cmd === s || cmd.startsWith(`${s} `));

export function parseDeadline({ for: dur, until }, now = new Date()) {
  if (Boolean(dur) === Boolean(until)) throw new Error('Give exactly one of --for 6h or --until 06:30');
  if (dur) {
    const m = /^(?:(\d+)h)?(?:(\d+)m)?$/.exec(dur);
    const ms = m ? ((+m[1] || 0) * 60 + (+m[2] || 0)) * MIN : 0;
    if (!ms) throw new Error(`Bad duration "${dur}". Examples: 90m, 6h, 1h30m`);
    return new Date(now.getTime() + ms);
  }
  const m = /^(\d{1,2}):(\d{2})$/.exec(until);
  if (!m || +m[1] > 23 || +m[2] > 59) throw new Error(`Bad time "${until}". Example: 06:30`);
  const d = new Date(now);
  d.setHours(+m[1], +m[2], 0, 0);
  if (d <= now) d.setDate(d.getDate() + 1);
  return d;
}

export function loadPlan(raw) {
  const plan = { parallel: 1, maxAttempts: 3, budgetUsd: 20, perCallUsd: 5, timeboxMin: 45, checkTimeoutMin: 15, setup: [], allow: [], regression: [], baseline: true, ...raw };
  const errors = [];
  for (const k of ['parallel', 'maxAttempts', 'budgetUsd', 'perCallUsd', 'timeboxMin', 'checkTimeoutMin']) if (!(plan[k] > 0)) errors.push(`${k} must be a positive number`);
  if (!Array.isArray(plan.tasks) || !plan.tasks.length) errors.push('tasks is empty');
  const seen = new Set();
  for (const t of plan.tasks ?? []) {
    const id = t.id ?? '(no id)';
    if (!/^[a-z0-9][a-z0-9-]{0,29}$/.test(t.id ?? '')) errors.push(`${id}: id must be 1-30 of a-z, 0-9, -`);
    if (seen.has(t.id)) errors.push(`${id}: duplicate id`);
    if (!t.prompt?.trim()) errors.push(`${id}: prompt is missing`);
    if (!t.done?.length) errors.push(`${id}: needs at least one "done" command that can pass or fail`);
    if (t.timeboxMin !== undefined && !(t.timeboxMin > 0)) errors.push(`${id}: timeboxMin must be positive`);
    if (t.role && !ROLES[t.role]) errors.push(`${id}: role must be ${Object.keys(ROLES).join(', ')}`);
    if (t.facts && !['files', 'areas', 'unknowns'].every((k) => t.facts[k] >= 0)) errors.push(`${id}: facts needs files, areas and unknowns as numbers`);
    if (t.after && !seen.has(t.after)) errors.push(`${id}: "after" must name an earlier task`);
    seen.add(t.id);
  }
  if (errors.length) throw new Error(`tasks file:\n- ${errors.join('\n- ')}`);
  return plan;
}

function findClaude() {
  if (process.env.CREW_CLAUDE) return JSON.parse(process.env.CREW_CLAUDE); // ["path", "arg", ...]
  if (!WIN) return ['claude'];
  const hits = spawnSync('where', ['claude'], { encoding: 'utf8' }).stdout?.split(/\r?\n/) ?? [];
  const exe = hits.find((p) => p.toLowerCase().endsWith('.exe'));
  if (!exe) throw new Error('claude.exe not found on PATH. Install the native build, or set CREW_CLAUDE to a JSON array such as ["C:\\\\path\\\\claude.exe"].');
  return [exe];
}

const children = new Set();
function killTree(child) {
  if (child.exitCode !== null || child.signalCode) return;
  if (WIN) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F']);
  else {
    try { process.kill(-child.pid, 'SIGTERM'); } catch { return; }
    setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* gone */ } }, 5000).unref();
  }
}

function run(cmd, args, { cwd, input, timeoutMs, shell = false, env }) {
  return new Promise((done) => {
    const child = spawn(cmd, args, { cwd, shell, env: { ...process.env, ...env }, detached: !WIN, windowsHide: true });
    children.add(child);
    let out = '', err = '', timedOut = false;
    const keep = (s, d) => (s + d).slice(-4_000_000);
    child.stdout.setEncoding('utf8').on('data', (d) => { out = keep(out, d); });
    child.stderr.setEncoding('utf8').on('data', (d) => { err = keep(err, d); });
    child.stdin.on('error', () => {});
    child.stdin.end(input ?? '');
    const timer = setTimeout(() => { timedOut = true; killTree(child); }, Math.max(1, timeoutMs));
    const finish = (code, extra = '') => { clearTimeout(timer); children.delete(child); done({ code, out, err: err + extra, timedOut }); };
    child.on('error', (e) => finish(-1, e.message));
    child.on('close', (code) => finish(code ?? -1));
  });
}

const tail = (s, n = 4000) => (s.length > n ? `...\n${s.slice(-n)}` : s);
const cell = (s) => String(s).replace(/[\t\r\n]+/g, ' ').slice(0, 500);

// Find a sibling plugin by the name in its manifest, because folder names differ by install:
//   clone: plugins/<name>   marketplace cache: <name>/<version>   Claude account: <id>
const pluginDirs = new Map();
export function pluginDir(name, from = PLUGIN) {
  const key = `${from}|${name}`;
  if (pluginDirs.has(key)) return pluginDirs.get(key);
  const nameOf = (d) => { try { return JSON.parse(readFileSync(join(d, '.claude-plugin/plugin.json'), 'utf8')).name; } catch { return null; } };
  const list = (d) => { try { return readdirSync(d).map((x) => join(d, x)); } catch { return []; } };
  const near = [...list(join(from, '..')), ...list(join(from, '../..', name))].filter((d) => nameOf(d) === name);
  if (!near.length) throw new Error(`The ${name} plugin is missing. Install it from the same place as crew.`);
  const dir = near.sort((x, y) => statSync(y).mtimeMs - statSync(x).mtimeMs)[0];
  pluginDirs.set(key, dir);
  return dir;
}

// `claude --agent` does not load the skills an agent lists (it only does so for subagents), so they are passed in as text.
export function skillsFor(agentName) {
  const [plugin, name] = agentName.split(':');
  const head = readFileSync(join(pluginDir(plugin), 'agents', `${name}.md`), 'utf8').split(/^---\s*$/m)[1];
  const list = [...(/^skills:\s*\r?\n((?:\s+- .*\r?\n?)+)/m.exec(head)?.[1] ?? '').matchAll(/- (\S+):(\S+)/g)];
  return list.map(([, p, s]) => {
    const dir = join(pluginDir(p), 'skills', s);
    return `# Skill ${s} (files in ${dir})\n${readFileSync(join(dir, 'SKILL.md'), 'utf8').replace(/^---[\s\S]*?\n---\s*\n/, '')}`;
  }).join('\n\n');
}

function createRun({ repo, plan, deadline, log = console.log }) {
  const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }).trim();
  repo = git(repo, 'rev-parse', '--show-toplevel');
  git(repo, 'config', 'user.email');
  const claude = findClaude();
  const t0 = new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  const runId = `${t0.getFullYear()}${p2(t0.getMonth() + 1)}${p2(t0.getDate())}-${p2(t0.getHours())}${p2(t0.getMinutes())}${p2(t0.getSeconds())}`;
  const home = join(dirname(repo), `${basename(repo)}-crew`, runId);
  mkdirSync(join(home, 'logs'), { recursive: true });
  const decisions = join(home, 'decisions.tsv');
  writeFileSync(decisions, 'time\ttask\tby\tresult\tdetail\n');
  const ctx = { repo, plan, deadline, git, t0, runId, home, base: git(repo, 'rev-parse', '--verify', `${plan.base ?? 'HEAD'}^{commit}`), spent: 0, halt: null, results: [], calls: 0 };
  let reserved = 0, agentErrors = 0;

  ctx.note = (task, by, result, detail = '') => {
    appendFileSync(decisions, [new Date().toISOString(), task, by, result, cell(detail)].join('\t') + '\n');
    log(`[${new Date().toTimeString().slice(0, 5)}] ${task} ${by}: ${result}${detail ? ` - ${cell(detail).slice(0, 140)}` : ''}`);
  };

  // Load these exact copies, so a run does not depend on how or where the plugins are enabled.
  const plugins = [...['core', 'guard', 'bugfix'].map((n) => pluginDir(n)), PLUGIN].flatMap((d) => ['--plugin-dir', d]);
  const skillFiles = new Map();
  const skillFile = (name) => {
    if (!skillFiles.has(name)) {
      const f = join(home, 'logs', `skills-${name.replace(':', '-')}.md`);
      writeFileSync(f, `You work by these skills. Where one says to ask your human partner, report to the chief instead.\n\n${skillsFor(name)}`);
      skillFiles.set(name, f);
    }
    return skillFiles.get(name);
  };

  // r collects cost for a task. schema: structured answer wanted.
  ctx.agent = async (r, name, cwd, prompt, allow, until, schema) => {
    const cap = Math.min(plan.perCallUsd, plan.budgetUsd - ctx.spent - reserved);
    if (cap < 0.05) { ctx.halt ??= `budget of $${plan.budgetUsd} is used up`; return { error: ctx.halt }; }
    const args = [...claude.slice(1), '-p', ...plugins, '--agent', name, '--append-system-prompt-file', skillFile(name), '--output-format', 'json', '--max-budget-usd', cap.toFixed(2),
      '--permission-prompts', 'none', '--permission-mode', EDITORS.has(name) ? 'acceptEdits' : 'dontAsk'];
    const model = plan.models?.[name.split(':')[1]];
    if (model) args.push('--model', model);
    if (schema) args.push('--json-schema', JSON.stringify(schema));
    if (allow.length) args.push('--allowedTools', ...allow);
    reserved += cap;
    const x = await run(claude[0], args, { cwd, input: prompt, env: { CREW_RUN: '1' }, timeoutMs: until - Date.now() });
    reserved -= cap;
    writeFileSync(join(home, 'logs', `${p2(++ctx.calls)}-${r.id}-${name.replace(':', '-')}.log`), `${x.out}\n--- stderr\n${x.err}`);
    let j = null;
    try { j = JSON.parse(x.out); } catch { /* handled below */ }
    const cost = j?.total_cost_usd ?? (x.timedOut ? cap : 0); // killed calls report nothing: assume the cap
    ctx.spent += cost; r.cost += cost;
    if (x.timedOut) return { timedOut: true };
    if (!j || j.is_error || x.code !== 0) {
      const capped = String(j?.subtype).startsWith('error_max');
      if (!capped && ++agentErrors >= 2) ctx.halt ??= 'two agent calls in a row failed to run (sign-in, usage limit or network)';
      return { error: tail(j?.result || j?.subtype || x.err || `exit code ${x.code}`, 500) };
    }
    agentErrors = 0;
    if (schema && !j.structured_output) return { error: 'it gave no structured answer' };
    return j;
  };

  ctx.command = (cmd, cwd, until) => run(cmd, [], { cwd, shell: true, env: { CREW_REPO: repo }, timeoutMs: Math.min(plan.checkTimeoutMin * MIN, until - Date.now()) });
  ctx.checks = async (id, cmds, cwd, until, label) => {
    const res = [];
    for (const cmd of new Set(cmds)) {
      const x = await ctx.command(cmd, cwd, until);
      const ok = x.code === 0 && !x.timedOut;
      res.push({ cmd, ok, out: tail(x.out + x.err) });
      ctx.note(id, label, ok ? 'pass' : x.timedOut ? 'timeout' : 'fail', cmd);
      if (!ok) break;
    }
    const bad = res.find((c) => !c.ok);
    return { ok: !bad, failed: bad?.cmd, text: res.map((c) => `$ ${c.cmd}\n[${c.ok ? 'passed' : 'FAILED'}]\n${c.out}`).join('\n\n') };
  };
  ctx.setup = async (cwd, until) => {
    for (const cmd of plan.setup) {
      const x = await ctx.command(cmd, cwd, until);
      if (x.code !== 0) return `setup failed: ${cmd}: ${tail(x.err || x.out, 300)}`;
    }
    return git(cwd, 'status', '--porcelain') ? 'setup changed tracked files or left files that are not git-ignored' : null;
  };
  ctx.clean = (dir, sha) => { git(dir, 'reset', '-q', '--hard', sha); git(dir, 'clean', '-fdq'); };
  // A verdict counts only for the exact commit, and only if the reviewer left it alone.
  ctx.review = async (r, name, dir, sha, prompt, allow, until) => {
    ctx.clean(dir, sha);
    const v = await ctx.agent(r, name, dir, prompt, allow, until, VERDICT);
    if (v.timedOut || v.error) return v;
    if (git(dir, 'rev-parse', 'HEAD') !== sha || git(dir, 'status', '--porcelain')) { ctx.clean(dir, sha); return { error: 'it changed files, so its verdict does not count' }; }
    ctx.note(r.id, name, v.structured_output.verdict, v.structured_output.summary);
    return v.structured_output;
  };
  const stopAll = (why) => { ctx.halt = why; for (const c of children) killTree(c); };
  const onSig = () => stopAll('stopped by you');
  process.on('SIGINT', onSig); process.on('SIGTERM', onSig);
  ctx.close = () => { process.off('SIGINT', onSig); process.off('SIGTERM', onSig); };
  return ctx;
}

async function runTasks(ctx, tasks, base, prefix = '') {
  const { git, plan, repo, home, runId, deadline, note } = ctx;
  const results = tasks.map((t) => ({ id: t.id, title: t.title ?? t.id, done: t.done, after: t.after, ...route(t), status: 'WAITING', detail: '', cost: 0, attempts: 0, evidence: [] }));
  ctx.results.push(...results);
  const byId = new Map(results.map((r) => [r.id, r]));

  async function task(t, r) {
    const parent = t.after ? byId.get(t.after) : null;
    if (parent && parent.status !== 'PASSED') return ['BLOCKED', `depends on ${t.after}, which is ${parent.status}`];
    const end = Math.min(Date.now() + (t.timeboxMin ?? plan.timeboxMin) * MIN, deadline.getTime());
    const from = parent ? parent.sha : base;
    r.branch = `crew/${runId}/${prefix}${t.id}`;
    r.dir = join(home, `${prefix}${t.id}`);
    r.from = from;
    git(repo, 'worktree', 'add', '-q', '-b', r.branch, r.dir, from);
    note(t.id, 'coordinator', r.size, `${r.why}; ${r.agents.join(' > ')}; until ${new Date(end).toTimeString().slice(0, 5)}`);

    const commit = (msg) => {
      git(r.dir, 'add', '-A');
      if (git(r.dir, 'status', '--porcelain')) git(r.dir, 'commit', '-q', '-m', msg);
      r.sha = git(r.dir, 'rev-parse', 'HEAD');
      return r.sha !== from;
    };
    const outOfTime = () => {
      try { if (commit(`wip(crew): ${t.id} stopped at its time box`)) return ['TIMEBOX', 'partial work is committed on the branch, not verified']; } catch (e) { return ['TIMEBOX', `partial work is uncommitted in ${r.dir}: ${cell(e.message)}`]; }
      return ['TIMEBOX', 'stopped before any change'];
    };

    const bad = await ctx.setup(r.dir, end);
    if (bad) return ['BLOCKED', bad];
    if (plan.baseline) r.greenBefore = (await ctx.checks(r.id, t.done, r.dir, end, 'baseline')).ok;

    const allChecks = [...t.done, ...plan.regression];
    const allow = [...allChecks.map((c) => `Bash(${c})`), ...(WIN ? allChecks.map((c) => `PowerShell(${c})`) : []), ...plan.allow, ...(t.allow ?? [])];
    let brief = `Task: ${r.title}\n\n${t.prompt}\n\nFinish condition, all of these must exit 0:\n${allChecks.map((c) => `- ${c}`).join('\n')}${t.accept ? `\n\nAlso required:\n${t.accept}` : ''}`;
    const builder = r.agents.find((a) => Object.values(ROLES).includes(a));
    let feedback = '', last = '', hints = '';

    for (const name of r.agents.slice(0, r.agents.indexOf(builder))) {
      const x = await ctx.agent(r, name, r.dir, brief, allow, Date.now() + (end - Date.now()) * 0.3);
      if (x.timedOut) return outOfTime();
      if (x.error) return ['BLOCKED', `${name} did not finish: ${x.error}`];
      note(t.id, name, 'done', x.result);
      if (name === 'bugfix:reproducer') {
        const no = /^\W*(NOT REPRODUCED|BLOCKED)\b(.*)$/m.exec(x.result ?? '');
        if (no) { commit(`wip(crew): ${t.id} not reproduced`); return ['BLOCKED', `${no[1]}${no[2]}`]; }
        commit(`Reproduce: ${r.title}`);
        if ((await ctx.checks(r.id, t.done, r.dir, end, 'reproduction')).ok) return ['BLOCKED', 'the finish condition passes without a fix, so the bug is not reproduced'];
      } else ctx.clean(r.dir, git(r.dir, 'rev-parse', 'HEAD'));
      hints += `\n\nFrom ${name}:\n${tail(x.result ?? '', 6000)}`;
    }

    while (r.attempts < plan.maxAttempts) {
      if (ctx.halt) return ['BLOCKED', ctx.halt];
      if (end - Date.now() < 1000) return outOfTime();
      r.attempts++;
      // Keep a fifth of what is left for checks and review.
      const buildUntil = Date.now() + (end - Date.now()) * 0.8;
      const before = git(r.dir, 'rev-parse', 'HEAD');
      const b = await ctx.agent(r, builder, r.dir, `${brief}${hints}\n\nYou have until ${new Date(buildUntil).toTimeString().slice(0, 5)}.${feedback}`, allow, buildUntil);
      if (b.timedOut) return outOfTime();
      if (b.error) { commit(`wip(crew): ${t.id} builder stopped`); return ['BLOCKED', `${builder} did not finish: ${b.error}`]; }
      note(t.id, builder, `attempt ${r.attempts}`, b.result);
      const stuck = /^BLOCKED:\s*(.+)$/m.exec(b.result ?? '');
      if (stuck) { commit(`wip(crew): ${t.id} blocked`); return ['BLOCKED', stuck[1]]; }

      try { commit(`${r.title}\n\nBuilt by crew run ${runId}, attempt ${r.attempts}`); } catch (e) {
        last = 'commit was refused'; feedback = `\n\nThe commit was refused by a git hook. Fix the cause:\n${tail(String(e.stderr || e.message))}`;
        note(t.id, 'commit', 'refused', e.stderr || e.message); continue;
      }
      if (r.sha === before) { last = 'the builder changed nothing'; feedback = `${feedback}\n\nYour previous attempt changed no files. Make the change, or answer BLOCKED: with the reason.`; continue; }

      // Every attempt reruns every check, so a fix cannot quietly break an earlier one.
      const c = await ctx.checks(r.id, allChecks, r.dir, end, `check ${r.attempts}`);
      if (Date.now() >= end) return outOfTime();
      if (!c.ok) { last = `failed: ${c.failed}`; feedback = `\n\nA previous attempt is already committed on this branch, and it failed:\n${c.text}`; continue; }

      let rejected = null;
      const evidence = [];
      for (const name of r.agents.filter((a) => REVIEWERS.has(a))) {
        const v = await ctx.review(r, name, r.dir, r.sha, `${brief}\n\nReview commit ${r.sha}. See the change with: git diff ${from} ${r.sha}\n${name === 'crew:verifier' ? '' : 'Judge only security. PASS means you found no exploitable problem this change adds.\n'}\nThe coordinator already ran the checks:\n${c.text}`, allow, end);
        if (v.timedOut) return outOfTime();
        if (v.error) return ['BLOCKED', `${name}: ${v.error}`];
        if (v.verdict === 'BLOCKED') return ['BLOCKED', v.summary];
        evidence.push(...v.evidence);
        last = v.summary;
        if (v.verdict === 'FAIL') { rejected = v; break; }
      }
      if (!rejected) { r.evidence = evidence; return ['PASSED', last || 'all checks passed; small task, so no separate reviewer']; }
      feedback = `\n\nA previous attempt is already committed on this branch. An independent reviewer rejected it:\n${rejected.findings.map((f) => `- ${f}`).join('\n')}`;
    }
    return ['FAILED', `${last} after ${r.attempts} attempts`];
  }

  const running = new Map();
  while (true) {
    for (const [i, t] of tasks.entries()) {
      const r = results[i];
      if (r.status !== 'WAITING' || running.size >= plan.parallel) continue;
      if (t.after && ['WAITING', 'RUNNING'].includes(byId.get(t.after).status)) continue;
      if (ctx.halt || deadline - Date.now() < (plan.minStartMin ?? 5) * MIN) { r.status = 'NOT_STARTED'; r.detail = ctx.halt ?? 'too close to the deadline'; continue; }
      r.status = 'RUNNING';
      running.set(r.id, task(t, r).catch((e) => ['BLOCKED', `runner error: ${cell(e.stderr || e.message)}`]).then(([s, d]) => {
        if (ctx.halt === 'stopped by you' && s !== 'PASSED') d = `${ctx.halt}. ${d}`;
        r.status = s; r.detail = d; running.delete(r.id); note(r.id, 'coordinator', s, d); writeReport(ctx);
      }));
    }
    if (running.size) await Promise.race(running.values());
    else if (!results.some((r) => r.status === 'WAITING')) break;
  }
  return results;
}

export async function crew(opts) {
  const ctx = createRun(opts);
  try {
    await runTasks(ctx, opts.plan.tasks, ctx.base);
    return { results: ctx.results, spent: ctx.spent, halt: ctx.halt, home: ctx.home, report: writeReport(ctx) };
  } finally { ctx.close(); }
}

// Combine passed work one task at a time and rerun everything after each step. What breaks the rest is left out.
async function integrate(ctx, passed, base, round) {
  const { git, repo, home, runId, note, deadline, plan } = ctx;
  const branch = `crew/${runId}/result-${round}`, dir = join(home, `result-${round}`);
  git(repo, 'worktree', 'add', '-q', '-b', branch, dir, base);
  const out = { branch, dir, sha: base, dropped: [], blocked: await ctx.setup(dir, deadline) };
  if (out.blocked) return out;
  const cmds = [...(ctx.doneSoFar ?? [])];
  const droppedIds = new Set();
  for (const r of passed) {
    const drop = (why) => { ctx.clean(dir, out.sha); droppedIds.add(r.id); r.detail = `passed alone, but ${why}`; r.status = 'CONFLICT'; out.dropped.push(`${r.title}: ${r.detail}`); note(r.id, 'integration', 'left out', why); };
    if (droppedIds.has(r.after)) { drop(`it needs ${r.after}, which was left out`); continue; }
    try { git(dir, 'merge', '-q', '--no-ff', '-m', `Combine: ${r.title}`, r.branch); } catch { try { git(dir, 'merge', '--abort'); } catch { /* nothing to abort */ } drop('it conflicts with another task'); continue; }
    const c = await ctx.checks(r.id, [...cmds, ...r.done, ...plan.regression], dir, deadline, 'retest all');
    if (!c.ok) { drop(`together with the others this fails: ${c.failed}`); continue; }
    ctx.clean(dir, 'HEAD');
    out.sha = git(dir, 'rev-parse', 'HEAD');
    cmds.push(...r.done);
  }
  ctx.doneSoFar = cmds;
  return out;
}

export async function auto({ goal, ...opts }) {
  const plan = opts.plan = { ...loadPlan({ ...opts.plan, tasks: [{ id: 'x', prompt: 'x', done: ['x'] }] }), tasks: [] };
  const starts = [...SAFE, ...(plan.commands ?? [])];
  const ctx = createRun(opts);
  const { git, note, home, deadline } = ctx;
  const chief = { id: 'plan', cost: 0 };
  const finish = (outcome, why) => { ctx.outcome = outcome; ctx.why = why; note('goal', 'coordinator', outcome, why); return { outcome, why, results: ctx.results, spent: ctx.spent, halt: ctx.halt, home, result: ctx.result, plan: ctx.lastPlan, report: writeReport(ctx) }; };
  try {
    ctx.goal = goal;
    let base = ctx.base, findings = '', lastGap = 'nothing was finished';
    const desk = join(home, 'desk');
    git(ctx.repo, 'worktree', 'add', '-q', '--detach', desk, base);

    for (let round = 1; round <= (plan.maxRounds ?? 3); round++) {
      if (ctx.halt) return finish('STOPPED', ctx.halt);
      if (deadline - Date.now() < (plan.minStartMin ?? 5) * MIN) return finish('OUT_OF_TIME', lastGap);
      ctx.clean(desk, base);

      let p, refused = '';
      for (let tries = 0; tries < 2 && !p; tries++) {
        const x = await ctx.agent(chief, 'crew:chief', desk, `Goal from the user:\n${goal}\n\nTime left: ${Math.floor((deadline - Date.now()) / MIN)} minutes, ${plan.parallel} task(s) at a time. This is round ${round}.\nCommands may only begin with: ${starts.join(', ')}${findings}${refused}`, [], deadline, PLAN);
        if (x.timedOut) return finish('OUT_OF_TIME', 'the chief ran out of time while planning');
        if (x.error) return finish(ctx.halt ? 'STOPPED' : 'NEEDS_YOU', `the chief could not plan: ${x.error}`);
        const d = x.structured_output;
        // Copy known fields only: a plan written by a model must not grant itself tools or settings.
        d.tasks = d.tasks.map(({ id, title, prompt, accept, done, role, kind, after, timeboxMin, facts }) => ({ id, title, prompt, accept, done, role, kind, after: after || undefined, timeboxMin, facts }));
        const unsafe = [...d.tasks.flatMap((t) => t.done), ...d.regression].filter((c) => !isSafe(c, starts));
        try {
          if (unsafe.length) throw new Error(`these commands are not allowed: ${unsafe.join(' ; ')}`);
          if (d.tasks.length) loadPlan({ ...plan, tasks: d.tasks });
          p = d;
        } catch (e) { refused = `\n\nYour last plan was refused: ${e.message}`; note('plan', 'coordinator', 'refused', e.message); }
      }
      if (!p) return finish('NEEDS_YOU', 'the chief could not write a plan with allowed commands. Add your test command to "commands" in the config file.');
      ctx.lastPlan = ctx.lastPlan ? { ...p, requirements: ctx.lastPlan.requirements, scope: ctx.lastPlan.scope } : p; // the finish line does not move between rounds
      note('plan', 'crew:chief', p.feasibility.verdict, `${p.tasks.length} tasks. ${p.feasibility.reasons.join(' ')}`);
      if (p.feasibility.verdict === 'NO' || !p.tasks.length) return finish('NEEDS_YOU', [...p.feasibility.missing, ...p.feasibility.reasons].join('; ') || 'the chief found nothing it could do');

      // A regression command that already fails cannot judge new work.
      if (round === 1) {
        const bad = await ctx.setup(desk, deadline);
        if (bad) return finish('NEEDS_YOU', bad);
        plan.regression = [];
        ctx.alreadyBroken = [];
        for (const c of new Set(p.regression)) ((await ctx.checks('goal', [c], desk, deadline, 'before any work')).ok ? plan.regression : ctx.alreadyBroken).push(c);
      }

      const results = await runTasks(ctx, p.tasks, base, `r${round}-`);
      const passed = results.filter((r) => r.status === 'PASSED');
      const open = () => results.filter((r) => r.status !== 'PASSED').map((r) => `${r.title}: ${r.status}, ${r.detail}`);
      let gaps = [];
      if (passed.length) {
        const i = await integrate(ctx, passed, base, round);
        if (i.blocked) return finish('NEEDS_YOU', i.blocked);
        if (i.sha !== base) {
          ctx.result = { branch: i.branch, dir: i.dir, sha: i.sha };
          base = i.sha;
          const simple = round === 1 && results.length === 1 && results[0].size === 'small';
          if (simple) return finish('DONE', 'one small task; its checks passed');
          const all = [...new Set([...ctx.doneSoFar, ...plan.regression])];
          const v = await ctx.review(chief, 'crew:verifier', i.dir, i.sha, `Judge the whole goal, not one task.\n\nGoal:\n${goal}\n\nRequirements:\n${ctx.lastPlan.requirements.map((q, n) => `${n + 1}. ${q}`).join('\n')}\n\nOut of scope:\n${ctx.lastPlan.scope.out.map((q) => `- ${q}`).join('\n')}\n\nReview commit ${i.sha}. See everything with: git diff ${ctx.base} ${i.sha}\nThese commands passed on it:\n${all.map((c) => `- ${c}`).join('\n')}\n\nList every requirement that is not met as a finding.`, all.map((c) => `Bash(${c})`), deadline);
          if (v.timedOut) return finish('OUT_OF_TIME', 'the final review did not finish');
          if (v.error) return finish(ctx.halt ? 'STOPPED' : 'NEEDS_YOU', `final review: ${v.error}`);
          ctx.evidence = v.evidence;
          if (v.verdict === 'PASS') return finish('DONE', v.summary);
          if (v.verdict === 'BLOCKED') return finish('NEEDS_YOU', v.summary);
          gaps = v.findings;
        }
      }
      lastGap = [...gaps, ...open()].join('; ');
      // Escalation: workers report to the chief, and only the chief's "cannot be done" reaches the user.
      findings = `\n\nWork from earlier rounds is already in this checkout. Still open:\n${[...gaps, ...open()].map((g) => `- ${g}`).join('\n')}\nReassign, split or change the approach. Do not repeat a plan that failed. If the rest needs the user, answer NO and say exactly what is missing.`;
    }
    return finish('NEEDS_YOU', `still open after ${plan.maxRounds ?? 3} rounds: ${lastGap}`);
  } catch (e) { return finish('NEEDS_YOU', `runner error: ${cell(e.stderr || e.message)}`); } finally { ctx.close(); }
}

function writeReport(ctx) {
  const { home, repo, runId, deadline, t0, results, spent, halt, plan, goal, lastPlan: p } = ctx;
  const n = (s) => results.filter((r) => r.status === s).length;
  const q = (s) => `"${s}"`;
  const list = (h, xs) => (xs?.length ? [`**${h}**`, '', ...xs.map((x) => `- ${x}`), ''] : []);
  const lines = [`# Crew run ${runId}`, ''];
  if (goal) lines.push(`**Outcome: ${ctx.outcome ?? 'running'}**${ctx.why ? ` ${ctx.why}` : ''}`, '', `Goal: ${goal}`, '');
  lines.push(`${n('PASSED')} of ${results.length} tasks passed. Started ${t0.toLocaleString()}, deadline ${deadline.toLocaleString()}, written ${new Date().toLocaleString()}.`,
    `Estimated spend $${spent.toFixed(2)} of $${plan.budgetUsd}. Nothing was merged into your branches or pushed.`, ...(halt ? ['', `**Stopped early:** ${halt}`] : []), '');
  if (p) lines.push(...list('Requirements', p.requirements), ...list('In scope', p.scope.in), ...list('Out of scope', p.scope.out), ...list(`Feasibility: ${p.feasibility.verdict}`, p.feasibility.reasons), ...list('Missing', p.feasibility.missing), ...list('Left for you', p.left_out), ...list('Already failing before any work', ctx.alreadyBroken));
  if (ctx.result) lines.push('## Combined result', '', ...(ctx.evidence ?? []).map((e) => `- ${e}`), '', '```', `git -C ${q(repo)} diff ${ctx.base.slice(0, 12)} ${ctx.result.branch}`, '```', '');
  if (results.length) lines.push('| Task | Size | Agents | Status | Tries | Cost | Note |', '|---|---|---|---|---|---|---|',
    ...results.map((r) => `| ${r.id} | ${r.size} | ${r.agents.map((a) => a.split(':')[1]).join(' > ')} | ${r.status} | ${r.attempts} | $${r.cost.toFixed(2)} | ${cell(r.detail).replaceAll('|', '\\|')} |`), '');
  for (const r of results.filter((x) => x.sha && x.sha !== x.from)) {
    lines.push(`## ${r.title} (${r.status})`, '', ...(r.greenBefore ? ['> The finish condition already passed before any work, so on its own it proves little here.', ''] : []),
      ...r.evidence.map((e) => `- ${e}`), ...(r.evidence.length ? [''] : []), '```', `git -C ${q(repo)} diff ${r.from.slice(0, 12)} ${r.branch}`, `git -C ${q(repo)} worktree remove --force ${q(r.dir)}`, '```', '');
  }
  const file = join(home, 'REPORT.md');
  writeFileSync(file, lines.join('\n'));
  return file;
}

const HELP = `crew.mjs auto "<goal or file.md>" (--for 6h | --until 06:30) [--repo path] [--config crew.config.json]
crew.mjs run <tasks.json> (--for 6h | --until 06:30) [--repo path] [--check]
crew.mjs size --files 3 --areas 1 --unknowns 0 [--risk money,auth] [--kind bug] [--role backend]`;

async function main(argv) {
  const o = { repo: process.cwd(), _: [] };
  const known = ['for', 'until', 'repo', 'config', 'files', 'areas', 'unknowns', 'risk', 'kind', 'role'];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--check') o.check = true;
    else if (a.startsWith('--') && known.includes(a.slice(2)) && argv[i + 1] !== undefined) o[a.slice(2)] = argv[++i];
    else if (a.startsWith('-')) throw new Error(`Unexpected argument ${a}\n${HELP}`);
    else o._.push(a);
  }
  const [mode, what] = o._;
  if (mode === 'size') {
    const facts = { files: +o.files, areas: +o.areas, unknowns: +o.unknowns, risk: o.risk?.split(',').filter(Boolean) ?? [] };
    loadPlan({ tasks: [{ id: 'x', prompt: 'x', done: ['x'], role: o.role, facts }] });
    const r = route({ facts, kind: o.kind, role: o.role });
    console.log(`${r.size} (${r.why})\n${r.size === 'small' && r.agents.length === 1 ? 'do it yourself, no other agents' : r.agents.join(' > ')}`);
    return 0;
  }
  if (!['auto', 'run'].includes(mode) || !what || o._.length > 2) throw new Error(HELP);
  const deadline = parseDeadline(o);
  if (mode === 'auto') {
    const goal = /\.(md|txt)$/i.test(what) && existsSync(what) ? readFileSync(what, 'utf8') : what;
    const r = await auto({ goal, repo: resolve(o.repo), deadline, plan: o.config ? JSON.parse(readFileSync(o.config, 'utf8')) : {} });
    console.log(`\n${r.outcome}: ${r.why}\nReport: ${r.report}`);
    return r.outcome === 'DONE' ? 0 : 1;
  }
  const plan = loadPlan(JSON.parse(readFileSync(what, 'utf8')));
  if (o.check) {
    const total = plan.tasks.reduce((s, t) => s + (t.timeboxMin ?? plan.timeboxMin), 0);
    console.log(`${plan.tasks.length} tasks, ${plan.parallel} at a time, up to $${plan.budgetUsd}. Deadline ${deadline.toLocaleString()}.`);
    console.log(`Time boxes add up to ${total} min; you have about ${Math.floor(((deadline - Date.now()) / MIN) * plan.parallel)} min of agent time.`);
    for (const t of plan.tasks) { const r = route(t); console.log(`- ${t.id}${t.after ? ` (after ${t.after})` : ''}: ${r.size}, ${r.agents.join(' > ')}\n    ${[...t.done, ...plan.regression].join('\n    ')}`); }
    return 0;
  }
  const r = await crew({ repo: resolve(o.repo), plan, deadline });
  console.log(`\nReport: ${r.report}`);
  return r.results.every((x) => x.status === 'PASSED') ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main(process.argv.slice(2)).then((c) => { process.exitCode = c; }, (e) => { console.error(e.message); process.exitCode = 2; });
}
