---
name: git
description: Do the Git and GitHub work for the user (branch, commit, pull, push, pull request, merge). Use when work is finished, or the user says commit, push, pull, merge, sync or open a PR.
argument-hint: "[what to ship]"
---
Do: $ARGUMENTS

Do the work yourself. Never hand the user commands to type, and never offer options they did not ask for.

**Without asking:** status, diff, log, fetch, `git pull --ff-only`, new branch, stage, commit, running tests, resolving simple conflicts on your own branch.

**Ask first, once, when everything is ready:** push, open a pull request, merge, tag, release, and anything that deletes or rewrites history.

1. `git status`. Changes you did not make belong to the user: leave them out and mention them.
2. Fetch and check whether the remote moved. If the branch has diverged, merge the remote into your branch; never force.
3. On the default branch, create a branch first, unless the repo is new or the user wants direct commits.
4. Review the full diff. No secrets, no stray files. Run the tests.
5. Commit in small steps with messages that say why.
6. Ask in two or three lines, then wait:

   > Done: 3 commits on `fix/callback-replay`, 42 tests pass. Allow push to `origin` and a pull request into `main`?

   Name the remote, the branch, and whether the repo is public. One yes covers exactly what you listed. If Claude Code then shows its own prompt for the command, that is expected.
7. After it runs, check the result (remote commit, pull request, CI) and report in one line.

If tests fail, do not ask for a push. Fix them, or say what blocks you. Merge a pull request only when its checks are green.
