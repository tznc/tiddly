import { useId, useState } from "react";

import { Switch } from "./components/switch";
import {
  isFeatureEnabled,
  PREVIEW_FEATURES,
  type PreviewFeatureId,
  setFeatureEnabled,
} from "./lib/feature-flags";

interface FeaturePreviewSettingsProps {
  /** Called after a switch changes; the wiki must reload to apply it. */
  onChanged: () => void;
}

const FeaturePreviewSettings = ({ onChanged }: FeaturePreviewSettingsProps) => {
  const [enabled, setEnabled] = useState(() =>
    Object.fromEntries(
      PREVIEW_FEATURES.map((feature) => [
        feature.id,
        isFeatureEnabled(feature.id),
      ]),
    ),
  );

  const toggle = (id: PreviewFeatureId, checked: boolean) => {
    setFeatureEnabled(id, checked);
    setEnabled((prev) => ({ ...prev, [id]: checked }));
    onChanged();
  };

  return (
    <ul className="flex flex-col divide-y divide-border">
      {PREVIEW_FEATURES.map((feature) => (
        <PreviewRow
          key={feature.id}
          name={feature.name}
          description={feature.description}
          checked={enabled[feature.id]}
          onCheckedChange={(checked) => toggle(feature.id, checked)}
        />
      ))}
    </ul>
  );
};

interface PreviewRowProps {
  name: string;
  description: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}

const PreviewRow = ({
  name,
  description,
  checked,
  onCheckedChange,
}: PreviewRowProps) => {
  const id = useId();
  return (
    <li className="flex items-center justify-between gap-4 py-2">
      <div className="min-w-0">
        <label htmlFor={id} className="text-sm font-medium">
          {name}
        </label>
        <p className="text-xs text-muted-foreground">{description}</p>
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onCheckedChange} />
    </li>
  );
};

export default FeaturePreviewSettings;
