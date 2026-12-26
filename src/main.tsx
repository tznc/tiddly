// The design system fonts (design/tokens.css). The wiki frame inlines its own copy, and the site loads
// these for the web app, so only the desktop entry imports them.
import "@fontsource-variable/figtree";
import "@fontsource-variable/gabarito";
import "@fontsource/dm-mono/400.css";
import "@fontsource/dm-mono/500.css";
import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./App.css";
import { installTitleBar } from "./title-bar";
import { followThemePreference } from "./wiki/theme-mode";

// The shell around the wiki iframe follows the same light/dark choice as the wiki.
followThemePreference();
installTitleBar();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
