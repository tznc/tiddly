/** One row of the slash menu or the citation menu. Never both backgrounds: `bg-transparent` would hide the selected one. */
export const menuRowClass = (selected: boolean): string =>
  `w-full cursor-pointer px-[0.55rem] py-[0.45rem] text-left ${
    selected ? "bg-accent text-accent-foreground" : "bg-transparent text-foreground"
  }`;
