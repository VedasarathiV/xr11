import { describe, expect, it } from 'vitest';
import { isLikelyDownloadLink } from '../src/shared/file-links';

describe('direct download links', () => {
  it.each([
    'https://example.test/manual.pdf?download=1',
    'https://example.test/releases/xr11.dmg',
    'https://github.com/VedasarathiV/xr11/archive/refs/heads/main.zip',
    'https://github.com/VedasarathiV/xr11/releases/download/v2.1.1/xr11.exe',
  ])('recognizes %s', (url) => {
    expect(isLikelyDownloadLink(url)).toBe(true);
  });

  it.each([
    'https://github.com/VedasarathiV/xr11',
    'https://example.test/docs/getting-started',
    'blob:https://example.test/1234',
    'javascript:alert(1)',
  ])('leaves ordinary page URLs alone: %s', (url) => {
    expect(isLikelyDownloadLink(url)).toBe(false);
  });
});
