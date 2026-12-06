import { openDatabase } from '../db/connection.js'
import { migrate } from '../db/migrations.js'
import { demoCredentials } from './demo.js'
import { seed } from './seed.js'

const db = openDatabase()
try {
  migrate(db)
  await seed(db)
  console.log('Fictional Canopy demo data is ready.')
  console.log(`Demo sign-in: ${demoCredentials.username} / ${demoCredentials.password}`)
} finally {
  db.close()
}
