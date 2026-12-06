import React from 'react'

export function Login({ invalid }: { invalid: boolean }) {
  return (
    <main className="login-page">
      <section className="login-card" aria-labelledby="login-title">
        <div className="wordmark">Canopy Manifest</div>
        <h1 id="login-title">Sign in to the hub</h1>
        <form method="post" action="/login">
          {invalid && <p role="alert" className="login-error">The username or password is incorrect.</p>}
          <label htmlFor="username">Username</label>
          <input id="username" name="username" autoComplete="username" required maxLength={64} />
          <label htmlFor="password">Password</label>
          <input id="password" name="password" type="password" autoComplete="current-password" required maxLength={128} />
          <button type="submit">Sign in</button>
        </form>
      </section>
    </main>
  )
}
