# Changelog

## [Unreleased]

### Breaking changes

- `evo_sid`: the session cookie is now named evo_session. Upgrade: change what uses it.
- `evo_refresh`: the refresh cookie's name prefix is now __Secure-. Upgrade: change what uses it.
- `evo_uat`: the uat cookie's Path is now /. Upgrade: change what uses it.
- `evo_oauth`: the oauth cookie's SameSite is now Lax. Upgrade: change what uses it.
- `/legacy/profile`: the route is gone. Upgrade: change what uses it.
- `/me`: PUT is gone. Upgrade: change what uses it.
- `/admin/events`: the route answers only while admins are on. Upgrade: change what uses it.
- `legacy_refused`: the error code is gone. Upgrade: change what uses it.
- `invalid_request`: answers 400. Upgrade: change what uses it.
- `legacyOption`: the setting is gone. Upgrade: change what uses it.
- `basePath`: defaults to /auth. Upgrade: change what uses it.
- `EVO_AUTH_LEGACY_KEY`: the variable is gone. Upgrade: change what uses it.
- `EVO_AUTH_SECRET`: is now required by the auth side. Upgrade: change what uses it.
- `legacy_notice`: the email template is gone. Upgrade: change what uses it.
- `amr`: the claim is gone. Upgrade: change what uses it.
- `legacyTitle`: the localization key is gone. Upgrade: change what uses it.
- `legacyAdminLabel`: the admin string is gone. Upgrade: change what uses it.
- `user.legacy`: the webhook event is gone. Upgrade: change what uses it.
- `--evo-legacy-gap`: the custom property is gone. Upgrade: change what uses it.
- `.evo-legacy-card`: the class is gone. Upgrade: change what uses it.

## [0.0.1] - 2026-01-01

### Added

- The first entry.
