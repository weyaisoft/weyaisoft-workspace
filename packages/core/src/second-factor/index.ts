// SPDX-License-Identifier: MIT
// The second factor's pure pieces (review 16 sections 3 and 4; ARC-0112, ARC-0113, ARC-0114). Internal to core: nothing
// here is exported from the package's entry points except resealSecondFactors. The keys come from
// deriveSecondFactorSecretKey in crypto/keys.ts, one from EVO_AUTH_SECOND_FACTOR_KEY and, while it is rotated, one from
// EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS (ARC-0144).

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
  BACKUP_CODE_SEAL_NAME,
  SEALED_BACKUP_CODE_LENGTH,
  backupCodeDigest,
  formatBackupCode,
  generateBackupCodes,
  normaliseBackupCode,
  openBackupCode,
  sealBackupCode,
} from "./backup-codes.js";
export {
  type OpenedRow,
  type SealedTexts,
  type SecondFactorKeys,
  type Under,
  allOpen,
  buildReseal,
  currentSealOf,
  matchBackupCode,
  openRow,
  somePrevious,
  wipeRow,
} from "./two-keys.js";
export { encodeQr } from "./qr.js";
