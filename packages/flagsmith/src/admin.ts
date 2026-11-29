/**
 * Minimal client for the Flagsmith Admin API (self-hosted or Cloud).
 * Auth is a user token (`Token <key>`) or an organisation API key (`Api-Key <key>`).
 */
export class FlagsmithAdmin {
  readonly host: string;
  private auth: string;

  constructor(host: string, auth: string) {
    this.host = host.replace(/\/$/, '');
    this.auth = auth;
  }

  /** Log in with email and password and return a client using the user token. */
  static async login(host: string, email: string, password: string): Promise<FlagsmithAdmin> {
    const anon = new FlagsmithAdmin(host, '');
    const { key } = await anon.request<{ key: string }>('POST', '/api/v1/auth/login/', { email, password });
    return new FlagsmithAdmin(host, `Token ${key}`);
  }

  /**
   * Create the first user on a fresh self-hosted instance. The first sign-up
   * on a new install becomes the organisation admin.
   */
  static async signUp(host: string, user: { email: string; password: string; firstName: string; lastName: string }) {
    const anon = new FlagsmithAdmin(host, '');
    await anon.request('POST', '/api/v1/auth/users/', {
      email: user.email,
      password: user.password,
      first_name: user.firstName,
      last_name: user.lastName,
    });
    return FlagsmithAdmin.login(host, user.email, user.password);
  }

  get<T = any>(path: string) {
    return this.request<T>('GET', path);
  }
  post<T = any>(path: string, body: unknown = {}) {
    return this.request<T>('POST', path, body);
  }

  /** Every list endpoint is paginated or a bare array depending on the view; flatten both. */
  async list<T = any>(path: string): Promise<T[]> {
    const out: T[] = [];
    let next: string | null = path;
    while (next) {
      const page: any = await this.request('GET', next);
      if (Array.isArray(page)) return page;
      out.push(...(page.results ?? []));
      next = page.next ? new URL(page.next).pathname + new URL(page.next).search : null;
    }
    return out;
  }

  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = { accept: 'application/json' };
    if (this.auth) headers.authorization = this.auth;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(this.host + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`Flagsmith ${method} ${path} -> ${res.status}: ${text.slice(0, 600)}`);
    return (text ? JSON.parse(text) : {}) as T;
  }
}
