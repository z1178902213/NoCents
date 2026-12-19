import json
import threading
import time

import httpx
import pytest

from .conftest import PNG, make_book, wait_task


def configure(client, models):
    return client.put("/api/settings", json={
        "ai_provider": "magpie", "magpie_url": "http://gateway.test:3425",
        "ai_model": models[0], "ai_fusion_models": models[1:],
    })


def launch(client, book):
    return client.post(f"/api/books/{book}/recognize",
                       files={"files": ("test.png", PNG, "image/png")}).json()["id"]


def answer(value):
    return httpx.Response(200, request=httpx.Request("POST", "http://gateway.test"),
                          json={"choices": [{"message": {"content": json.dumps(value)}}]})


def test_legacy_settings_and_switch_to_single(client):
    assert client.get("/api/settings").json()["ai_fusion_models"] == []
    assert configure(client, ["a", "b", "c"]).is_success
    assert client.get("/api/settings").json()["ai_fusion_models"] == ["b", "c"]
    assert client.put("/api/settings", json={"ai_provider": "direct"}).json()["ai_fusion_models"] == []
    assert configure(client, ["a", "b"]).is_success
    assert client.put("/api/settings", json={"ai_model": "c"}).json()["ai_fusion_models"] == []


@pytest.mark.parametrize("models", [["a"," a "], ["a","b","b"], ["a","b","c","d"], ["a"," "], ["","b"]])
def test_bad_combinations_are_not_saved(client, models):
    assert configure(client, models).status_code in (400, 422)
    assert client.get("/api/settings").json()["ai_model"] == ""


def test_vision_probes_use_selected_models_in_order(client, monkeypatch):
    assert configure(client, ["a", "b", "c"]).is_success
    def post(url, *, json, **kwargs):
        return answer({"probe": "0000" if json["model"] == "b" else "6428"})
    monkeypatch.setattr(httpx, "post", post)
    result = client.post("/api/ai/test", json={"vision": True}).json()
    assert result["ok"] is False and result["probes"] == [True, False, True]


def test_concurrent_requests_publish_partial_progress_without_duplicate_entries(client, monkeypatch):
    book = make_book(client)["id"]
    models = ["workbuddy/deepseek-v4.1-flash", "other/vision", "fallback"]
    assert configure(client, models).is_success
    barrier = threading.Barrier(3, timeout=4)
    release = threading.Event()
    calls = {}
    def post(url, *, json, **kwargs):
        model = json["model"]
        calls[model] = json["max_tokens"]
        barrier.wait()
        if model == "fallback":
            raise httpx.ConnectError("never display raw provider diagnostics")
        if model == models[0]:
            release.wait(6)
        return answer({"records": [{"title":"午餐", "amount":"12", "date":"2026-10-01", "image_indices":[1]}]})
    monkeypatch.setattr(httpx, "post", post)
    task = launch(client, book)
    try:
        for _ in range(65):
            data = client.get(f"/api/books/{book}/tasks/{task}").json()
            if [x["status"] for x in data.get("model_runs", [])] == ["running", "done", "failed"]:
                break
            time.sleep(.05)
        else:
            pytest.fail("No intermediate progress")
    finally:
        release.set()
    data = wait_task(client, book, task)
    assert calls == dict(zip(models, [16384, 4096, 4096]))
    assert data["status"] == "done" and len(data["result"]) == 1
    assert data["result"][0]["fusion_votes"] == 2
    assert data["result"][0]["source_id"] == f"{task}:0"
    assert [x["model"] for x in data["model_runs"]] == models
    assert "never display" not in str(data)
    assert client.get(f"/api/books/{book}/records").json() == []


def test_all_failed_then_retry_from_updated_settings(client, monkeypatch):
    book = make_book(client)["id"]
    assert configure(client, ["a","b"]).is_success
    monkeypatch.setattr(httpx, "post", lambda *a, **kw: answer({"broken":True}))
    task = launch(client, book)
    data = wait_task(client, book, task)
    assert data["status"] == "failed" and len(data["model_runs"]) == 2
    assert configure(client, ["other"]).is_success
    monkeypatch.setattr(httpx, "post", lambda *a, **kw: answer({"records":[]}))
    client.post(f"/api/books/{book}/tasks/{task}/retry")
    data = wait_task(client, book, task)
    assert data["status"] == "done" and data["no_candidates"] and not data.get("model_runs")


def test_queued_photo_never_goes_to_a_new_provider_without_retry(client, monkeypatch):
    book = make_book(client)["id"]
    worker = client.app.state.ai_worker
    assert configure(client, ["a"]).is_success
    monkeypatch.setattr(worker, "enqueue", lambda task: None)
    calls = []
    monkeypatch.setattr(httpx, "post", lambda *a, **kw: calls.append(kw) or answer({"records":[]}))
    task = launch(client, book)
    assert configure(client, ["a","b"]).is_success
    worker._run(task)
    assert wait_task(client, book, task)["status"] == "failed"
    assert not calls
