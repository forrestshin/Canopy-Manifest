import type { DatabaseSync } from 'node:sqlite'
import { hashPassword, verifiesPassword } from '../api/auth.js'
import { writeTransaction } from '../db/connection.js'
import { demoCredentials } from '../seed/demo.js'
import { OperatorError } from './error.js'

export async function requirePrivateAccount(db: DatabaseSync) {
  const accounts = db.prepare("SELECT password_hash FROM accounts WHERE role = 'dzm' AND enabled = 1").all()
  if (!accounts.length) throw new OperatorError('No DZM account is enabled. Run npm run db:migrate and npm run db:setup.')
  for (const account of accounts) {
    if (await verifiesPassword(demoCredentials.password, String(account.password_hash))) {
      throw new OperatorError('The DZM still uses the demo password. Run npm run user:set-password to set a private password.')
    }
  }
}

export function validatePrivatePassword(password: string) {
  if ([...password].length < 14 || password.length > 128 || !/\S/.test(password) || password === demoCredentials.password) {
    throw new OperatorError('Choose a private password with 14–128 characters and at least one non-space character.')
  }
}

export async function setDzmPassword(db: DatabaseSync, password: string, firstRun: boolean) {
  validatePrivatePassword(password)
  const hash = await hashPassword(password)
  writeTransaction(db, () => {
    const account = db.prepare("SELECT id FROM accounts WHERE username = 'dzm' AND role = 'dzm'").get()
    if (firstRun) {
      if (db.prepare('SELECT 1 FROM accounts LIMIT 1').get()) {
        throw new OperatorError('An account already exists. Run npm run user:set-password to reset the DZM password.')
      }
      db.exec(`
        INSERT INTO staff(id,name) VALUES ('local-dzm','Drop Zone Manager');
        INSERT INTO staff_roles(id,staff_id,role) VALUES ('local-dzm-role','local-dzm','dzm');
        INSERT INTO packages(id,name,price_cents,jump_type) VALUES
          ('base-tandem','Tandem Jump',0,'tandem'),('base-sport','Sport Jump',0,'fun_jumper'),('base-aff','AFF Student Jump',0,'aff');
        INSERT INTO aircraft(id,name,seat_capacity) VALUES ('local-aircraft','Aircraft',18);
        INSERT INTO settings(id) VALUES ('default') ON CONFLICT(id) DO NOTHING;
      `)
      db.prepare("INSERT INTO accounts(id,username,password_hash,staff_id,role) VALUES('local-account','dzm',?,'local-dzm','dzm')").run(hash)
      return
    }
    if (!account) throw new OperatorError('The DZM account does not exist. Run npm run db:setup first.')
    db.prepare(`
      UPDATE accounts SET password_hash=?, version=version+1,
        updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?
    `).run(hash, account.id)
    db.prepare('DELETE FROM sessions WHERE account_id=?').run(account.id)
  })
}
