# Premium Plans

## Purpose

Define Sendocs plans, pricing, entitlements, and the application behavior required to support paid plans.

This document owns plan-specific rules. Feature documents continue to own their feature workflows and reference this document where plan limits apply. The technical design describes shared system architecture and should not duplicate plan limits.

## Product Model

Sendocs uses plans to define the limits and features available to an owner account.

- **Free** is the default plan.
- **Pro** and **Max** are paid plan tiers.
- Plan entitlements apply to the owner account and the resources it owns.
- Client portal users do not need an account or subscription.

The initial model differentiates plans primarily by capacity and support. Premium-only features should be added only when there is a clear product need.

## Plans and Pricing

| Entitlement | Free | Pro | Max |
| --- | --- | --- | --- |
| Active requests | 5 | TBD | TBD |
| Total storage | 250 MB | TBD | TBD |
| Items per request | 5 | TBD | TBD |
| Maximum file size | 25 MB | TBD | TBD |
| Request link expiration | 14 days default, 90 days maximum | TBD | TBD |
| Customer support | Standard | TBD | TBD |

Pricing and billing periods are **TBD**.

The Free values reflect the current product rules. Pro and Max values must be decided before paid-plan enforcement is implemented. Do not interpret an undecided value as unlimited.

## Entitlements

An entitlement is a plan capability or limit that the application can evaluate for an owner.

### Capacity limits

- **Active requests:** maximum number of requests that count as active for an owner.
- **Total storage:** maximum stored document bytes attributed to an owner.
- **Items per request:** maximum required document items in one request.
- **Maximum file size:** maximum size of an individual uploaded file.
- **Request link expiration:** allowed default and maximum lifetime for a client link.

### Features and service

- **Customer support:** support level and response expectations for each plan.
- **Premium features:** paid-only capabilities must be explicitly listed here before implementation.

Do not use plan names as scattered authorization checks. Application code should ask for a named entitlement, such as a limit or feature capability.

## Entitlement Enforcement

The backend is authoritative. The frontend may display limits and usage, but it must not decide whether an operation is allowed.

Enforce each entitlement at the operation that consumes or changes it:

- Request creation checks the active-request limit and the applicable creation quota.
- Request item creation checks the items-per-request limit.
- Upload checks the per-file size and the owner's available storage.
- Request creation or link changes validate the permitted expiration.
- Premium-only operations check the relevant feature entitlement.

Use a centralized entitlement resolver so plan configuration and enforcement do not become duplicated across controllers or feature services.

### Usage accounting

- Derive active request usage from the request lifecycle rules owned by the document-request feature.
- Calculate storage from persisted document metadata, including pending storage-deletion records where those bytes still occupy storage.
- Keep lifetime creation quota separate from active request usage. Completing, deleting, revoking, or expiring a request may free an active slot but does not restore a lifetime creation quota.
- Keep usage changes consistent under concurrent requests. Use database transactions, row locking, or atomic conditional updates where needed.
- Do not rely on a cached usage value as the sole enforcement mechanism.

The exact definition of an active request remains owned by the document-request feature. This document defines the plan limit, not a second lifecycle.

## Plan and Subscription Lifecycle

A plan describes the entitlements assigned to an owner. A subscription represents the commercial relationship used to grant or maintain a paid plan.

The application must eventually define behavior for:

- Starting a paid plan.
- Upgrading or downgrading a plan.
- Renewal and cancellation.
- Payment failure and recovery.
- Subscription expiration.
- Manual support or administrative plan changes.

A billing provider, billing period, grace period, and downgrade policy have not been selected. Do not assume that cancellation immediately removes paid entitlements; that behavior must be decided and documented before billing is implemented.

## Application Behavior

- Show the owner's current plan and relevant usage.
- Show the limit and current usage when it helps explain a restriction.
- Return a consistent API error when an operation exceeds an entitlement.
- Explain the restriction and provide an upgrade path where paid plans are available.
- Enforce the same rules for every API entry point, not only the main UI.
- Keep client portal access independent of the owner's plan display or billing interface, while continuing to enforce request validity and upload limits.

