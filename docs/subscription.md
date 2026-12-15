# Subscription Design for Sendocs

<!-- Writing rules: one fact per line, no filler, replace every [placeholder], remove unused rows. -->

## Introduction

The subscription system defines Free, Pro, and Max plans for Sendocs owners and enforces each plan's request, item, file-size, and storage limits. It manages paid access through Stripe Checkout while keeping client portal users account-free.

## Design Scope

**In Scope**

- Free, Pro, and Max plan entitlements.
- Request quota tracking and renewal resets.
- Stripe Checkout for paid subscriptions.
- Subscription upgrades, downgrades, cancellation, payment failures, refunds, and disputes.
- Billing & Usage page and account usage API.
- Stripe webhook verification and idempotent processing.

**Out of Scope**

- Additional payment providers in the initial integration.
- Public API or UI for manually assigning plans.
- Paid features beyond higher usage limits.
- Subscription history and multiple concurrent subscriptions per user.

## Pricing and Plans

**Pricing Table**

| Plan | Price | Interval | Trial |
| --- | ---: | --- | --- |
| Free | $0 | None | None |
| Pro | $10 USD | Monthly | None |
| Max | $20 USD | Monthly | None |

**Usage Limits and Enforcement**

| Resource | Plan | Limit | Reset | At Limit |
| --- | --- | ---: | --- | --- |
| Request creations | Free | 5 total | Never | Block new requests |
| Request creations | Pro | 25 | Subscription renewal | Block new requests |
| Request creations | Max | 100 | Subscription renewal | Block new requests |
| Items per request | Free | 5 | Per request | Block additional items |
| Items per request | Pro | 10 | Per request | Block additional items |
| Items per request | Max | 20 | Per request | Block additional items |
| Maximum file size | Free | 10 MB | Per upload | Reject upload |
| Maximum file size | Pro | 25 MB | Per upload | Reject upload |
| Maximum file size | Max | 50 MB | Per upload | Reject upload |
| Total storage | Free | 250 MB | Until files are deleted | Block uploads |
| Total storage | Pro | 10 GB | Until files are deleted | Block uploads |
| Total storage | Max | 50 GB | Until files are deleted | Block uploads |

- Request quota is consumed only after a request is successfully created.
- Completing, deleting, revoking, or expiring a request does not restore request quota.
- Unused Pro and Max request quota does not roll over.
- Free request quota is lifetime-based and never resets.
- Paid request quota resets on each subscription renewal date.
- Client portal users do not need an account or subscription.
- Storage usage includes files pending object deletion until cleanup succeeds.
- Link expiration is a shared product rule, not a plan entitlement.

## Billing and Payments

**Payments**

