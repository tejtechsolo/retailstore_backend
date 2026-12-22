# Stock & Snack — engineering handoff

## Rules
- Custom Next.js TypeScript frontend; Express and MongoDB backend.
- Mobile and desktop responsive; wholesale admin first.
- Work on development; do not merge or deploy without validation.
- Never commit secrets. Enforce server-side authorization and tenant scope.
- One active tenant initially; preserve future tenant isolation.
- Only the designated Super Admin may create staff. Require verified enrollment and TOTP; optional email OTP must remain disabled until delivery is configured.
- Update this file in the same change as each milestone. Distinguish written, tested, integrated and deployed work.

## Development milestone (not deployed)
- Connected Next.js workspace and shop to Express /api via rewrite. Products and archiving, SKU validation, XLSX/CSV create/update preview, inventory adjustments, history, suppliers and receiving, case/piece orders, tracking, payment ledger, return status, reports and browser-print invoice.
- Configured tenant per server. Staff provisioning limited to super_admin. Password + mandatory TOTP, optional SMTP. Keep the designated owner in deployment configuration, never in public code.
- Preserve atomic audit and movement writes. Only allowlisted fields may be logged. No credentials or one-time codes. Audit UI/export shows latest 500. Extend before/after coverage and add independent tamper protection and retention policy.
## Verification and remaining work
- MongoDB replica CI passed on backend 21ecf2b including employee permissions, cross-tenant inventory rejection, stock competition, cancellation, category protections, customer duplication, supplier payments and simulated capture. Local unit tests pass without MongoDB.
- Next production build and CSV/XLSX tests passed. Seven Chromium fixture tests passed on 5e94049. Account UI adds a further regression scenario. Browser tests use simulated API responses.
- Before launch, test the combined stack with production-like infrastructure, authenticator enrollment on a phone, SMTP delivery and gateway test mode. Verify the configured owner privately. Review audit retention and access, recovery, invoice requirements, accessibility and deployment. Online payment requires configuration. Refund transfers remain external.
- Future scope includes warehouse and lot tracking, packet price tiers, media uploads and ZIP matching, quotations, credit enforcement, partial returns, credit notes, delivery integrations, storefront accounts, wishlist, promotions and automated tenant provisioning. Never change existing demo or production data without approval.

## Replica CI
Integration workflow targets development pushes with a disposable MongoDB 7 replica and no production secrets. Check run status before deployment.

## December 22 verification update
MongoDB replica CI passed on 7d588e5, superseding the local database limitation above. Added damage, expiry, recovery and optional signed Razorpay checkout. Expanded CI to cover concurrent orders, employee revocation and simulated capture. Verify provider sandbox, webhook delivery, manual refund reconciliation and payment failure recovery before enabling live keys.

## Catalog controls
Implemented audited category and brand creation, rename across products, and deletion protection. Added API regression cases for catalog access and a second tenant's inventory. Labels entered in product imports still use free text. Partial refunds are deducted from late capture liabilities.

## Accounts
Category and tenant tests passed on acb379a. Added versioned customer records with advisory credit limits and supplier payments against received purchases. Payment references unique per purchase, duplicate customer protection and audit snapshots. Review audit PII access/retention before production. No credit enforcement or external fund transfers.

## Authentication and payment checks
Require the registered name on subsequent logins too. Atomically consume the current unexpired email challenge at login. Added simulated SMTP and signed webhook integration cases. No real email, credentials or live charges are used.

## Warehouse and media milestone
Stock now includes unassigned units and warehouse lots. Sales use earliest unexpired batches first, then unassigned stock. Cancellation restores original allocations. Use lot actions for damage or expiry. Transfers retain batch and expiry. Image API validates and converts to WebP, scoped by tenant. Existing images remain stored for audit history. Added MongoDB tests for stale transfers, image validation and cancellation.

## Returns and dispatch
Initial warehouse and image integration passed all 13 tests at 051c490. Added quotations without reservations, staff-entered carrier references, and partial returns with cumulative prorated GST and credit notes. Return only inspected saleable goods. Partial returns require pending online captures to be resolved. Refund transfers and carrier booking remain external. Review GST treatment with the store accountant.

## Shopper and pricing milestone
Backend 01c2060 passed 14 checks including shipping and returns. New customer sessions use SMTP and an email challenge independent of staff access. History only links orders placed while signed in. Optional quantity thresholds apply to loose pieces and scheduled percent discounts apply to both piece and case prices in UTC. Staff manage prices with optimistic version checks. Verify SMTP in staging. Customer account sessions expire after one hour.
