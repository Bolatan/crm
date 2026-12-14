// Outbound payment notifications. Email, SMS and WhatsApp adapters are not part of this codebase yet,
// so events go to one webhook (the same extension point lead notifications use) and a connected
// messaging service delivers them in the buyer's preferred channel.
export async function sendPaymentEvent(event, payload, env = process.env) {
  const url = env.PAYMENT_NOTIFICATION_WEBHOOK_URL;
  if (!url) return false;
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ event, ...payload }),
      signal: AbortSignal.timeout(4000),
    });
    return response.ok;
  } catch (error) {
    console.error('Payment notification webhook failed:', error?.message ?? error);
    return false;
  }
}
