# TLSNotary: authenticated web data
Public sources checked 2026-12-28: https://tlsnotary.org/about/ and https://tlsnotary.org/docs/faq/

TLSNotary describes authenticated TLS transcript provenance via multi-party computing and selective disclosure. The verifier can check server identity/certificate and disclosed transcript content. Its FAQ notes that on-chain acceptance of a verifier's attestation involves verifier trust, and a separate general-purpose proof system can prove further properties of committed transcript data. Cryptographic authentication of a provider's statement is not a proof of an LLM's internal computation or the quality of an answer.

Research question: can an authorized inference request be bound to its reported response and a delivered encrypted artifact, while preserving request privacy? Identify statement, trust assumptions, nonce/replay protection and exact data binding. Prefer small local proof-of-concept designs and negative tests, not unsupported claims of trustless inference.
