export class RequestError extends Error {
  readonly status: number;
  readonly retryAfter: number;
  constructor(status: number, message: string, retryAfter = 0) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

export async function request<T>(
  path: string,
  init: RequestInit = {},
  timeout = 8000,
): Promise<T> {
  let response: Response;
  const deadline = AbortSignal.timeout(timeout);
  try {
    response = await fetch("/api/" + path, {
      ...init,
      signal:
        init.signal && typeof AbortSignal.any === "function"
          ? AbortSignal.any([init.signal, deadline])
          : deadline,
      cache: "no-store",
    });
  } catch {
    throw new Error(
      "Unable to reach the server. Check your connection and try again.",
    );
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || !data)
    throw new RequestError(
      response.status,
      data?.error?.message ?? "Request failed. Please retry.",
      Number(response.headers.get("Retry-After")) || 0,
    );
  return data;
}
