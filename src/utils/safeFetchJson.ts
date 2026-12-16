const RAW_API_BASE =
  (import.meta.env?.VITE_API_BASE_URL as string | undefined)?.trim().replace(/\/+$/, '') || '';

export function resolveApiUrl(pathOrUrl: string): string {
  if (!pathOrUrl) return pathOrUrl;
  if (
    /^https?:\/\//i.test(pathOrUrl) ||
    pathOrUrl.startsWith('blob:') ||
    pathOrUrl.startsWith('data:') ||
    pathOrUrl.startsWith('offline-hls://')
  ) {
    return pathOrUrl;
  }
  if (pathOrUrl.startsWith('/api/') && RAW_API_BASE) {
    return `${RAW_API_BASE}${pathOrUrl}`;
  }
  return pathOrUrl;
}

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
