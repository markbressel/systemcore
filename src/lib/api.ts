// The SystemCore server (server/ in this repo): accounts and profiles live there.
// Served through Tailscale Funnel under the machine name "systemcore" (server/docker-compose.yml): whichever machine
// runs the server (this PC now, the NAS later) takes that name, so released apps keep working. VITE_API_URL overrides it.
export const API_URL: string = import.meta.env.VITE_API_URL ?? "https://systemcore.tail7ca302.ts.net";

/** English text (translated where shown); thrown when the server cannot be reached. */
export const OFFLINE = "Can't reach the SystemCore server";

/** Calls the server; throws an Error with its English message when the answer is not OK. */
export async function api<T>(method: string, path: string, body?: unknown, token?: string | null): Promise<T> {
  let res: Response;
  try {
    res = await fetch(API_URL + path, {
      method,
      headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      // A stopped server can leave the connection open without an answer.
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new Error(OFFLINE);
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(json.error ?? `Server error ${res.status}`), { status: res.status });
  return json as T;
}
