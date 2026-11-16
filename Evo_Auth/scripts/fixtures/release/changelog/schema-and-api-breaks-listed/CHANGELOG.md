# Changelog

Fixture for the release script.

## [0.1.0]

### Breaking changes

- The `users` table no longer has the `displayName` field.
  Upgrade: copy displayName into name before you deploy.
- `createGetAuth` is no longer exported. Upgrade: use `createAuth`.
- The `evo_session` cookie's Path is now the base path.
  1. Sign everyone in again after the upgrade.

### Added

- The first release.
