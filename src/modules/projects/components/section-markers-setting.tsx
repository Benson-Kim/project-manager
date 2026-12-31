"use client";

import { ChoiceSetting } from "@/components/ui/form/choice-setting";
import { settings as settingsMessages } from "@/lib/messages/admin";
import { setSectionMarkersAction } from "../actions/section-markers";

const M = settingsMessages.projectMenu;

export function SectionMarkersSetting({ show }: { show: boolean }) {
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-ink-muted">{M.help}</p>
      <ChoiceSetting
        testId="section-markers-setting"
        label={M.markers}
        name="showSectionMarkers"
        value={show ? 1 : 0}
        options={[1, 0]}
        optionLabel={M.choice}
        save={(value) => setSectionMarkersAction({ show: value === 1 })}
      />
    </div>
  );
}
