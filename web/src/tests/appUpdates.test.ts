import { describe, expect, it } from 'vitest';
import { compareVersion, readRelease, formatReleaseNotes, updateState, type AppBuild } from '../utils/appUpdates';

const prod: AppBuild = { id: 'cn.jianzhang.app', version: '1.8.0', build: '31' };
const preview = { ...prod, id: prod.id + '.receiptqa' };
const digest = '2a'.repeat(32);
const asset = (name: string) => ({
  name, digest: 'sha256:' + digest, size: 5500000, state: 'uploaded',
  browser_download_url: 'https://github.com/z1178902213/NoCents/releases/download/v1.10.0/' + name,
});
const pkg = asset('NoCents-1.10.0.apk');
const qa = asset('NoCents-1.10.0-receiptqa.apk');
const response = { tag_name: 'v1.10.0', draft: false, prerelease: false, body: '## 新增\n- 每日收益', assets: [pkg, qa] };

describe('GitHub 在线升级', () => {
  it('比较数字版本，不把 1.10 排在 1.8 前，也不降级', () => {
    expect(compareVersion('1.10.0', '1.8.0')).toBeGreaterThan(0);
    expect(compareVersion('2.0.0', '1.99.99')).toBeGreaterThan(0);
    expect(updateState(readRelease(response, prod), prod)).toBe('available');
    expect(updateState(readRelease(response, prod), { ...prod, version: '1.10.0' })).toBe('current');
    expect(updateState(readRelease(response, prod), { ...prod, version: '2.0.1' })).toBe('ahead');
  });
  it('按本机包名选唯一 APK，缺失、未知渠道或重名时只提供说明', () => {
    expect(readRelease(response, prod).asset).toEqual({ size: pkg.size, digest, name: pkg.name });
    expect(readRelease(response, preview).asset?.name).toBe(qa.name);
    expect(readRelease(response, { ...prod, id: 'other' }).asset).toBeNull();
    expect(readRelease({ ...response, assets: [pkg, pkg] }, prod).asset).toBeNull();
    const missing = readRelease({ ...response, assets: [pkg] }, preview);
    expect(missing.asset).toBeNull();
    expect(updateState(missing, preview)).toBe('missing');
    expect(missing.body).toContain('每日收益');
  });
  it.each([{ tag_name: 'v2.0.0-beta' }, { draft: true }, { prerelease: true }, { tag_name: '../v0.0.1' },
    { tag_name: 'v1.2' }, { tag_name: 'v1.01.0' }, { assets: {} }])('不接受格式有误或非稳定的发布 %j', overrides => {
    expect(() => readRelease({ ...response, ...overrides }, prod)).toThrow();
  });
  it.each([{ browser_download_url: 'https://elsewhere.example/' + pkg.name }, { state: 'open' }, { size: 0 },
    { size: 1000000000 }, { digest: 'sha256:00' }, { digest: null }])('拦下不可信或缺校验的附件 %j', overrides => {
    expect(readRelease({ ...response, assets: [{ ...pkg, ...overrides }] }, prod).asset).toBeNull();
  });
  it('兼容未给 digest 但提供同名 .sha256 文件的 Release', () => {
    const assets = [{ ...pkg, digest: null }, { ...asset(pkg.name + '.sha256'), size: 85 }];
    expect(readRelease({ ...response, assets }, prod).asset).toEqual({ size: pkg.size, digest: '', name: pkg.name });
  });
  it('只保留可读的说明文字，跳过链接地址、哈希和附件段', () => {
    const notes = formatReleaseNotes('## 新增\r\n- **通知记账** 和 [每日收益](https://example.org)\n\n## 修复\n* \`自动重连\`\n## 下载与校验\n' + digest);
    expect(notes).toEqual([{ title: '新增', lines: ['通知记账 和 每日收益'] }, { title: '修复', lines: ['自动重连'] }]);
    expect(formatReleaseNotes('修复匹配问题。')).toEqual([{ title: '', lines: ['修复匹配问题。'] }]);
    expect(formatReleaseNotes('')).toEqual([]);
  });
});
