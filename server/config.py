from __future__ import annotations

import json
import os
import threading
from pathlib import Path
from typing import Any

DEFAULT_DATA_DIR = Path(__file__).resolve().parent.parent / "data"
DATA_DIR = Path(os.environ.get("DATA_DIR", DEFAULT_DATA_DIR))
_SETTINGS_LOCK = threading.RLock()

_DEFAULTS: dict[str, Any] = {
    "ai_base_url": "",
    "ai_api_key": "",
    "ai_model": "",
    "ai_provider": "direct",
    "magpie_url": "",
    "magpie_admin_key": "",
    "magpie_workbuddy_agent": "",
}


def get_data_dir() -> Path:
    path = Path(os.environ.get("DATA_DIR", str(DEFAULT_DATA_DIR)))
    path.mkdir(parents=True, exist_ok=True)
    return path


def get_settings_path() -> Path:
    return get_data_dir() / "settings.json"


def get_raw_settings(*, deployment: bool = True) -> dict[str, Any]:
    with _SETTINGS_LOCK:
        try:
            saved = json.loads(get_settings_path().read_text(encoding="utf-8"))
        except (FileNotFoundError, json.JSONDecodeError, OSError):
            saved = {}
        settings = dict(_DEFAULTS)
        for key in settings:
            value = saved.get(key)
            if isinstance(value, str):
                settings[key] = value
        if settings["ai_provider"] not in {"direct", "magpie"}:
            settings["ai_provider"] = "direct"
        internal = os.environ.get("MAGPIE_INTERNAL_URL", "").strip()
        if internal and deployment:
            if not saved.get("ai_provider"):
                settings["ai_provider"] = "magpie"
            settings["magpie_url"] = internal
            if settings["ai_provider"] == "magpie":
                settings["ai_api_key"] = os.environ.get("MAGPIE_GATEWAY_KEY", "").strip()
        return settings


def public_settings(settings: dict[str, Any] | None = None) -> dict[str, Any]:
    raw = dict(settings or get_raw_settings())
    key_set = bool(raw.get("ai_api_key"))
    raw["ai_api_key"] = ""
    raw["ai_key_set"] = key_set
    raw["magpie_admin_key_set"] = bool(raw.get("magpie_admin_key"))
    raw["magpie_admin_key"] = ""
    raw["magpie_bundled"] = bool(os.environ.get("MAGPIE_INTERNAL_URL", "").strip())
    raw["magpie_web_available"] = bool(os.environ.get("MAGPIE_WEB_URL", "").strip())
    if raw["magpie_bundled"]:
        raw["ai_key_set"] = bool(get_raw_settings(deployment=False).get("ai_api_key"))
    return raw


def get_settings() -> dict[str, Any]:
    return public_settings()


def update_settings(changes: dict[str, Any]) -> dict[str, Any]:
    allowed = {
        "ai_base_url", "ai_api_key", "ai_model", "ai_provider", "magpie_url",
        "magpie_admin_key", "magpie_workbuddy_agent",
    }
    with _SETTINGS_LOCK:
        settings = get_raw_settings(deployment=False)
        bundled_target = bool(os.environ.get("MAGPIE_INTERNAL_URL", "").strip()) and changes.get("ai_provider", settings["ai_provider"]) == "magpie"
        for key, value in changes.items():
            if bundled_target and key == "ai_api_key":
                continue
            if key not in allowed or value is None:
                continue
            if key in {"ai_api_key", "magpie_admin_key"} and not value:
                clear_flag = "clear_key" if key == "ai_api_key" else "clear_admin_key"
                if not changes.get(clear_flag):
                    continue
            settings[key] = str(value).strip()
        # The bundled connection belongs to deployment; preserve direct-provider
        # credentials independently in the persisted settings file.
        if os.environ.get("MAGPIE_INTERNAL_URL", "").strip() and settings["ai_provider"] == "magpie":
            settings["magpie_url"] = os.environ["MAGPIE_INTERNAL_URL"].strip()
        if changes.get("clear_key") and not bundled_target:
            settings["ai_api_key"] = ""
        if changes.get("clear_admin_key"):
            settings["magpie_admin_key"] = ""
        if settings["ai_provider"] not in {"direct", "magpie"}:
            raise ValueError("AI 提供方仅支持 direct 或 magpie")
        path = get_settings_path()
        temporary = path.with_suffix(".tmp")
        temporary.write_text(json.dumps(settings, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(temporary, path)
        return public_settings(get_raw_settings())
