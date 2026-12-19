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
    "ai_fusion_models": [],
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


def _fusion_models(settings: dict[str, Any], value: Any) -> list[str]:
    if value == []:
        return []
    if settings["ai_provider"] != "magpie" or not settings["ai_model"].strip():
        raise ValueError("多模型融合需要先选择 Magpie 主模型")
    if not isinstance(value, list) or len(value) > 2:
        raise ValueError("最多选择两个辅助模型")
    if any(not isinstance(m, str) or not m.strip() or len(m) > 256 or not m.isprintable() for m in value):
        raise ValueError("辅助模型名称无效")
    models = [item.strip() for item in value]
    if len({settings["ai_model"].strip(), *models}) != len(models) + 1:
        raise ValueError("主模型和辅助模型不能重复")
    return models


def get_raw_settings(*, deployment: bool = True) -> dict[str, Any]:
    with _SETTINGS_LOCK:
        try:
            saved = json.loads(get_settings_path().read_text(encoding="utf-8"))
        except (FileNotFoundError, json.JSONDecodeError, OSError):
            saved = {}
        settings = dict(_DEFAULTS)
        for key in settings:
            value = saved.get(key)
            if key != "ai_fusion_models" and isinstance(value, str):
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
        try:
            settings["ai_fusion_models"] = _fusion_models(settings, saved.get("ai_fusion_models", []))
        except ValueError:
            settings["ai_fusion_models"] = []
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
    raw["magpie_network_available"] = raw["magpie_bundled"] and raw["magpie_web_available"]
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
        # Older clients only submit ai_model. Don't silently keep additional recipients.
        if changes.get("ai_fusion_models") is not None:
            settings["ai_fusion_models"] = _fusion_models(settings, changes["ai_fusion_models"])
        elif "ai_model" in changes or settings["ai_provider"] == "direct":
            settings["ai_fusion_models"] = []
        path = get_settings_path()
        temporary = path.with_suffix(".tmp")
        temporary.write_text(json.dumps(settings, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(temporary, path)
        return public_settings(get_raw_settings())
