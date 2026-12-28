---
name: review
description: Security review of the current changes, a folder or the whole repo. Use for "security review", "check for vulnerabilities", "is this safe to ship".
argument-hint: "[path | branch | all]"
---
Scope: $ARGUMENTS. With no scope, review the uncommitted changes plus the commits not on the default branch.

1. Send the scope to the `guard:security-reviewer` agent.
2. For each critical or high finding, start a fresh `guard:security-reviewer` agent, give it only the claim and the location, and ask it to prove the claim wrong. Drop what it disproves.
3. Report what survived, worst first, then what was not checked.

Change no code unless the user asks. A clean result means nothing was found in this scope, not that the code is secure.

Where agents are not available (such as Claude chat), do the review yourself, then try to disprove each finding. The hooks of this plugin do not run there either.
