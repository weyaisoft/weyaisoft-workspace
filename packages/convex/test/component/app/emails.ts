// The component tests' stand-in for the app's email job (review 15 section 5, the code route's timing): an internal
// action that takes { challengeId } only, as createEmailJob's does. The storage contract never runs it; the harness
// hands startEmailChallenge its handle so the component can schedule it, and a case reads what was scheduled.

import { internalActionGeneric as internalAction } from "convex/server";
import { v } from "convex/values";

export const job = internalAction({
  args: { challengeId: v.string() },
  handler: async () => undefined,
});
