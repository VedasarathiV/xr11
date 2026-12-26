import { describe, expect, it } from 'vitest';
import { githubRawUrl, isDownloadAnchor, isLikelyDownloadLink, pageDownloadAction } from '../src/shared/file-links';

describe('direct download links', () => {
  it.each([
    'https://example.test/manual.pdf?download=1',
    'https://example.test/releases/xr11.dmg',
    'https://github.com/VedasarathiV/xr11/archive/refs/heads/main.zip',
    'https://github.com/VedasarathiV/xr11/releases/download/v2.1.3/xr11.exe',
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

  it('accepts extensionless links only when the page marks them as downloads', () => {
    expect(isDownloadAnchor('https://files.example.test/export?id=42', true)).toBe(true);
    expect(isDownloadAnchor('https://files.example.test/export?id=42', false, 'Download the report')).toBe(true);
    expect(isDownloadAnchor('https://files.example.test/export?id=42')).toBe(false);
  });

  it('turns GitHub file pages into raw file URLs', () => {
    expect(githubRawUrl('https://github.com/owner/repo/blob/main/docs/guide.md?plain=1'))
      .toBe('https://raw.githubusercontent.com/owner/repo/main/docs/guide.md');
    expect(isDownloadAnchor('https://github.com/owner/repo/blob/main/src/no-extension')).toBe(true);
  });

  it('offers a repository archive only on GitHub repository pages', () => {
    expect(pageDownloadAction('https://github.com/owner/repo')?.url)
      .toBe('https://api.github.com/repos/owner/repo/zipball');
    expect(pageDownloadAction('https://github.com/owner/repo/tree/main/docs')?.filename).toBe('repo.zip');
    expect(pageDownloadAction('https://github.com/owner/repo/issues/42')).toBeNull();
    expect(pageDownloadAction('https://github.com/owner/repo/settings')).toBeNull();
    expect(pageDownloadAction('https://github.com/features/copilot')).toBeNull();
  });
});
