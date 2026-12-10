# Hub database backup and restore

Run from the repository root. Use the same `CANOPY_DB_PATH` as the hub. It defaults to `data/canopy.sqlite`. Store the database on the hub’s local disk.

## Back up while the hub is running

Run `npm run backup`. The command uses SQLite’s online backup API, including committed data in the WAL, validates the snapshot, and prints the timestamped file path. The default folder is `data/backups`. Set `CANOPY_BACKUP_DIR` to use a different folder.

For optional scheduled backups, run the same command daily with cron on macOS or Linux or Task Scheduler on Windows. Set the repository as the working directory and provide absolute Node/npm paths and the same database environment. For example, a cron entry can run `cd /path/to/canopy && /absolute/path/to/npm run backup` each evening when `PATH` includes Node. Check the scheduler’s result and confirm fresh files arrive.

Keep the last seven daily and four weekly snapshots as a starting retention policy. The command leaves retention to the operator. Copy snapshots to another authorized device or an encrypted USB drive, verify the copy, and restrict access. Snapshots include customer data, account hashes, and session digests. Browser cache is not a backup.

## Restore with the hub stopped

1. Stop the hub with **Ctrl+C** or stop its supervisor. Close any other database programs using that file.
2. Run `npm run restore -- "/path/to/canopy-backup.sqlite"`. Use a standalone backup made by this application.
3. The command checks the schema, integrity, and foreign keys, migrates older supported snapshots, and retains the previous database as a timestamped sibling file. It stages the replacement on the target filesystem. An invalid backup leaves the original in place.
4. Start the hub. Sign in with the password from the restored snapshot. If necessary, stop the hub, reset the password, and restart. All restored sessions are invalidated. Verify customers, loads, assignments, workload, flags, readiness history, settings, and weather hold before resuming operations.
5. For rollback, stop the hub and restore the retained previous backup. A retained file labeled `-raw-` preserves an unreadable original for inspection and may itself fail validation.

If the process was force-killed or lost power, a `canopy.sqlite.lock` directory can remain alongside the database. An interrupted online backup can also leave `canopy.sqlite.backup.lock`. After confirming the hub, scheduler, and all maintenance commands are stopped, remove the empty stale lock directory and retry. Keep SQLite sidecar files with the database if it will not open. Preserve a copy of the entire database directory for investigation before selecting a fresh target path and restoring there.

See [test results](test-results.md) for the automated demonstration restore and the [rehearsal checklist](rehearsal-checklist.md) for onsite verification.
