/** Code that other bundles import from tiddly-org runs with the plugin off too, so it has to ask. */
import { pluginTitle } from "../registry";

const DISABLED = `$:/config/Plugins/Disabled/${pluginTitle("tiddly-org")}`;

export const orgEnabled = (wiki: { getTiddlerText?(title: string): string | undefined } | undefined): boolean =>
  wiki?.getTiddlerText?.(DISABLED)?.trim() !== "yes";
