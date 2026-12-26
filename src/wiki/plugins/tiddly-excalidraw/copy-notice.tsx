import { createRoot } from "react-dom/client";
import { Button } from "../components/ui/button";
import { Card, CardContent } from "../components/ui/card";

/** Says where the user's drawing went. It stays until dismissed, also after the editor closes. */
export const showCopyNotice = (doc: Document, title: string, copy: string): void => {
  const host = doc.body.appendChild(doc.createElement("div"));
  const root = createRoot(host);
  const dismiss = () => {
    root.unmount();
    host.remove();
  };
  root.render(
    // Above the editor's overlay.
    <Card role="status" className="fixed inset-x-4 bottom-20 z-[1001] mx-auto max-w-md">
      <CardContent className="flex items-center gap-3 p-3 text-sm [overflow-wrap:anywhere]">
        <p className="m-0 min-w-0 flex-1">
          “{title}” changed elsewhere. Your drawing is saved as “{copy}”, and your next changes go there.
        </p>
        <Button className="pointer-coarse:min-h-[44px]" onClick={dismiss}>
          OK
        </Button>
      </CardContent>
    </Card>,
  );
};
