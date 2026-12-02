"""Exercise ordinary bookkeeping against a running service; remove test books."""
import argparse
import json
from decimal import Decimal
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4


def run(base: str):
    created = []

    def call(path, method='GET', data=None):
        payload = json.dumps(data).encode() if data is not None else None
        req = Request(base.rstrip('/') + '/api' + path, data=payload, method=method,
                      headers={'Content-Type': 'application/json'})
        with urlopen(req, timeout=15) as response:
            return json.load(response)

    try:
        book = call('/books', 'POST', {'name': '接口验收-' + uuid4().hex[:6], 'currency': 'CNY'})
        created.append(book['id'])
        prefix = '/books/' + book['id']
        bank = call(prefix + '/accounts', 'POST', {'name': '测试银行卡', 'type': 'bank', 'currency': 'CNY', 'opening_balance': '1000.00', 'credit_limit': '0'})
        credit = call(prefix + '/accounts', 'POST', {'name': '测试信用卡', 'type': 'credit', 'currency': 'CNY', 'opening_balance': '0', 'credit_limit': '2000'})
        source = 'smoke-' + uuid4().hex
        payment = {'type': 'expense', 'title': '测试运动鞋', 'amount': '500.00', 'currency': 'CNY', 'date': '2026-12-02', 'account_id': credit['id'], 'tags': ['日常', '运动'], 'images': [], 'source_id': source}
        first = call(prefix + '/records/batch', 'POST', {'records': [payment]})[0]
        repeat = call(prefix + '/records/batch', 'POST', {'records': [payment]})[0]
        assert first['id'] == repeat['id'], 'Retry created a second record'
        report = call(prefix + '/summary?start=2026-12-01&end=2026-12-31')
        assert Decimal(report['expense']) == Decimal('500'), 'Tags duplicated spending'
        refund = {**payment, 'type': 'refund', 'title': '测试部分退款', 'amount': '100.00', 'source_id': source + '-refund', 'refund_of': first['id']}
        call(prefix + '/records', 'POST', refund)
        repayment = {**payment, 'type': 'transfer', 'title': '测试还款', 'amount': '400', 'account_id': bank['id'], 'to_account_id': credit['id'], 'to_amount': '400', 'source_id': source + '-repay'}
        call(prefix + '/records', 'POST', repayment)
        report = call(prefix + '/summary?start=2026-12-01&end=2026-12-31')
        assert Decimal(report['expense']) == Decimal('400'), 'Repayment/refund totals are incorrect'
        accounts = {a['id']: a for a in call(prefix + '/accounts')}
        assert Decimal(accounts[bank['id']]['balance']) == Decimal('600')
        assert Decimal(accounts[credit['id']]['balance']) == Decimal('0')
        other = call('/books', 'POST', {'name': '隔离验收-' + uuid4().hex[:6]})
        created.append(other['id'])
        assert call('/books/' + other['id'] + '/records') == []
        try:
            call('/books/' + other['id'] + '/records', 'POST', {**payment, 'source_id': source + '-cross'})
        except HTTPError as error:
            assert error.code in (400, 404, 422), error.code
        else:
            raise AssertionError('Cross-book account was accepted')
        print('PASS: 500 expense, multi-tags, submit retry, partial refund, credit repayment, balances, book isolation')
    finally:
        for book_id in reversed(created):
            call('/books/' + book_id, 'DELETE')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--url', default='http://127.0.0.1:8317')
    run(parser.parse_args().url)
