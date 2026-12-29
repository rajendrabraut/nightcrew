# nightcrew

A crew of Claude Code agents with one chain of command. You give a goal; the chief judges scope and feasibility, sizes the work, assigns agents by role, and tests until it is clean.

```
You
└─ chief                     scope, requirements, feasibility, assignment
   ├─ architect              designs large tasks only
   ├─ builder                backend and general work
   ├─ database               schema, procedures, queries
   ├─ frontend               React, React Native, web
   ├─ reproducer             makes a bug happen before anyone fixes it
   └─ reviewers              independent of the builders
      ├─ verifier            does the change really do its task?
      ├─ security-reviewer   auth, money, secrets, input
      ├─ auditor             whole-repo audits
      └─ inspector           code from the internet
scout                        finds facts for whoever asks
```

Workers cannot start other agents or approve their own work. Problems go up one level at a time: worker, chief, you.

**How many agents?** Agents report facts, and fixed rules in code decide:

| Size | When | Agents |
|---|---|---|
| small | up to 2 files, 1 area, no risk, no unknowns | one |
| medium | everything between | builder, then verifier |
| large | over 10 files, 3 or more areas, 3 or more unknowns, or over 5 files with several risks | split first; otherwise architect, builder, verifier |

A bug that is not small starts with the reproducer. Risk in auth, money, secrets or input adds the security reviewer.

