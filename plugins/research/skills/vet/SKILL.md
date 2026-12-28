---
name: vet
description: Security check of a GitHub link or any repository before it is cloned, installed, built or opened. Use whenever the user shares a repo link to use, or you want to use code, a plugin, a skill or an MCP server from the internet.
argument-hint: "<url | owner/repo> [subfolder]"
---
Check: $ARGUMENTS

Until the user agrees in step 5, do not install, build, run or open anything from this repository, and do not clone it another way.

1. **Scan** (downloads to a quarantine folder and only reads):
   `node "${CLAUDE_PLUGIN_ROOT}/scripts/vet.mjs" <url> [--path subfolder]`
2. **Look at the source:** owner, age, activity, open security advisories, and whether the name imitates a better-known project. Prefer the original over a copy.
3. **Read:** give the quarantine path and the scan output to a `research:inspector` agent.
4. **Resolve**, without asking:
   - **MALICIOUS:** do not repair it. Recommend against using it, and look for a trustworthy alternative.
   - **RISKY:** fix it in the quarantine copy: pin versions, update vulnerable packages, remove automatic scripts or hooks that are not needed, replace compiled files with a source build. Scan the fixed folder again and keep the diff.
   - If a fix would break what the user wants, leave it and explain the risk.
5. **Tell and ask once.** At most 12 lines: the verdict, the commit checked, what could have harmed this PC, what you fixed, what is left, what was not checked. End with one question: proceed or not?

After a yes, use the checked copy or pin the exact commit. A newer version needs a new check. After a no, delete the quarantine copy.

If the scan could not run or the vulnerability lookup failed, say so. That is not a pass.

Where agents are not available (such as Claude chat), read the flagged places yourself. If the script cannot run there, read the repository on its website and say that no scan was done.
