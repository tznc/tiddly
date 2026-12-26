/** The kit's dialog and popover panels. Both are portalled to the body, out of the widget's node. */
import { createContext, forwardRef, type HTMLAttributes, type ReactElement, type Ref, useContext } from "react";
import { DialogContent as UiDialogContent } from "../components/ui/dialog";
import { PopoverContent as UiPopoverContent } from "../components/ui/popover";

/** The `data-plugin-assets` value of the plugin that renders. Its stylesheets apply only below it. */
export const PluginAssets = createContext("");

/** Puts a parent with that attribute around the panel, so that a rule matches the panel as well as
 * what is in it. The parent has no box, so it changes no layout. */
const Scope = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement> & { assets: string }>(
  ({ assets, ...props }, ref) => (
    <div data-plugin-assets={assets} style={{ display: "contents" }}>
      <div ref={ref} {...props} />
    </div>
  ),
);

const scoped = <C,>(Content: C) => {
  type Props = { asChild?: boolean; children?: ReactElement };
  const Panel = Content as (props: Props & { ref: Ref<HTMLDivElement> }) => ReactElement;
  return forwardRef<HTMLDivElement, Props>(({ children, ...props }, ref) => {
    const assets = useContext(PluginAssets);
    // With the author's own `asChild` the panel is their element: it takes the attribute itself.
    const own = !assets || props.asChild;
    return (
      <Panel ref={ref} {...props} {...(own ? { "data-plugin-assets": assets || undefined } : { asChild: true })}>
        {own ? children : <Scope assets={assets}>{children}</Scope>}
      </Panel>
    );
  }) as unknown as C;
};

export const DialogContent = scoped(UiDialogContent);
export const PopoverContent = scoped(UiPopoverContent);
