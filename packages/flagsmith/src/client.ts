import { Flagsmith } from '@flagsmith/nodejs';

export interface FlagsmithConnection {
  /** Server-side environment key (starts with `ser.`) or client key. */
  environmentKey: string;
  /** Flag API, e.g. https://flagsmith.example.com/api/v1/ */
  apiUrl: string;
}

/**
 * A Flagsmith SDK client with Experimentation events turned on, pointed at a
 * self-hosted instance. With the "Flagsmith database" warehouse, events go to
 * the same API host: the SDK appends `v1/events` to `<host>/api/`.
 */
export function connectFlagsmith(conn: FlagsmithConnection): Flagsmith {
  const apiUrl = conn.apiUrl.endsWith('/') ? conn.apiUrl : conn.apiUrl + '/';
  return new Flagsmith({
    environmentKey: conn.environmentKey,
    apiUrl,
    // A small self-hosted instance can take several seconds to write identity
    // traits; the 10 s default cut some of them off. Retry brief upstream errors.
    requestTimeoutSeconds: 30,
    retries: 3,
    enableEvents: true,
    eventProcessorConfig: {
      eventsApiUrl: apiUrl.replace(/v1\/$/, ''),
      // Short-lived trials: flush often so nothing is lost if a process stops.
      flushInterval: 2_000,
    },
  });
}

export function connectionFromEnv(env = process.env): FlagsmithConnection | null {
  const environmentKey = env.FLAGSMITH_ENVIRONMENT_KEY;
  const apiUrl = env.FLAGSMITH_API_URL;
  if (!environmentKey || !apiUrl) return null;
  return { environmentKey, apiUrl };
}
