'use client';

import { ConnectorAdapterInfo } from '@/lib/leads';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';

export function FrameworkTab({ adapters }: { adapters: ConnectorAdapterInfo[] }) {
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Registered Connector Adapters</CardTitle>
          <CardDescription className="text-xs">
            All platforms share one framework for OAuth, webhooks, 5-minute polling, 90-day backfill, idempotency, retries, and health checks.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {adapters.map((a) => (
            <div key={a.provider} className="rounded-lg border p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-sm">{a.displayName}</span>
                <Badge variant="outline" className="uppercase text-[10px]">{a.provider}</Badge>
              </div>
              <p className="text-xs text-slate-500">{a.description}</p>
              <div className="flex flex-wrap gap-1.5">
                {a.capabilities.oauth && <Badge variant="secondary" className="text-[10px]">OAuth</Badge>}
                {a.capabilities.webhooks && <Badge variant="secondary" className="text-[10px]">Webhooks</Badge>}
                {a.capabilities.polling && <Badge variant="secondary" className="text-[10px]">5m Polling</Badge>}
                {a.capabilities.backfillDays > 0 && (
                  <Badge variant="secondary" className="text-[10px]">
                    {a.capabilities.backfillDays}d Backfill
                  </Badge>
                )}
                {a.capabilities.messaging && <Badge variant="secondary" className="text-[10px]">Messaging</Badge>}
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Adding New Platforms (X, Snapchat, Pinterest)</CardTitle>
          <CardDescription className="text-xs">
            See <code>server/docs/CONNECTOR_FRAMEWORK.md</code> for the full adapter contract.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 text-xs text-slate-600">
          <p>1. Subclass <code>BaseConnector</code> in <code>server/src/connectors/&lt;provider&gt;.js</code>.</p>
          <p>2. Implement <code>getOAuthUrl</code>, <code>exchangeOAuthCode</code>, <code>discoverAssets</code>, <code>verifyWebhook</code>, <code>parseWebhookEvents</code>, <code>fetchLead</code>, <code>extractAnswers</code>, and <code>pollLeads</code>.</p>
          <p>3. Register the instance in <code>server/src/connectors/registry.js</code>. Webhook routing (<code>/backend/webhooks/&lt;provider&gt;</code>), OAuth, field mapping, retries, alerts, and health monitoring work automatically.</p>
        </CardContent>
      </Card>
    </div>
  );
}
