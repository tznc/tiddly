/** One row of the slash menu or the citation menu. Never both backgrounds: `bg-transparent` would hide the selected one. */
export const menuRowClass = (selected: boolean): string =>
  `w-full cursor-pointer rounded-[6px] px-[0.55rem] py-[0.45rem] text-left text-foreground ${
    selected ? "bg-foreground/10" : "bg-transparent"
  }`;
