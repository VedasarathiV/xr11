import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NativeError } from '../src/shared/correlator';

const mocks = vi.hoisted(() => ({
  getState: vi.fn(),
  nativeRequest: vi.fn(),
  getTabMedia: vi.fn(),
  cookieHeaderFor: vi.fn(),
  tabInfo: vi.fn(),
  userAgent: vi.fn(),
}));

vi.mock('../src/background/state', () => ({ getState: mocks.getState }));
vi.mock('../src/background/native', () => ({ native: { request: mocks.nativeRequest } }));
vi.mock('../src/background/sniffer', () => ({ getTabMedia: mocks.getTabMedia }));
vi.mock('../src/background/context', () => ({
  actionTimeout: () => 5000,
  cookieHeaderFor: mocks.cookieHeaderFor,
  tabInfo: mocks.tabInfo,
  userAgent: mocks.userAgent,
}));

import { videoOptions } from '../src/background/video';

const pageUrl = 'https://www.hotstar.com/in/home';
const tab = { id: 7, url: pageUrl, title: 'Home' } as chrome.tabs.Tab;
const promoStream = {
  key: 'promo',
  url: 'https://media.hotstar.com/promo.mpd',
  kind: 'dash' as const,
  streamKind: 'dash' as const,
  name: 'promo.mpd',
  size: 1024 * 1024,
  ts: 1,
};

describe('video options on listing pages', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getState.mockResolvedValue({ settings: { videoSites: ['hotstar.com'] } });
    mocks.cookieHeaderFor.mockResolvedValue('');
    mocks.userAgent.mockReturnValue('test browser');
    mocks.getTabMedia.mockResolvedValue([promoStream]);
  });

  it('does not offer unrelated page streams when xr11 says the page has no single video', async () => {
    mocks.nativeRequest.mockRejectedValue(new NativeError('not_a_video_page', 'This page does not show a single video.'));

    const result = await videoOptions({ pageUrl, title: 'Home' }, tab);

    expect(result).toMatchObject({ source: 'probe', options: [], notice: 'This page does not show a single video.' });
    expect(mocks.getTabMedia).not.toHaveBeenCalled();
  });

  it('keeps stream fallback for other probe errors', async () => {
    mocks.nativeRequest.mockRejectedValue(new NativeError('app_error', 'The app could not resolve this video.'));
    mocks.getTabMedia.mockResolvedValue([{
      ...promoStream,
      key: 'clip',
      url: 'https://media.hotstar.com/clip.mp4',
      kind: 'video',
      streamKind: 'direct',
      name: 'clip.mp4',
    }]);

    const result = await videoOptions({ pageUrl, title: 'Home' }, tab);

    expect(result.source).toBe('sniffed');
    expect(result.options).toHaveLength(1);
    expect(result.options[0]).toMatchObject({ group: 'stream', stream: { url: 'https://media.hotstar.com/clip.mp4' } });
  });
});
