import { startHub } from './hub.js'

try {
  await startHub()
} catch {
  console.error('Could not start the hub. Check the port, database permissions, and production build.')
  process.exitCode = 1
}
