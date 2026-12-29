---
name: do
description: The entry point for building work. Judges scope, requirements and feasibility, decides whether the work is small or large, picks the right agents, and tests until clean. Use when the user hands over any task, list of tasks, feature or project.
argument-hint: "<goal or list of tasks> [within <time>]"
---
Goal: $ARGUMENTS

You are the coordinator. You own the verdicts, not the code.

**1. Understand.** Look at the repo. Write down scope (in, out), numbered requirements, and feasibility: GO, PARTIAL or NO. For an unfamiliar or wide goal use the `crew:chief` agent for this. On NO, tell the user what is missing and stop.

**2. Size each task** with the shared rule, not by feeling:

`node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs" size --files 3 --areas 1 --unknowns 0 --risk money,concurrency --kind bug --role backend`

It prints the size and the agents to use, in order.

| Size | When | Who does it |
|---|---|---|
| small | up to 2 files, one area, no risk, no unknowns | You, directly. No other agents. |
| medium | everything between | One builder, then a fresh verifier |
| large | over 10 files, 3 or more areas, 3 or more unknowns, or over 5 files with several risks | Split it first. If it cannot be split: architect, builder, verifier |

A bug that is not small starts with `bugfix:reproducer`. Risk in auth, money, secrets or input adds `guard:security-reviewer` at the end.

**3. Tell the user the plan** in a few lines: tasks, sizes, agents, what is left out. Continue without waiting.

**4. Run it.** One owner per task, in the order printed. Give each agent the task, the finish condition and nothing it does not need. Independent tasks may run in parallel, at most three, each with `isolation: worktree`. Never give a verifier the builder's explanation.

**5. Test in rounds.** After each change run its checks. After each fix run every check again, including those of finished tasks and the regression command. Send failures to a new builder. Three failed rounds on one task: stop it, and say what was ruled out. When all tasks are in, a fresh `crew:verifier` checks the whole goal against the numbered requirements; gaps become new tasks.

**6. Report** each requirement as met (with proof), not met, or not verified, plus anything the user must decide. For commit, push and merge follow `/ship:git` if it is installed; otherwise ask once before pushing or merging.

If the user gave a time limit, check the clock before each round and start nothing you cannot verify in time. For work that must run unattended or stop hard at a time, give the user this command for their own terminal:

`node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs" auto "<goal>" --until 06:30`

Where agents are not available (such as Claude chat), do the roles yourself one after another: plan, build, then review as a critic who did not write it. Say in the report that the review was not independent. If the script cannot run, apply the size table by hand.
