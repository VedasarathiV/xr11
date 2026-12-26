import { isHandoffUrl } from './rules';

const FILE_EXTENSIONS = new Set([
  '7z', 'apk', 'avi', 'avif', 'bmp', 'bz2', 'csv', 'deb', 'dmg', 'doc', 'docx', 'epub',
  'exe', 'flac', 'gif', 'gz', 'heic', 'iso', 'jpeg', 'jpg', 'm4a', 'm4v', 'mkv', 'mov',
  'md', 'mdx', 'mp3', 'mp4', 'msi', 'msix', 'odg', 'odp', 'ods', 'odt', 'pdf', 'png', 'ppt', 'pptx', 'rar', 'rpm', 'rtf', 'svg', 'tar',
  'tgz', 'tif', 'tiff', 'txt', 'wav', 'webm', 'webp', 'wmv', 'xls', 'xlsx', 'xz', 'zip',
]);
const GITHUB_RESERVED = new Set(['about', 'apps', 'collections', 'codespaces', 'customer-stories', 'enterprise', 'explore', 'features', 'issues', 'login', 'marketplace', 'new', 'notifications', 'orgs', 'organizations', 'pricing', 'pulls', 'search', 'security', 'settings', 'sponsors', 'topics', 'trending']);

/** Direct file links and GitHub's source/release archives can be handed to xr11. */
export function isLikelyDownloadLink(raw: string | undefined): boolean {
  if (!raw || !isHandoffUrl(raw)) return false;
  try {
    const url = new URL(raw);
    const path = url.pathname.toLowerCase();
    if (url.hostname === 'github.com' && (/\/archive\/(?:refs\/(heads|tags)\/|HEAD\.zip$)/.test(path) || /\/releases\/download\//.test(path))) return true;
    const name = path.split('/').pop() ?? '';
    const dot = name.lastIndexOf('.');
    return dot > 0 && FILE_EXTENSIONS.has(name.slice(dot + 1));
  } catch {
    return false;
  }
}

/** A GitHub file view is HTML; convert its blob URL to the corresponding raw file. */
export function githubRawUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (url.hostname !== 'github.com') return null;
    const match = /^\/([^/]+)\/([^/]+)\/blob\/(.+)$/.exec(url.pathname);
    if (!match) return null;
    const [, owner, repo, refAndPath] = match;
    return `https://raw.githubusercontent.com/${owner}/${repo}/${refAndPath}`;
  } catch {
    return null;
  }
}

/** True for explicit browser download links, even when the server uses an extensionless URL. */
export function isDownloadAnchor(raw: string | undefined, hasDownloadAttribute = false, label = ''): boolean {
  if (hasDownloadAttribute) return !!raw && isHandoffUrl(raw);
  return isLikelyDownloadLink(raw) || !!githubRawUrl(raw ?? '') || (/\b(download|export|save)\b/i.test(label) && !!raw && isHandoffUrl(raw));
}

/** Download action for GitHub repository/file pages and direct file pages. */
export function pageDownloadAction(raw: string): { url: string; filename: string; label: 'Download file' | 'Download repository' } | null {
  const rawFile = githubRawUrl(raw);
  if (rawFile) {
    const filename = new URL(rawFile).pathname.split('/').filter(Boolean).pop() || 'download';
    return { url: rawFile, filename: safeDecode(filename), label: 'Download file' };
  }
  if (isLikelyDownloadLink(raw)) {
    const filename = new URL(raw).pathname.split('/').filter(Boolean).pop() || 'download';
    return { url: raw, filename: safeDecode(filename), label: 'Download file' };
  }
  try {
    const url = new URL(raw);
    const parts = url.pathname.split('/').filter(Boolean);
    if (url.hostname !== 'github.com' || parts.length < 2 || GITHUB_RESERVED.has(parts[0]!.toLowerCase()) || parts[0]!.startsWith('@') || parts[1]!.endsWith('.git')) return null;
    const isRepositoryHome = parts.length === 2;
    const isSourceTree = parts[2] === 'tree' && parts.length >= 4;
    if (!isRepositoryHome && !isSourceTree) return null;
    // GitHub's ZIP-ball endpoint follows the repository's current default branch.
    return {
      url: `https://api.github.com/repos/${encodeURIComponent(parts[0]!)}/${encodeURIComponent(parts[1]!)}/zipball`,
      filename: `${parts[1]}.zip`,
      label: 'Download repository',
    };
  } catch {
    return null;
  }
}

function safeDecode(value: string): string {
  try { return decodeURIComponent(value); } catch { return value; }
}
