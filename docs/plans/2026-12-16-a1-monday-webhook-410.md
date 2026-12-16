# A1 (Monday part): retire the Monday webhook receiver

Slice A1 of `~/msfg-home/docs/architecture/platform-consolidation/IMPLEMENTATION_SEQUENCE.md`, the Monday
webhook item (security audit item 7). Owner's word to start: 2026-12-16. Push, merge and deploy each need
the owner's word (repo rule 4).

## Problem (checked 2026-12-16)

- `POST /api/webhooks/monday` accepted any caller: `MONDAY_WEBHOOK_TOKEN` is not set on the server, and
  `verifyWebhookToken` let every request through when the token was missing. A caller could write or delete
  pipeline rows.
- Since 2026-03-03 (start of the pm2 log) the route got 120 events. None changed data: 111 were
  `update_column_value` with no board ID ("unhandled event type") and 9 were for boards not registered.

## Done before this change (owner, 2026-12-16)

- The owner removed all 19 Monday boards in Admin Settings. Board removal deletes only dashboard rows
  (`monday_boards`, `monday_column_mappings`, `monday_board_access`, the board's `monday_sync_log`); it
  does not delete the Monday-side webhook.
- With the owner's word, 12 Monday-side webhooks were deleted through Monday's `delete_webhook` (10 on the
  boards removed that day, 2 on boards removed earlier). A re-list of the 49 board IDs in the log shows 0.
  Boards removed before 2026-03-03 are not in the log and were not checked.

## Change

1. `backend/routes/webhooks/monday.js` answers **410 Gone** to every method and path. It reads no body and
   touches no table. It stays mounted ahead of `/api/webhooks`, so a caller does not fall through to the
   API-key routes.
2. Remove the old path (home rule 3):
   - `POST /api/monday/webhooks/register` and `DELETE /api/monday/webhooks/:boardId` in
     `backend/routes/monday.js`.
   - Admin Settings → Monday: the "Real-Time Webhooks" section, the "Webhooks" setup step, and
     `loadMondayWebhooks`, `registerWebhook`, `unregisterWebhook` in `js/admin/admin-settings.js`.
3. Not in this change: the `monday_boards.webhook_id` and `webhook_url` columns (a migration; part of the
   Monday retirement, G), the Monday sync, and the rest of `/api/monday/*`. The pipeline pages move to the
   Suite in slice F1, which removes the Monday sync.

## Tests

- `backend/tests/routes/mondayWebhookGone.test.js`: POST (event, challenge, with a token), GET and PUT on a
  sub-path all return 410 with the same body; the database is never called; the request never reaches the
  `/api/webhooks` routes.
- `scripts/ci-local.sh` on the exact head. Known baseline: 5 failures (`calendarSyncUi` x2, `plaudSync` x3).

## Release (owner's word needed)

- No migration, so no snapshot is required (repo rule 6). Rollback point: the commit live before the deploy.
- `./deploy.sh --backend` (front end for Admin Settings, and backend). Front end goes to S3 and CloudFront.
- Checks: `POST https://api.msfgco.com/api/webhooks/monday` returns 410; `/health` 200; Admin Settings →
  Monday loads without the Webhooks section and without console errors.

## Rollback

Revert the merge commit and deploy again.
