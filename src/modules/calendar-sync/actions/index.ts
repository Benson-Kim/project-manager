"use server";

import { z } from "zod";
import { action } from "@/lib/action";
import { AppError } from "@/lib/errors";
import { messages } from "@/lib/messages";
import { publicOrigin } from "../feed-origin";
import { createCalendarFeed, revokeCalendarFeed } from "../repository/calendar-feed";
import { personTimeZone } from "../two-way/person-time-zone";

const noInput = z.object({}).strict();

/** The subscription link's full address. */
const feedUrl = (origin: string, token: string) => `${origin}/calendar/feed/${token}.ics`;

/**
 * A new private subscription link for the signed-in person (ADR-0086 §2.1), replacing any old one.
 * The address is returned only here: the database keeps the token's hash. Like the person's own
 * preferences it is keyed by the session's user id. The desktop edition offers no link.
 */
export const createCalendarFeedAction = action({
  name: "calendar-sync.createFeed",
  schema: noInput,
  permission: "todo-items:read",
  licence: "read",
  handler: async (_input, ctx) => {
    const origin = publicOrigin();
    if (origin === null) throw new AppError("VALIDATION", messages.calendarSync.feed.unavailable);
    const { token, feed } = await createCalendarFeed(ctx.session.userId, await personTimeZone());
    return { url: feedUrl(origin, token), feed };
  },
});

/** Turns the signed-in person's link off: calendars that subscribed to it stop updating. */
export const revokeCalendarFeedAction = action({
  name: "calendar-sync.revokeFeed",
  schema: noInput,
  permission: "todo-items:read",
  licence: "read",
  handler: async (_input, ctx) => {
    await revokeCalendarFeed(ctx.session.userId);
    return null;
  },
});
