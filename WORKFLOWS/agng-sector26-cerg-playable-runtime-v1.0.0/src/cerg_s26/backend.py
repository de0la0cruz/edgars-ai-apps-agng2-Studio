"""Explicit non-selected generation boundary. No loader or provider client.

A future audited binding must supply both a real generator and independently
measured lifecycle probes. A callback/receipt assertion alone is not that proof.
"""
from typing import Protocol

from .membrane.contracts import MembraneHold


class GenerationPort(Protocol):
    evidence_class: str

    def start(self) -> str: ...
    def resident_llms(self) -> tuple[str, ...]: ...
    def generate_raw(self, request) -> bytes: ...
    def stop(self, process_id: str) -> None: ...
    def observed_gone(self, process_id: str) -> bool: ...


class UnboundBackend:
    evidence_class = "UNBOUND"

    def start(self):
        raise MembraneHold("BACKEND_UNBOUND", "no separately admitted real backend is selected")


def require_offline_port(port: GenerationPort, profile) -> None:
    # There is deliberately no CLI switch that converts local test proof into a
    # production admission. EDC-02 / local model compatibility is still owed.
    if port.evidence_class != "OFFLINE_TEST_DOUBLE" or profile.backend_kind != "DETERMINISTIC_TEST_DOUBLE":
        raise MembraneHold("BACKEND_UNBOUND", "real execution requires a separately audited runtime binding")
