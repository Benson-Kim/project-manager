"use server";

import { action } from "@/lib/action";
import { newCalendarFeedToken } from "../feed-token";
import { createFeedToken, revokeFeedToken } from "../repository/project-calendar";
import {
  calendarFeedPath,
  createFeedTokenInput,
  revokeFeedTokenInput,
} from "../schemas/project-calendar";

/**
 * Make a calendar link for one project (Viewer on it, checked in-proc; at most 10 live per user).
 * The answer carries the link's path once; only its hash is kept, so it can never be shown again.
 */
export const createCalendarFeedTokenAction = action({
  name: "project-calendar.createFeedToken",
  schema: createFeedTokenInput,
  permission: "projects:read",
  handler: async (input, ctx) => {
    const { token, hash } = newCalendarFeedToken();
    const feedToken = await createFeedToken(input, hash, ctx.session.userId);
    return { feedToken, path: calendarFeedPath(token) };
  },
});

/** Turn off one of the actor's own links (own links only, checked in-proc). Works on any licence. */
export const revokeCalendarFeedTokenAction = action({
  name: "project-calendar.revokeFeedToken",
  schema: revokeFeedTokenInput,
  permission: "projects:read",
  licence: "read",
  handler: (input, ctx) => revokeFeedToken(input, ctx.session.userId),
});
