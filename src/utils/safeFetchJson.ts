export async function readJsonSafe<T = unknown>(res: Response): Promise<T> {
  const raw = await res.text();
  const trimmed = raw.trim();
  if (!trimmed) {
    return {} as T;
  }
  if (trimmed.startsWith('<')) {
    throw new Error(
      `Server returned an HTML page instead of JSON (HTTP ${res.status}). Please retry in a moment.`
    );
  }
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    throw new Error(`Received invalid JSON response from server (HTTP ${res.status}).`);
  }
}
