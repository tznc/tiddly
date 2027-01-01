/** A bundled style id (`cite_styles`) or a `.csl` file path; empty means APA 7. */
export const STYLE_CONFIG = "$:/config/tiddly-cite/style";

/** Set to the time whenever the sources may have changed, so open notes format their citations again. */
export const LIBRARY_STATE = "$:/temp/tiddly-cite/library";

/** Tag of the `@key` reference tiddlers that tiddly-cite keeps. */
export const REFERENCE_TAG = "$:/tags/Reference";

/** `yes` lists a note's references at its end (the ViewTemplate segment). */
export const AUTO_BIBLIOGRAPHY_CONFIG = "$:/config/tiddly-cite/auto-bibliography";

/** Window event that opens the citation settings dialog (from the palette or the editor picker). */
export const OPEN_SETTINGS_EVENT = "tiddly-cite:open-settings";
