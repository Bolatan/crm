import { MetaConnector } from '../connectors/meta.js';
import { MAX_ATTEMPTS, processWebhookEvent } from './ingestion.js';

export { MAX_ATTEMPTS };

const meta = new MetaConnector();

export async function fetchMetaLead(id, connector = null, payload = null) {
  return meta.fetchLead({ externalId: id, connector, payload });
}

export function mapMetaLead(raw, hook = {}, mapping = null) {
  return meta.mapLead(raw, { hook, mapping });
}

export async function processMetaEvent(event) {
  const { event: updated } = await processWebhookEvent(event);
  return updated;
}
