import { type ReactNode, useEffect, useState } from "react";

import { Button } from "../components/button";

/** Opens the app once `found` says this browser has the wiki; otherwise says that it does not, instead of opening a
 * blank wiki at that address. */
export const WikiGate = ({ found, children }: { found: Promise<boolean>; children: ReactNode }) => {
  const [here, setHere] = useState<boolean>();
  useEffect(() => {
    found.then(setHere, () => setHere(true));
  }, [found]);

  if (here === undefined) return null;
  if (here) return children;
  return (
    <main className="grid min-h-dvh place-items-center bg-background p-6 text-foreground">
      <section className="w-full max-w-md">
        <h1 className="text-2xl font-semibold text-balance">This wiki is not in this browser</h1>
        <p className="mt-3 leading-relaxed text-pretty text-muted-foreground">
          It was made in another browser, saved to your account, or deleted. Until you save a wiki to your account, it
          opens only in the browser that made it.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Button asChild className="h-11 px-4 max-sm:w-full">
            <a href="/dashboard/">See your wikis</a>
          </Button>
          <Button asChild variant="outline" className="h-11 px-4 max-sm:w-full">
            <a href={import.meta.env.BASE_URL}>Open this browser's wiki</a>
          </Button>
        </div>
      </section>
    </main>
  );
};
