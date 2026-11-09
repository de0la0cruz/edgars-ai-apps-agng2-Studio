"""Closed typed H2 proxy. It has no shell, network, or generic file entrypoint."""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from datetime import datetime
from types import MappingProxyType
from typing import Callable, Mapping, Optional

from .contracts import MembraneHold
from .h2_contracts import MembraneToolCall, MembraneToolResult
from .resource_admission import ResourceAdmissionGate


ToolHandler = Callable[[MembraneToolCall], Mapping[str, object]]


@dataclass(frozen=True)
class ToolSpec:
    name: str
    phase: Optional[str]
    requires_engine: bool
    requires_backend: bool


class MembraneToolProxy:
    """Dispatch only named adapters after point-of-use resource admission."""

    def __init__(
        self,
        specs: Mapping[str, ToolSpec],
        handlers: Mapping[str, ToolHandler],
        admission_gate: ResourceAdmissionGate,
    ) -> None:
        self._specs = MappingProxyType(dict(specs))
        self._handlers = MappingProxyType(dict(handlers))
        self._admission_gate = admission_gate
        for name, spec in self._specs.items():
            if name != spec.name:
                raise ValueError("tool spec key and name differ")
        if any(name not in self._specs for name in self._handlers):
            raise ValueError("handler exists outside the configured closed surface")

    def dispatch(self, call: MembraneToolCall, *, now: datetime) -> MembraneToolResult:
        spec = self._specs.get(call.tool)
        if spec is None:
            return self._hold(call, "BACKEND_UNBOUND", "tool is not configured in this H2 surface")
        handler = self._handlers.get(call.tool)
        if handler is None:
            return self._hold(call, "BACKEND_UNBOUND", "tool backend is not bound")

        admission = None
        if spec.phase is not None:
            try:
                admission = self._admission_gate.require_current(
                    call.resource_admission_sha256, expected_phase=spec.phase, now=now
                )
            except MembraneHold as hold:
                return self._hold(call, hold.terminal, str(hold))
            if spec.requires_engine and not admission.engine_digest:
                return self._hold(call, "BACKEND_UNBOUND", "engine digest is unbound")
            if spec.requires_backend and not admission.backend_digest:
                return self._hold(call, "BACKEND_UNBOUND", "backend digest is unbound")
            if not admission.telemetry_digest:
                return self._hold(call, "RESOURCE_HOLD", "telemetry digest is unbound")

        try:
            payload = handler(call)
        except MembraneHold as hold:
            return self._hold(call, hold.terminal, str(hold))
        if not isinstance(payload, Mapping):
            raise TypeError("tool handler must return a mapping")
        encoded = json.dumps(dict(payload), sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
        return MembraneToolResult(
            terminal="EXACT_RESULT",
            request_sha256=call.request_sha256,
            tool=call.tool,
            payload=payload,
            output_sha256=hashlib.sha256(encoded).hexdigest(),
            resource_admission_sha256=admission.receipt_sha256 if admission is not None else None,
        )

    @staticmethod
    def _hold(call: MembraneToolCall, terminal: str, message: str) -> MembraneToolResult:
        return MembraneToolResult(
            terminal=terminal,
            request_sha256=call.request_sha256,
            tool=call.tool,
            error=message,
            resource_admission_sha256=call.resource_admission_sha256,
        )
