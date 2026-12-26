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
- Preserve atomic audit and movement writes. Only allowlisted fields may be logged. No credentials or one-time codes. Audit UI supports cursor paging, export and before/after snapshots; new events form a signed chain. Keep independent checkpoints and define retention before release.
## Verification and remaining work
- Warehouse lots, pricing tiers, image upload, ZIP matching, quotations, partial returns, credit notes, shipment references, shopper accounts, saved items and promotions implemented. API tests passed on b9054e2 with disposable MongoDB, simulated SMTP and simulated gateway responses.
- For release, check the latest Actions runs and the API reference pinned in the browser workflow. Verify enrollment with a phone and real email, payment test mode, external webhook routing, mobile accessibility, backups, audit retention, permissions and invoice compliance in staging. No production deployment.
- A signed courier-status adapter, opt-in gateway refunds, account wishlist, credit ceilings and private tenant setup CLI are implemented. Live carrier booking, provider onboarding, and automated multi-tenant control plane remain release prerequisites or future scope. Never change existing demo or production data without approval.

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

## Dependency review
Upgraded Mongoose and MongoDB driver after package audit. Local production dependency audit reported zero known findings. Validate the new driver with replica CI and the combined browser workflow before deployment.

## December 26 release hardening
- Added opt-in customer credit ceilings at staff dispatch; transaction-level locking serializes concurrent dispatches for one profile. Existing profiles remain advisory until enabled. Customer identity/contact must be verified by staff when approving shipments.
- New signed audit events chain through a tenant-scoped head within the business transaction. Existing unsigned records remain legacy. Verify with the super-admin endpoint; export signed head checkpoints to independent storage. Protect AUDIT_SECRET and restore it with the database. The chain cannot detect a privileged attacker restoring a matching old database and head without an external checkpoint.
- Added staff credential reset, offline owner recovery, immutable deployment tenant binding and private non-overwriting tenant configuration generation. Manual order receipts and refunds include payment references.
- Local unit checks passed. Run disposable replica CI for persistence, concurrency and signed-chain verification. No live infrastructure, SMTP or gateway secrets used.

## Sales and reconciliation
Quotations convert atomically to an order once, preserving quoted rates and reserving current stock. A pack-size change or expiry requires a new quotation. Opt-in Razorpay refunds persist a request before making a network call, reuse the same receipt and idempotency key after a lost response, and reduce the liability only when the provider confirms processing. Pending gateway refunds block manual recording. Only super/tenant admins can initiate. Real provider test mode remains required.

## Customer and courier integration
Signed-in shoppers have an account-scoped wishlist, separate from guest browser-local saved items. Optional courier adapter accepts signed status updates only for previously assigned tracking references and deduplicates events. Booking and real carrier-specific adapters require the merchant's provider account.

## Transaction retry correction
The first replica runs caught a Mongoose strict embedded-document rollback error when simultaneous audit writes caused a retry. Transaction callbacks now use the MongoDB driver's withTransaction through a shared helper, recreating documents per attempt. Audit writes use the validated native collection insert. Verify concurrency and integrity with the next CI run.

Driver-owned retries reached the end of the expanded replica regression; the tamper test had a variable-name typo after the first successful integrity verification. Corrected the fixture. Added read-only staging configuration checks, optional SMTP connect verification, and external signed audit checkpoints with rollback detection. Actual provisioning and production activation require the merchant's environment and credentials.

## December 26 verified release candidate
GitHub Actions run 51961548692 passed all 17 backend tests at a83e3f3, including the disposable MongoDB replica, concurrency, credit rules, quote conversion, refund reconciliation, signed audit verification and external checkpoint checks. Live environment activation and merchant-specific settings remain pending.
