---
name: verify-setup
description: Teach agents how to run and check this project's real app, so a verifier can prove behavior instead of trusting a build. Use once per project, before unattended runs, and when the app changes a lot.
---
Write `.claude/skills/verify-app/SKILL.md` for this repository, then prove that it works.

1. Find out from the code, not from the user: how the app starts locally, what a user touches, which existing tool can drive it (tests, HTTP, browser), and which test data it needs.
2. Write the skill with these sections: **Start**, **Healthy** (how to know it is up), **Drive**, **Evidence** (what to capture), **Stop**. Exact commands only. No secrets; name the setting that holds them.
3. Add `features.md` beside it: one short entry per main feature with the words people use for it, its route or screen, the main code files, and the result that proves it works.
4. Test it three ways: the app as it is must give PASS; break one feature on purpose and it must give FAIL, then restore it; remove a needed test record or setting and it must give BLOCKED, then restore it.

If one of the three gives the wrong verdict, fix the skill and repeat all three. Report the results. Never use a production system.
