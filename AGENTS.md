# Stock & Snack — engineering handoff

## Rules
- Custom Next.js TypeScript frontend; Express and MongoDB backend.
- Mobile and desktop responsive; wholesale admin first.
- Work on development; do not merge or deploy without validation.
- Never commit secrets. Enforce server-side authorization and tenant scope.
- One active tenant initially; preserve future tenant isolation.
- Only the designated Super Admin may create staff. Require verified enrollment and TOTP; optional email OTP must remain disabled until delivery is configured.
- Update this file in the same change as each milestone. Distinguish written, tested, integrated and deployed work.

## Pending across the application
- Secure staff authentication, enrollment, sessions, rate limits and permission enforcement.
- Product CRUD, categories, images, bulk pricing, suppliers and purchase orders.
- Excel/CSV parser, preview, explicit create/update, duplicate checks and transactional import.
- Inventory UI and API, GST billing, invoice customization and PDF, payments and reports.
- Responsive storefront, cart, checkout and order tracking.
- CI, integration/security tests, deployment and mobile verification.

## Verification
No production deployment or completed end-to-end tests confirmed.

## Implemented source (not integration-tested)
- Express bootstrap, MongoDB connection, health endpoint.
- Tenant-scoped product model and unique SKU index.
- Staff and stock movement models.
- Transactional stock adjustment service (requires MongoDB replica set).
- Import row validation and four unit test cases; execution pending.
