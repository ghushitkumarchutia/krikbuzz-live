export class RequestError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function request<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  let response: Response;
  const deadline = AbortSignal.timeout(8000);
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
    );
  return data;
}
