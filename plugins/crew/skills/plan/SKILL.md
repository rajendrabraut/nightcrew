---
name: plan
description: Turn a list of work into a crew tasks file that can run unattended to a deadline. Use for "run these tonight", "do all these tasks by 6am", "autonomous run", "overnight".
argument-hint: "<tasks> [by <time>]"
---
Work to plan: $ARGUMENTS

1. Read enough of the repo to know its build, its tests and its default branch.
2. Split the work into independent tasks, each about 15-60 minutes for one agent. Use `after` only when a task truly needs another one's code.
3. Give each task `done` commands that fail today and pass when it is finished. One command per entry, no `&&`. Prefer a named test (`dotnet test tests/App.Tests --filter RefundTests`) to a whole build. If you cannot write such a command, say so and leave the task out.
4. Order by value: the deadline drops the end of the list.
5. Leave out anything that deploys, merges, moves money, touches production or needs a secret. List those for the user.

Write `crew.tasks.json` in the repo root. Do not commit it.

```json
{
  "base": "main",
  "parallel": 1,
  "budgetUsd": 20,
  "setup": ["dotnet restore"],
  "allow": ["Bash(dotnet build *)", "Bash(dotnet test *)"],
  "regression": ["dotnet test"],
  "tasks": [
    {
      "id": "refund-idempotency",
      "title": "Make refund posting idempotent",
      "prompt": "What to change, where, and what must stay the same.",
      "accept": "Requirements the commands cannot check, for the verifier.",
      "done": ["dotnet test tests/App.Tests --filter RefundIdempotencyTests"],
      "role": "backend",
      "kind": "bug",
      "facts": { "files": 4, "areas": 2, "unknowns": 0, "risk": ["money", "concurrency"] },
      "timeboxMin": 40
    }
  ]
}
```

`facts` decide how many agents a task gets: small gets one, medium adds a verifier, large adds an architect. Count honestly. `role` is `backend`, `database` or `frontend`. `kind` is `bug` or `feature`. `risk` uses: auth, money, secrets, input, schema, data-loss, concurrency, public-api. `regression` runs after every task, so leave out suites that already fail.

On Windows without Git Bash, write `allow` entries as `PowerShell(...)`. Other optional fields: `maxAttempts` (3), `perCallUsd` (5), `checkTimeoutMin` (15), `models` (for example `{ "verifier": "opus" }`), `baseline` (true).

Validate it, then show the user the output, the `setup`, `done` and `allow` commands, and what you left out:

`node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs" run crew.tasks.json --until 06:30 --check`

Those commands run on the user's machine without prompts, so the user starts the run. Give them the same command without `--check`, with their real deadline, to run in their own terminal. Do not start it yourself.
