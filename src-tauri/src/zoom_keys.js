// Runs first in every frame of the desktop app (zoom.rs), because a key pressed in the wiki
// iframe does not reach the shell. The keys the page takes here never reach the View menu too:
// macOS and Windows give the menu only what the page did not handle, and GTK asks the menu first.
window.addEventListener(
  "keydown",
  (event) => {
    const mac = navigator.platform.startsWith("Mac");
    const command = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
    const zoomIn = event.key === "=" || event.key === "+";
    if (!command || event.altKey || !(zoomIn || event.key === "-")) return;
    try {
      window.top.__TAURI_INTERNALS__.invoke("step_ui_zoom", { zoomIn });
    } catch {
      // A frame from another site cannot reach the shell; the menu may still get the key.
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
  },
  true,
);
