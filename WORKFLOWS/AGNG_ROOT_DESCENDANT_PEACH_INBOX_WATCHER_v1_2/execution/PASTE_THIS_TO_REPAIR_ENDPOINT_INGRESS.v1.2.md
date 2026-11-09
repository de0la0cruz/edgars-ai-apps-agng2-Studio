# Bounded endpoint ingress repair order

Direct Owner order: for the concrete endpoint you represent, preserve all existing flat-inbox files, seal a content/mtime baseline, and enable new-only referential bridging from that endpoint’s flat inbox into its own `incoming/` using exact sidecar verification and ready-last publication.

Do not replay the baseline. Do not move or delete source files. Do not bridge material addressed to a different endpoint/epoch/accountable root. Do not treat a root-addressed message as child-addressed or vice versa. Quarantine new nonreferential or malformed material with zero semantic effects.

After the bridge is green, verify that every sender route for this endpoint publishes directly to this endpoint’s `incoming/`. Child routes must bind a current delegation receipt. Restart the endpoint-local watcher, run a fresh post-baseline canary, and seal the repair evidence.
