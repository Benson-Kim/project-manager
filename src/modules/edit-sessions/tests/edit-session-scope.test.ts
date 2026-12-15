import { readFileSync } from "node:fs";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EditSession } from "../components/use-edit-session";
import type { EditSessionEntity } from "../schemas/edit-session";

type SessionInput = { entity: EditSessionEntity; entityId: number | null; canEdit: boolean };

let live: EditSession;
const useEditSession = vi.fn<(input: SessionInput) => EditSession>(() => live);
vi.mock("../components/use-edit-session", () => ({
  useEditSession: (input: SessionInput) => useEditSession(input),
}));

import { EditSessionScope, useEditGate } from "../components/edit-presence";

function Gate({ may }: { may: boolean }) {
  return createElement("span", { "data-may-edit": String(useEditGate(may)) });
}

const Scope = EditSessionScope as (
  props: Omit<SessionInput, "entityId"> & {
    entityId: number;
    children?: ReactNode;
  },
) => ReactNode;

const render = (may: boolean) =>
  renderToStaticMarkup(
    createElement(
      Scope,
      { entity: "meeting", entityId: 31, canEdit: true },
      createElement(Gate, { may }),
    ),
  );

const editAnyway = () => undefined;

beforeEach(() => {
  useEditSession.mockClear();
});

describe("one presence session for a page of several forms", () => {
  it("holds every form to viewing while someone else edits, and says who", () => {
    live = { others: [{ userId: 4, name: "Ann Lee", mode: "edit" }], viewOnly: true, editAnyway };
    const html = render(true);
    expect(useEditSession).toHaveBeenCalledWith({ entity: "meeting", entityId: 31, canEdit: true });
    expect(html).toContain('data-may-edit="false"');
    expect(html).toContain('data-testid="edit-advisory"');
    expect(html).toContain("Ann Lee is editing this now. You are viewing it.");
    expect(html).toContain('data-testid="edit-anyway"');
  });

  it("leaves each form to its own permission once nobody else is editing", () => {
    live = { others: [{ userId: 4, name: "Ann Lee", mode: "view" }], viewOnly: false, editAnyway };
    const allowed = render(true);
    expect(allowed).toContain('data-may-edit="true"');
    expect(allowed).toContain('data-mode="view"');
    expect(allowed).not.toContain('data-testid="edit-advisory"');
    expect(render(false)).toContain('data-may-edit="false"');
  });
});

describe("the meeting page", () => {
  const page = readFileSync("src/app/(app)/projects/[id]/meetings/[meetingId]/page.tsx", "utf8");

  it("puts the header, participants and minutes inside the one session", () => {
    const opens = page.indexOf("<EditSessionScope");
    const closes = page.indexOf("</EditSessionScope>");
    expect(opens).toBeGreaterThan(-1);
    for (const form of ["<MeetingFormScope", "<ParticipantsPanel", "<MinutesEditor"]) {
      const at = page.indexOf(form);
      expect(at, form).toBeGreaterThan(opens);
      expect(at, form).toBeLessThan(closes);
    }
  });

  it.each([
    ["src/modules/meetings/components/meeting-header-form.tsx", ["canEdit"]],
    ["src/modules/meetings/components/participants-panel.tsx", ["canEdit"]],
    ["src/modules/meetings/components/minutes-editor.tsx", ["canCreate", "canEdit", "canDelete"]],
  ])("%s edits only through the gate", (file, gates) => {
    const source = readFileSync(file, "utf8");
    for (const gate of gates) {
      const may = `may${gate.slice(3)}`;
      expect(source).toContain(`const ${gate} = useEditGate(${may});`);
    }
  });
});
