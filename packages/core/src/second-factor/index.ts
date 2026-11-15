// SPDX-License-Identifier: MIT
// The second factor's pure pieces (review 16 sections 3 and 4; ARC-0112, ARC-0113, ARC-0114). Internal to core: nothing
// here is exported from the package's entry points. The keys come from deriveSecondFactorSecretKey and deriveBackupCodeKey
// in crypto/keys.ts.

export {
  SECRET_BYTES,
  SECRET_SEAL_NAME,
  TOTP_DIGITS,
  TOTP_PERIOD_SECONDS,
  OTPAUTH_PART_MAX_BYTES,
  type OtpauthFields,
  computeTotp,
  generateSecret,
  matchTotp,
  openSecret,
  otpauthUri,
  sealSecret,
  stepAt,
  toBase32,
} from "./totp.js";
export {
  BACKUP_CODE_ALPHABET,
  BACKUP_CODE_COUNT,
  BACKUP_CODE_LENGTH,
  formatBackupCode,
  generateBackupCodes,
  hashBackupCode,
  normaliseBackupCode,
} from "./backup-codes.js";
export { encodeQr } from "./qr.js";
