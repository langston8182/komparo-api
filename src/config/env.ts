/** Lecture centralisée de la configuration (variables d'environnement, valeurs par défaut sobres). */
function int(name: string, fallback: number, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(Math.max(Math.trunc(value), min), max);
}

export const config = {
  get stage(): string {
    return process.env.STAGE ?? 'dev';
  },
  get contactEmail(): string {
    return process.env.CONTACT_EMAIL ?? '';
  },
  get userAgent(): string {
    const contact = this.contactEmail ? ` (${this.contactEmail})` : '';
    return `komparo-api/1.0${contact}`;
  },
  get storeLocator(): 'nominatim' | 'overpass' {
    return process.env.STORE_LOCATOR === 'overpass' ? 'overpass' : 'nominatim';
  },
  get searchCacheTtlMinutes(): number {
    return int('SEARCH_CACHE_TTL_MINUTES', 360, 0, 7 * 24 * 60);
  },
  get storeSearchCacheDays(): number {
    return int('STORE_SEARCH_CACHE_DAYS', 7, 0, 90);
  },
  get collectorTimeoutMs(): number {
    return int('COLLECTOR_TIMEOUT_MS', 8000, 500, 25_000);
  },
  get comparisonDeadlineMs(): number {
    return int('COMPARISON_DEADLINE_MS', 20_000, 1000, 27_000);
  },
  get openPricesMaxAgeDays(): number {
    return int('OPEN_PRICES_MAX_AGE_DAYS', 365, 1, 3650);
  },
  get stalePriceDays(): number {
    return int('STALE_PRICE_DAYS', 90, 1, 3650);
  },
  get bedrockModelId(): string {
    return process.env.BEDROCK_MODEL_ID || 'eu.anthropic.claude-sonnet-4-6';
  },
  get bedrockRegion(): string {
    return process.env.BEDROCK_REGION || process.env.AWS_REGION || 'eu-west-3';
  },
  get receiptAnalysesPerDay(): number {
    return int('RECEIPT_ANALYSES_PER_DAY', 15, 0, 1000);
  },
  get maxReceiptsPerUser(): number {
    return int('MAX_RECEIPTS_PER_USER', 500, 1, 10_000);
  },
  get aiProvider(): string {
    return process.env.AI_PROVIDER ?? 'none';
  },
  get aiMaxCallsPerRequest(): number {
    return int('AI_MAX_CALLS_PER_REQUEST', 1, 0, 10);
  },
};
