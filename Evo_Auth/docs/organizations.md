# Organisations in React

This page is for a developer using organisations from `@evo-auth/react`: the two hooks, the five components, the admin page's Organisations section and their strings. Organisations are groups of your app's users, each member with a role. The server side is in [Configuration](reference/configuration.md#organizations), the [organisation routes](server-api.md#organisation-routes) and the [security model](security-model.md#organisations).

## Turning them on

Set `organizations.enabled`, `organizations.roles` and `organizations.invitationUrl` in the server's config. `publicConfig(config)` then carries `organizations: { enabled, roles }`, each role as `{ key, label }`. The labels are what the components show, so they are public; the roles' permissions are not sent. While `enabled` is `false`, or with a server too old to send the field, every hook below loads nothing and every component renders nothing.

A role the server holds that `roles` does not list is shown by its key.

## Try it in the example

`examples/tanstack-convex` runs with organisations on and the default roles: Admin, who may do everything, and Member, who may see the members. Signed in, its header has the switcher and links to two pages, Organisation (`OrganizationProfile`) and Settings, a note for the organisation's managers behind `<Protect permission="org:profile:manage">`. Links open `/accept-invitation`, the page with `AcceptInvitation`. Signed out, none of this shows.

You need two GitHub accounts, one per person, each in its own browser or private window.

1. **Start the example.** In `examples/tanstack-convex`, run `pnpm convex:dev` and `pnpm dev` with the variables in [Variables](convex.md#variables) set, then open `http://localhost:3000`. To see the steps on the admin page as well, put the first person's user id (Profile shows it under the name) in `admins.userIds` in `shared/auth-config.ts`.
2. **Sign in as two people**, one in each window.
3. **Create.** The first person opens the switcher in the header, chooses Create organisation, and gives it a name. It becomes active, and Settings shows the note form.
4. **Invite.** From the switcher, Manage opens the Organisation page. Under Invitations, Create invitation and then Create link make a link. It is shown once. Copy it.
5. **Accept.** The second person opens the link, sees the organisation and the role, and chooses Accept invitation. They are a Member now. Settings tells them only managers see it.
6. **Change a role.** Under Members, the first person sets the second person's role to Admin. After a refresh, the second person's Settings shows the note.
7. **Remove.** The first person chooses Remove on the second person's row. After a refresh, the second person's Settings and the organisation in their switcher are gone.

Either person can choose Personal in the switcher at any point, and the home page and Settings follow.

The settings page shows how to guard your own data. `<Protect>` hides the form from anyone whose role lacks the permission. `convex/settings.ts` checks the same permission with `requireMembership` on every read and write, because anyone can call a Convex function directly. The example's `onInvitationCreated` is an internal action that runs after the invitation is stored. It sends nothing and neither logs nor stores the link. When the inviter types an address on the invitation form, Evo Auth itself sends the link through the app's `email.sender`, which in the example is the development mailbox; an app with a real sender gets the same message from its mail service. It never passes the link to `ctx.scheduler`, because scheduled functions keep their arguments.

### What the browser cases prove

`tests/acceptance/app/organizations.spec.ts` and `organizations-refusals.spec.ts` run the example against the local Convex backend in Chromium, Firefox and WebKit, headless, with two people in separate browser contexts. They prove that:

- an organisation created from the switcher becomes active in the switcher, on the home page and in the access token's `o` claim;
- a link copied from the Organisation page lets the second person join with the invitation's role, and the token leaves the address bar as soon as the page reads it;
- a Member does not see the settings, and after the first person makes them Admin and they refresh, they do;
- each person can switch to Personal and back, and the pages and the token follow;
- after removal the second person sees no settings and has nothing to switch to;
- after each step the admin page's Organisations section shows the member count and each member's role;
- the settings query, run on the deployment as each person, refuses whoever the page hides the form from;
- a slug someone else already took is refused under the slug field, and nothing is created;
- an invitation link opened a second time says "This invitation link doesn't work".

They do not cover real GitHub sign-in, because a fake provider stands in for it, or sending an invitation by email, which the browser cases do not exercise. Leaving, revoking an invitation, editing or deleting an organisation, and the admin page's own actions are covered by the React package's unit tests, not by these cases.

## Hooks

### `useOrganization()`

The active organisation: the one the session chose, carried in the access token. It reads `GET {basePath}/organizations/detail` for it.

| Field | Meaning |
| --- | --- |
| `isLoaded` | `true` once the detail has answered. While signed out, with organisations off or with none active, it follows the provider's `isLoaded`. |
| `organization` | `{ id, name, slug, imageUrl, createdAt, memberCount }`, or `null` when none is active, before it loads or when it failed. |
| `role` | The user's role key in it: the token's at first, then the server's. `null` when none is active. |
| `permissions` | The permissions the role gives now, as the server listed them. Empty until loaded. |
| `has(permission)` | `true` only when the server listed that permission. |
| `reload()` | Reads the detail again. The same function on every render. |

### `useOrganizationList()`

The user's own organisations, from `GET {basePath}/organizations`.

| Field | Meaning |
| --- | --- |
| `isLoaded`, `failed` | `isLoaded` is `true` once the list has answered, with data or not; `failed` is `true` when it answered without data. |
| `organizations` | Oldest membership first, each `{ id, name, slug, imageUrl, memberCount, role }`. |
| `canCreate` | Whether the server lets this user create an organisation. |
| `reload()` | Reads the list again. |
| `setActive(organizationId)` | Makes that organisation active for the session, or none with `null`. The new access token replaces the held one in every tab. |
| `create({ name, slug, imageUrl? })` | Creates an organisation with the user as its first member, in `organizations.creatorRole`. It does not make it active. |

`setActive` and `create` resolve `{ ok: true, value }` or `{ ok: false, error }` and never reject. `error` is one of the refusals below, or `not_found`, `reverification_required`, `rate_limited` or `refused` (any other answer, or none).

## Components

| Component | Props | What it does |
| --- | --- | --- |
| `OrganizationSwitcher` | `organizationProfileUrl?` | The active organisation as a menu button. The menu lists Personal, then each organisation with the user's role in it, the active one checked. Choosing one makes it active; Personal makes none active. Manage opens the active organisation's page: in a dialog, or at `organizationProfileUrl` when given. Create organisation is there only when `canCreate` is `true`. |
| `CreateOrganization` | `onClose`, `onCreated?` | A dialog with a name, a slug and an optional image address. The slug follows the name until edited. On success the new organisation becomes active, `onCreated` receives `{ id, name, slug, role, roleLabel }`, then `onClose` is called. Render it only while it should be open. |
| `OrganizationProfile` | `organizationId?` | One organisation's page, the active one by default, with Members, Invitations and Settings tabs. See below. |
| `AcceptInvitation` | `afterAcceptUrl?` | For the page at `organizations.invitationUrl`. See below. `afterAcceptUrl` defaults to `/`. |
| `Protect` | `permission?`, `role?`, `children` | Shows its children only when the active organisation's role holds `permission` and is `role`, each when given. With neither, any member of the active organisation. |

Each renders nothing while organisations are off, and all but `AcceptInvitation` render nothing while signed out, so give the page its own content for those cases.

> **`Protect` only hides.** It decides what this page shows, from what the browser was told. It protects nothing: anyone can call your routes and functions directly. Check the permission again on the server, in each route or function that acts, as [the Convex guide](convex.md#organisations-in-your-own-functions) shows.

### The organisation's page

What the person may do comes from the permissions the server lists for their role now, never from the role's name:

- **Members** lists everyone with their join date and role. With `org:memberships:manage`, each row has a role menu and Remove, except the person's own row. Anyone can leave.
- **Invitations**, with `org:invitations:manage`: the open invitations with their role, who made them and when they expire, each with Revoke, and Create invitation, which takes a role and an expiry of 1, 7, 14 or 30 days and, while `publicConfig` says `emailDelivery: true` (the server has an `email.sender`), an optional address. With an address the server also emails the link there; the address is for delivery only and plays no part in who may accept. The new link is shown once either way, with a copy control, and kept nowhere: not in storage, not in an address, not in a log.
- **Settings**: the name, slug and image with `org:profile:manage`, and Delete with `org:profile:delete`.

A person whose role holds none of these sees the members read-only and can leave.

Deleting needs a recent confirmation of identity. With a passkey this browser can use, the person confirms in place. Otherwise the browser goes to the provider and back. Before it leaves, the page keeps the user's id, the organisation's id, a random nonce and an expiry ten minutes on in this tab's `sessionStorage`, under `evo-auth:organization-pending`, and the address back carries only `evo_reverified=organization-{nonce}`. The delete confirmation reopens only when that nonce matches the entry this tab stored, the entry has not expired and it is the signed-in user's. Nothing is sent until the person confirms once more, and a link someone else made is a plain visit.

### Accepting an invitation

`AcceptInvitation` reads `evo_invitation` from the page's address on its first render in the browser and removes it at once, so the token stays out of the address bar, the history and later Referer headers. From then on the token travels only in request bodies: `POST {basePath}/invitations/preview` shows the organisation's name and the role, and `POST {basePath}/invitations/accept` joins.

A visitor who is signed out sees the invitation and the sign-in card, which brings them back to this page. To find the token after sign-in, the component keeps it in this tab's `sessionStorage` under `evo-auth:invitation`, with an expiry, and deletes it once the invitation is accepted, turns out not to work, or is replaced by another link. After accepting, the organisation becomes active and the browser goes to `afterAcceptUrl`.

A link that is missing, expired, revoked or used says "This invitation link doesn't work", as does one whose creator can no longer grant its role: a member who has since been removed, demoted below it or to a role that cannot invite, banned or deleted, or an app admin taken off `admins.userIds`. Someone who is already a member is told so, with a Continue button.

### Refusals

Each refusal a route gives has its own sentence. The components show these; with the hooks, `error` is the reason, so your own screens can say the same.

| Reason | Sentence key |
| --- | --- |
| `forbidden` (the role's permissions changed while the page was open; the page reloads what the person may do) | `orgRefusedForbidden` |
| `role_above_own` | `orgRefusedRoleAboveOwn` |
| `unknown_role` | `orgRefusedUnknownRole` |
| `not_member` | `orgRefusedNotMember` |
| `last_manager` | `orgRefusedLastManager` |
| `slug_taken` | `orgSlugTaken`, under the slug |
| `creation_not_allowed` | `orgRefusedCreationNotAllowed` |
| `rate_limited` | `orgRefusedRateLimited` |

## The admin page

While organisations are on, `AdminPanel` adds an Organisations section beside Users and Events:

- the organisations in creation order, 100 a page, with next and previous;
- one organisation's members with their join date, its open invitations, its details and its public metadata (read-only);
- Add member, by user id with a role; a role menu and Remove on each member; Create invitation, with the same optional address while `emailDelivery` is true, and Revoke; and Delete organisation;
- on a user's page, the organisations they belong to, with their role and Remove.

The admin may act on any organisation whatever their own role in it, and may give any role. The server still keeps the last-manager rule, and the panel says so in a sentence when a change is refused for it. Delete asks for a recent confirmation with the provider, as banning a user does: the page keeps the admin's id, the organisation's id and a nonce in this tab's `sessionStorage` under `evo-auth:admin-organization-pending`, and the address back carries only `evo_reverified=admin-org-{nonce}`.

The admin page's own strings are in `packages/react/src/admin/strings.ts`, for example `adminOrganizationsSection` (Organisations), `addMemberTitle` (Add a user to {name}) and `organizationLastManager` (This would leave nobody who can manage members. Give another member that role first.).

## Look

The components use the same `appearance` as the others ([Look](react.md#look)). Their parts are `orgMark`, `orgSwitcher`, `orgTrigger`, `orgMenu`, `orgItem`, `orgAction`, `orgProfile`, `orgHeader`, `orgTabs`, `orgTab`, `memberRow`, `roleBadge`, `roleButton`, `invitationRow`, `invitation`, `linkBox`, `banner`, `field`, `fieldLabel`, `input`, `fieldHelp` and `button`. `AdminPanel` adds `orgListRow`, `orgMemberRow`, `orgInvitationRow` and `roleMenuButton`.

## Strings

Every word comes from `defaultLocalization`, overridden by key in the provider's `localization`, as in [Strings](react.md#strings). The organisation components also use `cancel`, `close`, `retry`, `loading`, `loadFailed`, `accountActionUnavailable`, `deleteReverifyAgain`, `reverifyStart`, `confirmIdentityNeeded`, `confirmWith`, `usePasskey`, `passkeyWaiting` and `passkeyReverifyFailed`, and `AcceptInvitation` shows the sign-in card with its own strings.

| Key | Default |
| --- | --- |
| `orgSwitcherLabel` | Switch organisation. Now: {name} |
| `orgPersonal` | Personal |
| `orgManage` | Manage {name} |
| `orgManageGeneric` | Manage organisation |
| `orgCreate` | Create organisation |
| `orgNoneTitle` | No organisations yet |
| `orgNoneBody` | Create one, or open an invitation link someone sent you. |
| `orgListFailed` | Couldn't load your organisations. |
| `orgSwitchFailed` | Couldn't switch organisation. Try again. |
| `orgProfileTitle` | Organisation |
| `orgCreateTitle` | Create organisation |
| `orgCreateLede` | You'll be its first member, and can invite people once it's created. |
| `orgNameField` | Name |
| `orgNameRule` | Give it a name of up to 64 characters. |
| `orgSlugField` | Slug |
| `orgSlugHelp` | A short, unique name the app can use in web addresses. |
| `orgSlugChangeHelp` | A short, unique name the app can use in web addresses. Changing it can break links that use the old one. |
| `orgSlugCount` | {count} / {max} |
| `orgSlugRule` | Use lower-case letters, digits and hyphens only, such as saltmarsh-press. |
| `orgSlugTaken` | {slug} is already taken. Try another slug. |
| `orgImageField` | Image address |
| `orgOptional` | Optional |
| `orgImageHelp` | The address of a picture, such as your logo. Without one, the initials are shown. |
| `orgImageRule` | Use an https:// address. |
| `orgImagePlaceholder` | https:// |
| `orgCreateSubmit` | Create organisation |
| `orgCreating` | Creating… |
| `orgCreated` | {name} created. You're its {role}. |
| `orgCreateFailed` | Couldn't create the organisation. Try again. |
| `orgMembersTab` | Members |
| `orgInvitationsTab` | Invitations |
| `orgSettingsTab` | Settings |
| `orgSlugLabel` | Slug |
| `orgMemberCountOne` | {count} member |
| `orgMemberCountMany` | {count} members |
| `orgCreatedOn` | Created {date} |
| `orgYou` | You |
| `orgJoined` | Joined {date} |
| `orgRoleOf` | Role of {name}: {role} |
| `orgRoleMenu` | Role |
| `orgRoleChanged` | {name}'s role is now {role}. |
| `orgRemove` | Remove |
| `orgRemoveLabel` | Remove {name} |
| `orgReadOnly` | Your role doesn't let you change roles, remove members or invite people. |
| `orgLeaveTitle` | Leave organisation |
| `orgLeaveBody` | You'll lose access to {name} and need a new invitation to join again. |
| `orgLeave` | Leave |
| `orgLeaveConfirmTitle` | Leave {name}? |
| `orgLeaveConfirmBody` | You lose access to it straight away, and need a new invitation to join again. |
| `orgLeaveConfirm` | Leave organisation |
| `orgLeaving` | Leaving… |
| `orgLeft` | You left {name}. |
| `orgRemoveConfirmTitle` | Remove {name}? |
| `orgRemoveConfirmBody` | They lose access to {organization} and would need a new invitation to join again. |
| `orgRemoveSummary` | {role}, joined {date} |
| `orgRemoveConfirm` | Remove member |
| `orgRemoving` | Removing… |
| `orgRemoved` | {name} removed. |
| `orgInvitationsIntro` | Each link works once and lets whoever opens it join with its role. |
| `orgCreateInvitation` | Create invitation |
| `orgJoinsAs` | Joins as |
| `orgInvitedBy` | {name}, {date} |
| `orgFormerMember` | A former member |
| `orgExpires` | Expires |
| `orgExpiresAt` | {date} |
| `orgRevoke` | Revoke |
| `orgRevokeLabel` | Revoke the {role} invitation made by {name} |
| `orgInvitationsFoot` | A link is shown only when it's created. If one is lost, revoke it and create another. |
| `orgInvitationsTruncated` | Showing the 100 oldest open invitations. |
| `orgNoInvitationsTitle` | No pending invitations |
| `orgNoInvitationsBody` | Create a link to invite someone. You choose their role; the link works once, and you send it yourself. |
| `orgJustCreated` | Just created |
| `orgInviteTitle` | Create invitation |
| `orgInviteLede` | You get a link to send yourself. The first person to open it and sign in joins {name} with this role. |
| `orgInviteRole` | Role |
| `orgInviteExpiry` | Link expires after |
| `orgExpiryOneDay` | 1 day |
| `orgExpiryDays` | {count} days |
| `orgInviteExpiryHelp` | If no one uses it, the link stops working on {date}. |
| `orgInviteLedeEmail` | You get a link to share. The first person to open it and sign in joins {name} with this role. |
| `orgInviteTo` | Send the invitation to |
| `orgInviteToOptional` | Optional |
| `orgInviteToHelp` | We email the link to this address as well as showing it to you. Whoever opens the link can join, whatever address they sign in with. |
| `orgInviteToInvalid` | Enter a full address, like name@example.com, or leave it empty. |
| `orgLinkSentTitle` | Sent to {address} |
| `orgLinkSentBody` | The email holds this link. It's also shown here once, so copy it now if you want to send it another way. |
| `orgSentTo` | Sent to |
| `orgInviteSubmit` | Create link |
| `orgInviting` | Creating… |
| `orgInviteFailed` | Couldn't create the invitation. Try again. |
| `orgLinkTitle` | Invitation link |
| `orgLinkWarnTitle` | Copy it now. It's shown only once. |
| `orgLinkWarnBody` | After you close this, the link can't be shown again. Send it to the person yourself, by email or chat. |
| `orgLinkField` | Link |
| `orgCopyLink` | Copy link |
| `orgCopied` | Copied |
| `orgWorks` | Works |
| `orgWorksOnce` | Once |
| `orgDone` | Done |
| `orgRevokeTitle` | Revoke this invitation? |
| `orgRevokeBody` | Its link stops working. Anyone you sent it to will need a new one. |
| `orgRevokeSummary` | Expires {date} |
| `orgRevokeConfirm` | Revoke invitation |
| `orgRevoking` | Revoking… |
| `orgRevoked` | Invitation revoked. |
| `orgSave` | Save changes |
| `orgSaving` | Saving… |
| `orgSaveNote` | Members see changes the next time their page loads. |
| `orgSaved` | Changes saved. |
| `orgSaveFailed` | Couldn't save the changes. Try again. |
| `orgDeleteTitle` | Delete organisation |
| `orgDeleteBody` | Delete {name} for everyone, with its memberships and pending invitations. This cannot be undone. |
| `orgDelete` | Delete organisation |
| `orgDeleteConfirmTitle` | Delete {name}? |
| `orgDeleteConfirmBody` | It's deleted for every member, with its pending invitations. This cannot be undone. |
| `orgDeleteReturned` | You confirmed with {provider}. Confirm once more to delete {name}. |
| `orgDeleting` | Deleting… |
| `orgDeleteFailed` | Couldn't delete the organisation. Try again. |
| `orgDeleted` | {name} deleted. |
| `orgUnavailableTitle` | This organisation isn't available |
| `orgUnavailableBody` | You're not a member of it, or it no longer exists. |
| `orgNoneActive` | Choose an organisation to see it here. |
| `orgRefusedForbidden` | Your permissions here changed. The page now shows what you can do. |
| `orgRefusedRoleAboveOwn` | You can only give roles, and change members, whose permissions your own role also has. |
| `orgRefusedUnknownRole` | That role no longer exists in this app. Choose another. |
| `orgRefusedNotMember` | They're no longer a member. |
| `orgRefusedLastManager` | This would leave nobody who can manage members. Give another member that role first. |
| `orgRefusedCreationNotAllowed` | Only the app's admins can create organisations. |
| `orgRefusedRateLimited` | Too many attempts. Wait a moment and try again. |
| `inviteJoin` | Join {name} |
| `inviteAs` | You're invited as |
| `inviteSignInHint` | Sign in to accept. You come back here afterwards. |
| `inviteSignedInAs` | Signed in as |
| `inviteNotYou` | Not you? Sign out |
| `inviteAccept` | Accept invitation |
| `inviteAccepting` | Joining… |
| `inviteFine` | This link works once. Accepting uses it up. |
| `inviteInvalidTitle` | This invitation link doesn't work |
| `inviteInvalidBody` | Ask the person who sent it for a new link. |
| `inviteAlreadyTitle` | You're already a member |
| `inviteAlreadyBody` | You're in {name} already, so there's nothing to accept. |
| `inviteContinue` | Continue |
| `inviteFailed` | Couldn't accept the invitation. Try again. |

A `{name}` in braces is a value the component fills in.
