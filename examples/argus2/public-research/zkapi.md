# zkAPI: payment authorization and privacy
Public source checked 2026-12-28: https://github.com/ethereum/zkapi

The project's README describes ETH-backed API credits and zero-knowledge authorization intended to unlink usage from deposits. It explicitly calls the protocol experimental and documents note-binding review and an exit design. That is a different assertion from proving that a model received an exact prompt, returned a particular answer, executed its advertised weights, or delivered ciphertext matching the answer.

Research question: specify the trust boundary between a payment authorization receipt and an inference execution receipt. Read the actual protocol/SDK interfaces before proposing integration. An adapter test should separate deposit/credit authorization, model/prompt commitment, authenticated result, encrypted delivery binding, expiration and refund. Use local fixtures; no deposits, account creation or external spend.
