"""Exact operator-pinned G0 admission -> decoded run -> real local backend.

The local effective uid and the operator-supplied admission SHA are the trust
boundary. A digest checks identity, not authorship: G0/Owner approval of that pin
must be established outside this process. No label in corpus/model data admits it.
"""
from __future__ import annotations

import hashlib
import json
import os
import platform
import re
import shutil
import stat
import subprocess
from dataclasses import asdict
from datetime import datetime, timezone
from pathlib import Path

from agng_grag_op import product
from .evidence import RunStore, canonical, digest, physical, read_bytes, ref, verify_ref, strict_json
from .membrane.bounded_generation import GenerationProfile, GenerationRequest
from .membrane.contracts import CatalogEntry, FrozenCatalog, MembraneHold, require_hex64
from .membrane.philosophical_records import CitationLocator, ContextPlan, CorpusWitness, PassageSpan
from .membrane.resource_admission import ResourceAdmissionEnvelope, ResourceAdmissionGate, ResourceMeasurements, ResidentProcess, _utc
from .membrane.spark_lifecycle import HeavyPhaseCoordinator
from .process_backend import ProcessBackend


def exact_object(raw, fields):
    value = strict_json(raw)
    if not isinstance(value, dict) or set(value) != set(fields.split()):
        raise MembraneHold("BINDING_MISMATCH", "closed object fields mismatch")
    return value


def verify_inventory(reference):
    """Stream large local model/dependency files; require exact file membership."""
    body = exact_object(verify_ref(reference), "root files")
    root = physical(Path(body["root"]))
    expected = set()
    for item in body["files"]:
        if set(item) != {"path", "sha256", "bytes"}:
            raise ValueError("inventory fields")
        relative = Path(item["path"])
        if relative.is_absolute() or ".." in relative.parts or str(relative) in expected:
            raise ValueError("inventory path")
        expected.add(str(relative))
        target = physical(root / relative)
        if root not in target.parents:
            raise ValueError("inventory escape")
        require_hex64(item["sha256"], "inventory digest")
        fd = os.open(target, os.O_RDONLY | os.O_NOFOLLOW)
        try:
            before = os.fstat(fd)
            if not stat.S_ISREG(before.st_mode) or before.st_size != item["bytes"]:
                raise MembraneHold("BINDING_MISMATCH", "inventory size/type drift")
            hashed = hashlib.sha256()
            while chunk := os.read(fd, 1024 * 1024):
                hashed.update(chunk)
            after = os.fstat(fd)
            identity = lambda st: (st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns, st.st_ctime_ns)
            if identity(before) != identity(after) or identity(after) != identity(target.stat()) or hashed.hexdigest() != item["sha256"]:
                raise MembraneHold("BINDING_MISMATCH", "inventory content drift")
        finally:
            os.close(fd)
    actual = set()
    for base, dirs, names in os.walk(root, followlinks=False):
        for name in dirs + names:
            if (Path(base) / name).is_symlink():
                raise MembraneHold("BOUNDARY_RISK", "inventory symlink")
        for name in names:
            actual.add(str((Path(base) / name).relative_to(root)))
    if actual != expected or not expected:
        raise MembraneHold("BINDING_MISMATCH", "inventory membership drift")
    return root


