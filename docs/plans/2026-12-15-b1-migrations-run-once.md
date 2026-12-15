# B1: migrations run once, no table drops at boot

Slice B1 of `~/msfg-home/docs/architecture/platform-consolidation/IMPLEMENTATION_SEQUENCE.md`.
Owner approved the sequence and the start of B1 on 2026-12-15. Push, merge and deploy each need the
owner's word (repo rule 4).

## Problem (checked 2026-12-15)

- `server.js:404` calls `runMigrations()` at every start. `db/migrations.js` runs `DATABASE_SCHEMA.sql`
  and every `db/migrations/*.sql` file each time. Nothing records what already ran.
- Four files drop a table without a condition and create it again:
  - `002` drops `goals`.
  - `032` drops `user_preferences`.
  - `051` drops `investor_notes`. On production this fails, because `investor_note_tags` refers to it,
    and the legacy rule hides the error.
  - `053` drops `investor_note_tags`.
  Production MySQL shows `goals`, `user_preferences` and `investor_note_tags` with `CREATE_TIME`
  2026-12-12 06:46 UTC (the last restart) and 0 rows.
- `024` sets `investors.is_active = 1` for a fixed list of names at every boot. That undoes a
  deactivation done after the previous boot.

## Change

1. The four `DROP TABLE` statements run only when the table still has its old, pre-migration shape.
   The shape test is a column that only the new shape has:
   - `goals.category`
   - `user_preferences.preference_key`
   - `investor_notes.content`
   - `investor_note_tags.tag_id`

   Each `CREATE TABLE` after a drop becomes `CREATE TABLE IF NOT EXISTS`. A new, empty database still
   ends with the same tables, because `DATABASE_SCHEMA.sql` creates the old `goals` and
   `investor_notes` shapes and `052` creates the old `investor_note_tags` shape.
2. A ledger table `schema_migrations (name, applied_at)` records each numbered file after it succeeds.
   A recorded file does not run again.
   - A legacy file (001 to 091) that fails is not recorded. It runs again at the next boot, as it does
     today.
   - The first boot with this change runs every file one more time and records it. That is today's
     behaviour, without the drops. `024` resets `is_active` one last time.
3. `DATABASE_SCHEMA.sql` still runs at every boot. It holds only `CREATE TABLE IF NOT EXISTS` and three
   seed upserts. Out of scope (follow-up): its upsert sets the owner's `theme` preference back to `light`
   at every boot.

## Tests

- Unit tests (`backend/tests/db/migrations.test.js`):
  - The ledger skips recorded files and records new ones.
  - A legacy failure is not recorded.
  - No migration file has an unconditional `DROP TABLE` statement.
- Real MySQL check, in a disposable local `mysql:8` container:
  - Run the migrations on an empty database, then add rows to the four tables, then run again
    twice. The rows must survive.
  - The tables must have the same columns as on a fresh run of the old code.
- `npm test` and `npm run lint` in `backend/`.

## Results (2026-12-15, local only)

- Unit tests:
  - `tests/db/migrations.test.js`: 145 of 145 pass.
  - Full `npm test`: 861 pass, 6 fail. The same 6 fail on clean `origin/main`: 5 known baseline
    failures (`calendarSyncUi`, `plaudSync`) and 1 `schedule` test that is unstable under load (it
    passes 3 of 3 times on its own, on both trees).
  - Lint: 0 errors in the changed files.
- Real MySQL (local `mysql:8`, version 8.4.11; production runs 8.4.8):
  - A new database gets the same 842 columns from the old code and from the new code.
  - Old code on rows already present: `goals`, `user_preferences` and `investor_note_tags` become
    empty, and SunWest becomes active again. This repeats the production bug.
  - New code, two restarts: all rows survive, `CREATE_TIME` does not change, and SunWest stays
    inactive.
  - Upgrade (a database made by the old code, then the new code booted twice):
    - The first boot keeps all rows and sets SunWest active one last time.
    - The second boot changes nothing.
- Legacy files that still fail are not recorded and run again at each boot, as they do today. On a
  new database 17 fail; on the upgraded test database 23 fail (`ER_NO_SUCH_TABLE`,
  `ER_FK_CANNOT_OPEN_PARENT`, `ER_DUP_FIELDNAME`). Only two of them change data, and both already run
  at every boot today:
  - `010` does `INSERT IGNORE` of the Monday boards.
  - `012` runs an `UPDATE` that changes nothing.

  The production set is not known. The first `pm2` log after the deploy lists it
  ("Legacy migration failed").

## Release (owner's word needed; not part of this branch)

1. Take an RDS snapshot of `msfg-mortgage-db` and wait for `available` (repo rule 6).
2. `./deploy.sh --backend-only` from a checkout of the merged commit.
3. Check:
   - The `pm2` log shows `Migrations completed`.
   - `SELECT COUNT(*) FROM schema_migrations` equals the number of migration files, less any legacy
     file that failed.
   - `CREATE_TIME` of the three tables does not change at a second restart.

## Rollback

Revert the commit and deploy again. The ledger table stays and is unused. It is harmless, so do not
drop it.