**What every agent knows.** The `core` plugin holds the skills, and each agent loads the ones for its role: [Ponytail](https://github.com/DietrichGebert/ponytail) (all agents), [Superpowers](https://github.com/obra/superpowers) (test first, debug by cause, prove before claiming), and Lauren Tan's [pstack](https://github.com/cursor/plugins/tree/main/pstack) principles.

## Plugins

You can install any of them alone; `core` comes along by itself.

| Plugin | What you type | What it does |
|---|---|---|
| **slim** | `/slim:handoff`, `/slim:lean` | Saves a short handoff and reloads it after `/clear`. Nudges when the context passes 120k tokens. `scout` agent for wide searches on a cheap model. |
| **guard** | `/guard:review [path]` | Asks before destructive shell and SQL commands, blocks secrets from being written, reviews code for real attack paths. |
| **audit** | `/audit:repo [path]` | Four auditors (correctness, load, tests, lean), then a skeptic for each serious finding. Changes nothing. |
| **bugfix** | `/bugfix:fix <symptom>` | Failing reproduction first, then the root cause, then proof. |
| **research** | `/research:find <question>`, `/research:vet <repo link>` | Searches the web and GitHub. `vet` checks a repository in quarantine before it touches your PC, fixes what it can, then asks: proceed or not. |
| **ship** | `/ship:git` | Does the branch, commit, pull, push and merge work. Asks only before a push, pull request or merge. |
| **crew** | `/crew:route <request>`, `/crew:do <goal>`, `/crew:plan`, `/crew:verify-setup` | `route` picks the skill, agents and model for any request, skips steps that add nothing, and adapts to the tool it runs in. In Claude Code a one-line reminder at session start makes it run without being typed. `do` is the entry point for building work. `plan` writes a tasks file. `verify-setup` teaches agents to run your real app. |

## Install

Pick **one** way, so that nothing loads twice. The scripts and hooks need Git and Node 18+ on `PATH`.

**Claude account: chat, desktop app, Cowork and Claude Code.** Open Customize > Plugins ([link](https://claude.ai/customize/plugins)), choose Add > Add marketplace, enter `rajendrabraut/nightcrew`, then add all eight plugins. For a private repo, connect GitHub when asked and give the Claude GitHub App access to it. Claude Code gets the plugins at its next start.

**Claude Code only: terminal, desktop Code tab, VS Code.**

```
claude plugin marketplace add rajendrabraut/nightcrew
claude plugin install crew@nightcrew     # also installs core, guard and bugfix
claude plugin install research@nightcrew
claude plugin install ship@nightcrew
claude plugin install slim@nightcrew
claude plugin install audit@nightcrew
```

For a copy on disk, use its folder instead of `rajendrabraut/nightcrew`.

| | Skills | Agents | Safety hooks | Unattended runs |
|---|---|---|---|---|
| Claude Code (terminal, Code tab, VS Code) | yes | yes | yes | yes |
| Cowork | yes | yes | yes | no |
| Claude chat (web, desktop, mobile) | yes, one Claude plays all roles | no | no | no |
| Codex | yes (untested) | not confirmed | not confirmed | no |
| Antigravity | yes (untested) | not confirmed | not confirmed | no |
| OpenCode | yes | no | no | no |
| Other tools that read `AGENTS.md` | the working rules only | no | no | no |

### Codex, Antigravity and OpenCode

The Codex and Antigravity steps come from their official docs and are untested. The OpenCode step was tested with version 2.5.1.

**Codex** ([docs](https://developers.openai.com/codex/plugins/build)):

```
codex plugin marketplace add rajendrabraut/nightcrew
```

Then start `codex`, type `/plugins` and install the ones you want. Install `core` too, because the others use its skills.

**Antigravity** ([docs](https://antigravity.google/docs/migration/claude-code)): clone this repo, then import each plugin folder with the Antigravity CLI. In PowerShell:

```
Get-ChildItem nightcrew\plugins -Directory | ForEach-Object { agy plugin import $_.FullName }
```

**OpenCode** ([docs](https://opencode.ai/v2/docs/skills/)): clone this repo, add the full path of its `plugins` folder to `~/.config/opencode/opencode.json`, then restart OpenCode:

```json
{
  "skills": ["C:/src/nightcrew/plugins"]
}
```

In these tools, `crew:do`, `crew:plan` and `research:vet` may need the full path of their script, because they find it through a Claude Code variable. `crew.mjs auto` and `crew.mjs run` need Claude Code installed. Do not count on `guard` to stop a dangerous command there.

## Working rules for every project

[AGENTS.md](AGENTS.md) holds the rules: act and report, handle Git, ask only for permission, check internet code first. `CLAUDE.md` imports it.

```
node nightcrew/scripts/install-rules.mjs --global        # all your projects, Claude Code and Codex
node nightcrew/scripts/install-rules.mjs C:\src\my-app   # one project
```

It adds a marked block, keeps your own text and leaves a `.bak` copy.

## Check a GitHub link

`/research:vet owner/repo`, or without an agent: `node nightcrew/plugins/research/scripts/vet.mjs owner/repo`

It downloads one commit to `~/.nightcrew/quarantine` and only reads it. It looks for download-and-run code, credential access, antivirus tampering, autostart, hidden Unicode, install and build scripts, agent hooks, compiled files, and known vulnerabilities from [OSV](https://osv.dev) for pinned npm, NuGet and PyPI versions (package names and versions are sent to OSV).

`STOP` means strong warning signs, `REVIEW` means read the listed places, `INCOMPLETE` means a lookup failed. `NOTHING FOUND` is not proof of safety: a static check misses well-hidden code.

## Run on its own to a deadline

In your own terminal, from the repo:

```
node <path>/nightcrew/plugins/crew/scripts/crew.mjs auto "Your goal, or a goal.md file" --until 06:30 --config crew.config.json
```

1. The chief plans: scope, requirements, feasibility, tasks. If the goal is not feasible it stops and says what is missing.
2. Each task gets its own git worktree and the agents its size calls for. Every new attempt reruns every check.
3. Passed tasks are combined one by one, and after each one all earlier checks and the regression tests run again. Work that conflicts or breaks something is left out.
4. A fresh verifier judges the whole result against the requirements. Gaps, failures and blocks go back to the chief for another round (3 at most).

`crew.config.json` is optional; see [the example](examples/crew.config.json). In `auto` a model writes the check commands, so only plain test and build commands may run. Add your own beginnings in `commands`.

To decide the tasks yourself, use `/crew:plan` and then `crew.mjs run crew.tasks.json --until 06:30` (add `--check` first to see sizes and agents). Read its `setup`, `done` and `allow` commands before you start: they run without asking.

Results are in `<repo>-crew/<run>/`: `REPORT.md`, `decisions.tsv` (who did what) and full logs. The combined result is a branch named `crew/<run>/result-N`. Nothing is merged into your branches or pushed. Ctrl+C stops everything and still writes the report.

| Status | Meaning |
|---|---|
| PASSED | Your commands passed and the verifier found evidence for every requirement |
| FAILED | Attempts ran out |
| BLOCKED | Needs you: missing access, sign-in, or a decision |
| TIMEBOX | Time ran out. Partial work is on the branch, unverified |
| CONFLICT | Passed alone, but broke or conflicted with other work |
| NOT_STARTED | Too close to the deadline, budget used up, or the run was stopped |

To start it on a schedule in Windows (the PC must be on and you signed in):

```
schtasks /Create /TN nightcrew /SC ONCE /ST 23:30 /TR "node C:\src\nightcrew\plugins\crew\scripts\crew.mjs auto C:\src\app\goal.md --repo C:\src\app --until 06:30"
```

## Limits

- The deadline is a promise to stop, not a promise to finish.
- A worktree is not a sandbox. Test commands run code an agent just wrote, with your user's rights. Point tests at a disposable database, and do not keep production credentials on that machine.
- `guard` matches patterns, so it catches accidents, not a determined bypass. It sees shell commands and file edits made by Claude, not what a script does inside.
- Your own Claude Code allow rules and other plugins also apply in unattended runs.
- Tasks run one at a time by default. Raise `parallel` only if your tests do not share a database or port.
- Files that Git ignores (such as `appsettings.Development.json`) are not in a worktree. Copy them in `setup`; the original repo path is in the `CREW_REPO` environment variable.
- The budget uses Claude Code's own cost estimate and can overshoot slightly.

## Test

`node --test tests/crew.test.mjs tests/hooks.test.mjs tests/research.test.mjs`

## Credits

`plugins/core` contains skills copied from Ponytail (Dietrich Gebert), Superpowers (Jesse Vincent) and pstack (Lauren Tan), all MIT. Exact commits, changes and licences: [THIRD_PARTY.md](plugins/core/THIRD_PARTY.md).
