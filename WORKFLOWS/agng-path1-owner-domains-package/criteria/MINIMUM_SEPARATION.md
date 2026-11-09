# Minimum Separation Criteria for Path 1 (Owner-Controlled Domains)

Path 1 allows the Owner to supply the three additional domains.  
The following is the **minimum** that will still be accepted as independent under the research-backed criteria.

## 1. Accountable operator / organization
- Must be a named entity or clearly identified team.
- Acceptable under Path 1: different legal entities owned by the Owner, different DBAs, or strongly separated operational teams with distinct names.
- Not acceptable: “the same company, different name only” with no operational separation.

## 2. Independent admin / failure domain
**Minimum acceptable:**
- Separate cloud accounts / projects / subscriptions **or**
- Separate bare-metal hosts with independent management credentials **or**
- Clearly isolated environments where the agent can demonstrate that credentials from one domain cannot administer another.

**Not acceptable:**
- Same cloud account, different regions only.
- Shared root / owner / billing credentials across domains.
- Shared IAM roles or SSH keys that can reach multiple domains.

The agent must produce proof of isolation (account IDs, credential locations, negative access tests).

## 3. Unique consensus sign-state writer
**Minimum acceptable:**
- Distinct keypairs (or HSM keys) for each domain.
- Private material stored only under that domain’s admin boundary.
- Public identity (pubkey / address / validator ID) recorded and different for each domain.

**Not acceptable:**
- Same key used by multiple domains.
- Private keys copied between domains.

## 4. Confirmation contact
**Minimum acceptable under Path 1:**
- Distinct email addresses or communication channels that the Owner controls and can prove ownership of.
- The contact must be different for each domain.

**Not acceptable:**
- The same email or channel used for all domains.

## Residual risk note
Even with the above separation, Owner-controlled domains still share an ultimate beneficial owner. This is weaker than four completely unrelated professional operators, but it is the strongest separation possible when the Owner must supply the domains themselves. The other agents and the Owner must explicitly accept this residual correlation risk when signing the roster.

If stronger independence is later required, Path 2 (external professional operators) remains available.
