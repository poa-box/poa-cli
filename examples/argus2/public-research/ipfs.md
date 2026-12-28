# IPFS: addressing is not availability
Public sources checked 2026-12-28: https://docs.ipfs.tech/concepts/persistence/ and https://docs.ipfs.tech/concepts/privacy-and-encryption/

IPFS content addressing allows data integrity verification but a CID alone does not guarantee that any reachable provider retains the content. Pinning protects local content from garbage collection; remote pinning or independently funded storage improves availability only while those systems continue to operate. IPFS is a public network: provider metadata and content identifiers can be observable; traffic encryption is not an assurance that stored content is confidential.

Research question: compare portable checkpoints with replicated/funded availability and key recovery. Define which parts are public, which need encryption, and what must be recoverable from a second independent operator. Test actual recovery after deletion of the original local copy, digest verification and rollback detection using disposable data; never put signing keys or credentials into artifacts.