class DarwinProbe:
    """Conservative host observer, not a claim to detect arbitrary hidden engines.

Unknown Python/Java/engine processes outside our ancestry fail closed. The
same-uid operator must not disguise processes or modify admitted dependencies.
"""
    def __init__(self, disk_root):
        self.disk_root = disk_root

    @staticmethod
    def command(argv):
        answer = subprocess.run(argv, capture_output=True, timeout=5, check=True,
                                env={"PATH": "/usr/bin:/bin", "LANG": "C"})
        if len(answer.stdout) > 2 * 1024 * 1024:
            raise MembraneHold("RESOURCE_HOLD", "telemetry output unbounded")
        return answer.stdout.decode().strip()

    def snapshot(self):
        if platform.system() != "Darwin" or platform.machine() != "arm64":
            raise MembraneHold("RESOURCE_HOLD", "MLX requires the admitted Apple silicon host")
        boot = self.command(["/usr/sbin/sysctl", "-n", "kern.bootsessionuuid"])
        chip = self.command(["/usr/sbin/sysctl", "-n", "machdep.cpu.brand_string"])
        pressure = int(self.command(["/usr/sbin/sysctl", "-n", "kern.memorystatus_vm_pressure_level"]))
        vm = self.command(["/usr/bin/vm_stat"])
        page = int(re.search(r"page size of (\d+) bytes", vm).group(1))
        free = sum(int(re.search(r"^" + label + r":\s+(\d+)", vm, re.M).group(1))
                   for label in ("Pages free", "Pages inactive", "Pages speculative")) * page
        swap = self.command(["/usr/sbin/sysctl", "-n", "vm.swapusage"])
        used = int(float(re.search(r"used = ([\d.]+)M", swap).group(1)) * 1024 * 1024)
        rows = []
        for line in self.command(["/bin/ps", "-axo", "pid=,ppid=,comm="]).splitlines():
            pid, parent, comm = line.strip().split(None, 2)
            rows.append((int(pid), int(parent), comm))
        parents = {pid: parent for pid, parent, _ in rows}
        ancestors, pid = set(), os.getpid()
        while pid and pid not in ancestors:
            ancestors.add(pid)
            pid = parents.get(pid, 0)
        engines = [pid for pid, _, comm in rows if pid not in ancestors and
                   any(x in Path(comm).name.lower() for x in ("python", "java", "ollama", "mlx", "llama", "spark"))]
        return {"boot_uuid": boot, "chip": chip, "pressure": pressure,
                "reserve_bytes": free, "swap_used_bytes": used,
                "free_disk_bytes": shutil.disk_usage(self.disk_root).free,
                "engine_pids": engines, "pids": [row[0] for row in rows]}


