"use server";

import { action } from "@/lib/action";
import { AppError } from "@/lib/errors";
import { messages } from "@/lib/messages";
import { projectLinkAddress } from "@/modules/calendar-sync/feed-origin";
import { newFeedToken } from "@/modules/calendar-sync/feed-token";
import { personTimeZone } from "@/modules/calendar-sync/two-way/person-time-zone";
import { createFeedToken, revokeFeedToken } from "../repository/project-calendar";
import {
  calendarFeedPath,
  createFeedTokenInput,
  revokeFeedTokenInput,
} from "../schemas/project-calendar";

/**
 * Make a calendar link for one project (Viewer on it, checked in-proc; at most 10 live per user).
 * The answer carries the link's address once; only its hash is kept, so it can never be shown
 * again. A link made on the desktop edition is read by calendar apps on that PC only.
 */
export const createCalendarFeedTokenAction = action({
  name: "project-calendar.createFeedToken",
  schema: createFeedTokenInput,
  permission: "projects:read",
  handler: async (input, ctx) => {
    const address = projectLinkAddress();
    if (address === null)
      throw new AppError("VALIDATION", messages.projectCalendar.feeds.unavailable);
    const { token, hash } = newFeedToken();
    const feedToken = await createFeedToken(
      input,
      { tokenHash: hash, timeZone: await personTimeZone() },
      ctx.session.userId,
    );
    return { feedToken, url: `${address.origin}${calendarFeedPath(token)}` };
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
