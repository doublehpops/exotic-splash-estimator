# Job Performance & Data Center

Open **Job Data Center** in the signed-in estimator sidebar. The page can also be opened directly at `data.html`; it requires an active staff session and checks the server permission before requesting production records.

## Access model

| Production module | Admin | Owner | Manager | Employee |
| --- | --- | --- | --- | --- |
| Job check-in, crew plan, checklist, task timers and reports | Yes | Yes | Yes | No |
| Last successful sign-in and manager grants | Yes | No | No | No |
| Change existing owner-only pricing | Existing owner access | Existing owner access | No | No |

The legacy owner/employee profile and pricing permission model is unchanged. A private, server-managed access table distinguishes the designated administrator (an active owner) from other owners and grants managers operations access without owner pricing. The original Staff access view remains available to existing owners; only the designated administrator can grant the new manager permission or open the login activity panel.

Future operations modules must include administrators in their server-side permission checks; use `private.production_role()`, `private.production_require()`, and `private.production_admin_required()` instead of assuming an owner check alone is sufficient for admin-only features. Bootstrap the designated administrator in the authenticated database from a **confirmed** active owner account, not a client-side email or editable JWT claim. Never commit user emails, UUIDs, account data, or authentication secrets to the repository.

## On-site workflow

1. Choose a saved job. Check in using a minimum of three workers (four recommended).
2. Assign worker names to job responsibilities and save the actual staging, mixing, access, protection, utilities, hazards, and room sequence.
3. Review site safety and manufacturer instructions; use the six grouped checklist sections. A check is attributed to the authenticated account and timestamped. Checklist state is per job, so re-verify items as conditions change across shifts.
4. Start a work-stage timer after checking in. Set the actual workers on the task (one through the checked-in crew count), area, optional planned person-hours and square footage. Pause/resume interruptions; finish and start a new entry when crew size changes. Time is recorded by the server, not browser storage.
5. Finish timers and check out. Review completed stage durations, person-hours, optional planned variance and measured square feet per person-hour. Export filtered work records as CSV. Reports include up to the latest 500 completed/recent records per data type plus all open records.

One open site check-in and one open (running or paused) work timer per supervisor account avoid accidental overlapping records. The admin/owner may finish someone else's open timer or check them out; managers can control their own. Crew time is not individual payroll time. Keep concurrent stage crew assignments distinct, and don't add repeated floor coverage across stages as unique floor area.

Login activity displays the most recent successful authentication timestamp for each staff account, not a full historical access log or any passwords. No GPS, password capture, or pricing data is collected by the module.

## Database

The additive migrations create private, RLS-enabled production tables and public invoker RPC wrappers. Private security-definer helpers check the actual active profile and explicit role on every call, and direct table access by anonymous/authenticated roles is denied. The admin profile is protected from staff disabling or demoting it.

The production login account grant remains a private database operation; it is not hardcoded in migrations. Checklist/site plan are attached to their job (and deleted with that job); finished shifts and timers retain job labels if a job is deliberately deleted.

Tests: `node tools/production-data.test.js` and `node tools/run-tests.js`. Verify the actual hosted database using rollback-only integration tests for administrator/owner/manager/employee authorization, check-in crew restrictions, checkout, timer lifecycle and checklist persistence.
