/** Idle email digest. Configuration check only for now; sending arrives with the email task. */

export function emailConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.SMTP_HOST && env.EMAIL_FROM);
}
