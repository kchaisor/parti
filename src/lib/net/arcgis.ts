export const VICMAP_SERVICES = 'https://services-ap1.arcgis.com/P744lA0wf4LlBZ84/arcgis/rest/services';
export const REQUEST_TIMEOUT_MS = 60_000;

export class VicmapError extends Error {
  constructor(message: string, readonly cause?: unknown) {
    super(message);
    this.name = 'VicmapError';
  }
}

export async function arcgisQuery<T>(
  layerPath: string,
  params: Record<string, string | number>,
  signal: AbortSignal,
): Promise<T> {
  const url = new URL(`${VICMAP_SERVICES}/${layerPath}/query`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.any([signal, timeout]) });
  } catch (error) {
    if (signal.aborted) throw error;
    const why = timeout.aborted ? `timed out after ${REQUEST_TIMEOUT_MS / 1000}s` : 'network error';
    throw new VicmapError(`Vicmap request failed (${why})`, error);
  }
  if (!res.ok) throw new VicmapError(`Vicmap service returned HTTP ${res.status}`);
  const body = (await res.json()) as T & { error?: { code?: number; message?: string; details?: string[] } };
  if (body.error) {
    const detail = body.error.details?.[0] || body.error.message || `code ${body.error.code}`;
    throw new VicmapError(`Vicmap service error: ${detail}`);
  }
  return body;
}
