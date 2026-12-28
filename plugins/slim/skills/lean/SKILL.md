---
name: lean
description: Working habits that keep token use low in a coding session. Use when the user asks to save tokens, reduce usage or keep context small.
---
Apply for the rest of the session:

- Search before reading. Read the range you need, not the file. Do not re-read a file you just edited.
- Send wide questions (more than about 5 files) to the `slim:scout` agent and keep only its answer.
- Quiet commands: `dotnet build -v q --nologo`, `dotnet test -v q --nologo`, `git diff --stat` before a full diff. For a failing test, rerun that test only.
- Long logs go to a file; search the file.
- One task per session. When the topic changes, suggest `/slim:handoff` and `/clear`.

Never save tokens by skipping verification, error details or a warning the user needs.
