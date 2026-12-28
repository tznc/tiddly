import { useEffect, useId, useState } from "react";

import { Button } from "./components/button";
import { Switch } from "./components/switch";
import { babelSettingsGet, babelSettingsSet, babelTrustCount, babelTrustForget } from "./lib/api";
import { RequiresPlugin } from "./RequiresPlugin";

/** Device switch for running code blocks. Stored in the app database, never synced. */
export const BabelSettingsSection = ({ open, onError }: { open: boolean; onError: (error: string) => void }) => {
  const id = useId();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [trusted, setTrusted] = useState(0);
  const [forgotten, setForgotten] = useState<number | null>(null);

  useEffect(() => {
    if (!open) return;
    babelSettingsGet()
      .then((settings) => setEnabled(settings.enabled))
      .catch((err) => onError(String(err)));
    setForgotten(null);
    babelTrustCount()
      .then(setTrusted)
      .catch((err) => onError(String(err)));
  }, [open]);

  const forget = () => {
    babelTrustForget()
      .then((count) => {
        setTrusted(0);
        setForgotten(count);
      })
      .catch((err) => onError(String(err)));
  };

  const toggle = (next: boolean) => {
    setEnabled(null);
    babelSettingsSet(next)
      .then((settings) => setEnabled(settings.enabled))
      .catch((err) => onError(String(err)));
  };

  return (
    <section className="flex flex-col gap-1">
      <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Code blocks</h3>
      <div className="flex items-center justify-between gap-4 py-2">
        <div className="min-w-0">
          <label htmlFor={id} className="text-sm font-medium">
            Allow code blocks to run on this device
          </label>
          <RequiresPlugin slug="tiddly-org" />
          <p className="text-xs text-muted-foreground">
            Shows a Run button on sh, bash, python and node code blocks. Code runs only when you click Run, and each new
            or edited block asks first. This setting is not synced.
          </p>
        </div>
        <Switch id={id} checked={enabled ?? false} disabled={enabled === null} onCheckedChange={toggle} />
      </div>
      <div className="flex flex-col items-start gap-1">
        <Button variant="outline" size="sm" disabled={!trusted} onClick={forget}>
          Forget trusted code blocks
        </Button>
        {forgotten !== null && (
          <p role="status" className="text-xs">
            {forgotten === 1
              ? "Forgot 1 trusted code block. It asks again before it runs."
              : `Forgot ${forgotten} trusted code blocks. Each asks again before it runs.`}
          </p>
        )}
      </div>
    </section>
  );
};
