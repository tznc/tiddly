// The homepage tour pins its chapters while the reader scrolls through a taller track.
// This picks the chapter to show from how far the track has scrolled past the pin.

export type TourScroll = {
  /** The track's top edge, from the top of the viewport. */
  top: number;
  /** Where the pinned block sticks, from the top of the viewport. */
  stick: number;
  trackHeight: number;
  pinHeight: number;
  count: number;
};

export const activeChapter = ({ top, stick, trackHeight, pinHeight, count }: TourScroll): number => {
  const run = trackHeight - pinHeight;
  if (run <= 0) return 0;
  const progress = Math.min(1, Math.max(0, (stick - top) / run));
  return Math.min(count - 1, Math.floor(progress * count));
};
