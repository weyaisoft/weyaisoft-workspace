// SPDX-License-Identifier: MIT
// Email and password (review 15 section 2, ARC-0100, ARC-0101): hashing with a pepper and the password rules. Its own
// module beside passkeys, not a Provider: it is not OAuth.
export {
  DUMMY_PASSWORD_HASH,
  MAX_PASSWORD_ITERATIONS,
  PASSWORD_HASH_PREFIX,
  PASSWORD_ITERATIONS,
  hashPassword,
  isPasswordHash,
  verifyPassword,
  type PasswordCheck,
} from "./hash.js";
export {
  BREACH_CHECK_UNAVAILABLE,
  MAX_PASSWORD_LENGTH,
  PWNED_RANGE_URL,
  checkPassword,
  type BreachCheckOptions,
  type PasswordRefusal,
  type PasswordRules,
  type PasswordRulesCheck,
} from "./rules.js";
