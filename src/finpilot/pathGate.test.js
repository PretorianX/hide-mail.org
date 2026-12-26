import { FINPILOT_PATH_SHA256, firstPathSegment, sha256Hex, isFinPilotSegment } from './pathGate';

describe('FinPilot hidden path gate', () => {
  test('stores only a SHA-256 digest, not a readable slug', () => {
    expect(FINPILOT_PATH_SHA256).toMatch(/^[a-f0-9]{64}$/);
    expect(FINPILOT_PATH_SHA256).not.toMatch(/finpilot/i);
  });

  test('reads the first path segment and ignores trailing slashes', () => {
    expect(firstPathSegment('/abc/def')).toBe('abc');
    expect(firstPathSegment('/abc/')).toBe('abc');
    expect(firstPathSegment('/')).toBe('');
  });

  test('accepts a segment only when its digest matches', async () => {
    const segment = 'unit-test-segment-not-the-real-slug';
    const digest = await sha256Hex(segment);
    expect(await isFinPilotSegment(segment, digest)).toBe(true);
    expect(await isFinPilotSegment('other', digest)).toBe(false);
    expect(await isFinPilotSegment('', digest)).toBe(false);
  });
});
