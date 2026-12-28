/** The address of a docs page's Markdown copy (markdown-pages.ts). */
export const markdownPath = (permalink: string): string => `${permalink.replace(/\/$/, "")}.md`;
