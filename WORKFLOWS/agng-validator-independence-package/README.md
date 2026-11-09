# AGNG Validator Independence Roster Package v1
**Research-backed · Fail-closed · Owner-confirmation only**

This package addresses the missing predicate that is currently holding chain start, provider/Supabase/Netlify work, signing, broadcast, deployment, and canary:

> Owner-confirmed roster of three additional independent validator domains — four total — each with:
> - accountable operator or host organization  
> - independent admin/failure domain  
> - unique consensus sign-state writer  
> - public confirmation contact  

**Critical rule (from the agents themselves and from research):**  
No party may invent domains. Until the Owner supplies and binds a real roster that satisfies the four fields for each of the three additional domains, the production gates remain closed.

## Purpose of this package
1. Restate the exact fail-closed predicate.
2. Provide research-backed criteria for true independence (BFT literature, institutional validator practice, DVT, failure-domain separation).
3. Give the Owner a clear confirmation template.
4. Give the C0 / G0 / A0 agents a process they can execute under Owner authorization (computer-use + domain access) to *discover and present candidates*, never to self-confirm or invent.
5. Integrate cleanly with the prior critical-map package (W8 remains blocked until this roster exists and is Owner-bound).

## Activation
Any agent pastes or loads `prompts/EXECUTIVE_PROMPT.md`.  
The package keeps the gate closed by construction until an Owner-confirmed roster file appears with the required fields populated by real evidence.

## Package contents
```
agng-validator-independence-package/
├── README.md
├── prompts/
│   └── EXECUTIVE_PROMPT.md
├── criteria/
│   └── INDEPENDENCE_CRITERIA.md
├── templates/
│   ├── OWNER_CONFIRMATION_TEMPLATE.md
│   └── ROSTER_v1.json.template
├── process/
│   └── DISCOVERY_AND_CONFIRMATION_PROCESS.md
└── research/
    └── RESEARCH_SUMMARY.md
```

## Current status (authoritative)
- W8 validator independence is **blocked**.
- Chain start, signing, broadcast, provider mutations, Netlify, canary remain **held**.
- Software-only custody does **not** waive the independent-validator requirement.
- This package does not open any production path; it only supplies the disciplined way for the Owner to close the gate with real domains.

Activate the executive prompt. Do not invent. Wait for Owner confirmation of real domains.
