"use server";

import { action } from "@/lib/action";
import { dismissEscalationAlert, upsertEscalationRule } from "../repository/escalations";
import { dismissEscalationAlertInput, upsertEscalationRuleInput } from "../schemas/escalation";

/** Turn an escalation on or off, or change its threshold (Manager on the project, checked in-proc). */
export const upsertEscalationRuleAction = action({
  name: "escalations.upsertRule",
  schema: upsertEscalationRuleInput,
  permission: "projects:update",
  handler: (input, ctx) => upsertEscalationRule(input, ctx.session.userId),
});

/** Put away one of the actor's own escalation alerts (own alerts only, checked in-proc). */
export const dismissEscalationAlertAction = action({
  name: "escalations.dismissAlert",
  schema: dismissEscalationAlertInput,
  permission: "projects:read",
  licence: "read",
  handler: (input, ctx) => dismissEscalationAlert(input, ctx.session.userId),
});
