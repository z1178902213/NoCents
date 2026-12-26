import { describe, expect, it } from 'vitest';
import type { AccountRecord, Candidate, RecognitionTask } from '../types';
import { localMinute, recordTime } from '../utils/transactionTime';
import { filterRecords, recentRecords } from '../utils/records';
import { manualReceiptDate, mergeReceiptTime, receiptInput, withConfirmedTime, withReceiptImages } from '../utils/receiptImages';

const row: Candidate = {
  date: '2026-12-18', date_source: 'explicit', id: 'entry', source_id: 'task:1', amount: '22.50',
  type: 'expense', title: '午饭', images: ['a'], tags: [], uncertain: [], currency: 'CNY',
};
const task: Pick<RecognitionTask, 'images' | 'date_context'> = {
  images: ['a','b'], date_context: { local_day: '2026-12-19', image_days: [
    { day: row.date, time: '12:31', source: 'media' }, { day: '2026-12-19', time: '19:08', source: 'exif' },
  ] },
};

describe('交易时分', () => {
  it('保留零点与旧数据本地时钟，不补不存在的时分', () => {
    expect(localMinute(new Date(2026, 7, 5, 0, 4, 59))).toBe('00:04');
    expect(recordTime(row)).toBe('');
    expect(recordTime({ ...row, transaction_time: '00:00' })).toBe('00:00');
    expect(recordTime({ date: row.date + 'T08:12:53+08:00' })).toBe('08:12');
    expect(recordTime({ date: row.date + 'T08:12:53+08:00', transaction_time: null })).toBe('');
    expect(recordTime({ ...row, transaction_time: '24:32' })).toBe('');
  });
  it('流水先排交易日和时分，缺时分排后，最近入账仍按创建时间', () => {
    const data = ['00:00', '16:58', undefined, '16:58', undefined].map((time,i): AccountRecord =>
      ({...row, id: String(i), book_id:'b', transaction_time:time, created_at:'2026-12-19T20:00:0'+i,
        date: i===4?'2026-12-17':row.date}));
    expect(filterRecords(data,'b').map(a=>a.id)).toEqual(['3','1','0','2','4']);
    expect(recentRecords(data,'b').map(a=>a.id)).toEqual(['4','3','2','1']);
  });
  it('更换图片重算图片时分，保留手动值和票面时间', () => {
    const estimated: Candidate = { ...row, time_source:'media', transaction_time:'12:31' };
    expect(withReceiptImages(estimated,['b'],task)).toMatchObject({ date:row.date, transaction_time:'19:08', time_source:'exif' });
    const manual = withConfirmedTime({...estimated, duplicate_id:'another'},'00:00');
    expect(manual.duplicate_id).toBeNull();
    expect(withReceiptImages(manual,['b'],task).transaction_time).toBe('00:00');
    expect(withReceiptImages(withConfirmedTime(manual,null),['b'],task).transaction_time).toBeNull();
    expect(withReceiptImages({...estimated,time_source:'explicit'},['b'],task).transaction_time).toBe('12:31');
    expect(withReceiptImages(estimated,[],task).transaction_time).toBeNull();
    expect(receiptInput(manual)).not.toHaveProperty('time_source');
    expect(receiptInput(manual).transaction_time).toBe('00:00');
  });
  it('日期冲突或多笔时分冲突不擅自取第一条，补录有依据才填', () => {
    const explicit: Candidate = { ...row, time_source:'explicit', transaction_time:'09:30' };
    expect(mergeReceiptTime([explicit, {...explicit,transaction_time:'10:30'}]).transaction_time).toBeNull();
    expect(mergeReceiptTime([explicit, {...explicit,date:'2026-12-19'}]).transaction_time).toBeNull();
    expect(mergeReceiptTime([explicit,{...row,time_source:'media',transaction_time:'10:30'}]).transaction_time).toBe('09:30');
    expect(manualReceiptDate(['a'],task)).toEqual({ date:row.date,transaction_time:'12:31' });
    expect(manualReceiptDate(['a','b'],task)).toEqual({ date:'2026-12-19',transaction_time:null });
    expect(manualReceiptDate([],task).transaction_time).toBeNull();
  });
});
