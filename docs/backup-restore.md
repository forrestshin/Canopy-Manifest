# Hub database backup and restore

Run the commands from the repository root with Node.js 24 or newer. The default database is `data/canopy.sqlite`. If the hub uses `CANOPY_DB_PATH`, use that path as the backup source.

## Back up

Use SQLite's online backup API. It includes committed changes in the write-ahead log and can run while the hub is serving requests. Choose a new backup filename and store the file somewhere only authorized operators can read it.

```bash
mkdir -p backups
node --input-type=module -e '
  import { DatabaseSync, backup } from "node:sqlite";
  import { existsSync } from "node:fs";
  const [source, destination] = process.argv.slice(1);
  if (existsSync(destination)) throw new Error("Choose a new backup filename.");
  const db = new DatabaseSync(source, { readOnly: true });
  try { await backup(db, destination); } finally { db.close(); }
' data/canopy.sqlite backups/canopy-backup.sqlite
```

The command uses the same API documented in the [Node.js SQLite backup reference](https://nodejs.org/download/release/v24.16.0/docs/api/sqlite.html#sqlitebackup-sourcedb-path-options).

## Restore

Stop the active hub with Ctrl-C. Copy the backup to a new filename so the previous database remains available during verification. Check integrity and foreign keys, then start with the restored database as the only active copy.

```bash
mkdir -p data
cp -n backups/canopy-backup.sqlite data/canopy-restored.sqlite
node --input-type=module -e '
  import { DatabaseSync } from "node:sqlite";
  const db = new DatabaseSync(process.argv[1], { readOnly: true });
  try {
    if (db.prepare("PRAGMA integrity_check").get()?.integrity_check !== "ok"
        || db.prepare("PRAGMA foreign_key_check").all().length !== 0) {
      throw new Error("Database checks failed.");
    }
    console.log("Restored database checks passed.");
  } finally { db.close(); }
' data/canopy-restored.sqlite
CANOPY_DB_PATH=data/canopy-restored.sqlite npm run db:migrate
CANOPY_DB_PATH=data/canopy-restored.sqlite npm start
```

If the restored filename already exists, pick another filename and use it consistently above. Sign in and verify the restored weather status and operational records available in your build. Use the restored path for subsequent starts. Session records are included in the backup and still expire on their original schedule.
