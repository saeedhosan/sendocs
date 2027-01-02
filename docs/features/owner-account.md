# User Account — Technical Design

Authenticated users get one Account page to view and update their application-owned display name.

## Scope

### In Scope

- Logged-in users can view their profile: name, email, and avatar.
- Users can update their display name, except email address.
- Google users see their provider picture URL, resolved from the linked identity on every session.
- Users without a usable provider picture get a generated avatar using the first character of their display name.
- Owners can see their connected AI apps and disconnect each one ([ai.md](../ai.md)).
- Owners with a password can connect Google sign-in, and see whether it is connected. The rules are in [auth-and-access.md](auth-and-access.md).
- Account settings navigation is grouped in a card alongside the profile card.

### Out of Scope

- Changing the login email address.
- Uploading, replacing, or removing custom profile pictures.
- Saving profile image data or files.
- Importing, caching, proxying, or synchronizing provider-hosted profile images.
- Disconnecting Google, and other authentication providers.
- Notifications and other account preferences.

## API Design

### Account

**`GET /api/v1/auth/session`** — Return the authenticated user's profile and session.

- **Payload:** None; authenticated session cookie.
- **Response:** `200 OK` — Existing session response with `user.pictureUrl` or nullable.
- **Failure:** `401 Unauthorized` — Missing or invalid session.

**`PATCH /api/v1/account`** — Update the authenticated user's application display name.

- **Payload:** `{ "name": "Updated Name" }`; session cookie and CSRF token.
- **Response:** `200 OK` — Updated user profile with the existing session response shape.
- **Failure:** `401 Unauthorized` — Missing or invalid session.
- **Failure:** `403 Forbidden` — CSRF validation failed.
- **Failure:** `422 Unprocessable Entity` — Invalid display name.
- **Failure:** `429 Too Many Requests` — Rate limit exceeded (30/per minute).

## Low-Level Design

**Provider picture handling**

- Read the optional `picture` claim only from the verified Google ID token.
- Store the validated HTTPS Google-hosted URL in `auth_identities.picture_url`; never download or store image data.
- Refresh or clear the URL on Google sign-in. `GET /api/v1/auth/session` resolves it from provider metadata.
- The web server's Content Security Policy must allow images from `https://lh3.googleusercontent.com`, where Google serves profile pictures, or the browser blocks the picture. Set it in both `web/docker/nginx.conf` and `web/public/.htaccess`.
- Keep the URL in frontend memory only; do not persist it in browser storage.

**Display name update**

- Authenticate the request using the existing owner session.
- Do not update the OAuth provider's name or credentials.

### Core Components

**AccountController** — Handles authenticated account profile updates.

- `update(UpdateAccountRequest $request): Response`

**AccountService** — Updates the authenticated user's application profile.

- `update(User $user, UserData $data): User`

**UserData** — Carries validated application profile data.

- `name: string`

**GenerateAvatar** — Frontend fallback avatar behavior.

- `getInitials(string $name): string` — Returns the first character of the first word, uppercased (or `?` for an empty name).
- `getBackgroundColor(string $name): string`

## Security

- All account endpoints require an authenticated session and updates require CSRF protection.
- Users can only update their own profile and validate display names on the server.
- Ignore unrecognized fields, including client-supplied picture URLs.
- Never expose OAuth access tokens, refresh tokens, or provider credentials.
- Accept only validated Google-hosted HTTPS URLs from the provider; never accept a client-supplied URL.

## Testing

**Unit tests**

- Generate a single-character avatar from single-word and multi-word names.
- Generate deterministic avatar background colors.
- Resolve provider picture URLs when available.
- Return null when no provider picture exists.
- Reject unsupported or insecure picture URL schemes.

**Feature tests**

- Authenticated user can retrieve their account information.
- Authenticated user can update their display name.
- Updating the display name does not modify OAuth provider identity data.
- Users cannot update another user's profile.
- Invalid display names return validation errors.
- CSRF protection and rate limits are enforced.

**Integration tests**

- OAuth picture URL is persisted and returned by later session resolution.
- Missing or invalid provider pictures resolve to null.
- Frontend displays a single-character avatar when the picture URL is unavailable.
- Frontend falls back to a single-character avatar when the provider image fails to load.
- Updating the display name refreshes the displayed name and generated avatar.
