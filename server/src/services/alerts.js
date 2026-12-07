import Alert from '../models/Alert.js';

export async function raiseAlert({
  type,
  severity = 'warning',
  provider = null,
  connectorId = null,
  eventId = null,
  title,
  message,
  actionUrl = '/connectors',
  dedupeOpen = true,
}) {
  if (dedupeOpen && connectorId) {
    const existing = await Alert.findOne({ connectorId, type, acknowledged: false });
    if (existing) {
      existing.severity = severity;
      existing.title = title;
      existing.message = message;
      existing.actionUrl = actionUrl;
      await existing.save();
      return existing;
    }
  }

  const alert = await Alert.create({
    type,
    severity,
    provider,
    connectorId,
    eventId,
    title,
    message,
    actionUrl,
  });

  const webhookUrl = process.env.ALERT_WEBHOOK_URL;
  if (webhookUrl) {
    fetch(webhookUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        id: alert.id,
        type,
        severity,
        provider,
        title,
        message,
        createdAt: alert.createdAt,
      }),
      signal: AbortSignal.timeout(4000),
    }).catch((err) => console.error('Alert webhook dispatch failed:', err?.message ?? err));
  }

  return alert;
}

export async function resolveConnectorAlerts(connectorId, types = []) {
  if (!connectorId) return;
  const filter = { connectorId, acknowledged: false };
  if (types.length) filter.type = { $in: types };
  await Alert.updateMany(filter, { $set: { acknowledged: true, acknowledgedAt: new Date() } });
}
