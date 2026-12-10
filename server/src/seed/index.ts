import { reportFailure } from '../cli/error.js'
import { databasePath } from '../db/connection.js'
import { demoMode, seedDemoFile } from './database.js'

try {
  const mode = demoMode(process.argv.slice(2))
  await seedDemoFile(databasePath(), mode)
  console.log('Fictional Canopy demo data is ready. See README.md for the demo sign-in.')
} catch (error) {
  reportFailure(error, 'Could not prepare the fictional demonstration database.')
}
