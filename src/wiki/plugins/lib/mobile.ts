/** A phone or tablet, going by its browser's name for itself. */
export const isMobileUserAgent = (ua: string) => /Android|iPhone|iPad|iPod/i.test(ua);
