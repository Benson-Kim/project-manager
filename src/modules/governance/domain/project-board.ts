/**
 * The project board strip, read live from the project's own team (app.ProjectAssignee). Nothing is
 * stored twice: a person is on the board because their title says so, and the titles come from the
 * managed list the preset button fills, so an Admin who renames one keeps control of it.
 */

/** The board and assurance titles the preset adds, in the order a board is read out. */
export const PRINCE2_BOARD_ROLES = [
  "Executive",
  "Senior User",
  "Senior Supplier",
  "Project Manager",
  "Team Manager",
  "Project Assurance",
  "Change Authority",
  "Project Support",
] as const;

export type Prince2BoardRole = (typeof PRINCE2_BOARD_ROLES)[number];

export interface BoardMember {
  personName: string;
  userId: number | null;
}

export interface BoardSeat {
  role: Prince2BoardRole;
  members: BoardMember[];
}

const normalise = (title: string) => title.trim().toLowerCase();

/**
 * One seat per PRINCE2 title, each with everyone holding it — a seat with nobody in it is kept, so
 * the card shows what the project has yet to appoint rather than hiding it.
 */
export function projectBoard(
  assignees: readonly { Role: string; PersonName: string; UserId: number | null }[],
): BoardSeat[] {
  return PRINCE2_BOARD_ROLES.map((role) => ({
    role,
    members: assignees
      .filter((a) => normalise(a.Role) === normalise(role))
      .map((a) => ({ personName: a.PersonName, userId: a.UserId })),
  }));
}

/** Whether anybody at all holds one of these titles, which is what makes the card worth showing. */
export function hasBoardMembers(seats: readonly BoardSeat[]): boolean {
  return seats.some((seat) => seat.members.length > 0);
}

/**
 * What each seat is answerable for, in the method's own words. This is document wording — it is
 * printed in the initiation documentation's management team table — so it sits beside the titles
 * it belongs to, as the report templates' wording does.
 */
export const PRINCE2_ROLE_RESPONSIBILITIES: Record<Prince2BoardRole, string> = {
  Executive:
    "Owns the business case and is answerable for the project's value for money. Chairs the project board and takes the decisions it is asked for.",
  "Senior User":
    "Speaks for the people who will use what the project delivers: states what they need and confirms the delivered products meet it.",
  "Senior Supplier":
    "Speaks for those designing and building the products: commits the resources and confirms that what is asked for can be delivered.",
  "Project Manager":
    "Runs the project day to day within the limits the board has set, and escalates anything that would exceed them.",
  "Team Manager":
    "Delivers the products in an agreed work package to the quality, cost and dates agreed with the project manager.",
  "Project Assurance":
    "Checks, independently of the project manager, that the project is being run properly on the board's behalf.",
  "Change Authority":
    "Decides requests for change and off-specifications within the change budget the board has delegated.",
  "Project Support":
    "Keeps the plans, registers and records up to date and administers the project's documents.",
};

/** What a seat nobody holds is called in a document, so the gap is printed rather than hidden. */
export const UNFILLED_SEAT = "Not appointed";

/**
 * The management team table: every seat the method names, whoever holds it, and what the seat is
 * answerable for. Seats are kept in the order a board is read out, and an unfilled one is kept
 * too — the initiation documentation is where a missing appointment ought to be visible.
 */
export function managementTeamRoles(
  assignees: readonly { Role: string; PersonName: string; UserId: number | null }[],
): { role: string; name: string; responsibilities: string }[] {
  return projectBoard(assignees).map((seat) => ({
    role: seat.role,
    name:
      seat.members.length === 0
        ? UNFILLED_SEAT
        : seat.members.map((member) => member.personName).join(", "),
    responsibilities: PRINCE2_ROLE_RESPONSIBILITIES[seat.role],
  }));
}
