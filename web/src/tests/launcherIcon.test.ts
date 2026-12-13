import { afterEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({ getIcon: vi.fn(), setIcon: vi.fn() }));
const platform = vi.hoisted(() => vi.fn(() => 'android'));
vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: platform },
  registerPlugin: () => native,
}));
import { icons, readIcon, writeIcon } from '../api/launcherIcon';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('应用图标', () => {
  it('安卓以桌面组件状态为准', async () => {
    native.getIcon.mockResolvedValueOnce({ icon: 'classic' });
    expect(await readIcon()).toBe('female');
    expect(Object.keys(icons)).toEqual(['female', 'male']);
    native.setIcon.mockResolvedValueOnce({ icon: 'male' });
    await writeIcon('male');
    expect(native.setIcon).toHaveBeenCalledWith({ icon: 'male' });
  });

  it('原生切换未生效时不显示成功', async () => {
    native.setIcon.mockResolvedValueOnce({ icon: 'classic' });
    await expect(writeIcon('female')).rejects.toThrow('图标未生效');
    native.setIcon.mockRejectedValueOnce(new Error('系统拒绝'));
    await expect(writeIcon('male')).rejects.toThrow('系统拒绝');
  });

  it('网页只存本地，忽略无效值', async () => {
    platform.mockReturnValue('web');
    let saved = 'classic';
    vi.stubGlobal('localStorage', { getItem: () => saved, setItem: (_: string, value: string) => { saved = value; } });
    expect(await readIcon()).toBe('female');
    await writeIcon('male');
    expect(await readIcon()).toBe('male');
    expect(native.setIcon).not.toHaveBeenCalled();
  });
});