class Execution:
    """Constructed only after decoding a pinned, closed admission and run bundle."""
    def __init__(self, admission_path, admission_sha256, runtime_manifest_sha256, *, probe=None):
        require_hex64(admission_sha256, "admission pin")
        raw = read_bytes(Path(admission_path))
        if digest(raw) != admission_sha256:
            raise MembraneHold("CUSTODY_HOLD", "admission pin mismatch")
        self.admission = exact_object(raw, "schema issued_by decision scope run_id wave_set_id issued_at expires_at last_start_at runtime_manifest_sha256 bundle selection provider resource host_profile_sha256 boot_uuid chip phase_lock_root min_reserve_bytes max_swap_delta_bytes")
        a = self.admission
        if (a["schema"], a["issued_by"], a["decision"], a["scope"]) != (
                "agng.s26.g0-execution-admission.v1", "G0", "ADMIT", "BOUNDED_LOCAL_GENERATION"):
            raise MembraneHold("CUSTODY_HOLD", "not an exact G0 local generation admission")
        if a["runtime_manifest_sha256"] != runtime_manifest_sha256 or runtime_manifest_sha256 is None:
            raise MembraneHold("CUSTODY_HOLD", "unselected executable closure")
        self.admission_ref = ref(Path(admission_path))
        self.bundle = exact_object(verify_ref(a["bundle"]), "schema state_root generation_root source_root catalog witness request profile spans quotes descriptors backend")
        b = self.bundle
        if b["schema"] != "agng.s26.run-input.v1":
            raise ValueError("bundle schema")
        for field in ("state_root", "generation_root", "source_root"):
            physical(Path(b[field]))
        source = physical(Path(b["source_root"]))
        for target in (physical(Path(a["phase_lock_root"])), physical(Path(b["generation_root"]))):
            if source == target or source in target.parents or target in source.parents:
                raise MembraneHold("BOUNDARY_RISK", "source and every writable root must be disjoint")
        self.spec = exact_object(verify_ref(b["backend"]), "schema executable worker dependencies model_inventory startup_and_generation_timeout_seconds max_output_bytes")
        if self.spec["schema"] != "agng.s26.mlx-process.v1":
            raise MembraneHold("BACKEND_UNBOUND", "unknown real adapter")
        timeout = self.spec["startup_and_generation_timeout_seconds"]
        if type(timeout) is not int or not 1 <= timeout <= 600:
            raise ValueError("bounded execution timeout")
        selection = exact_object(verify_ref(a["selection"]), "terminal issued_by runtime_manifest_sha256 backend_sha256 audit")
        if (selection["terminal"], selection["issued_by"], selection["runtime_manifest_sha256"], selection["backend_sha256"]) != (
                "G0_S26_CANARY_RUNTIME_BOUND", "G0", runtime_manifest_sha256, b["backend"]["sha256"]):
            raise MembraneHold("CUSTODY_HOLD", "selection mismatch")
        audit = strict_json(verify_ref(selection["audit"]))
        if audit.get("issued_by") != "A0" or audit.get("decision") != "PASS" or audit.get("runtime_manifest_sha256") != runtime_manifest_sha256:
            raise MembraneHold("CUSTODY_HOLD", "exact independent implementation audit required")
        provider = exact_object(verify_ref(a["provider"]), "decision issued_by run_id backend_sha256 model_sha256 calls_authorized spend_usd derivation_policy")
        if type(provider["calls_authorized"]) is not int or type(provider["spend_usd"]) not in (int, float):
            raise ValueError("provider counters must be numbers, not booleans")
        if (provider["decision"], provider["issued_by"], provider["run_id"], provider["backend_sha256"],
            provider["calls_authorized"], provider["spend_usd"]) != ("ADMIT", "G0", a["run_id"], b["backend"]["sha256"], 1, 0):
            raise MembraneHold("CUSTODY_HOLD", "exact one-call zero-spend provider admission required")
        # G0 must resolve local-runtime/EDC compatibility; never silently exempt it.
        policy = strict_json(verify_ref(provider["derivation_policy"]))
        if policy.get("decision") != "ADMIT_EXACT_RUNTIME_POLICY" or policy.get("run_id") != a["run_id"] or policy.get("backend_sha256") != b["backend"]["sha256"]:
            raise MembraneHold("CUSTODY_HOLD", "derivation policy unresolved")
        profile = strict_json(verify_ref(b["profile"]))
        self.profile = GenerationProfile(**profile, profile_sha256=b["profile"]["sha256"])
        if (self.profile.phase, self.profile.backend_kind, self.profile.model_sha256) != (
                "MLX_DENSE", "LOCAL_ADMITTED", self.spec["model_inventory"]["sha256"]) or provider["model_sha256"] != self.profile.model_sha256:
            raise MembraneHold("BACKEND_UNBOUND", "MLX profile/model selection mismatch")
        request = dict(b["request"])
        request["context_plan"] = ContextPlan(**request["context_plan"])
        self.request = GenerationRequest(**request)
        if (self.request.run_id, self.request.wave_set_id, self.request.profile_sha256, self.request.resource_admission_sha256) != (
                a["run_id"], a["wave_set_id"], b["profile"]["sha256"], a["resource"]["sha256"]):
            raise MembraneHold("BINDING_MISMATCH", "request admission mismatch")
        self.witness = CorpusWitness(**{**b["witness"], "locators": tuple(CitationLocator(**x) for x in b["witness"]["locators"])})
        self.catalog = FrozenCatalog(**{**b["catalog"], "entries": tuple(CatalogEntry(**x) for x in b["catalog"]["entries"])})
        self.spans = {k: PassageSpan(**v) for k, v in b["spans"].items()}
        resource = strict_json(verify_ref(a["resource"]))
        measured = dict(resource["measurements"])
        measured["resident_processes"] = tuple(ResidentProcess(**x) for x in measured["resident_processes"])
        self.envelope = ResourceAdmissionEnvelope(**{**resource, "measurements": ResourceMeasurements(**measured), "receipt_sha256": a["resource"]["sha256"]})
        if (self.envelope.backend_digest, self.envelope.workload_profile_digest,
                self.envelope.host_profile_digest, self.envelope.model_profile_digest, self.envelope.engine_digest) != (
                b["backend"]["sha256"], self.request.input_sha256, a["host_profile_sha256"],
                self.profile.profile_sha256, self.profile.model_sha256):
            raise MembraneHold("RESOURCE_HOLD", "M06 backend/workload mismatch")
        self.gate = ResourceAdmissionGate({a["resource"]["sha256"]: self.envelope})
        self.probe = probe or DarwinProbe(Path(b["state_root"]))
        self.backend = None
        self.binding_sha256 = admission_sha256

    def check(self, *, starting=False):
        a = self.admission
        now = datetime.now(timezone.utc)
        if not _utc(a["issued_at"], "issued") <= now < _utc(a["expires_at"], "expires"):
            raise MembraneHold("RESOURCE_HOLD", "execution window expired")
        if starting and (now >= _utc(a["last_start_at"], "last_start") or
                (min(_utc(a["expires_at"], "expires"), _utc(self.envelope.expires_at, "M06 expires"))-now).total_seconds() < self.spec["startup_and_generation_timeout_seconds"]):
            raise MembraneHold("RESOURCE_HOLD", "full execution window unavailable")
        self.gate.require_current(self.request.resource_admission_sha256, expected_phase=self.profile.phase, now=now)
        host = self.probe.snapshot()
        if host["boot_uuid"] != a["boot_uuid"] or host["chip"] != a["chip"] or host["pressure"] != 1:
            raise MembraneHold("RESOURCE_HOLD", "host/boot/pressure mismatch")
        if type(a["min_reserve_bytes"]) is not int or a["min_reserve_bytes"] < 6 * 1024**3 or type(a["max_swap_delta_bytes"]) is not int or not 0 <= a["max_swap_delta_bytes"] <= 512 * 1024**2:
            raise MembraneHold("RESOURCE_HOLD", "resource thresholds cannot weaken minimum")
        if host["reserve_bytes"] < a["min_reserve_bytes"] or host["free_disk_bytes"] < self.envelope.measurements.disk_reserve_bytes or host["swap_used_bytes"] - self.envelope.measurements.swap_used_bytes > a["max_swap_delta_bytes"]:
            raise MembraneHold("RESOURCE_HOLD", "current reserve/swap/disk inadmissible")
        own = self.backend.process.pid if self.backend and self.backend.process and self.backend.process.poll() is None else None
        if set(host["engine_pids"]) - ({own} if own else set()):
            raise MembraneHold("RESOURCE_HOLD", "another or unidentified engine is resident")
        return host

    def kwargs(self):
        from .continuation import verify_paths, verify_context
        b, a = self.bundle, self.admission
        _, state = product.verify_state_root(Path(b["state_root"]), Path(b["generation_root"]))
        if (state["run_id"], state["wave_set_id"]) != (a["run_id"], a["wave_set_id"]):
            raise MembraneHold("BINDING_MISMATCH", "state root run mismatch")
        verify_paths(state, self.witness, tuple(b["descriptors"]))
        verify_context(Path(b["source_root"]), self.catalog, self.witness, self.request,
                       self.spans, b["quotes"], max_source_bytes=1024 * 1024)
        stage = Path(b["state_root"]) / "s26-staging"
        # Recovery may read an expired admission but cannot cause a new effect:
        # _continue verifies completed artifacts or returns UNKNOWN_EFFECT. Any
        # new start still rechecks the current window in pre_start and the port.
        recovering = (stage / "generation.started.json").exists()
        host = None if recovering else self.check()
        spark = next(strict_json(verify_ref(x))["descriptor"] for x in b["descriptors"] if strict_json(verify_ref(x))["descriptor"]["lens"] == "RASE_SPARK")
        if not str(spark["process_id"]).isdigit() or (host is not None and int(spark["process_id"]) in host["pids"]):
            raise MembraneHold("RESOURCE_HOLD", "accepted Spark process not observed gone")
        phases = HeavyPhaseCoordinator()
        # Restore historical barrier only after exact accepted descriptor + live absence.
        phases.begin("SPARK_CATALYSIS")
        phases.seal_spark_result()
        phases.complete("SPARK_CATALYSIS", process_observed_gone=True)
        model_root = verify_inventory(self.spec["model_inventory"])
        dependency_root = verify_inventory(self.spec["dependencies"])
        worker = Path(__file__).with_name("mlx_worker.py").resolve()
        if self.spec["worker"] != ref(worker):
            raise MembraneHold("BACKEND_UNBOUND", "worker must be the exact packaged MLX worker")
        RunStore(stage)
        packet = {"request": {"question": self.request.question, "voice": self.request.voice, "scope": self.request.scope},
                  "passages": b["quotes"], "max_output_tokens": self.profile.max_output_tokens,
                  "max_context_tokens": self.request.context_plan.token_limit}
        def residents(pid):
            observed = self.probe.snapshot()
            values = set(observed["engine_pids"])
            if pid is not None and pid in observed["pids"]:
                values.add(pid)
            return tuple(str(x) for x in sorted(values))
        self.backend = ProcessBackend(argv=[self.spec["executable"]["path"], "-I", "-S", "-B", str(worker), str(model_root), str(dependency_root)],
            executable_ref=self.spec["executable"], worker_ref=self.spec["worker"], cwd=stage,
            timeout_seconds=self.spec["startup_and_generation_timeout_seconds"], preflight=self.check,
            residents=residents, packet=packet, output_limit=self.spec["max_output_bytes"])
        return dict(state_root=Path(b["state_root"]), generation_root=Path(b["generation_root"]), source_root=Path(b["source_root"]),
            catalog=self.catalog, witness=self.witness, request=self.request, profile=self.profile,
            spans=self.spans, quotes=b["quotes"], descriptor_refs=tuple(b["descriptors"]), gate=self.gate,
            phases=phases, host_digest=a["host_profile_sha256"], backend=self.backend, now=datetime.now(timezone.utc))
