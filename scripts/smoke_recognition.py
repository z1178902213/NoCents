"""Real AI -> candidate -> posting check using synthetic/public demo images only."""
import argparse
import json
import time
from decimal import Decimal
from pathlib import Path
from uuid import uuid4
import httpx

parser = argparse.ArgumentParser()
parser.add_argument('--url', default='http://127.0.0.1:8317')
parser.add_argument('--magpie', default='http://127.0.0.1:3425')
args = parser.parse_args()
root = Path(__file__).resolve().parent.parent
with httpx.Client(base_url=args.url.rstrip('/') + '/api', timeout=30, trust_env=False) as client:
    def call(method, path, **kwargs):
        response = client.request(method, path, **kwargs)
        response.raise_for_status()
        return response.json()
    call('PUT', '/settings', json={'ai_provider':'magpie','magpie_url':args.magpie,'ai_api_key':'magpie','ai_model':'workbuddy/hy4flash-free'})
    book = call('POST', '/books', json={'name':'识别验收-' + uuid4().hex[:6], 'currency':'CNY'})
    prefix = '/books/' + book['id']
    try:
        call('POST', prefix+'/accounts',json={'name':'测试银行卡','type':'bank','currency':'CNY','opening_balance':'1000','credit_limit':'0'})
        with (root/'artifacts/test-receipt.png').open('rb') as receipt, (root/'web/public/demo/shoes.jpg').open('rb') as product:
            task = call('POST',prefix+'/recognize',files=[('files',('receipt.png',receipt,'image/png')),('files',('shoes.jpg',product,'image/jpeg'))],data={'note':'这是用于软件验证的虚构收据和对应商品图，作为同一笔消费整理。'})
        deadline=time.monotonic()+240
        while task['status'] in ('queued','processing') and time.monotonic()<deadline:
            time.sleep(2)
            task=call('GET',prefix+'/tasks/'+task['id'])
        (root/'artifacts/recognition-flow.json').write_text(json.dumps(task,ensure_ascii=False,indent=2),encoding='utf-8')
        assert task['status']=='done', task.get('error') or task['status']
        candidates=task['result']
        assert len(candidates)==1, f'Expected one payment from two images, got {len(candidates)}'
        item=candidates[0]
        assert Decimal(item['amount'])==Decimal('500.00'), item['amount']
        assert item['currency']=='CNY', item['currency']
        assert item['date'].startswith('2026-12-02'), item['date']
        records=call('POST',prefix+'/records/batch',json={'records':candidates})
        again=call('POST',prefix+'/records/batch',json={'records':candidates})
        assert records[0]['id']==again[0]['id']
        summary=call('GET',prefix+'/summary?start=2026-12-01&end=2026-12-31')
        assert Decimal(summary['expense'])==Decimal('500'),summary
        print('PASS: two images -> one real WorkBuddy candidate -> CNY 500 -> one saved record, repeat submit is idempotent')
    finally:
        call('DELETE',prefix)
