"use client";

import { useEffect, useState } from "react";
import { Combobox } from "@/components/ui/form/combobox";
import { stakeholders as stakeholdersMessages } from "@/lib/messages/projects";
import { memberChoices, memberOf } from "../team-choices";
import { useTeamCandidates } from "./use-team-candidates";

/**
 * A box that adds a team member who is not a stakeholder yet. Give it only to someone who may
 * change the record; it shows nothing when there is nobody to offer.
 */
export function TeamMemberAdder({
  projectId,
  onAdded,
}: {
  projectId: number;
  onAdded: (stakeholderId: number) => void;
}) {
  const team = useTeamCandidates(projectId);
  const { load } = team;
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => void load(), [load]);

  const add = async (value: string) => {
    const member = memberOf(team.candidates, value);
    if (!member) return;
    setFailure(null);
    const made = await team.ensure(member.personId);
    if (typeof made === "object" && made !== null) {
      onAdded(made.stakeholderId);
    } else setFailure(made ?? stakeholdersMessages.teamMemberNotAdded(member.name));
  };

  if (team.candidates.length === 0 && failure === null) return null;
  return (
    <div className="w-56" data-testid="team-member-adder">
      <Combobox
        ariaLabel={stakeholdersMessages.addTeamMember}
        placeholder={stakeholdersMessages.addTeamMember}
        options={memberChoices(team.candidates)}
        onPick={(choice) => void add(choice.value)}
      />
      {failure === null ? null : (
        <p role="alert" className="m-0 text-sm text-danger">
          {failure}
        </p>
      )}
    </div>
  );
}
