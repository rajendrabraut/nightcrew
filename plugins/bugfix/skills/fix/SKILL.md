---
name: fix
description: Fix a bug from a failing reproduction to a proven root-cause fix. Use when the user reports a bug, an exception, a failing test or wrong data.
argument-hint: "<symptom, error or failing test>"
---
Bug: $ARGUMENTS

1. **Reproduce** with the `bugfix:reproducer` agent. If it is not reproduced, stop and say what is missing. Do not fix by guessing.
2. **Find the cause.** Walk back from the wrong value to where it first became wrong. State the cause in one sentence, and check it with a prediction you can test.
3. **Find every place it applies.** Search for all callers and copies of the same logic.
4. **Fix once, at the cause**, with the smallest change. No retry, null check or catch that only hides the symptom.
5. **Prove it.** The reproduction passes, the surrounding tests pass. Then revert only the fix, confirm the reproduction fails again, and restore it.
6. **Existing damage:** if bad data may already be stored, give a read-only query that finds it. Do not repair data unless asked.

After three failed fixes, stop: the theory of the cause is wrong. Say what you ruled out.

Report the cause, the fix, the proof commands with their results, and anything not verified.

Where agents are not available (such as Claude chat), write the reproduction yourself before touching product code.
