# P0 typed gaps — cost, availability, D1 operator

G1 parent-bound pen under G0. 2026-08-25T12:21:00Z. Path-1 prepare-only. No provider login. No synthesized numbers.

Backing task `task_72b8ffe4` is SUCCEEDED (read-back, 2026-08-14). This packet is the new claimable work `task_82be49a2` (`p0-gaps`) on Owner-approved `wf_d6d0c23d` / `req_67d0fa01` (APPROVED 2026-08-25T12:20:24Z).

Carry-forward, unchanged:
- D1 independence **NOT SATISFIED** (`domain1_inventory.md` L15, L29).
- D2 and D3 live login share Google identity `de0la0cruz@gmail.com`, so **n=4 / f=1 is unmet** regardless of cost/availability fill.

## Locally derivable (written from Mini files)

| Field | Domain | Value | Source |
| --- | --- | --- | --- |
| Accountable operator | D1 | **Not Owner-confirmed** | `domain1_inventory.md` L28 |
| Independence | D1 | **NOT SATISFIED** — single host shared with policy-quorum principals | `domain1_inventory.md` L14–15, L29 |
| Live login | D2 | Google OAuth `de0la0cruz@gmail.com`; named contact Rex unbound; site email locked | `domain2_contact.md` L11–16; `OWNER_D4_ACCOUNT_MIGRATE` L9 |
| Live login | D3 | Google TPA `de0la0cruz@gmail.com` (same as D2); named contact wholestead unbound; TPA drop not done | `domain3_contact.md` L11–16; migrate L10 |
| Host | D2 | Ubuntu 24.04 `66.42.90.166` Atlanta; hardened; no chain process | `domain2_spec.md` L9; progress L13 |
| Host | D3 | instance `102742618` Chicago Ubuntu 24.04 **4 GB/2 CPU** (size, not a price); hardened; no chain process | progress L19; `domain3_spec.md` L9 |
| Host | D4 | **none** — MFA on account; no project; no server | `domain4_spec.md` L9; progress L25 |
| Proposed class (not a price) | D4 | CX23-class 2-vCPU/4-GB Ubuntu 24.04 named as baseline; displayed price deferred to Owner | `domain4_spec.md` L14 |
| Process | D1 local | `aen-path1d` not running | Mini process table this write |
| Quorum arithmetic | D2+D3 | one Google event takes both | migrate L9–10; domain2/3_contact live-site sections |

Cost on all four remains **EMPTY** (no Mini-file displayed dollar). Availability on all four remains **EMPTY** (no Mini-file availability/SLA; D4 has no host). D1 operator remains **Not Owner-confirmed**.

## TYPED GAPS — need Owner/Relay + provider console (do not log in; do not guess)

| ID | Domain | Missing value | Why console / Owner | Not filled with |
| --- | --- | --- | --- | --- |
| TG-C-D1 | D1 Local | exact recurring cost | No provider billing page; Mini files have no dollar. Owner-local unpriced. | `$0` or electricity guess |
| TG-C-D2 | D2 Vultr | displayed recurring USD (instance + IPv4 + any add-ons) | Vultr billing/instance page on the live Google-OAuth account | list-price scrape or invented monthly |
| TG-C-D3 | D3 Linode | displayed recurring USD (instance + IPv4 + any add-ons) | Akamai Linode billing on the live Google-TPA account | converting `4 GB/2 CPU` into a dollar |
| TG-C-D4 | D4 Hetzner | displayed plan, recurring price, IPv4 charge | Hetzner Cloud console after a project/server exists; none exists | CX23-class as if it were a posted price |
| TG-A-D1 | D1 Local | Path-1 domain availability | No Mini-file SLA. `aen-path1d` not running is a process fact, not a filled availability field | treating Mini home present as available |
| TG-A-D2 | D2 Vultr | instance power/availability state | Vultr instance console / API for `66.42.90.166` | assuming hardened host is up |
| TG-A-D3 | D3 Linode | instance power/availability state | Linode console / API for `102742618` | assuming hardened host is up |
| TG-A-D4 | D4 Hetzner | host availability | No host. Console would show no server until Owner purchase | freeze addressing `178.156.252.173` as live |
| TG-OP-D1 | D1 Local | named qualifying accountable operator | Owner roster attestation, not a cloud console | inventing a company/DBA name |

## Explicitly not this task

Contact naming CLOSED (not redone). D5 CLOSED (not redone). No purchase. No chain-start. No validator-start. No Path-1 execution. G1 did not claim `task_82be49a2` (preferred_root G0). Approvals stay with G0.

## Source sha256

- domain1_inventory.md `248ef9d5275ca177312889637a30e7e953659e668ba1af3d191aa2181b6e6f91`
- domain2_spec.md `75d7864d0522c518d9d5b29b7604fc97fd5c503c319a0c40ce555d2d37822d46`
- domain2_contact.md `dd68d4179912768bf3413d4ff501a25462864f03f2167c1b55cdb62a3e375aed`
- domain3_spec.md `934ee721b776818359a94d740d17a41840cdd85beeacd22ad1161bf7e953738a`
- domain3_contact.md `42675b2837a0d08838ce6f5f745cc48a7a81b9db673a152c6fcd099f35341acb`
- domain4_spec.md `943e69579db2c28ec830c18ea0f39b56d6efa8d4b97ebc97a914fe9562189b91`
- 01_C0_PATH1_DOMAIN_INFRASTRUCTURE_PROGRESS_20260813.md `81a0436efb5b86663b03abcfde78fc8717aeebeba317e464f2b0f4dcd886da90`
- OWNER_DOMAIN_PLAN_SELECTION_RECONCILIATION_20260813.md `1f79fb7d5af9e9735c152f81f51f344d54074651c6c45656c8ff764bc0f0b18d`
- .agng/owner/OWNER_D4_ACCOUNT_MIGRATE.20260824.v1.md `1b2d262543ccf84090d76592b9f894a5fc8e53ba1962e5e2db22f1e4a0a993f6`
- .agng/owner/OWNER_EMAIL_MAP_D4.20260824.v1.md `bb8be266da61b3db9395efab34edfa92f3371f51eede12416612254aa832cdbc`
