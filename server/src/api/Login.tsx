import { Button, Card, Icon, Notice, TextField } from '../../../web/src/ui/index.js'

export function Login({ invalid }: { invalid: boolean }) {
  return (
    <main className="login-page">
      <Card className="login-card" variant="elevated" aria-labelledby="login-title">
        <div className="login-brand"><span className="app-mark"><Icon name="airplanemode_active" /></span>
          <strong className="wordmark">Canopy Manifest</strong>
        </div>
        <h1 id="login-title">Sign in to the hub</h1>
        <form method="post" action="/login">
          {invalid && <Notice role="alert" tone="error" icon="error">The username or password is incorrect.</Notice>}
          <TextField label="Username" name="username" autoComplete="username" autoCapitalize="none" autoCorrect="off"
            spellCheck={false} required maxLength={64} />
          <TextField label="Password" name="password" type="password" autoComplete="current-password" required maxLength={128} />
          <Button type="submit" icon="login">Sign in</Button>
        </form>
      </Card>
    </main>
  )
}
