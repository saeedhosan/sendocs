# Premium Plans

## Purpose

Define Sendocs plan limits, pricing, and subscription-related behavior. This document owns plan rules; feature workflows remain in their respective feature documents.

## Plans and Pricing

Prices are monthly and listed in USD.

| Entitlement | Free | Pro | Max |
| --- | ---: | ---: | ---: |
| Monthly price | $0 | $10 | $20 |
| Active client requests | 5 | 25 | 100 |
| Items per client request | 5 | 10 | 20 |
| Maximum file size | 10 MB | 25 MB | 50 MB |
| Total storage | 250 MB | 10 GB | 50 GB |

Link expiration is shared across all plans: 14-day default, 90-day maximum. It is not a paid entitlement.

## Plan Rules

- Free is the default plan; Pro and Max are paid tiers.
- Limits apply to the owner's account. Client portal users do not need an account or subscription.
- Active request limits and the Free lifetime creation quota are separate. Free allows 10 lifetime request creations; Pro and Max bypass this quota.
- Completing, deleting, revoking, or expiring a request frees an active slot but does not restore the Free lifetime quota.
- Do not treat any plan limit as unlimited.

## Entitlement Enforcement

The backend is authoritative. Enforce limits where the relevant operation occurs:

- Request creation: active-request limit and lifetime quota.
- Request item creation: items-per-request limit.
- Upload: per-file size and available account storage.

Use a centralized entitlement resolver rather than scattering plan-name checks across controllers or features. Protect quota and storage checks against concurrent operations. The frontend may display usage but must not decide whether an operation is allowed.

## Subscription and Billing

The application will need to support plan assignment, upgrades, downgrades, renewal, cancellation, and payment failure.

No payment provider or billing workflow is selected yet. When billing is implemented, verify webhook signatures, process events idempotently, and grant paid entitlements from verified server-side state, not browser redirects.

## System and Data Design

Keep plan definitions and entitlement values in one application-level configuration source. Resolve an owner's effective entitlements in the Laravel backend; a separate service or distributed cache is not needed.

The current user plan and lifetime request quota support the existing plan model. Add subscription, billing-event, or entitlement-override tables only when selected billing requirements justify them; this document does not define a committed schema.

Storage usage must include files that still occupy object storage while deletion is pending. Keep usage scoped to the authenticated owner and never trust plan or billing values supplied by the browser.

## Decisions

- Planned tiers: Free, Pro, and Max.
- Monthly prices: $0, $10, and $20 USD.
- Plan limits are defined in the pricing table above.
- Link expiration is a shared product rule, not a plan feature.
- Pro and Max bypass the Free lifetime request-creation quota.
- The backend enforces all plan entitlements.

## Open Questions

- What happens when an owner downgrades below their current usage?
- When does cancellation take effect, and is there a payment-failure grace period?
- Which payment provider and payment methods will be supported?
- Are paid features needed beyond higher limits?
