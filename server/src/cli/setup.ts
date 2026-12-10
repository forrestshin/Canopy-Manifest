import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { databasePath, openDatabase } from '../db/connection.js'
import { setDzmPassword, validatePrivatePassword } from './account.js'
import { OperatorError, reportFailure } from './error.js'
import { withDatabaseLock } from '../db/database-lock.js'

async function promptPassword() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new OperatorError('Run this command in an interactive terminal. Password input is hidden.')
  }
  const muted = new Writable({ write(_chunk, _encoding, done) { done() } })
  const terminal = createInterface({ input: process.stdin, output: muted, terminal: true, historySize: 0 })
  const cancelled = new AbortController()
  terminal.on('close', () => cancelled.abort())
  terminal.on('SIGINT', () => terminal.close())
  async function ask(label: string) {
    process.stdout.write(label)
    try {
      return await terminal.question('', { signal: cancelled.signal })
    } finally {
      process.stdout.write('\n')
    }
  }
  try {
    const password = await ask('Private DZM password (hidden): ')
    validatePrivatePassword(password)
    if (await ask('Confirm password (hidden): ') !== password) throw new OperatorError('Passwords did not match.')
    return password
  } finally {
    terminal.close()
  }
}

try {
  const args = process.argv.slice(2)
  if (args.length && (args.length !== 1 || args[0] !== 'reset')) {
    throw new OperatorError('Use the interactive password prompt without passing extra arguments.')
  }
  const firstRun = args.length === 0
  const password = await promptPassword()
  async function update() {
    const db = openDatabase()
    try {
      await setDzmPassword(db, password, firstRun)
    } finally {
      db.close()
    }
  }
  await withDatabaseLock(databasePath(), update)
  console.log(firstRun ? 'Private DZM account and base defaults are ready.' : 'DZM password updated. Sign in again on each device.')
} catch (error) {
  reportFailure(error, 'Could not update the DZM account. Check that the prompt completed and run npm run db:migrate first.')
}
