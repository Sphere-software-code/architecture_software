// Talking to the server's JSON API (web/api.ts). An API address is the screen's own address with /api in front:
// the screen /projects/SPH-1/tasks reads /api/projects/SPH-1/tasks, and the server applies that page's role rules.

/** A refusal or failure, with the server's own sentence for people ("Only the owner adds projects."). */
export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

type Body = Record<string, unknown> | FormData;

/** Calls /api<path>. Answers the JSON, or throws ApiError. Nobody signed in: goes to the sign-in page. */
export async function api<T = unknown>(path: string, opts: { method?: 'GET' | 'POST'; body?: Body; signal?: AbortSignal } = {}): Promise<T> {
  const form = opts.body instanceof FormData;
  const res = await fetch(`/api${path}`, {
    method: opts.method ?? (opts.body ? 'POST' : 'GET'),
    headers: opts.body && !form ? { 'content-type': 'application/json' } : undefined,
    body: opts.body ? (form ? (opts.body as FormData) : JSON.stringify(opts.body)) : undefined,
    signal: opts.signal,
    credentials: 'same-origin',
  });
  let data: unknown = null;
  try { data = await res.json(); } catch { /* not JSON */ }
  if (res.status === 401) {
    location.assign('/signin');
    throw new ApiError('Select your profile to continue.', 401);
  }
  if (!res.ok) throw new ApiError((data as { error?: string } | null)?.error ?? `Something went wrong (${res.status}).`, res.status);
  return data as T;
}

/** POST a JSON body, or a FormData for uploads (multipart). */
export const post = <T = unknown>(path: string, body: Body = {}) => api<T>(path, { method: 'POST', body });

/** For a route loader: GET with the navigation's abort signal, so leaving the page cancels it. */
export const load = <T>(path: string, request: Request) => api<T>(path, { signal: request.signal });
