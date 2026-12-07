import { MetaConnector } from './meta.js';
import { LinkedInConnector } from './linkedin.js';
import { TikTokConnector } from './tiktok.js';
import { GenericWebhookConnector } from './generic.js';

const registry = new Map();

export function registerConnector(connector) {
  if (!connector?.provider) throw new Error('Connector must define a provider key');
  registry.set(connector.provider, connector);
  return connector;
}

export function getConnectorAdapter(provider) {
  return registry.get(String(provider || '').toLowerCase()) ?? null;
}

export function listConnectorAdapters() {
  return Array.from(registry.values()).map((c) => ({
    provider: c.provider,
    displayName: c.displayName,
    description: c.description,
    capabilities: c.capabilities,
    oauthConfigured: c.oauthConfigured(),
  }));
}

// Built-in platform adapters
registerConnector(new MetaConnector());
registerConnector(new LinkedInConnector());
registerConnector(new TikTokConnector());
registerConnector(new GenericWebhookConnector());
