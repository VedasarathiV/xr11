import { isHandoffUrl } from './rules';

const FILE_EXTENSIONS = new Set([
  '7z', 'apk', 'avi', 'avif', 'bmp', 'bz2', 'csv', 'deb', 'dmg', 'doc', 'docx', 'epub',
  'exe', 'flac', 'gif', 'gz', 'heic', 'iso', 'jpeg', 'jpg', 'm4a', 'm4v', 'mkv', 'mov',
  'mp3', 'mp4', 'msi', 'msix', 'pdf', 'png', 'ppt', 'pptx', 'rar', 'rpm', 'svg', 'tar',
  'tgz', 'tif', 'tiff', 'txt', 'wav', 'webm', 'webp', 'wmv', 'xls', 'xlsx', 'xz', 'zip',
]);

/** Direct file links and GitHub's source/release archives can be handed to xr11. */
export function isLikelyDownloadLink(raw: string | undefined): boolean {
  if (!raw || !isHandoffUrl(raw)) return false;
  try {
    const url = new URL(raw);
    const path = url.pathname.toLowerCase();
    if (url.hostname === 'github.com' && (/\/archive\/refs\/(heads|tags)\//.test(path) || /\/releases\/download\//.test(path))) return true;
    const name = path.split('/').pop() ?? '';
    const dot = name.lastIndexOf('.');
    return dot > 0 && FILE_EXTENSIONS.has(name.slice(dot + 1));
  } catch {
    return false;
  }
}
