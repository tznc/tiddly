declare module "tiddlywiki/core/modules/config.js" {
  /** The code points of the named codes that TiddlyWiki reads, such as `nbsp`. */
  export const htmlEntities: Record<string, number>;
  export const textPrimitives: { wikiLink: string; blockPrefixLetters: string };
}
