// Prints a Web Push (VAPID) key pair for the browser-alerts feature.
//   node scripts/gen-vapid.mjs
// Put the three lines in your environment (never commit the private key).
import { generateVAPIDKeys } from 'web-push';

const { publicKey, privateKey } = generateVAPIDKeys();
console.log(`WEB_PUSH_PUBLIC_KEY=${publicKey}`);
console.log(`WEB_PUSH_PRIVATE_KEY=${privateKey}`);
console.log('WEB_PUSH_SUBJECT=mailto:you@example.com   # a contact address push services can reach');
