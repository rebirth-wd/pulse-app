export interface SyncPlan {
  id: string;
  name: string;
  summary: string;
  lookupKey: string;
  priceAud: number;
}
export interface SyncResult {
  livemode: false;
  prices: Record<string, string>;
  portalConfiguration: string;
  webhook: { id: string; created: boolean; secret?: string };
  gstTaxRate: string | null;
}
export const WEBHOOK_EVENTS: string[];
export function isTestKey(key: string | undefined): boolean;
export function parsePrices(text: string | undefined): Record<string, number>;
export function sync(o: {
  key: string;
  apiUrl: string;
  plans: SyncPlan[];
  gst?: boolean;
  recreateWebhook?: boolean;
  fetch?: typeof fetch;
  log?: (line: string) => void;
}): Promise<SyncResult>;
