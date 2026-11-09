"""Runtime settings with loopback and absolute-path enforcement."""

from __future__ import annotations

import os
import tomllib
from pathlib import Path
from urllib.parse import urlparse


class SettingsError(RuntimeError):
    pass


def load_settings(path: Path) -> dict:
    with path.open("rb") as handle:
        settings = tomllib.load(handle)
    _validate(settings)
    return settings


def _absolute(value: str, label: str) -> Path:
    path = Path(value)
    if not path.is_absolute():
        raise SettingsError(f"{label} must be an absolute path")
    return path.resolve()


def _loopback(url: str, label: str) -> None:
    parsed = urlparse(url)
    if parsed.hostname not in {"127.0.0.1", "localhost", "::1"}:
        raise SettingsError(f"{label} must be loopback-only")


def _validate(settings: dict) -> None:
    if settings["identity"]["host"] != "MINI":
        raise SettingsError("constitutional stores may run only on MINI")
    for key, value in settings["paths"].items():
        _absolute(value, f"paths.{key}")
    _loopback(settings["neo4j"]["uri"], "neo4j.uri")
    _loopback(settings["ollama"]["base_url"], "ollama.base_url")
    password_env = settings["neo4j"]["password_env"]
    if not os.environ.get(password_env):
        raise SettingsError(f"required secret environment variable is absent: {password_env}")
    if settings["custody"]["writer"] != "MINI/G0":
        raise SettingsError("MINI/G0 is the only durable writer")
    if settings["ollama"]["dimension"] < 1:
        raise SettingsError("the bound embedding dimension must be positive")
