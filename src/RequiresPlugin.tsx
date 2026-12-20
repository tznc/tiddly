import { Badge } from "./components/badge";
import { FIRST_PARTY_PLUGINS } from "./wiki/plugins/registry";

/** Names the built-in plugin a setting needs, e.g. "Requires Editor plugin". */
export const RequiresPlugin = ({ slug }: { slug: string }) => {
  const name =
    FIRST_PARTY_PLUGINS.find((plugin) => plugin.slug === slug)?.name ?? slug;
  return (
    <Badge variant="outline" className="ml-2">
      Requires {name} plugin
    </Badge>
  );
};
