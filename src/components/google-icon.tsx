import { Icon } from "lucide-react";
import { GOOGLE_ICON } from "../lib/google-icon";

/** Google's "G" on a disc, for a primary button. Lucide has no brand icons, so this gives its Icon the shapes. */
export const GoogleIcon = () => (
  <Icon
    iconNode={GOOGLE_ICON.map((part) => ["path", { ...part, key: part.fill }])}
    viewBox="0 0 48 48"
    color="none"
    className="size-5 rounded-full bg-primary-foreground p-0.5"
  />
);
