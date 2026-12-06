import { openDatabase } from './connection.js'
import { migrate } from './migrations.js'

const db = openDatabase()
try {
  migrate(db)
  console.log('Database migrations are current.')
} finally {
  db.close()
}
