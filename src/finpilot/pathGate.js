export const FINPILOT_PATH_SHA256 =
  '11995827c83accae0f71549e9838b8144afd1d779f3bc0f6bd1393c0f5bfea8f';

export function firstPathSegment(pathname) {
  return String(pathname || '')
    .replace(/^\/+|\/+$/g, '')
    .split('/')[0] || '';
}

export async function sha256Hex(value) {
  const bytes = new TextEncoder().encode(String(value));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

export async function isFinPilotSegment(segment, expectedHash = FINPILOT_PATH_SHA256) {
  if (!segment) {
    return false;
  }
  const digest = await sha256Hex(segment);
  return digest === expectedHash;
}

export async function isFinPilotPath(pathname, expectedHash = FINPILOT_PATH_SHA256) {
  return isFinPilotSegment(firstPathSegment(pathname), expectedHash);
}
