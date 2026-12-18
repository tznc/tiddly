# What the user sees, and what not to do

The user approves the exact content of each version. The review dialog lists JavaScript
modules, tiddlers your pack replaces, and what the code can reach. These are flagged as
risks: the Tiddly bridge (`__TW_TAURI_BRIDGE__`, `__TAURI`), `window.parent`/`top`, network
requests (`fetch`, `XMLHttpRequest`, `WebSocket`), and runtime code (`eval`, `new Function`,
`import()`).

- Do not use any of those unless the user asked for that capability; say why if you do.
- Never write to approval or plugin-disable config tiddlers.
- Keep JavaScript out when wikitext can do the job.
- Explain in plain words what the plugin does before calling `plugin_request_enable`.
