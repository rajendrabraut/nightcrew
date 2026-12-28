#!/usr/bin/env node
// Adds AGENTS.md to your own rules files, inside markers. Your other text is kept. Run again to update.
// node scripts/install-rules.mjs --global          -> ~/.claude/CLAUDE.md and ~/.codex/AGENTS.md
// node scripts/install-rules.mjs C:\src\my-app     -> AGENTS.md and CLAUDE.md in that project
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const START = '<!-- nightcrew:start -->', END = '<!-- nightcrew:end -->';
const rules = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'AGENTS.md'), 'utf8').trim();

function put(file, body) {
  const old = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const block = `${START}\n${body}\n${END}`;
  const a = old.indexOf(START), b = old.indexOf(END);
  if ((a < 0) !== (b < 0) || b < a) throw new Error(`${file} has a broken nightcrew block. Remove the marker lines and run this again.`);
  const text = a >= 0 ? old.slice(0, a) + block + old.slice(b + END.length) : `${old.trimEnd()}${old.trim() ? '\n\n' : ''}${block}\n`;
  if (text === old) return console.log(`unchanged ${file}`);
  mkdirSync(dirname(file), { recursive: true });
  if (old) writeFileSync(`${file}.bak`, old);
  writeFileSync(file, text);
  console.log(`updated ${file}${old ? ' (previous version in .bak)' : ''}`);
}

const target = process.argv[2];
try {
  if (target === '--global') {
    put(join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), 'CLAUDE.md'), rules);
    put(join(process.env.CODEX_HOME ?? join(homedir(), '.codex'), 'AGENTS.md'), rules);
  } else if (target && existsSync(target) && statSync(target).isDirectory()) {
    put(join(resolve(target), 'AGENTS.md'), rules);
    const c = join(resolve(target), 'CLAUDE.md');
    if (!existsSync(c) || !/^@AGENTS\.md\s*$/m.test(readFileSync(c, 'utf8'))) put(c, '@AGENTS.md');
  } else throw new Error('Usage: node scripts/install-rules.mjs --global | <project folder>');
} catch (e) { console.error(e.message); process.exitCode = 1; }
