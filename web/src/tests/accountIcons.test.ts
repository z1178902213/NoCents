import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AccountIcon } from '../components/AccountIcon';
import { accountIcons, resolveAccountIcon } from '../utils/accountIcons';

describe('账户图标', () => {
  it('预设 ID 唯一，每个图标均可离线渲染，缺失图标显示通用资产', () => {
    const render = (id: string) => renderToStaticMarkup(createElement(AccountIcon, { id }));
    const icons = accountIcons.map(({ id }) => {
      const markup = render(id);
      expect(markup).toContain('<svg');
      expect(markup).not.toMatch(/<image|<img|href=/);
      return markup;
    });
    expect(new Set(icons).size).toBe(accountIcons.length);
    expect(render('__proto__')).toBe(render('asset'));
    expect(accountIcons.filter(({ group }) => group === '银行').length).toBeGreaterThanOrEqual(10);
  });

  it.each([
    ['微信钱包', 'wallet', 'wechat'],
    ['支付宝余额宝', 'wallet', 'yuebao'],
    ['支付宝花呗', 'credit', 'huabei'],
    ['中信信用卡', 'credit', 'cncb'],
    ['招行 Visa 信用卡', 'credit', 'cmbchina'],
    ['工行储蓄卡', 'bank', 'icbc'],
    ['农业银行', 'bank', 'abchina'],
    ['农行信用卡', 'credit', 'abchina'],
    ['中国农业银行浙江分行', 'bank', 'abchina'],
    ['ABC 储蓄卡', 'bank', 'abchina'],
    ['浙江农信储蓄卡', 'bank', 'rcc'],
    ['杭州联合农村商业银行', 'bank', 'rcc'],
    ['浙江农商联合银行', 'bank', 'rcc'],
    ['ＣＣＢ1234', 'bank', 'ccb'],
    ['abcde', 'cash', 'cash'],
    ['新账户', 'wallet', 'wallet'],
    ['某银行积存金', 'gold', 'gold'],
    ['支付宝黄金', 'gold', 'gold'],
    ['新账户', 'unknown', 'asset'],
  ])('识别 %s（%s）', (name, type, expected) => {
    expect(resolveAccountIcon({ name, type, icon: '' })).toBe(expected);
  });

  it('已选图标优先，未知 ID 恢复自动匹配', () => {
    const card = { name: '中国银行', type: 'bank' };
    expect(resolveAccountIcon({ ...card, icon: 'visa' })).toBe('visa');
    expect(resolveAccountIcon({ ...card, icon: 'not-a-preset' })).toBe('boc');
    expect(resolveAccountIcon({ ...card, icon: null })).toBe('boc');
  });

  it('常见农信社与农商行名称可搜索并能自动匹配', () => {
    const icon = accountIcons.find(item => item.id === 'rcc');
    expect(icon?.group).toBe('银行');
    const keywords = [icon?.name, ...icon?.aliases ?? []];
    for (const name of ['农村信用社', '农村信用合作社', '农信社', '农信银行', '浙江农信', '农商行', '农村商业银行', '农商银行']) {
      expect(keywords).toContain(name);
      expect(resolveAccountIcon({ name, type: 'bank' })).toBe('rcc');
    }
  });
});