The exact response codes and schemas belong in the OpenAPI contract and the owning feature documents.

## System Design

### Plan configuration

Keep plan definitions and entitlement values in one application-level source of truth. Avoid hard-coding Pro or Max values in individual controllers, jobs, or UI components.

Represent limits and feature capabilities by stable entitlement keys. The resolver should return the effective value for an owner based on the owner's current plan and any approved account-level override.

Plan configuration is not a substitute for server-side validation or database constraints.

### Entitlement resolver

Provide one backend service responsible for resolving an owner's effective entitlements. Feature services use this service to check limits and capabilities.

The resolver should:
- Resolve the current plan for the owner.
- Return typed limit and feature values.
- Apply documented account-level overrides, if supported.
- Fail safely when a plan or entitlement is missing or invalid.

Avoid introducing a separate microservice or distributed cache for this. The current application is a single Laravel backend and should keep entitlement resolution inside that application.

### Usage enforcement

Perform checks close to the write operation and protect them against races. A check followed by an unprotected write is not sufficient for a quota that concurrent requests can exceed.

For storage, account for the difference between deleting database metadata and physically deleting an object. Pending cleanup records must remain part of usage accounting until storage deletion is confirmed, according to the storage cleanup design.

### Billing boundary

Keep provider-specific payment APIs and webhook payloads behind a billing integration. The application should consume normalized billing events and update its own subscription state.

When billing is introduced:
- Verify webhook signatures.
- Make event processing idempotent.
- Persist event identifiers or equivalent deduplication state.
- Handle out-of-order and retried events.
- Do not grant paid entitlements based only on a browser redirect.
- Keep provider secrets out of logs and client responses.

No payment provider or billing implementation is selected yet.

## Data Model

The current user record includes a plan value and a remaining lifetime request quota. This is sufficient for the current Free/paid-plan bypass behavior, but it is not a complete subscription model.

When paid billing is designed, evaluate whether the domain needs separate records for:

- **Plans:** stable plan identity and status.
- **Subscriptions:** owner, plan, billing provider reference, status, and billing period.
- **Billing events:** provider event identity and processing status for idempotency.
- **Entitlement overrides:** optional owner-specific exceptions, with an audit reason.

These are logical concepts, not a committed database schema. Add tables only when the selected billing and product requirements need them. Do not introduce a balance table or duplicate usage counters without a demonstrated consistency or performance need.

## Security and Reliability

- Enforce all entitlements on the server.
- Scope usage and subscription lookups to the authenticated owner.
- Never trust plan, price, subscription status, or entitlement values supplied by the browser.
- Verify and deduplicate billing webhooks before changing subscription state.
- Make quota checks safe under concurrent operations.
- Do not expose another owner's plan, usage, or billing information.
- Keep billing identifiers and payment data to the minimum required; do not store card details.
- Log billing and entitlement state transitions without logging secrets or payment credentials.

## Decisions

- Free, Pro, and Max are the planned tiers.
- Free currently allows 5 active requests, 10 lifetime request creations, 1–5 items per request, 25 MB per file, and 250 MB total storage.
- Pro and Max bypass the Free lifetime request-creation quota.
- Active request usage and lifetime creation quota are separate limits.
- Plan entitlements must be enforced by the backend.
- Plan-specific rules are owned by this document; feature workflows remain in their owning documents.
- Pricing, Pro/Max limits, and billing provider are not yet decided.

## Open Questions

- What are the Pro and Max values for each capacity entitlement?
- What are the prices and billing periods?
- What support level does each plan include?
- Should request link expiration differ by plan?
- What should happen to existing resources when an owner downgrades below their current usage?
- When does cancellation take effect, and is there a grace period after payment failure?
- Which payment provider and supported payment methods should be used?
- Are premium-only features needed beyond higher limits?
