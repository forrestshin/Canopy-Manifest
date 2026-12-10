export class OperatorError extends Error {}

export function reportFailure(error: unknown, fallback: string) {
  console.error(error instanceof OperatorError ? error.message : fallback)
  process.exitCode = 1
}
