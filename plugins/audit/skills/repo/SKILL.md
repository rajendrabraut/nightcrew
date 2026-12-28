---
name: repo
description: Audit a whole repo or folder for bugs, load problems, missing tests and dead weight. Use for "audit this codebase", "review the whole repo", "what should we fix first".
argument-hint: "[path]"
---
Audit $ARGUMENTS, or the whole repo if empty. Change nothing.

1. **Map** (yourself, briefly): entry points, data stores, engine and framework versions, how it is deployed, expected load. If load is unknown, state your assumption.
2. **Look:** start four `audit:auditor` agents in parallel, one each for correctness, load, tests and lean. Give each the map.
3. **Disprove:** merge duplicates. For every finding you would call "must fix", start a fresh `audit:auditor` agent with only the claim and location, and ask it to disprove it. Drop WRONG ones. Mark UNCLEAR ones as unproven.
4. **Report** in chat, at most 20 numbered findings, in three groups: must fix, should fix, nice to have. Each gets location, what goes wrong, the fix, and what happens if skipped. End with what was not read.

For security, point to `/guard:review`; do not duplicate it. If the user wants the findings fixed overnight, `/crew:plan` can turn chosen numbers into tasks.

Where agents are not available (such as Claude chat), do the four passes yourself one after another, then try to disprove each serious finding.
