# Company contributions

Pricing → Company contribution & sponsorship → Materials only, Partial sponsorship, or Full sponsorship.
Staff can save a request on their job; only active owners can confirm and record a contribution.
The server currently has only owner and employee roles; manager and platform admin policy is not introduced by this change.

For materials only, the owner enters the verified pre-customer-tax charge (no automatic markup).
For partial sponsorship, enter the credit against the standard pre-tax project value.
Full sponsorship makes the approved project total zero. Confirm tax treatment and scope before issuing.
The customer document shows the full pre-tax project value, credit, subtotal, applicable tax and final balance.
Never combine sponsorship and ordinary extra discounts; select Regular pricing. Estimated internal costs are retained separately.

In Jobs, the owner can load the annual company contributions report and enter the total actual expenses associated with each issued quote.
The report selects the latest non-revoked issued estimate per job per Chicago calendar year (not cash receipts, completion, or charitable deductions).
Expenses are owner-only and keyed to the issued quote, so a revised quote has a separate cost entry.

## Deployment checklist
- Run node tools/run-tests.js.
- Test the migration on a disposable database using the existing baseline and historical migrations. Verify the owner-only report and expense RPC with both roles.
- Apply the new migration before deploying the updated quote-job edge function and static frontend together. Do not deploy the frontend alone.
- Verify an actual owner and employee login, print/PDF, customer link and acceptance for standard, materials-only, partial and zero-dollar estimates.
- Confirm the business's real material costs, taxes, and contract language with its advisors before issuing the first sponsored contract.
- Revert the frontend and edge function together if needed; retain the additive migration and expense data.

This change intentionally leaves the live database and live deployment untouched.
