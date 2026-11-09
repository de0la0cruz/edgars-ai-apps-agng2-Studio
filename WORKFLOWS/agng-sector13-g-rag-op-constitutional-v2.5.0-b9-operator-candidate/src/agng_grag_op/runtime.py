"""Single maintained B4 assembly; no generated shadow overlay.

The B4 compute slice is selectable independently. Full orchestration remains
fail-closed until remaining B5-B10 contracts and externally owned services join.
"""
from dataclasses import dataclass
from .b4 import B4Runtime
from .gateway import ConstitutionalGateway, REQUIRED_COMPONENTS


class OutsideB4:
    def __init__(self, component):
        self.component = component

    def canary_receipt(self):
        return {"status": "NOT_RUN", "component": self.component, "scope": "OUTSIDE_B4_COMPUTE"}

    def __getattr__(self, name):
        raise RuntimeError(f"OUTSIDE_ADMITTED_B4_COMPUTE_SLICE:{self.component}:{name}")


@dataclass
class BoundRuntime:
    settings: dict
    gateway: ConstitutionalGateway
    orchestration_graph: object = None


def assemble_b4(records, binding, *, run_id, snapshot_sha256, before_call):
    service = B4Runtime(records, binding, run_id=run_id,
                        snapshot_sha256=snapshot_sha256, before_call=before_call)
    services = {name: OutsideB4(name) for name in REQUIRED_COMPONENTS}
    services.update({"LLAMAINDEX": service, "OLLAMA_MLX": service})
    gateway = ConstitutionalGateway(services)
    return BoundRuntime({"scope": "B4_READ_COMPUTE_ONLY", "durableStoreWrite": False}, gateway)


def build_runtime(config_path, request_path):
    raise RuntimeError("FULL_B5_B10_ORCHESTRATION_NOT_ADMITTED: use gragctl b4-proof with exact selection and M06")
