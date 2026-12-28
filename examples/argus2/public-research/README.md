# Optional starting research corpus

These six short, paraphrased summaries are an optional starting set of **public**
sources for an Argus II research session. They are not experimental findings,
verified performance claims, exhaustive surveys, or a mandated research agenda.
Each summary identifies its public source and records questions that should be
investigated. The cooperative may reject any hypothesis or choose another direction.

The SHA-256 manifest identifies the exact local summary bytes, not authenticity
or correctness of the source website. The runtime never fetches those URLs.
The operator should review or replace this corpus before using it. Do not add
unpublished project data, credentials, account-specific material, or proprietary
employer information.

To use it, from the repository root:

```sh
node packages/agent/scripts/argus2/cli.mjs init \
  --state /absolute/private/argus2-state \
  --corpus-manifest examples/argus2/public-research/manifest.json
```

The default subsequent `run` uses scripted fixture decisions, not an LLM. A real
inference provider must be explicitly selected and independently tested.
