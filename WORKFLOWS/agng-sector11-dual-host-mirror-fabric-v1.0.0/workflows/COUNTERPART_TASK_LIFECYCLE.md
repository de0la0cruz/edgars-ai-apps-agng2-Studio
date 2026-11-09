# Counterpart task lifecycle

`SELECT → BIND → SIGN → SPOOL → SSH → DURABLE_RECEIPT → WAKE → COMPUTE → RESULT → VERIFY → LOCAL_PEACH → APPLY/PUBLISH → ROOT_APPROVE → SEMANTIC_TERMINAL`

Every arrow has a content digest. Network and wake arrows do not change custody.
Air never crosses the APPLY/PUBLISH boundary. A Mini child crosses PUBLISH only
after the child-publication successor is current. Only a Mini root crosses
APPROVE.
