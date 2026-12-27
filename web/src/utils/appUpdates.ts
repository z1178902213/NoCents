export const releaseRepository = 'z1178902213/NoCents';
export const releaseUrl = 'https://github.com/' + releaseRepository + '/releases';
export const latestReleaseUrl = 'https://api.github.com/repos/' + releaseRepository + '/releases/latest';
export const webBuild = { version: '1.8.0', build: '31', id: 'web' };
export interface AppBuild { id: string; version: string; build: string }
export interface ReleaseAsset { name: string; digest: string; size: number }
export interface AppRelease { version: string; body: string; asset: ReleaseAsset | null }

const validVersion = /^(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5})){2}$/;
export function compareVersion(a: string, b: string) {
  if (!validVersion.test(a) || !validVersion.test(b)) throw new Error('无法识别版本号');
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

const object = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object';

export function readRelease(data: unknown, build: AppBuild): AppRelease {
  if (!object(data) || data.draft !== false || data.prerelease !== false || !Array.isArray(data.assets) ||
      typeof data.tag_name !== 'string' || !data.tag_name.startsWith('v') || !validVersion.test(data.tag_name.slice(1))) {
    throw new Error('无法识别 GitHub 稳定版信息');
  }
  const version = data.tag_name.slice(1);
  const body = typeof data.body === 'string' ? data.body.slice(0, 16000) : '';
  const unavailable = { version, body, asset: null };
  const suffix = build.id === 'cn.jianzhang.app.receiptqa' ? '-receiptqa' : '';
  if (!suffix && build.id !== 'cn.jianzhang.app') return unavailable;
  const name = 'NoCents-' + version + suffix + '.apk';
  const assets = data.assets.filter(object);
  const find = (file: string, max: number) => {
    const matches = assets.filter(item => item.name === file);
    const item = matches[0];
    return matches.length === 1 && item.state === 'uploaded' &&
      item.browser_download_url === releaseUrl + '/download/v' + version + '/' + file &&
      typeof item.size === 'number' && Number.isSafeInteger(item.size) && item.size > 0 && item.size <= max
      ? item : null;
  };
  const file = find(name, 128 * 1024 * 1024);
  if (!file) return unavailable;
  const digest = file.digest;
  if (digest == null ? !find(name + '.sha256', 1024) : typeof digest !== 'string' || !/^sha256:[a-f0-9]{64}$/i.test(digest)) {
    return unavailable;
  }
  return { version, body, asset: { name, size: Number(file.size), digest: String(digest ?? '').slice(7).toLowerCase() } };
}

export function updateState(release: AppRelease, build: AppBuild) {
  const diff = compareVersion(release.version, build.version);
  if (diff <= 0) return diff === 0 ? 'current' : 'ahead';
  return release.asset || build.id === 'web' ? 'available' : 'missing';
}

// Release notes are displayed as plain React text. Never render remote HTML or follow links from the body.
export function formatReleaseNotes(body: string) {
  const sections: { title: string; lines: string[] }[] = [];
  let group = { title: '', lines: [] as string[] };
  let skip = false;
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim().replace(/!?\[([^\]]{0,300})\]\([^)]+\)/g, '$1').replace(/(\*\*|__|[\x60])/g, '').trim();
    if (!line || /^(?:sha-?256\s*[:：]?\s*)?[\da-f]{64}/i.test(line)) continue;
    if (/^#{1,6}\s+/.test(line)) {
      const title = line.replace(/^#{1,6}\s+/, '');
      skip = /^(?:下载|安装包|校验|附件|sha-?256|checksums?)/i.test(title);
      group = { title, lines: [] };
    } else if (!skip) {
      if (!group.lines.length) sections.push(group);
      group.lines.push(line.replace(/^[-*+]\s+/, ''));
    }
  }
  return sections;
}
