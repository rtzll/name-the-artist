export function reportHostFailure(
  operation: string,
  stage: string,
  details: Record<string, string | number | undefined>,
) {
  const diagnostic = {
    type: "nta-host-diagnostic",
    operation,
    stage,
    ...details,
  };
  console.warn("[NTA webview]", diagnostic);
  if (typeof window !== "undefined") {
    const webview = window as Window & {
      __electrobunSendToHost?: (message: unknown) => void;
    };
    webview.__electrobunSendToHost?.(diagnostic);
  }
}

export async function requestJoin(body: {
  readonly invite: string;
  readonly name: string;
  readonly token?: string | undefined;
}): Promise<unknown> {
  const response = await fetch("/api/join", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await response.json()) as { error?: unknown };
  if (!response.ok) {
    throw new Error(
      typeof data.error === "string"
        ? data.error
        : "Could not join. Check your Wi-Fi connection.",
    );
  }
  return data;
}

export async function requestHost<T>(
  path: string,
  token: string | null,
  body?: unknown,
): Promise<T> {
  const method = body === undefined ? "GET" : "POST";
  let response: Response;
  try {
    response = await fetch(`/api/${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (cause) {
    reportHostFailure(path, "request", {
      method,
      errorName: cause instanceof Error ? cause.name : undefined,
    });
    throw new Error("Couldn’t reach the local game. Try again.", { cause });
  }

  let data: T;
  try {
    data = (await response.json()) as T;
  } catch (cause) {
    reportHostFailure(path, "response", { method, status: response.status });
    throw new Error("Couldn’t read the local game’s response. Try again.", {
      cause,
    });
  }
  if (!response.ok) {
    reportHostFailure(path, "http", { method, status: response.status });
    const message = (data as { error?: unknown } | null)?.error;
    throw new Error(
      typeof message === "string" ? message : "The local game request failed.",
    );
  }
  return data;
}
