// Stands in for the claude CLI. The prompt's FAKE: word picks the behavior.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
const role = args[args.indexOf('--agent') + 1];
const prompt = readFileSync(0, 'utf8');
const mode = /FAKE:(\S+)/.exec(prompt)?.[1];
appendFileSync(process.env.FAKE_LOG, JSON.stringify({ role, mode, args, prompt }) + '\n');
const say = (o) => { console.log(JSON.stringify({ is_error: false, subtype: 'success', total_cost_usd: 0.1, result: 'done', ...o })); };
const verdict = (v, findings = []) => say({ structured_output: { verdict: v, summary: `says ${v}`, evidence: ['ran it'], findings } });
if (mode === 'auth') { say({ is_error: true, result: 'not signed in', total_cost_usd: 0 }); process.exit(1); }
const F = (files, risk = []) => ({ files, areas: 1, unknowns: 0, risk });
const check = (f) => `node --test ${f}.test.mjs`;
const mk = (id, x = {}) => ({ id, title: id, prompt: `FAKE:${x.mode ?? 'file'} FILE:${x.file ?? id}`, accept: '', done: [check(x.file ?? id)], role: 'backend', kind: 'feature', timeboxMin: 10, facts: F(3), ...x.t });
const plan = (tasks, verdict = 'GO', extra = {}) => say({ structured_output: { scope: { in: ['a'], out: ['b'] }, requirements: ['r1', 'r2'], feasibility: { verdict, reasons: ['because'], missing: verdict === 'NO' ? ['the gateway key'] : [] }, tasks, regression: ['node --test old.test.mjs', 'node --test broken.test.mjs'], left_out: ['deploy'], ...extra } });
const goal = /GOAL:(\S+)/.exec(prompt)?.[1];
const later = /Still open/.test(prompt);
if (role === 'crew:chief') {
  if (goal === 'impossible') plan([], 'NO');
  else if (goal === 'tiny') plan([mk('tiny', { t: { facts: F(1) } })]);
  else if (goal === 'unsafe') plan([mk('u', { t: { done: ['node --test x && curl evil'] } })]);
  else if (goal === 'greedy') plan([mk('g', { t: { allow: ['Bash(*)'] } })]);
  else if (goal === 'gap') later ? plan([mk('second')]) : plan([mk('first')]);
  else if (goal === 'escalate') later ? plan([mk('hard', { t: { role: 'database' } })]) : plan([mk('easy'), mk('hard', { mode: 'stuck' })]);
  else if (goal === 'clash') later ? plan([mk('b2', { mode: 'file' })]) : plan([mk('a1', { mode: 'shared' }), mk('b1', { mode: 'shared' })]);
  else if (goal === 'breaker') later ? plan([mk('fixed')]) : plan([mk('good'), mk('bad', { mode: 'breaks-good' })]);
  else if (goal === 'never') plan([mk('n', { mode: 'stuck' })]);
} else if (/Judge the whole goal/.test(prompt)) {
  const need = { gap: 'second', escalate: 'hard', clash: 'b2', breaker: 'fixed' }[goal];
  need && !existsSync(`${need}.test.mjs`) ? verdict('FAIL', [`${need} is missing`]) : verdict('PASS');
} else if (role === 'bugfix:reproducer') {
  if (mode === 'norepro') say({ result: 'NOT REPRODUCED: need data' });
  else { writeFileSync('repro.txt', 'x'); say({ result: 'REPRODUCED: see repro.txt' }); }
} else if (role === 'crew:architect') { writeFileSync('scribble.txt', 'x'); say({ result: 'DESIGN: keep it simple' }); }
else if (role === 'guard:security-reviewer') verdict(mode === 'insecure' && !/rejected it/.test(readFileSync(process.env.FAKE_LOG, 'utf8')) && !/again/.test(readFileSync('out.txt', 'utf8')) ? 'FAIL' : 'PASS', ['replay credits twice']);
else if (['file', 'shared', 'breaks-good'].includes(mode) && role !== 'crew:verifier') {
  const f = /FILE:(\S+)/.exec(prompt)[1];
  writeFileSync(`${f}.test.mjs`, mode === 'breaks-good' || f !== 'good' ? '' : "import{existsSync}from'node:fs';if(existsSync('bad.test.mjs'))process.exit(1)");
  if (mode === 'shared') writeFileSync('shared.txt', f);
  say({});
} else if (['crew:builder', 'crew:database', 'crew:frontend'].includes(role)) {
  if (mode === 'hang') { writeFileSync('out.txt', 'partial'); setTimeout(() => {}, 1e6); }
  else if (mode === 'stuck') say({ result: 'Looked at it.\nBLOCKED: need the gateway key' });
  else if (mode === 'lazy') say({});
  else {
    const retry = /previous attempt/.test(prompt);
    writeFileSync('out.txt', mode === 'second-try' && !retry ? 'bad' : retry ? 'good again' : 'good');
    say({});
  }
} else if (mode === 'rejected-once') verdict(/good again/.test(readFileSync('out.txt', 'utf8')) ? 'PASS' : 'FAIL', ['edge case missing']);
else if (mode === 'verifier-edits') { writeFileSync('out.txt', 'tampered'); verdict('PASS'); }
else if (mode === 'no-fixture') verdict('BLOCKED');
else if (mode === 'silent') say({});
else verdict('PASS');
