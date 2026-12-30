# Workspace billing reconciliation

Part of #1 (R11-F20). Both `/api/v2/r11/billing-metering` and `/api/v2/agentic_human/stripe-usage-metering-self-serve-billing` require a workspace administrator. Follow [R11 runtime setup](r11-runtime.md). The existing Go cloud billing service continues to own checkout, payment methods, the portal and public webhook ingress. Do not point Stripe at an authenticated workspace route.

## Staging configuration

Use a secret manager and an isolated test account. R11_BILLING_ACCOUNTS is a JSON object keyed by the canonical workspace UUID. Each value contains customer (cus_ identifier), subscription (sub_ identifier), price (price_ identifier for one metered line), meter (event name), and live (boolean). Customer and subscription mappings must be unique. No browser parameter selects an account. Test and live modes must match the restricted meter key and event mode.

Set R11_STRIPE_WEBHOOK_KEY to the signing secret for the exact endpoint receiving the event. During an endpoint secret rotation retain the old key as R11_STRIPE_PREVIOUS_KEY only for the overlap. Set R11_STRIPE_METER_KEY to a restricted key with permission to create meter events. Rotate it separately. Never put raw event bodies, credentials or signatures in diagnostics. Grant the web role SELECT under existing workspace row policies on the F11 windows and Batch 3 usage ledger.

## Delivery protocol

1. Have the trusted receiver forward the original bytes and Stripe-Signature promptly to POST using its own workspace admin credential and X-Workspace-ID. Keep the original public ingress intact. HMAC verification precedes parsing. The absolute clock tolerance is 300 seconds. Replay after this interval requires fresh provider delivery.
2. Subscription create, update and delete snapshots require complete items and a matching customer and subscription. Only an active subscription containing the configured price allows metering. An older delivery cannot reactivate it. Conflicting states at the same latest second require a newer authoritative snapshot. Invoice finalized, paid, payment failed and voided events require a complete snapshot with parent.subscription_details.subscription and exactly one matching line using pricing.price_details.price. Other invoice shapes require manual reconciliation.
3. PATCH accepts only schemaVersion 1 and receiptId, a Batch 3 ledger UUID. The R07 observation from #14 must have an acknowledged metrics export. The service reads positive units and time from that record inside the workspace transaction. The stable Stripe identifier and HTTP retry key are both r11- followed by the ledger UUID. No request amount is accepted. The current adapter supports single-price meters that aggregate by sum. Review price, account and window changes before changing the mapping.
4. A failed or ambiguous response does not commit a delivery. Retry the same receipt after checking service health. New delivery is limited to receipts under 23 hours old so a retry stays inside the provider deduplication window. Beyond that, inspect the provider before any recovery. A recorded retry returns its prior ID. An event ID with a changed payload returns 409. DELETE is disabled. F20 records audit entries with zero additional billable units.
5. GET projects the latest subscription and up to 20 recent invoices. The quantity comparison uses the half-open UTC line period. A discrepancy requires investigation, never an automatic refund. The panel's unsigned POST only estimates usage. It cannot modify a subscription, save a charge or determine what Stripe will collect.

## Verification and rollback

Run the Batch 4 and billing panel Vitest suites, the PostgreSQL/Redis suite and e2e/r11-billing.spec.ts. The integration test signs fixtures locally and intercepts only the Stripe request. In staging, verify forwarding, key rollover, a lost response followed by retry, invoice quantity and cancellation against the actual provider. Confirm plan mapping, adjustments, refunds and proration with the billing owner before economic use. No provider was contacted during local verification.

To roll back, stop the receiver's forwarding and meter dispatch first. Retain the immutable event and receipt rows and reconcile pending identifiers against Stripe. Disable access to the previous generic CRUD routes while restoring a compatible reader. Do not roll back the shared ledger.
