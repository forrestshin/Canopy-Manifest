import { build } from 'vite'
import webConfig from '../../vite.config.js'
import { startHub } from './hub.js'

try {
  const watcher = await build({ ...webConfig, configFile: false, build: { ...webConfig.build, watch: {} } })
  if (!('on' in watcher)) throw new Error('Expected a Vite build watcher')
  await new Promise<void>((resolve, reject) => {
    watcher.on('event', event => {
      if (event.code === 'END') resolve()
      if (event.code === 'ERROR') reject(event.error)
    })
  })
  watcher.on('event', event => {
    if (event.code === 'ERROR') console.error('Could not rebuild the frontend.')
  })
  await startHub(() => watcher.close())
} catch {
  console.error('Could not start the development hub.')
  process.exit(1)
}
