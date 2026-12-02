"""One small, explicit vision probe using only a synthetic receipt."""
import argparse
import base64
import json
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

parser = argparse.ArgumentParser()
parser.add_argument('--url', default='http://127.0.0.1:3425/v1/chat/completions')
parser.add_argument('--model', default='workbuddy/hy4flash-free')
args = parser.parse_args()
root = Path(__file__).resolve().parent.parent
encoded = base64.b64encode((root / 'artifacts/test-receipt.png').read_bytes()).decode()
payload = {
    'model': args.model,
    'messages': [{'role': 'user', 'content': [
        {'type': 'text', 'text': '这是一张用于软件测试的虚构收据。请根据图片提取商品名称、实际支付金额、币种、付款日期，只输出一个JSON对象，字段为title,amount,currency,date。不知道的字段填写null。'},
        {'type': 'image_url', 'image_url': {'url': 'data:image/png;base64,' + encoded}}
    ]}],
    'max_tokens': 4096,
    'stream': False,
}
request = Request(args.url, data=json.dumps(payload).encode(), headers={
    'Authorization': 'Bearer magpie', 'Content-Type': 'application/json'
})
try:
    with urlopen(request, timeout=150) as response:
        result = json.load(response)
    content = result.get('choices', [{}])[0].get('message', {}).get('content', '')
    report = {'model': args.model, 'content': content, 'finish_reason': result.get('choices', [{}])[0].get('finish_reason'), 'usage': result.get('usage')}
    (root / 'artifacts/magpie-vision-probe.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps(report, ensure_ascii=True)[:4000])
    if not content:
        raise SystemExit('No answer content was returned; this is not a successful recognition.')
except HTTPError as error:
    print('HTTP', error.code, error.read().decode(errors='replace')[:1500])
    raise SystemExit(1)
