import useDocusaurusContext from "@docusaurus/useDocusaurusContext";
import DefaultNavbarItem from "@theme/NavbarItem/DefaultNavbarItem";
import DropdownNavbarItem, { type Props as DropdownProps } from "@theme/NavbarItem/DropdownNavbarItem";
import { Icon } from "lucide-react";
import { type ReactNode, useSyncExternalStore } from "react";
import { GOOGLE_ICON } from "../../../../src/lib/google-icon";
import { SESSION_EVENT, hasStoredSession } from "@site/src/lib/session";

const DASHBOARD = "/dashboard/";
const OPTIONS = [{ type: "custom-signInOption", provider: "google", label: "Continue with Google" }] as const;

const useSupabaseConfig = () => useDocusaurusContext().siteConfig.customFields as Record<string, string>;

const subscribe = (onChange: () => void) => {
  window.addEventListener(SESSION_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(SESSION_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
};

type ItemProps = { mobile?: boolean; position?: "left" | "right"; onClick?: () => void };

/** The navbar's sign-in menu, or a link to the dashboard when signed in. */
export const NavbarSignIn = (props: ItemProps): ReactNode => {
  const { supabaseUrl = "" } = useSupabaseConfig();
  const signedIn = useSyncExternalStore(
    subscribe,
    () => hasStoredSession(localStorage, supabaseUrl),
    () => false,
  );
  if (signedIn) return <DefaultNavbarItem {...props} className="navbar-sign-in" to={DASHBOARD} label="Dashboard" />;
  // The theme's item types leave out custom-* items, which it renders all the same.
  const items = OPTIONS as unknown as DropdownProps["items"];
  return <DropdownNavbarItem {...props} className="navbar-sign-in" label="Sign in" items={items} />;
};

export const SignInOption = ({
  provider,
  label,
  mobile = false,
}: {
  provider: (typeof OPTIONS)[number]["provider"];
  label: string;
  mobile?: boolean;
}): ReactNode => {
  const { supabaseUrl, supabaseAnonKey } = useSupabaseConfig();
  const signIn = async () => {
    // Loaded on click, so pages without an account do not carry supabase-js.
    const { supabaseClient } = await import("@site/src/lib/supabase");
    const redirectTo = `${window.location.origin}${DASHBOARD}`;
    const result = await supabaseClient(supabaseUrl, supabaseAnonKey)?.auth.signInWithOAuth({
      provider,
      options: { redirectTo },
    });
    // The dashboard has its own sign-in card, which shows errors.
    if (!result || result.error) window.location.assign(DASHBOARD);
  };
  return (
    <li className={mobile ? "menu__list-item" : undefined}>
      <button type="button" className={mobile ? "menu__link" : "dropdown__link"} onClick={() => void signIn()}>
        <Icon iconNode={GOOGLE_ICON} className="sign-in-icon" size={16} />
        {label}
      </button>
    </li>
  );
};
