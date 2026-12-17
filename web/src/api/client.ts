// One place that talks to the server. Every failure becomes an ApiError,
// UnauthorizedError or NetworkError so the UI can tell "sign in again" from
// "the server is away" from "the server said no".

import { getStoredToken } from "./token";

/** Sent on every state-changing request. A page on another site can't add a custom
 *  header without a CORS preflight, and the API has no CORSMiddleware at all, so
 *  every such preflight fails — this is what keeps a cross-site page from
 *  deleting anything. */
export const CSRF_HEADER = "X-Requested-With";
export const CSRF_VALUE = "ledger";

/** Where API calls go. Always relative: `npm run dev` and `npm run preview` both proxy
 *  `/api` to the backend (vite.config.ts), so the page is same-origin with the API
 *  whether it's reached directly or through the gateway. */
export function apiOrigin(): string {
  return "";
}

export class ApiError extends Error {
  readonly status: number;
  /** The JSON object the server answered with, when it was one (a 409 can carry `state` and `session_id`). */
  readonly body: Record<string, unknown>;

  constructor(status: number, message: string, body: Record<string, unknown> = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
  }

  /** The server's stable `reason` key (`folder_missing`, `worktree_exists`, `limit` on a failed start),
   *  or undefined when the error has none. */
  get reason(): string | undefined {
    return typeof this.body.reason === "string" ? this.body.reason : undefined;
  }
}

/** The server answered 401: this device has no valid token. */
export class UnauthorizedError extends ApiError {
  constructor() {
    super(401, "This device isn't signed in.");
    this.name = "UnauthorizedError";
  }
}

/** The server couldn't be reached at all (down, network dropped, wrong address). */
export class NetworkError extends Error {
  constructor() {
    super("Can't reach the server.");
    this.name = "NetworkError";
  }
}

async function apiError(response: Response): Promise<ApiError> {
  const fallback = `${response.status} ${response.statusText}`.trim() || "The server reported an error.";
  try {
    const body = await response.json();
    const fields = body !== null && typeof body === "object" && !Array.isArray(body) ? body : {};
    // FastAPI puts its message in `detail`; a validation error makes it a list.
    if (typeof body?.detail === "string") return new ApiError(response.status, body.detail, fields);
    if (Array.isArray(body?.detail) && typeof body.detail[0]?.msg === "string") {
      return new ApiError(response.status, body.detail[0].msg, fields);
    }
  } catch {
    // not JSON: fall through
  }
  return new ApiError(response.status, fallback);
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method ?? "GET").toUpperCase();
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  if (method !== "GET" && method !== "HEAD") headers.set(CSRF_HEADER, CSRF_VALUE);
  const token = getStoredToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);

  let response: Response;
  try {
    response = await fetch(apiOrigin() + path, { ...init, method, headers });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new NetworkError();
  }

  if (response.status === 401) throw new UnauthorizedError();
  if (!response.ok) throw await apiError(response);
  return (await response.json()) as T;
}

export function withQuery(
  path: string,
  params: Record<string, string | number | string[] | undefined>,
): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === "") continue;
    if (Array.isArray(value)) value.forEach((item) => search.append(key, item));
    else search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `${path}?${text}` : path;
}
