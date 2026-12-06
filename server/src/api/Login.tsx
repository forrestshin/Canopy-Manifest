import React from 'react'
import { Button, Icon, Input, Notice } from '../../../shared/src/ui.js'

export function Login({ invalid }: { invalid: boolean }) {
  return (
    <main className="login-page">
      <section className="login-card" aria-labelledby="login-title">
        <div className="login-brand">
          <Icon name="airplanemode_active" />
          <div>
            <strong>Canopy<br />Manifest</strong>
            <p>Local drop zone operations</p>
          </div>
        </div>
        <div className="login-panel">
          <h1 id="login-title">Sign in to the hub</h1>
          <form method="post" action="/login">
            {invalid && <Notice role="alert" tone="error" icon="error">The username or password is incorrect.</Notice>}
            <label htmlFor="username">Username</label>
            <Input id="username" name="username" autoComplete="username" required maxLength={64} />
            <label htmlFor="password">Password</label>
            <Input id="password" name="password" type="password" autoComplete="current-password" required maxLength={128} />
            <Button type="submit" icon="login">Sign in</Button>
          </form>
        </div>
      </section>
    </main>
  )
}
