# Add password reset by emailed token

Adds a self-service password reset flow to `PasswordService`:

- `requestReset(email)` creates a single-use token valid for 30 minutes and emails a reset link. It returns normally whether or not the address is registered, so it can't be used to discover accounts.
- `completeReset(token, newPassword)` checks the token, applies the usual password strength rules, sets the new password and marks the token as used.

Only a SHA-256 digest of each token is stored (`ResetTokenRepository`), so a database leak doesn't expose usable tokens. `PasswordService` now also takes a `ResetMailer` and a `Clock` (for testability); wiring is updated in the app module in a follow-up.
