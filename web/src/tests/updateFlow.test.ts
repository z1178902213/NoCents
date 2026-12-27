import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({
  latest: vi.fn(), download: vi.fn(), cancel: vi.fn(), permission: vi.fn(),
  openPermission: vi.fn(), install: vi.fn(), addListener: vi.fn(),
}));
const info = vi.hoisted(() => vi.fn());
vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => 'android', isNativePlatform: () => true },
  registerPlugin: () => native,
}));
vi.mock('@capacitor/app', () => ({ App: { getInfo: info } }));

const id = 'cn.jianzhang.app.receiptqa';
const name = 'NoCents-2.0.0-receiptqa.apk';
const digest = '05'.repeat(32);
const data = { tag_name: 'v2.0.0', body: '## 新增\n- 示例', draft: false, prerelease: false, assets: [{
  state: 'uploaded', name, digest: 'sha256:' + digest, size: 1000,
  browser_download_url: 'https://github.com/z1178902213/NoCents/releases/download/v2.0.0/' + name,
}] };

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key), setItem: (key: string, value: string) => storage.set(key, value) });
  info.mockResolvedValue({ id, version: '1.8.0', build: '31' });
  native.latest.mockResolvedValue(data);
  native.addListener.mockResolvedValue({ remove: async () => undefined });
  native.download.mockResolvedValue({ digest });
  native.permission.mockResolvedValue({ granted: false });
});
afterEach(() => vi.unstubAllGlobals());

describe('应用更新的授权和中断', () => {
  it('自动检查只取版本，复用同渠道缓存，手动检查跳过缓存', async () => {
    let api = await import('../api/updates');
    await Promise.all([api.checkForUpdates(false), api.checkForUpdates(false)]);
    expect(api.updateLabel(api.updateSnapshot())).toBe('可升级 2.0.0');
    expect(native.latest).toHaveBeenCalledOnce();
    vi.resetModules();
    api = await import('../api/updates');
    await api.checkForUpdates(false);
    expect(native.latest).toHaveBeenCalledOnce();
    await api.checkForUpdates();
    expect(native.latest).toHaveBeenCalledTimes(2);
    expect(native.download).not.toHaveBeenCalled();
    expect(native.permission).not.toHaveBeenCalled();
  });

  it('下载仅发送版本与校验信息，必须手动授权和安装，缓存损坏时可重新下载', async () => {
    const api = await import('../api/updates');
    await api.checkForUpdates();
    await api.downloadUpdate();
    expect(native.download).toHaveBeenCalledWith({ version: '2.0.0', size: 1000, digest });
    expect(api.updateSnapshot().phase).toBe('permission');
    await api.installUpdate();
    expect(native.install).not.toHaveBeenCalled();
    expect(native.openPermission).not.toHaveBeenCalled();
    await api.requestInstallPermission();
    expect(native.openPermission).toHaveBeenCalledOnce();
    native.permission.mockResolvedValue({ granted: true });
    await api.requestInstallPermission();
    expect(api.updateSnapshot().phase).toBe('ready');
    expect(native.install).not.toHaveBeenCalled();
    native.install.mockRejectedValueOnce(Object.assign(new Error('请重新下载'), { code: 'INVALID' }));
    await api.installUpdate();
    expect(api.updateSnapshot()).toMatchObject({ phase: 'idle', error: '请重新下载' });
    await api.downloadUpdate();
    await api.installUpdate();
    expect(native.install).toHaveBeenCalledTimes(2);
    expect(api.updateSnapshot().phase).toBe('ready');
  });

  it('取消期间即使下载恰好结束也不触发安装', async () => {
    const api = await import('../api/updates');
    await api.checkForUpdates();
    native.download.mockImplementationOnce(async () => {
      const progress = native.addListener.mock.calls[0][1];
      progress({ bytes: 500, version: '2.0.0' });
      expect(api.updateSnapshot().progress).toBe(50);
      await api.cancelDownload();
      return { digest };
    });
    await api.downloadUpdate();
    expect(native.cancel).toHaveBeenCalledOnce();
    expect(api.updateSnapshot().phase).toBe('idle');
    expect(native.permission).not.toHaveBeenCalled();
    expect(native.install).not.toHaveBeenCalled();
  });

  it('网络异常可重试，拒绝错误摘要和缺少匹配渠道的附件', async () => {
    const api = await import('../api/updates');
    native.latest.mockRejectedValueOnce(new Error('network'));
    await api.checkForUpdates();
    expect(api.updateSnapshot().error).toContain('GitHub');
    await api.checkForUpdates();
    native.download.mockResolvedValueOnce({ digest: '33'.repeat(32) });
    await api.downloadUpdate();
    expect(api.updateSnapshot().error).toContain('校验失败');
    info.mockResolvedValue({ id: 'cn.jianzhang.app', version: '1.8.0', build: '31' });
    await api.checkForUpdates();
    await api.downloadUpdate();
    expect(native.download).toHaveBeenCalledOnce();
    expect(native.permission).not.toHaveBeenCalled();
  });
});
