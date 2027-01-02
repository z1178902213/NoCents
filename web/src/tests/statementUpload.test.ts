import { describe, expect, it } from 'vitest';
import { TextReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js';
import { unpackStatements } from '../utils/statementUpload';

async function archive(name: string, password?: string) {
  const writer = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false });
  await writer.add(name, new TextReader('日期,金额\n2026-12-01,2.35'), { password });
  return new File([new Uint8Array(await writer.close())], '本月.zip');
}

describe('只在本机打开账单', () => {
  it('保留普通工作簿和多选次序，仅取出 ZIP 中实际账单', async () => {
    const sheet = new File(['PK\x03\x04'], '账单.xlsx');
    const result = await unpackStatements([sheet, await archive('微信/支付.csv')]);
    expect(result[0]).toBe(sheet);
    expect(result[1].name).toBe('支付.csv');
    expect(await result[1].text()).toContain('2.35');
  });
  it('加密 ZIP 等待密码并校验口令，上传对象中不带口令', async () => {
    const zip = await archive('银行.csv', 'only-local');
    await expect(unpackStatements([zip])).rejects.toThrow('请输入账单解锁密码');
    await expect(unpackStatements([zip], 'incorrect')).rejects.toThrow('请输入账单解锁密码');
    const result = await unpackStatements([zip], 'only-local');
    expect(result.map(f => f.name)).toEqual(['银行.csv']);
    expect(await result[0].text()).toContain('2.35');
  });
  it('拒绝不安全路径、空包、嵌套包和过多文件', async () => {
    for (const name of ['../丢弃.csv', '其他.exe', '内部.zip']) {
      await expect(unpackStatements([await archive(name)])).rejects.toThrow();
    }
    await expect(unpackStatements(Array(31).fill(new File(['x'], 'a.csv')))).rejects.toThrow('30');
  });
});
