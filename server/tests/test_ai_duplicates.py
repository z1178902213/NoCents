import json

import pytest

from server.ai import _candidate
from server.db import get_connection
from .conftest import PNG, expense_payload, make_account, make_book, wait_task
from .test_backend import configure_ai


def test_recognition_marks_existing_payment_without_model_record_id(client, provider):
    book = make_book(client)
    account = make_account(client, book['id'])
    original_payload = expense_payload(account['id'], amount='500.00', title='运动鞋', merchant='运动商店')
    original = client.post(f"/api/books/{book['id']}/records", json=original_payload).json()
    configure_ai(client, provider)
    provider.response_content = json.dumps({'records': [{**original_payload, 'amount': '500'}]})
    created = client.post(f"/api/books/{book['id']}/recognize", files=[('files', ('receipt.png', PNG, 'image/png'))]).json()
    task = wait_task(client, book['id'], created['id'])
    assert task['status'] == 'done', task['error']
    assert task['result'][0]['duplicate_id'] == original['id']
    assert len(client.get(f"/api/books/{book['id']}/records").json()) == 1


@pytest.mark.parametrize('difference', ['book', 'account', 'type', 'currency', 'date', 'amount', 'title'])
def test_different_payment_is_not_marked_duplicate(client, difference):
    book = make_book(client)
    account = make_account(client, book['id'])
    payload = expense_payload(None if difference == 'book' else account['id'])
    response = client.post(f"/api/books/{book['id']}/records", json=payload)
    assert response.status_code == 200
    candidate_book = book
    candidate = dict(payload)
    if difference == 'book':
        candidate_book = make_book(client, '另一本')
        candidate['account_id'] = None
    elif difference == 'account':
        candidate['account_id'] = make_account(client, book['id'], '另一账户')['id']
    else:
        candidate[difference] = {'type': 'income', 'currency': 'USD', 'date': '2026-11-19', 'amount': '21.00', 'title': '打车'}[difference]
    task = {'id': 'test-task', 'book_id': candidate_book['id'], 'images_json': '[]'}
    with get_connection() as connection:
        result = _candidate(connection, task, candidate, 0)
    assert result['duplicate_id'] is None


def test_matching_merchant_can_flag_a_differently_worded_title(client):
    book = make_book(client)
    payload = expense_payload(None, merchant='某餐厅')
    original = client.post(f"/api/books/{book['id']}/records", json=payload).json()
    task = {'id': 'test-task', 'book_id': book['id'], 'images_json': '[]'}
    with get_connection() as connection:
        result = _candidate(connection, task, {**payload, 'title': '餐饮消费'}, 0)
    assert result['duplicate_id'] == original['id']


def test_duplicate_hint_distinguishes_explicit_times_but_allows_a_later_screenshot(client):
    book = make_book(client)
    url = f"/api/books/{book['id']}/records"
    payload = expense_payload(None, merchant='某餐厅')
    original = client.post(url, json=dict(payload, date='2026-11-18T12:05:29+08:00')).json()
    task = {'id': 'test-task', 'book_id': book['id'], 'images_json': '["a"]'}
    def match(**kwargs):
        with get_connection() as connection:
            return _candidate(connection, task, dict(payload, **kwargs), 0)['duplicate_id']

    assert match(transaction_time='12:05') == original['id']
    assert match(transaction_time='12:15') is None
    assert match(transaction_time='12:15', duplicate_id=original['id']) is None
    assert match(status_bar_time='12:15') == original['id']
    client.post(url, json=payload).raise_for_status()
    assert match(transaction_time='12:05') == original['id']
