/** WhatsApp alerts (Cloud API). Configuration check only for now; sending arrives with the WhatsApp task. */

export function whatsappConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.WHATSAPP_TOKEN && env.WHATSAPP_PHONE_NUMBER_ID && env.WHATSAPP_TEMPLATE);
}
