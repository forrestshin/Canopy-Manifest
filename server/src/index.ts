import { reportFailure } from './cli/error.js'
import { startHub } from './hub.js'

try {
  await startHub()
} catch (error) {
  reportFailure(error, 'Could not start the hub. Check the port, database permissions, and production build.')
}
