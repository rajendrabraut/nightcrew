---
name: handoff
description: Write a short handoff file so the session can be cleared and continued with a small context. Use when the user says handoff, checkpoint, make the session smaller, or before /clear.
---
Write `.claude/slim-handoff.md`, at most 60 lines:

1. **Goal** and the finish condition, in the user's words.
2. **State**: what is done, with the command that proved it. What is not done.
3. **Next step**: one concrete action.
4. **Decisions** with the reason for each, including approaches ruled out.
5. **Files that matter**, as `path:line`, with a few words on why.
6. **Open questions** only the user can answer.

No file contents, no secrets, no connection strings. Mark anything you did not verify as unverified.

If the file is not git-ignored, add it to `.git/info/exclude` (not `.gitignore`). A tracked handoff is ignored on purpose, because someone else could have written it.

Then tell the user to run `/clear`. The notes are loaded into the new session automatically if they are less than 24 hours old.

Without a project folder or `/clear` (such as Claude chat), write the same notes in the reply for the user to paste into a new chat.
