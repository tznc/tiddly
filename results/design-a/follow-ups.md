- One restore saves two versions (history_restore_version, then the syncer), so two old versions drop out and the bottom row on screen can already be gone. On main too; being fixed on claude/fix-history-one-version-per-restore. Found in the review of #1073.

- Cmd/Ctrl+K does nothing right after a wiki opens, until the first click in the app: the focus is on the outer page and the shortcut listens in the wiki frame. On main too (checked in Chromium). A fix belongs in the shell; tiddly-shell.tsx is held by another session.
