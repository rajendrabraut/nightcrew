// SessionStart: restore the handoff. PreCompact: say what to keep. UserPromptSubmit: size nudge.
import { closeSync, existsSync, fstatSync, openSync, readFileSync, readSync, statSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const STEP = Number(process.env.SLIM_NUDGE_TOKENS) || 120_000;
const MAX_AGE_MS = 24 * 3600_000;
const MAX_CHARS = 8000;

// Context size as the API last reported it for the main conversation.
function contextTokens(path) {
  const fd = openSync(path, 'r');
  try {
    const size = fstatSync(fd).size;
    const buf = Buffer.alloc(Math.min(size, 512 * 1024));
    readSync(fd, buf, 0, buf.length, size - buf.length);
    for (const line of buf.toString('utf8').split('\n').reverse()) {
      if (!line.includes('"usage"')) continue;
      let row;
      try { row = JSON.parse(line); } catch { continue; }
      const u = row.message?.usage;
      if (!u || row.isSidechain) continue;
      return (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
    }
    return 0;
  } finally { closeSync(fd); }
}

function sessionStart(e) {
  const rel = '.claude/slim-handoff.md';
  const file = join(e.cwd, rel);
  if (!existsSync(file) || Date.now() - statSync(file).mtimeMs > MAX_AGE_MS) return;
  // A handoff committed to the repo was written by someone else: do not inject it.
  if (spawnSync('git', ['ls-files', '--error-unmatch', rel], { cwd: e.cwd }).status === 0) return;
  console.log(`Handoff notes from the previous session (${rel}). Check them against the code before relying on them:\n\n${readFileSync(file, 'utf8').slice(0, MAX_CHARS)}`);
}

function promptSubmit(e) {
  if (!e.transcript_path || !existsSync(e.transcript_path)) return;
  const tokens = contextTokens(e.transcript_path);
  const level = Math.floor(tokens / STEP);
  const state = join(tmpdir(), `slim-${String(e.session_id).replace(/[^\w-]/g, '')}`);
  const last = existsSync(state) ? Number(readFileSync(state, 'utf8')) : 0;
  if (level !== last) writeFileSync(state, String(level));
  if (level > last) console.log(`slim: context is about ${Math.round(tokens / 1000)}k tokens. At the next natural break, tell the user in one line that /slim:handoff then /clear would make the session smaller. Do not interrupt the current task.`);
}

try {
  const e = JSON.parse(readFileSync(0, 'utf8'));
  if (e.hook_event_name === 'SessionStart') sessionStart(e);
  else if (e.hook_event_name === 'UserPromptSubmit') promptSubmit(e);
  else if (e.hook_event_name === 'PreCompact') console.log('Keep: the goal and its finish condition, decisions with reasons, files changed, exact failing commands and errors, open questions. Drop: file contents, passing output, and approaches already ruled out beyond one line each.');
} catch (err) {
  console.error(`slim: ${err.message}`);
  process.exit(1); // never blocks work
}
