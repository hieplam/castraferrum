// The HTTP client of the MCP server: it calls the API of a running console (docs/API.md) and signs in when the console asks.
// The values stay in their wire form (a time is an ISO string), because a tool hands them to an agent as JSON.

/** A failure with the stable code of the API, or a code of this client: `CONSOLE_UNREACHABLE`. */
export class ConsoleError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details: unknown;

  constructor(code: string, status: number, message: string, details?: unknown) {
    super(message);
    this.name = 'ConsoleError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export type Query = Record<string, string | number | boolean | undefined>;
export type ConsoleClientOptions = {
  /** The address of the console, such as `http://127.0.0.1:7070`. */
  baseUrl: string;
  /** The sign-in of a console that was started with `--username` and `--password`. */
  credentials?: { username: string; password: string };
  fetch?: typeof fetch;
};

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';
type Answer = { status: number; ok: boolean; json: unknown };

const SESSION_COOKIE = 'castra_session=';

export class ConsoleClient {
  readonly baseUrl: string;
  readonly #credentials: ConsoleClientOptions['credentials'];
  readonly #fetch: typeof fetch;
  #cookie: string | null = null;

  constructor(opts: ConsoleClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.#credentials = opts.credentials;
    this.#fetch = opts.fetch ?? globalThis.fetch.bind(globalThis);
  }

  /** Calls `/api<path>` and gives the JSON body (`null` for an empty one). A status that is not 2xx throws a `ConsoleError`. */
  async request<T = unknown>(method: Method, path: string, opts: { query?: Query; body?: unknown } = {}): Promise<T> {
    let answer = await this.#send(method, path, opts);
    if (answer.status === 401 && codeOf(answer.json) === 'UNAUTHENTICATED') {
      await this.#signIn();
      answer = await this.#send(method, path, opts);
    }
    if (!answer.ok) throw toError(answer, `${method} ${path}`);
    return answer.json as T;
  }

  async #signIn(): Promise<void> {
    if (!this.#credentials) {
      throw new ConsoleError(
        'UNAUTHENTICATED',
        401,
        `The console at ${this.baseUrl} asks for a sign-in. Give this MCP server LOOPS_USERNAME and LOOPS_PASSWORD (its environment, or the .env file of the Castraferrum checkout).`,
      );
    }
    let res: Response;
    try {
      res = await this.#fetch(`${this.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify(this.#credentials),
      });
    } catch (err) {
      throw unreachable(this.baseUrl, err);
    }
    const cookie = res.headers.getSetCookie().find((c) => c.startsWith(SESSION_COOKIE));
    if (res.status !== 204 || !cookie) {
      const text = await res.text().catch(() => '');
      throw toError({ status: res.status, ok: false, json: parse(text) }, 'POST /auth/login');
    }
    this.#cookie = cookie.split(';')[0]!;
  }

  async #send(method: Method, path: string, opts: { query?: Query; body?: unknown }): Promise<Answer> {
    const headers: Record<string, string> = { accept: 'application/json' };
    if (opts.body !== undefined) headers['content-type'] = 'application/json';
    if (this.#cookie) headers.cookie = this.#cookie;
    let res: Response;
    try {
      res = await this.#fetch(`${this.baseUrl}/api${path}${qs(opts.query)}`, {
        method,
        headers,
        ...(opts.body === undefined ? {} : { body: JSON.stringify(opts.body) }),
      });
    } catch (err) {
      throw unreachable(this.baseUrl, err);
    }
    const text = await res.text().catch(() => '');
    return { status: res.status, ok: res.ok, json: parse(text) };
  }
}

function unreachable(baseUrl: string, err: unknown): ConsoleError {
  const cause = err instanceof Error && err.cause instanceof Error ? err.cause.message : err instanceof Error ? err.message : String(err);
  return new ConsoleError(
    'CONSOLE_UNREACHABLE',
    0,
    `Cannot reach the Castraferrum console at ${baseUrl} (${cause}). It must be running: \`bun start\` in the Castraferrum checkout. CASTRAFERRUM_URL names another address.`,
  );
}

function qs(query: Query | undefined): string {
  if (!query) return '';
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
}

function parse(text: string): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function codeOf(json: unknown): string | undefined {
  const error = (json as { error?: { code?: unknown } } | null)?.error;
  return typeof error?.code === 'string' ? error.code : undefined;
}

function toError(answer: Answer, what: string): ConsoleError {
  const error = (answer.json as { error?: { code?: unknown; message?: unknown; details?: unknown } } | null)?.error;
  if (typeof error?.code === 'string') {
    return new ConsoleError(error.code, answer.status, typeof error.message === 'string' ? error.message : `${what} -> HTTP ${answer.status}`, error.details);
  }
  return new ConsoleError('BAD_RESPONSE', answer.status, `${what} -> HTTP ${answer.status}: this address does not answer like a Castraferrum console`);
}
