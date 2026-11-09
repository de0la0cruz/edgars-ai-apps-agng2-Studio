# Playable B2 source-backed projection

This write-forward successor replaces the positional `project_wave(request)`
handoff with one strict request artifact and a source-measured projection.

The seated predecessor export used fields named `start_byte` and `end_byte`,
but its 23 source ranges are Unicode code-point offsets. B2 accepts those bytes
only when the request declares `UNICODE_CODE_POINT`, every range reproduces its
recorded line interval against the selected revision, and the revision digest
and byte length match. Output locators use `UTF8_BYTE`, retain the legacy values
as provenance, and bind the SHA-256 of the exact decoded byte span.

An `EXPLICIT_RELATION` is admitted only when the request names two distinct
existing source-positioned records and one independently verified support span
inside each endpoint. Missing RASe classes, revision drift, line drift, span
digest drift, an inferred relation, or a repeated output path fail before any
output is created.

This slice writes a create-once generated projection only. It does not write a
durable graph store, invoke a model, mutate source/registry/canon, activate the
package, consume custody, or claim GREEN/LIVE.
