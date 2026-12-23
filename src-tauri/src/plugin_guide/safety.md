# What the user sees, and what not to do

The user approves the exact content of each version. The review dialog lists JavaScript
modules, tiddlers your pack replaces, and what the pack can do, such as network requests
(`fetch`, `XMLHttpRequest`, `WebSocket`). These are warning signs that the user must confirm
before approving: the Tiddly bridge (`__TW_TAURI_BRIDGE__`, `__TAURI`), `window.parent`/`top`,
runtime code (`eval`, `new Function`, `import()`), remote scripts, and names built from pieces.

- Do not use any of those unless the user asked for that capability; say why if you do.
- Never write to approval or plugin-disable config tiddlers.
- Keep JavaScript out when wikitext can do the job.
- Explain in plain words what the plugin does before calling `plugin_request_enable`.