- **Provider:** Stripe is the initial provider; the design allows additional providers such as PayPal later.
- **Checkout:** Use Stripe-hosted Checkout; do not collect or store card details in Sendocs.
- **Integration:** `stripe/stripe-php` behind `App\Billing\Contracts\BillingProvider` ([TD-010](decisions.md#td-010---stripe-billing-integration)); paid plans stay unavailable until `STRIPE_SECRET` and the plan's price ID are set.
- **Currency and tax:** Prices are in USD; show applicable taxes separately at checkout based on provider support and applicable requirements.
- **Invoices:** Provide an invoice or payment receipt for every successful payment, according to provider capabilities.

**Failures and Refunds**

- **Retries:** Three payment retry attempts, one per day.
- **Grace period:** Three days; the paid plan remains active during the grace period.
- **Refunds:** Manual review; a full refund ends the paid subscription and moves the owner to Free.
- **Disputes:** Suspend paid entitlements while a chargeback or payment dispute is unresolved. Restore the paid plan if the dispute is upheld; move the owner to Free if it is lost.

## Subscription Lifecycle

| From | Event | To | Access |
| --- | --- | --- | --- |
| free | Successful checkout | active | Paid plan limits apply immediately |
| active | Renewal payment fails | past_due | Paid access during the three-day grace period |
| past_due | Payment succeeds | active | Paid access continues; renewal state is updated |
| past_due | Three retries fail or grace period ends | free | Free plan limits apply |
| active | Cancellation requested | canceling | Paid access until current period ends |
| canceling | Resume before period end | active | Paid access continues |
| canceling | Current period ends | free | Free plan limits apply |
| active | Upgrade payment succeeds | active | New plan applies immediately; current-period request usage carries over |
| active | Payment dispute opened | disputed | Paid entitlements are suspended until resolution |
| disputed | Dispute upheld | active | Existing paid plan and access are restored |
| disputed | Dispute lost | free | Free plan limits apply |
| active | Downgrade requested | active | Current plan remains until next renewal |

- `free` is the user's plan when no paid subscription is active; it is not a Stripe subscription status.
- Subscription state is derived from verified server-side billing events, not browser redirects.
- A `disputed` subscription keeps its paid plan identifier but receives Free entitlements until the dispute is resolved.

## Subscription Changes

**Upgrades**

- **Effective:** Immediately after successful payment.
- **Proration:** Charge the prorated price difference for the remaining current billing period.
- **Usage:** Carry the current request usage counter into the upgraded plan; apply the new plan limit immediately without resetting usage.

**Downgrades**

- **Effective:** At the next renewal date.
- **Credit:** No refund or credit for the remaining period.

**Over-limit Data**

- **Existing data:** Keep existing requests and uploaded files; never delete automatically on downgrade or cancellation.
- **New actions:** Block actions that exceed the current plan limits until usage is within limits.

**Cancellation**

- **Effective:** At the end of the current billing period.
- **Resume:** Allow resuming before the current billing period ends; after expiry, the user must subscribe again.
- **Data retention:** No automatic deletion due to cancellation or downgrade; normal owner deletion and account deletion rules still apply.
- **Account deletion:** Block account deletion while a paid subscription is active, past due, scheduled to cancel, or in its grace period. The owner must cancel the subscription and wait until it has ended and the account is on Free before deleting the account.

## Data Model

**users**

| Column | Type | Key / Constraint | Purpose |
| --- | --- | --- | --- |
| `id` | UUID | PK | Owner identifier |
| `plan` | VARCHAR(20) | NOT NULL, default `free` | Current plan identifier; disputed subscriptions temporarily receive Free entitlements |
| `free_requests_used` | INTEGER | NOT NULL, default 0, CHECK >= 0 | Lifetime Free request creations used |

**subscriptions**

| Column | Type | Key / Constraint | Purpose |
| --- | --- | --- | --- |
| `id` | UUID | PK | Subscription identifier |
| `user_id` | UUID | FK users.id, UNIQUE | One current subscription record per user |
| `provider` | VARCHAR(20) | NULL | `stripe` for paid subscriptions; null for Free |
| `provider_customer_id` | VARCHAR(255) | UNIQUE(provider, provider_customer_id), NULL | Provider customer reference |
| `provider_subscription_id` | VARCHAR(255) | UNIQUE(provider, provider_subscription_id), NULL | Provider subscription reference |
| `status` | VARCHAR(20) | NOT NULL | `free`, `active`, `past_due`, `canceling`, or `disputed` |
| `requests_used` | INTEGER | NOT NULL, default 0, CHECK >= 0 | Request creations used in the current billing period |
| `current_period_start` | TIMESTAMPTZ | NULL | Current paid billing period start; null for Free |
| `current_period_end` | TIMESTAMPTZ | NULL | Renewal date and billing period end; null for Free |
| `cancel_at_period_end` | BOOLEAN | NOT NULL, default false | Whether cancellation is scheduled |
| `retry_count` | INTEGER | NOT NULL, default 0, CHECK >= 0 | Failed renewal attempts |
| `grace_period_ends_at` | TIMESTAMPTZ | NULL | End of payment-failure grace period |
| `created_at` | TIMESTAMPTZ | NOT NULL | Record creation time |
| `updated_at` | TIMESTAMPTZ | NOT NULL | Last update time |

**billing_webhook_events**

| Column | Type | Key / Constraint | Purpose |
| --- | --- | --- | --- |
| `id` | UUID | PK | Processing record identifier |
| `provider_event_id` | VARCHAR(255) | NOT NULL | Event identifier from the provider |
| `provider` | VARCHAR(20) | NOT NULL | Event provider |
| `event_type` | VARCHAR(100) | NOT NULL | Provider event type, for routing and diagnosis |
| `status` | VARCHAR(20) | NOT NULL, default `pending` | `pending`, `processing`, `processed`, or `failed` |
| `attempt_count` | INTEGER | NOT NULL, default 0, CHECK >= 0 | Number of processing attempts |
| `last_attempt_at` | TIMESTAMPTZ | NULL | Most recent processing attempt |
| `next_retry_at` | TIMESTAMPTZ | NULL | Scheduled retry time |
| `processed_at` | TIMESTAMPTZ | NULL | Successful processing time |
| `last_error` | TEXT | NULL | Sanitized summary of the last failure; never store secrets or payload credentials |
| | | UNIQUE(provider, provider_event_id) | Provider-scoped idempotency key |

**Indexes**

- `subscriptions.user_id`: enforce one current subscription per user and support account lookup.
- `subscriptions(provider, provider_customer_id)`: locate a provider customer without cross-provider collisions.
- `subscriptions(provider, provider_subscription_id)`: locate a subscription from provider events without cross-provider collisions.
- `billing_webhook_events(provider, provider_event_id)`: enforce provider-scoped webhook idempotency.
- `billing_webhook_events(status, next_retry_at)`: find pending and retryable events.

**Relationships**

- `users` → `subscriptions`: one-to-one; one current subscription-state record is maintained for every user.
- `users` → `billing_webhook_events`: no direct relationship; provider events are unique within each provider.

## API Design

### Account Usage

Returns the authenticated owner's current plan, usage, and limits. The backend is authoritative for all entitlement checks.

**GET /api/v1/account/usage**: Get current plan usage and limits.

- **Payload:** None; requires owner session cookie.
- **Success:** `200`.
- **Failure:** `401`: no valid owner session.
- **Failure:** `429`: rate limit exceeded.
- **Response:** `{ plan, requests: { used, limit, remaining, resetsAt }, storage: { usedBytes, limitBytes }, itemsPerRequestLimit, maxFileSizeBytes, subscription: { plan, status, cancelAtPeriodEnd, currentPeriodEnd, gracePeriodEndsAt } }`; `resetsAt` is null for Free.
- `plan` is the plan that applies now; `subscription.plan` is the plan paid for, which differs while a dispute or an expired grace period suspends paid access.

### Checkout

Starts Stripe-hosted Checkout for a Free owner. The response grants nothing; the plan changes only from a verified webhook.

**POST /api/v1/billing/checkout**: Start checkout for a paid plan.

- **Payload:** `{ plan }`, `pro` or `max`; requires owner session cookie and CSRF token.
- **Success:** `200` with `{ url }`, the hosted Checkout page to redirect to.
- **Failure:** `401`: no valid owner session. `403`: CSRF token missing or invalid.
- **Failure:** `409` `subscription_exists`: the owner already has a paid subscription.
- **Failure:** `422`: plan is missing or not a paid plan.
- **Failure:** `429`: more than 10 attempts per minute per owner.
- **Failure:** `503` `billing_unavailable`: Stripe credentials or the plan's price ID are not configured.
- The first checkout creates the Stripe customer and stores it on the subscription record; later checkouts reuse it.
- Checkout returns to `/account/billing?checkout=success` or `?checkout=cancelled`.
- The returned `url` must be `https://checkout.stripe.com/...` with no port or credentials; the API answers `502` `billing_provider_error` otherwise, and the web app checks it again before redirecting.

### Change Plan

**POST /api/v1/billing/subscription/plan**: Move an active subscription between Pro and Max.

- **Payload:** `{ plan }`, `pro` or `max`; requires owner session cookie and CSRF token.
- **Success:** `204`.
- **Upgrade:** Stripe invoices the prorated difference at once (`always_invoice`, `pending_if_incomplete`); the new plan applies only when that payment succeeds, and current-period usage carries over.
- **Downgrade:** A Stripe subscription schedule keeps the current price to the end of the period and bills the new price from the next renewal.
- **Same plan:** Withdraws a scheduled downgrade. Any change releases an earlier schedule first.
- **Failure:** `401`: no valid owner session. `403`: CSRF token missing or invalid.
- **Failure:** `402` `payment_failed`: the upgrade payment did not succeed; the plan is unchanged.
- **Failure:** `409` `no_subscription`: no paid subscription. `409` `subscription_not_active`: past due, canceling, or disputed.
- **Failure:** `422`: plan is missing or not a paid plan.
- **Failure:** `429`: more than 10 attempts per minute per owner, shared with cancel and resume.
- **Failure:** `503` `billing_unavailable`: Stripe or the plan's price is not configured.

### Cancel and Resume

**POST /api/v1/billing/subscription/cancel**: Cancel the paid subscription at the end of the current period.

**POST /api/v1/billing/subscription/resume**: Withdraw a scheduled cancellation before the period ends.

- **Payload:** None; requires owner session cookie and CSRF token.
- **Success:** `204`. Repeating a request that is already in effect also returns `204` without calling Stripe.
- **Failure:** `401`: no valid owner session. `403`: CSRF token missing or invalid.
- **Failure:** `409` `no_subscription`: the owner has no paid subscription, or it has already ended.
- **Failure:** `429`: more than 10 attempts per minute per owner.
- **Failure:** `503` `billing_unavailable`: Stripe is not configured.
- Sets `cancel_at_period_end` in Stripe and applies the subscription state Stripe returns; webhooks confirm the same state. Paid access and usage continue until the period ends.

**Rules**

- Checkout, plan change, cancel, and resume share a per-owner lock (30 seconds, released when the action ends). A second request while one runs returns `409` `billing_in_progress` without calling Stripe.
- Starting Checkout expires the owner's other open Checkout sessions, so two tabs cannot complete two subscriptions.
- Any Stripe API failure on these endpoints returns `502` `billing_provider_error` with a generic message. Stripe's error text, request ID, and parameter names are only reported to the logs.
- Plan assignment changes only from verified provider events.
- Subscription and usage values are never accepted from the browser as authoritative input.

## UI and UX

**Page Routing**

- `/account/billing`: Billing & Usage page, linked after Profile in the account menu.

**Pricing**

- **Actions:** Show Free, Pro, and Max prices and plan limits. A Free owner gets "Upgrade to Pro/Max", which opens Checkout. An active subscriber gets "Upgrade to Max" or "Switch to Pro at renewal".
- **States:** Current plan and plan comparison; no plan action while past due, canceling, or disputed.

**Checkout**

- **Actions:** Stripe-hosted Checkout; Sendocs does not collect card details.
- **States:** `?checkout=success` shows a confirmation and re-reads usage once after three seconds while the plan is still Free; `?checkout=cancelled` confirms nothing was charged. Verified webhooks determine plan access.

**Billing Settings**

- **Actions:** Display current plan, request quota, storage usage, and plan limits, with the renewal or end date. "Cancel plan" while active and "Resume plan" while canceling.
- **States:** Free, active, past due, cancellation scheduled, and payment dispute.

## Webhooks

**Events**

| Event | Action |
| --- | --- |
| Checkout completed | Verify provider subscription and apply the paid plan |
| Invoice payment succeeded | Mark subscription active and reset paid request quota for the new billing period |
| Invoice payment failed | Mark subscription past due and begin the three-day grace period |
| Subscription updated | Synchronize verified plan, billing period, and cancellation state |
| Subscription deleted | Move the user to Free and preserve existing data |
| Dispute created or closed | Suspend paid entitlements, restore them, or end the subscription |
| Charge refunded | End the subscription after a full refund |

**Endpoint**

- **POST /api/v1/billing/webhooks/stripe**: called by Stripe; no session or CSRF.
- Verify the `Stripe-Signature` header against `STRIPE_WEBHOOK_SECRET` with a five-minute tolerance; reject with `400 invalid_signature`.
- Return `503 billing_unavailable` while the webhook secret is not configured, so Stripe retries.
- Record only the event ID and type as `pending` and answer `200 { received: true }`; a duplicate event ID is acknowledged without a second record.
- Rate limit: 600 per minute per IP.

**Processing Rules**

- **Signature:** Verify the Stripe signature using the endpoint secret before processing.
- **Duplicates:** Store each event under `UNIQUE(provider, provider_event_id)` and process it once.
- **State:** Create the event record as `pending`, mark it `processing` during work, then `processed` or `failed` when the attempt ends.
- **Retries:** Increment `attempt_count`, record `last_attempt_at`, and set `next_retry_at` for transient failures. Retry failed events with backoff; alert after repeated failures and retain the event for recovery.
- **Recovery:** Reclaim stale `processing` events after a worker interruption; never mark an event processed before its subscription update commits.
- **Schedule:** A queued job processes each new event at once; `billing:webhooks` runs every minute to retry due `pending` or `failed` events.
- **Backoff:** Retries wait 1 minute, doubling per attempt up to 1 hour; events are kept and retried indefinitely.
- **Alerting:** From the fifth failed attempt, each failure is logged as critical with the event identifiers.
- **Stale claims:** A `processing` claim older than 10 minutes is reclaimed as `failed` and retried.
- **Out-of-order:** Retrieve the current subscription from Stripe and apply the latest provider state instead of trusting event arrival order.
- **Sync:** Checkout, `customer.subscription.*` and `invoice.*` events resolve to a subscription ID, read the subscription back from Stripe, and match the owner by subscription ID, then customer ID, then `metadata.user_id`. Other events and unknown owners are processed with no change.
- **Status mapping:** Stripe `active` or `trialing` is `active` (`canceling` when `cancel_at_period_end`), `past_due` is `past_due`, `canceled`, `unpaid` and `incomplete_expired` move the owner to Free; `incomplete` grants nothing.
- **Period:** A new subscription ID or period start resets `requests_used`; a plan change inside the period keeps it.
- **Ended subscriptions:** Only the owner's current subscription ending moves them to Free; the customer ID is kept for the next checkout.
- **Unknown price:** A price that matches no plan fails the event so it is retried after the price is configured.
- **Disputes:** Subscription updates never clear `disputed`; only dispute events do.
- **Payment failures:** A past-due subscription starts `grace_period_ends_at` at the first failure and keeps it through retries; `retry_count` is the latest invoice's failed attempts minus the first. Paid entitlements stop once the grace period ends or `retry_count` reaches three, while `users.plan` is kept. A paid invoice clears both fields and restores access.
- **Disputes and refunds:** `charge.dispute.*` events read the dispute back from Stripe and match the owner by the charge's customer. An open dispute sets `disputed`; a won (or closed inquiry) dispute lifts it and re-applies the subscription's provider state; a lost dispute cancels the Stripe subscription at once without proration and moves the owner to Free. `charge.refunded` does the same as a lost dispute only for a full refund; partial refunds change nothing.
- **Stripe settings:** Configure Smart Retries for three retries within three days, then cancel the subscription, so Stripe's own state ends where Sendocs's grace period does.

## Security

- Verify Stripe webhook signatures before trusting event data.
- Grant paid entitlements only from verified server-side provider state.
- Never trust plan, price, quota, or subscription status supplied by the browser.
- Keep Stripe secret keys and webhook secrets outside source control and client bundles.
- Do not store payment card numbers or security codes in Sendocs.
- Scope usage queries and quota enforcement to the authenticated owner.
- Apply request and storage checks atomically to prevent concurrent quota overuse.

## Testing

**Unit Tests**

- Resolve plan limits for Free, Pro, and Max.
- Calculate remaining request quota and reset dates.
- Verify quota consumption occurs only after successful request creation.
- Verify completed, deleted, revoked, and expired requests do not restore quota.
- Verify prorated upgrade and renewal-period boundaries.
- Verify upgrades carry current-period request usage without resetting the counter.
- Verify full refunds, disputed payments, and dispute resolution update paid access correctly.
- Verify account deletion is blocked until the paid subscription has ended.

**Feature Tests**

- Free request quota remains consumed permanently.
- Pro and Max request quotas reset at renewal and do not roll over.
- Downgrade and cancellation preserve existing requests and files.
- Over-limit new actions are blocked under the effective plan.
- Usage endpoint returns only the authenticated owner's usage.
- Invalid webhook signatures are rejected and duplicate events are processed once per provider.
- Webhook failures persist retry state, recover stale processing records, and alert after repeated failures.
- Payment failure retries, grace-period transitions, refunds, and dispute outcomes apply the documented rules.
- Account deletion is rejected while a paid subscription remains active, past due, canceling, or disputed.
- A disputed subscription receives Free entitlements while its paid plan identifier is retained for restoration if the dispute is upheld.

**End-to-End Tests**

- Billing & Usage page shows the current plan, request quota, storage usage, and limits.
- Hosted checkout return does not grant a plan without a verified webhook.
- Upgrade, downgrade, cancellation, resume, and payment-failure states display correctly.

## Decisions

**Decided**

- Plans: Free, Pro, and Max; monthly prices are $0, $10, and $20 USD.
- Free allows five lifetime request creations; Pro allows 25 and Max allows 100 per billing period.
- Free quota never resets; paid quota resets on each renewal date without rollover.
- Successful request creation consumes one quota unit; deleting or completing requests does not restore it.
- Stripe is the initial provider and hosted Stripe Checkout is the checkout flow.
- The provider boundary should allow PayPal or another provider later.
- Paid subscription details are stored separately from the user plan.
- One current subscription record is maintained per user; subscription history is out of scope.
- Upgrades are immediate with prorated charges; downgrades apply at renewal without credit.
- Cancellation applies at period end and can be resumed before expiry.
- Payment failures have three daily retries and a three-day grace period.
- Full refunds require manual review and end the paid subscription.
- An unresolved payment dispute suspends paid entitlements; an upheld dispute restores the paid plan and a lost dispute moves the owner to Free.
- Account deletion is blocked until a paid subscription has ended and the owner is on Free.
- Upgrading carries request usage into the new plan without resetting the counter.
- Webhook event IDs are unique per provider; webhook processing state and retry metadata are persisted.
- Existing data is retained after downgrade or cancellation.
- The backend is authoritative for plan limits and usage.

**Open Questions**

- Which Stripe-supported payment methods should be enabled at launch?
- Which tax calculation and invoice settings should be configured in Stripe?
- What customer support and refund response times should apply?
- Which additional payment provider should be integrated after Stripe?
