"use client";

import { useEffect, useState } from "react";
import { Field } from "@/components/ui/form/field";
import { Select } from "@/components/ui/form/inputs";
import { stakeholders as stakeholdersMessages } from "@/lib/messages/projects";
import { getTeamCandidateAction } from "../actions";
import type { TeamCandidateDetails } from "../repository/stakeholder-options";
import { createTeamFill, teamFillSubmits } from "../team-choices";
import { useTeamCandidates } from "./use-team-candidates";

/** Fills a new register entry from a team member; the choice submits their person id. */
export function TeamMemberFill({
  projectId,
  onFill,
}: {
  projectId: number;
  onFill: (details: TeamCandidateDetails | null) => void;
}) {
  const { candidates, load } = useTeamCandidates(projectId);
  const [chosen, setChosen] = useState("");
  const [shown, setShown] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => void load(), [load]);

  const [fill] = useState(createTeamFill<TeamCandidateDetails>);
  useEffect(
    () =>
      fill.listen({
        load: (personId) => getTeamCandidateAction({ projectId, personId }),
        filled: (value, details) => {
          setChosen(value);
          setShown(details !== null);
          onFill(details);
        },
        failed: setFailure,
      }),
    [fill, projectId, onFill],
  );
  const choose = (value: string) => {
    setFailure(null);
    void fill.choose(value, candidates.find((c) => String(c.personId) === value)?.name ?? "");
  };

  if (candidates.length === 0) return null;
  return (
    <div data-testid="stakeholder-from-team">
      <input type="hidden" name="personId" value={teamFillSubmits(chosen, shown)} />
      <Field label={stakeholdersMessages.fromTeam} name="personId">
        <Select
          value={chosen}
          aria-busy={chosen !== "" && !shown}
          onChange={(e) => choose(e.target.value)}
        >
          <option value="">{stakeholdersMessages.fromTeamPlaceholder}</option>
          {candidates.map((c) => (
            <option key={c.personId} value={c.personId}>
              {c.name}
            </option>
          ))}
        </Select>
      </Field>
      {failure === null ? null : (
        <p role="alert" className="m-0 text-sm text-danger">
          {failure}
        </p>
      )}
    </div>
  );
}
