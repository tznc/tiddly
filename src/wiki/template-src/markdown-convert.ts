// Lets the Settings dialog's "Convert existing notes" run inside the wiki. The shell calls
// `window.__TIDDLY_CONVERT_TO_MARKDOWN__` on this same-origin frame directly. The conversion
// lives in the editor plugin's `tiddly-save-transform` module, which has the wikitext parser.
export type ConvertResult = { converted: string[]; kept: string[] };

interface TwLike {
  wiki: unknown;
  modules?: {
    forEachModuleOfType(
      moduleType: string,
      callback: (title: string, module: { convertExisting?: (wiki: unknown) => ConvertResult }) => void,
    ): void;
  };
}

export const installMarkdownConvert = (win: Window, tw: TwLike) => {
  (win as Window & { __TIDDLY_CONVERT_TO_MARKDOWN__?: () => ConvertResult }).__TIDDLY_CONVERT_TO_MARKDOWN__ = () => {
    let result: ConvertResult | null = null;
    tw.modules?.forEachModuleOfType("tiddly-save-transform", (_title, module) => {
      if (module.convertExisting) result = module.convertExisting(tw.wiki);
    });
    if (!result) throw new Error("The Markdown converter is not loaded.");
    return result;
  };
};
