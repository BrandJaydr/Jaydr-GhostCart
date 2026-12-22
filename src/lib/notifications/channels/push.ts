/** Browser alerts (Web Push). Configuration check only for now; sending arrives with the push task. */

export function pushConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.WEB_PUSH_PUBLIC_KEY && env.WEB_PUSH_PRIVATE_KEY && env.WEB_PUSH_SUBJECT);
}
