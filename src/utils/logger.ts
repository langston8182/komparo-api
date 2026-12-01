type Level = 'debug' | 'info' | 'warn' | 'error';

const ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

function threshold(): number {
  const level = (process.env.LOG_LEVEL ?? 'info') as Level;
  return ORDER[level] ?? ORDER.info;
}

export interface Logger {
  debug(event: string, data?: Record<string, unknown>): void;
  info(event: string, data?: Record<string, unknown>): void;
  warn(event: string, data?: Record<string, unknown>): void;
  error(event: string, data?: Record<string, unknown>): void;
  child(fields: Record<string, unknown>): Logger;
}

/**
 * Logs JSON sur une ligne (lisibles par CloudWatch Logs Insights).
 * Ne jamais y passer de HTML brut, de jeton ou de position précise de l'utilisateur.
 */
export function createLogger(base: Record<string, unknown> = {}): Logger {
  const write = (level: Level, event: string, data?: Record<string, unknown>) => {
    if (ORDER[level] < threshold()) return;
    const line = JSON.stringify({ level, event, ...base, ...data, ts: new Date().toISOString() });
    if (level === 'error') console.error(line);
    else if (level === 'warn') console.warn(line);
    else console.log(line);
  };
  return {
    debug: (e, d) => write('debug', e, d),
    info: (e, d) => write('info', e, d),
    warn: (e, d) => write('warn', e, d),
    error: (e, d) => write('error', e, d),
    child: (fields) => createLogger({ ...base, ...fields }),
  };
}

export const rootLogger = createLogger();
