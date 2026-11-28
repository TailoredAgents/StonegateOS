# Stonegate owner business MCP

The owner-delegated connector exposes the existing owner business APIs through three tools, alongside the original 44 customer-operation tools. This is the existing assistant's connector, not another autonomous agent. No separate dashboard approval is required for owner-delegated calls.

- `owner_api_discover`: search operations with `{ "search": "expenses", "limit": 100 }`. Follow `nextOffset`. Pass `{ "operation": "POST /api/admin/expenses" }` to inspect the exact handler and validation contract before a write.
- `owner_api_read`: `{ "operation": "GET /api/revenue/summary" }`. Optional `params` contains the exact path parameters; `query` contains query values.
- `owner_api_write`: same operation selection plus `body`, a stable `requestKey` of 16–200 characters, and `expectedVersion` when the operation requires it. Retries of the same key and payload return the original operation receipt. `uncertain` requires reconciliation; do not create another key to repeat an uncertain write.

The registry currently includes 373 operations: revenue, expenses and weekly P&L, payroll, commissions, payout runs and reports, payment reconciliation, receipts, fixed costs, daily advertising spend, Partner accounts/jobs/billing, CRM, booking, scheduling, media, policies, automation, reporting, marketing and staff administration. These are existing API functions, not arbitrary SQL or a proxy to caller-selected URLs. The current owner's effective permissions are resolved on every call; the agent remains a service delegate in the audit trail.

## Examples

Revenue: `owner_api_read({"operation":"GET /api/revenue/summary"})`.

Expenses: `owner_api_read({"operation":"GET /api/admin/expenses","query":{"limit":100}})`. Follow the returned cursor. No financial totals should be inferred from a single incomplete page.

Weekly overview/P&L: `owner_api_read({"operation":"GET /api/admin/expenses/overview","query":{"weekStart":"2026-11-23"}})`. The date must be an Eastern Monday. Preserve the response's reporting basis and actual/estimated labor distinctions.

Payroll: `owner_api_read({"operation":"GET /api/admin/commissions/payroll-summary"})`.

Create an authorized expense draft:

```json
{
  "operation": "POST /api/admin/expenses",
  "body": {
    "amountCents": 12345,
    "category": "Fuel",
    "vendor": "Vendor name",
    "paidAt": "2026-11-28T12:00:00-05:00",
    "method": "cash"
  },
  "requestKey": "expense-your-unique-reference"
}
```

Read the saved expense/version, then use `POST /api/admin/expenses/[expenseId]/post` with `params.expenseId`, `expectedVersion` and a distinct request key if posting is authorized. Corrections and voids use the same ledger workflow as the owner UI; do not overwrite posted history.

## Files and exports

CSV/text exports return `{status,body:{contentType,text}}`; `etag` is preserved for conditional edits. Signed download responses return `body.downloadUrl`. Binary downloads return an authenticated download instruction rather than treating bytes as JSON.

For binary or large exports, write the read arguments to a JSON file and run:

```powershell
node apps/api/scripts/stonegate-agent-client.mjs download C:/private/read-arguments.json C:/private/report.pdf
```

This calls the authenticated `POST /api/mcp/download` route. Signed storage links receive no Stonegate credential. Existing files are never overwritten.

Multipart handlers accept `encoding: "multipart"`, ordinary fields in `body`, and optional `files: [{field,filename,contentType,base64}]`. Use the exact field name from the discovered contract (for example `receiptFile`). File content is supplied directly, never fetched from a caller URL. Total decoded uploads are capped at 10 MiB; the business handler may impose its own type/size limits.

## Existing system boundaries

This expansion removes the connector's missing business-operation coverage, not the application's financial ledger validation, opt-outs, schedule-conflict checks or existing operational feature switches. Operations explicitly requiring a recent human session in Stonegate still return that requirement; listing a route is not a claim that every protected action can run unattended. In particular, credential/bootstrap flows, connector self-administration, signed provider callbacks and worker dispatch endpoints are not owner business tools. Full Gmail history and external bank/provider accounts still require their own connections; CRM email ingestion is not mailbox synchronization.

## Release and discovery

1. Generate the reviewed registry/contracts with `pnpm --filter api exec tsx --tsconfig tsconfig.json scripts/generate-owner-api.mts`. CI uses `--check` to detect stale contracts when routes change.
2. Run typecheck, focused authorization tests, and `scripts/test-agent-integration.mts` against its isolated fictional PostgreSQL database with `EXPENSE_OVERVIEW_ENABLED=true`. The test uses the real MCP protocol to read finances, create/post/export an expense, retry without duplication, verify agent attribution, enforce changed permissions and revoke access. It sends no customer message.
3. Deploy the API. An authorized operator runs `refresh-owner-business-access.cts INPUT_JSON` for the exact existing connection, using its integration ID, SHA-256 token hash, owner email and first name. This adds only the three business tools and preserves the token, expiration, owner, and delegation mode. It does not import recipients, send messages or alter financial data.
4. Call live `coverage` and discovery. Refresh the assistant's native MCP tool list if cached; the existing local CLI discovers the new server immediately. No replacement credential is needed.

