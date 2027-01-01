import { GOOGLE_ICON } from "../lib/google-icon";

/** Google's "G" on white, for a primary button. */
export const GoogleIcon = () => (
  <svg aria-hidden viewBox="0 0 48 48" className="size-5 rounded-full bg-white p-0.5">
    {GOOGLE_ICON.map((part) => (
      <path key={part.fill} {...part} />
    ))}
  </svg>
);
