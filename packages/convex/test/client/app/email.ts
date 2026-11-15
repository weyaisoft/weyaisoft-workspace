// The client test app's email sender, as an app would write it: an internal action that takes the message with the
// package's validator and hands it on. Here it keeps the message in the case's control, where a real app would call its
// mail provider. registerRoutes runs it with ctx.runAction after the operation has committed.

import { internalActionGeneric as internalAction } from "convex/server";
import { evoEmailMessageValidator } from "../../../src/client/index.js";
import { control } from "../control.js";

export const sendEmail = internalAction({
  args: evoEmailMessageValidator,
  handler: async (_ctx, message) => {
    control.mail.push(message);
  },
});
