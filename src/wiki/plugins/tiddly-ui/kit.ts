// The UI kit for plugin authors, shipped as the library module
// `$:/plugins/tiddly-app-ui/kit.js`. A plugin widget requires it and renders the
// same shadcn components that first-party plugins use, with one React copy:
//
//   var kit = require("$:/plugins/tiddly-app-ui/kit.js");
//   this.unmount = kit.mount(node, kit.h(kit.Button, { onClick: save }, "Save"));
import * as React from "react";
import type { ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";

export { cn } from "../lib/utils";
export { Badge } from "../components/ui/badge";
export { Button } from "../components/ui/button";
export { Card, CardContent, CardHeader } from "../components/ui/card";
export {
  Dialog,
  DialogBody,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "../components/ui/dialog";
export {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "../components/ui/field";
export { Input } from "../components/ui/input";
export { Label } from "../components/ui/label";
export { NativeSelect, NativeSelectOption } from "../components/ui/native-select";
export { Popover, PopoverTrigger } from "../components/ui/popover";
export { Progress } from "../components/ui/progress";
export { Spinner } from "../components/ui/spinner";
export { Switch } from "../components/ui/switch";
export { Tabs, TabsTrigger } from "../components/ui/tabs";
export { Textarea } from "../components/ui/textarea";
export { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "../components/ui/tooltip";

export { DialogContent, PopoverContent } from "./portals";
export { type PluginProps, type PluginWiki, widget } from "./widget";

export { React };

/** `React.createElement`, for plugins written without JSX. */
export const h = React.createElement;

const roots = new WeakMap<Element, Root>();

/** Renders `element` into `node`, the DOM node a widget owns. Mounting again
 * on the same node re-renders in place. Returns a function that unmounts it;
 * call that from the widget's `onDestroy`. */
export const mount = (node: Element, element: ReactNode): (() => void) => {
  let root = roots.get(node);
  if (!root) {
    root = createRoot(node);
    roots.set(node, root);
  }
  root.render(element);
  return () => {
    roots.get(node)?.unmount();
    roots.delete(node);
  };
};
