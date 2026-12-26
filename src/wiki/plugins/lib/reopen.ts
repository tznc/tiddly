/** Opens `titles` again where `before`, an earlier `$:/StoryList`, had them. */
export const reopen = (
  wiki: {
    getTiddler(title: string): unknown;
    getTiddlerList(title: string): string[];
    addTiddler(tiddler: unknown): void;
  },
  storyTitle: string,
  before: string[],
  titles: string[],
) => {
  const story = wiki.getTiddlerList(storyTitle);
  const closed = titles.filter((title) => wiki.getTiddler(title) && before.includes(title) && !story.includes(title));
  if (!closed.length) return;
  for (const title of closed.sort((a, b) => before.indexOf(a) - before.indexOf(b))) {
    story.splice(before.indexOf(title), 0, title);
  }
  wiki.addTiddler(new $tw.Tiddler(wiki.getTiddler(storyTitle), { title: storyTitle, list: story }));
};

declare const $tw: { Tiddler: new (...fields: unknown[]) => unknown };
