/** The page's cover image, when it is one the app can use and small enough to send. */
import { readWithin } from './body';
import { fetchPublic } from './destination';

const COVER_LIMIT = 1024 * 1024;
const COVER_TYPES: Readonly<Record<string, string>> = {
  'image/jpeg': 'image/jpeg',
  // Not a registered type, and a common one all the same.
  'image/jpg': 'image/jpeg',
  'image/png': 'image/png',
  'image/webp': 'image/webp',
  'image/gif': 'image/gif',
};

export interface Cover {
  type: string;
  /** base64 */
  data: string;
}

/** A link without its cover is still a link, so nothing that goes wrong here is an error. */
export async function readCover(address: string, page: URL, signal: AbortSignal): Promise<Cover | undefined> {
  try {
    const { response } = await fetchPublic(new URL(address, page), Object.keys(COVER_TYPES).join(','), signal);
    const type = COVER_TYPES[mediaType(response)];
    if (!response.ok || !type || Number(response.headers.get('Content-Length')) > COVER_LIMIT) {
      await response.body?.cancel();
      return undefined;
    }
    const bytes = await readWithin(response.body, COVER_LIMIT);
    // Encoded by the engine: a loop over a megabyte would spend the request's CPU.
    return bytes?.byteLength ? { type, data: bytes.toBase64() } : undefined;
  } catch {
    return undefined;
  }
}

export function mediaType(response: Response): string {
  return (response.headers.get('Content-Type') ?? '').split(';')[0]!.trim().toLowerCase();
}
