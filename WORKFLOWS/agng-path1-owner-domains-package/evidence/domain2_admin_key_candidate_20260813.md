# Domain 2 administrator-key candidate — 2026-08-13

Status: `LOCAL_KEY_PRESENT_REMOTE_AUTHENTICATION_UNVERIFIED`

The Owner created a dedicated Vultr-only SSH keypair at the local names `agng_vultr` and `agng_vultr.pub`.

- Public-key fingerprint: `SHA256:VL7VVNn+SnXuR82KBieDxjQnoMICao4onvDDVvKS8+I`
- Public-key comment: `agng-vultr-only`
- Local private-file mode: `0600`
- Local public-file mode: `0644`
- Generic bootstrap public-key fingerprint: `SHA256:STvRtrA9and7U2ttPdIsGf1LPqM8l/yZUSJyY0hUDig`

C0 attempted an independent batch-mode connection to `agng@66.42.90.166` using only the dedicated key and the pinned known-hosts file. The execution environment denied the TCP connection before any SSH authentication took place. Therefore C0 did not learn remote authorized-key contents, did not establish the new-key test predicate, and did not remove or alter the generic bootstrap key.

Required successor action: run a key-only, identity-only test from an admitted network path. Only after it proves `agng` login can the generic bootstrap key be removed from that host's `authorized_keys`, followed by a second independent dedicated-key test.

No private key bytes, passphrase, remote credentials, or chain material are contained in this record.
