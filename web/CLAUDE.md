# Web (React)

Owner dashboard, client portal and landing pages. React 19, TypeScript, Vite 8, React Router 7, Tailwind 4, shadcn on Base UI, zod 4. Package manager: Bun (`bun.lock`); do not use npm or yarn.

## Layout

- `src/app/` - `router.tsx`, `RootLayout`, guards (`RequireAuth`, `GuestOnly`), providers (`AuthProvider`, `ThemeProvider`).
- `src/features/<feature>/` - `account`, `auth`, `landing`, `portal`, `requests`. Each holds `pages/`, `components/`, and as needed `api.ts`, `types.ts`, `schemas`.
- `src/components/ui/` - shadcn primitives (lowercase files). Add new ones with the shadcn CLI, not by hand.
- `src/components/feedback/` - `LoadingState`, `ErrorState`, `EmptyState`; use these for every async screen.
- `src/components/forms/` - `FormField`, `FormError`.
- `src/layouts/` - `AuthLayout`, `GuestLayout`, `UserLayout`.
- `src/lib/api/` - `client.ts` (`apiRequest`, `ApiError`), `csrf.ts`, `errors.ts`.

## Conventions

- Named exports for components (`export function RequestsPage()`); no default exports.
- Imports: both relative and `@/` paths exist; use `@/` for new imports.
- Data fetching: feature `api.ts` objects (for example `requestsApi`) over `apiRequest`, called from `useEffect` with an `AbortSignal`, and screen state as `'loading' | 'error' | 'ready'`. No React Query or global store.
- Errors: catch `ApiError` and branch on `error.code`; show `error.details` per field for `validation_failed`; respect `retryAfter` on 429.
- CSRF: the token comes from the session call and lives in memory only. A `csrf_failed` response ends the session through `notifySessionInvalid()`.
- Portal: the magic-link token is read from the URL once and kept in memory, never in cookies or storage.
- Forms validate with zod schemas from the feature's `schemas` file.
- No third-party assets or CDNs; everything is self-hosted.
- API base is `/api/v1` through the Vite proxy; leave `VITE_API_URL` unset in dev.

## Tests

- `tests/unit/<area>/` - pure logic (Vitest).
- `tests/feature/<area>/` - components and pages rendered with `renderWithProviders` from `tests/helpers/render.tsx`.
- `tests/e2e/*.spec.ts` - Playwright; starts `bun run dev` with `PLAYWRIGHT=true` (no API proxy).
- `tests/journey/` - one full user journey against the real stack, with only the AI provider faked. The Build workflow runs it on the production images.

```bash
bun run test:lint                       # tsc -b and ESLint
bunx vitest run tests/feature/requests  # one folder or file
bun run test:e2e                        # Playwright
bun run test                            # everything
```
