import Connector from '../models/Connector.js';
import { getConnectorAdapter } from '../connectors/registry.js';
import { raiseAlert, resolveConnectorAlerts } from './alerts.js';

export async function checkConnectorHealth(connector) {
  const adapter = getConnectorAdapter(connector.provider);
  const result = adapter
    ? await adapter.checkHealth({ connector })
    : { status: connector.status, webhookStatus: connector.webhookStatus, error: null };

  connector.status = result.status;
  connector.webhookStatus = result.webhookStatus;
  connector.healthError = result.error ?? null;
  connector.lastHealthCheckAt = new Date();
  await connector.save();

  if (result.status === 'connected' && result.webhookStatus !== 'error') {
    await resolveConnectorAlerts(connector._id, [
      'token_expiring',
      'token_expired',
      'permission_revoked',
      'webhook_unhealthy',
    ]);
  } else if (result.status === 'expiring') {
    await raiseAlert({
      type: 'token_expiring',
      severity: 'warning',
      provider: connector.provider,
      connectorId: connector._id,
      title: `${connector.name}: access token expiring soon`,
      message: result.error || 'Reconnect before token expiry to avoid missed leads.',
      actionUrl: '/connectors?tab=connectors',
    });
  } else if (result.status === 'expired') {
    await raiseAlert({
      type: 'token_expired',
      severity: 'critical',
      provider: connector.provider,
      connectorId: connector._id,
      title: `${connector.name}: access token expired`,
      message: result.error || 'Reconnect your account via OAuth to resume syncing.',
      actionUrl: '/connectors?tab=connectors',
    });
  } else if (result.status === 'revoked') {
    await raiseAlert({
      type: 'permission_revoked',
      severity: 'critical',
      provider: connector.provider,
      connectorId: connector._id,
      title: `${connector.name}: permissions revoked`,
      message: result.error || 'Grant required permissions and reconnect the integration.',
      actionUrl: '/connectors?tab=connectors',
    });
  } else if (result.status === 'error' || result.webhookStatus === 'error') {
    await raiseAlert({
      type: 'webhook_unhealthy',
      severity: 'warning',
      provider: connector.provider,
      connectorId: connector._id,
      title: `${connector.name}: webhook or connection error`,
      message: result.error || 'Verify webhook subscription and credentials.',
      actionUrl: '/connectors?tab=connectors',
    });
  }

  return { connector, health: result };
}

export async function checkAllConnectorsHealth() {
  const connectors = await Connector.find({ status: { $ne: 'disconnected' } });
  const results = [];
  for (const connector of connectors) {
    results.push(await checkConnectorHealth(connector));
  }
  return results;
}
