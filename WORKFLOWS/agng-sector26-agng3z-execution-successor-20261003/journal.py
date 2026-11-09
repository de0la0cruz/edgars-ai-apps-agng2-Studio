"""Raw-first effect journal, owned process release, crash-safe no replay.

Only the fixed runner calls this. No generic shell/tool exposed to a model.
An intent without a sealed raw response is UNKNOWN_EFFECT forever until a
separately admitted reconciliation; this module has no reset/retry operation.
"""
from cerg_s26.evidence import RunStore, canonical, digest, read_bytes, ref, strict_json
from contract import require

class Journal:
    def __init__(self, root, binding):
        self.store = RunStore(root)
        self.binding = binding

    def bind(self):
        return self.store.write('run-binding.json', canonical(self.binding))

    def effect(self, name, body, invoke, *, postcheck):
        require(name in {'EXCHANGE', 'SSE', 'GENERATION', 'SPARK'}, 'EFFECT_NAME_INVALID')
        s = self.store
        intent = dict(effect=name, request_sha256=digest(body), run_binding_sha256=digest(canonical(self.binding)))
        start, sealed, checked = (name+x for x in ('.intent.json', '.raw.seal.json', '.validated.json'))
        if s.path(start).exists():
            require(read_bytes(s.path(start)) == canonical(intent), 'EFFECT_CONFLICT')
            require(s.path(sealed).exists(), 'UNKNOWN_EFFECT_NO_RETRY')
            seal = strict_json(read_bytes(s.path(sealed)))
            require(seal['intent_sha256'] == digest(canonical(intent)), 'RAW_INTENT_CONFLICT')
            raw = read_bytes(s.path(name+'.raw'))
            require(digest(raw) == seal['raw_sha256'] and len(raw) == seal['bytes'], 'RAW_DRIFT')
        else:
            s.write(start, canonical(intent))
            # Any exception leaves the intent fenced. Partial output is not success.
            raw = invoke(body)
            require(isinstance(raw, bytes), 'RAW_BYTES_REQUIRED')
            s.write(name+'.raw', raw)
            s.write(sealed, canonical(dict(intent_sha256=digest(canonical(intent)), raw_sha256=digest(raw), bytes=len(raw))))
        # Always raw persisted before interpretation. A crash here can revalidate
        # immutable bytes, never invoke again.
        value = postcheck(raw)
        s.write(checked, canonical(value))
        return value
