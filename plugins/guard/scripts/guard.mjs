// PreToolUse hook. A seatbelt against accidents, not a security boundary:
// pattern matching can be bypassed, so keep real limits in permissions and DB roles.
import { readFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const SQL_CLIENT = /\b(sqlcmd|invoke-sqlcmd|mysql|psql|sqlite3)\b/i;

const RISKY = [
  [/\brm\s+(?=(?:-\S+\s+)*-\S*(?:r|R|-recursive))(?:-\S+\s+)*["']?(?:\/|~|\$HOME|\.\.?\/?|\*|[A-Za-z]:[\\/]?)["']?(?:\*)?(?=\s|$|[;&|])/, 'recursive delete of a root, home, current or parent folder'],
  [/\b(?:remove-item|ri|rd|rmdir|del)\b(?=.*(?:-recurse|\s\/s\b)).*\s["']?(?:[A-Za-z]:[\\/]?|~|\$HOME|\$env:USERPROFILE|\.{1,2}[\\/]?|\*)["']?(?=\s|$|;)/i, 'recursive delete of a drive, home, current or parent folder'],
  [/\bgit\s+(?:-C\s+\S+\s+)?push\b(?=[^;&|]*\s(?:--force(?!-with-lease)\b|-f\b|\+\S))/, 'force push'],
  [/\bgit\s+(?:-C\s+\S+\s+)?push\b/, 'publishes commits to the remote'],
  [/\bgit\s+(?:-C\s+\S+\s+)?merge\b(?!\s+--(?:abort|continue|ff-only)|-)/, 'merges a branch'],
  [/\bgh\s+(?:pr\s+merge|release\s+create|repo\s+(?:create|delete|edit|rename|archive))\b/, 'changes something on GitHub that others can see or that is hard to undo'],
  [/\bgit\s+(?:-C\s+\S+\s+)?(?:-c\s+\S+\s+)*clone\b|\bgh\s+repo\s+clone\b/, 'downloads code that may not be checked yet. Run /research:vet on it first'],
  [/\bplugin\s+marketplace\s+add\s+(?!["']?(?:\.|\/|[A-Za-z]:|~))/, 'adds a plugin source from the internet. Run /research:vet on it first'],
  [/\b(?:npm|pnpm|yarn|bun|pip3?|uv)\s+[^;&|]*(?:git\+|github:)/, 'installs a package straight from a repository. Run /research:vet on it first'],
  [/\bgit\s+(?:-C\s+\S+\s+)?(?:reset\s+--hard|clean\s+-\S*f)/, 'discards uncommitted work'],
  [/\b(?:curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod)\b[^;&]*\|\s*(?:sudo\s+)?(?:ba|z|da)?(?:sh|iex|invoke-expression)\b/i, 'runs a script straight from the internet'],
  [/\bdocker\s+(?:system|volume)\s+prune\b/, 'removes Docker data'],
  [/\bkubectl\s+delete\b/, 'deletes Kubernetes resources'],
  [/\bterraform\s+(?:destroy|apply\b.*-auto-approve)/, 'changes infrastructure without review'],
  [/\bdotnet\s+ef\s+database\s+(?:drop|update)\b/, 'changes a live database schema'],
  [/\b(?:format-volume|clear-disk|diskpart|mkfs\S*)\b/i, 'formats a disk'],
];

const SQL_RISKY = [
  [/\b(?:drop\s+(?:database|table|schema)|truncate\s+table)\b/i, 'drops or empties database objects'],
  [/\bdelete\s+(?:from\s+)?[\w.[\]]+(?![^;]*\bwhere\b)/i, 'DELETE without WHERE'],
  [/\bupdate\s+[\w.[\]]+\s+set\b(?![^;]*\bwhere\b)/i, 'UPDATE without WHERE'],
];

const SECRETS = [
  [/-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/, 'a private key'],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/, 'an AWS access key'],
  [/\b(?:ghp|gho|ghs|ghu|ghr)_[A-Za-z0-9]{36}\b|\bgithub_pat_[A-Za-z0-9_]{60,}/, 'a GitHub token'],
  [/\bsk-ant-[A-Za-z0-9_-]{20,}/, 'an Anthropic API key'],
  [/\bxox[abpr]-[A-Za-z0-9-]{10,}/, 'a Slack token'],
];
const CONN = /\b(?:password|pwd)\s*=\s*([^;"'\s]+)/gi;
const PLACEHOLDER = /^(?:\$|\{|<|%|#|\*|your|change|example|placeholder|xxx|test|dummy|@)/i;

export function check(tool, input = {}) {
  if (tool === 'Bash' || tool === 'PowerShell') {
    const cmd = String(input.command ?? '');
    const rules = SQL_CLIENT.test(cmd) ? [...RISKY, ...SQL_RISKY] : RISKY;
    const hit = rules.find(([re]) => re.test(cmd));
    return hit ? ['ask', `guard: ${hit[1]}`] : null;
  }
  const text = String(input.content ?? input.new_string ?? input.new_source ?? '');
  const hit = SECRETS.find(([re]) => re.test(text));
  if (hit) return ['deny', `guard: this text contains ${hit[1]}. Read it from user-secrets, an environment variable or a vault instead.`];
  if (/\b(?:server|data source|host|user id|uid)\s*=/i.test(text)) {
    for (const [, value] of text.matchAll(CONN)) {
      if (!PLACEHOLDER.test(value)) return ['deny', 'guard: this connection string has a real-looking password. Use dotnet user-secrets, an environment variable or a placeholder such as <password>.'];
    }
  }
  return null;
}

// realpath: through a folder link the two differ, and guard would silently do nothing.
if (import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    const e = JSON.parse(readFileSync(0, 'utf8'));
    const r = check(e.tool_name, e.tool_input);
    if (r) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: r[0], permissionDecisionReason: r[1] } }));
  } catch (err) {
    console.error(`guard could not check this call: ${err.message}`);
    process.exit(2); // fail closed
  }
}
