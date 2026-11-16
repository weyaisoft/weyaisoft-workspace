// SPDX-License-Identifier: MIT
// Email sending, one-time codes and links (review 15 section 1, ARC-0094 to ARC-0097, ARC-0099).
export { MAX_EMAIL_ADDRESS_LENGTH, isEmailAddress, normalizeEmail } from "./address.js";
export {
  EMAIL_MESSAGE_TYPES,
  EMAIL_TEMPLATE_PARTS,
  buildEmailMessage,
  escapeHtml,
  siteNameOf,
  type EmailMessage,
  type EmailMessageInput,
  type EmailMessageType,
  type EmailSender,
  type EmailTemplate,
  type EmailTemplateContext,
  type EmailTemplates,
  type SecondFactorNoticeWording,
} from "./message.js";
export { EMAIL_SEND_FAILED, EMAIL_SEND_TIMEOUT_MS, deliverEmail } from "./send.js";
export { devConsoleSender, isDevConsoleSender, isLocalAuthSide } from "./dev-console.js";
export { EMAIL_JOB_STORAGE_OPERATIONS, createEmailJob, type EmailJob, type EmailJobContext, type EmailJobPieces } from "./job.js";
export { EMAIL_LINK_PARAMETER, PASSKEY_SIGN_UP_LINK_PARAMETER, absoluteLink } from "./challenge.js";
export { EMAIL_ROUTES, EMAIL_STORAGE_OPERATIONS, countEmailSend, handleEmail, type EmailRouteContext, type EmailRouteName } from "./routes.js";
