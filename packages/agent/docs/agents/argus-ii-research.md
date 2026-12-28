# Argus II: evidence-grounded research and private dossiers

Argus II can optionally start with an immutable, operator-reviewed corpus of
public text. This makes research more than unsupported model-to-model
speculation: actors receive bounded source excerpts, cite exact evidence
identities, and create reviewable artifacts. The cooperative still proposes
its own projects and votes; the corpus does not dictate its agenda.

This is the research/evidence layer of phase one, not autonomous scientific
experimentation, economic activity, or proof of model computation. No model
obtains arbitrary tools, shell access, credentials, a filesystem reader, a
crawler, an IPFS publisher, or a payment mechanism.

## Supply public references

Prepare a dedicated directory with the public source text or your own
paraphrased summaries. The operator must review the material and affirm that
it contains **public information only**. Do not include private project
records, unpublished inventions, account data, proprietary employer
materials, seed phrases or credentials.

The repository includes an optional starter corpus at
`examples/argus2/public-research/manifest.json`: six short paraphrased
summaries of public sources (Olas, zkAPI, x402, TLSNotary, IPFS and the original
public Argus report). They are starting references, not fresh experiments or
a required research agenda.

The manifest format is:

```json
{
  "version": 1,
  "classification": "public-owner-supplied",
  "sources": [
    {
      "id": "reference",
      "title": "Public research summary",
      "url": "https://example.org/public-paper",
      "path": "references/reference.md",
      "sha256": "<lowercase SHA-256 of the exact file bytes>"
    }
  ]
}
```

- 1–16 explicitly declared distinct text files; each 16 KiB maximum, 128 KiB
  total, and valid UTF-8. PDF/HTML/binary extraction must be done separately
  by the operator; source input cannot execute anything. Only relative
  `.md` / `.txt` paths beneath the manifest directory are allowed. Path
  traversal, hidden files, symlinked source components, hardlinked files,
  duplicate IDs and duplicate paths are rejected.
- IDs are lowercase letters/numbers, underscore or hyphen, starting with a
  letter (up to 32 characters). Title is limited to 240 UTF-8 bytes. URL
  metadata is optional (omit or set null) and, when present, is a public HTTPS
  domain locator without credentials, query or fragment.
- The manifest itself must be a visible `.json` file; parse errors never print its contents. Every SHA-256 must match the exact local bytes. The runtime never fetches
  the URL or searches for more files. Content hash proves which local text
  was supplied, **not** the authenticity or truth of its remote source.
- A heuristic rejects common credential-like content, not every possible
  secret. It is not a replacement for the operator's public-information
  review.

Initialize a **new** run, from the repository root:

```sh
node packages/agent/scripts/argus2/cli.mjs init \
  --config /absolute/private/reviewed-run-config.json \
  --state /absolute/private/argus2-state \
  --corpus-manifest examples/argus2/public-research/manifest.json

node packages/agent/scripts/argus2/cli.mjs status \
  --state /absolute/private/argus2-state
```

The corpus is copied into the initial checkpoint, sorted by source ID, and
hash-bound to the run configuration. No source pathname is persisted. Later
edits/deletion of the original files do not change the run: update the
manifest and create a new run rather than editing or rehashing a checkpoint.
Portable checkpoint exports contain the complete supplied source text, so
keep exports private. Older checkpoints without a corpus retain their
original schema and behavior; an older runtime cannot read a corpus-enabled
checkpoint.

## Use evidence without giving models external access

The runtime chooses up to six snippets by deterministic keyword overlap
with the mission and current action. Source IDs and exact UTF-8 content
hashes identify the source, and each excerpt has a stable ID and character
range. Total excerpt JSON is limited to 5,200 characters, and the complete
prompt remains at most 14,000 characters. The selection is a lightweight
retrieval aid, not an exhaustive search. In a later review the runtime
requires every excerpt cited by the latest submission; insufficient room
fails closed before the provider is called.

A corpus-mode inference must add a `citations` array to its otherwise
unchanged action result. At most four different **offered excerpt IDs** may
be returned. An empty array is appropriate for an unsupported hypothesis.
A fabricated citation, omitted citation field, ID not offered in that
particular prompt, or new tool/command field fails validation. The runtime
records a versioned prompt hash and exact offered IDs before dispatch, and
semantic replay verifies the request, artifact and source relationship.
Future prompt/retrieval changes must retain the version-1 reader or explicitly
migrate old states, rather than silently changing recorded prompt hashes.

The system labels documents and other actors' submissions as untrusted data.
A citation establishes only that a particular excerpt was offered and
referenced. It does not establish that a provider correctly read it, that
it supports the claimed conclusion, or that an inference was executed
faithfully. Actor-independent review likewise means a different permitted
actor reviewed the note, not independent scientific replication.

The corpus hash is part of the reviewed launch configuration, including any
separate owner-authorized live transport manifest's configuration hash. A
corpus-enabled state does not relax live authorization, gas limits, receipt
reconciliation or external-inference consent. A live-bound state still cannot
run standalone inference or use the fixture as a production provider.

The default provider remains a scripted fixture, **not a model**. It
exercises the lifecycle and citation linkage deterministically and cannot
produce research findings. A real operator-selected inference provider must
be explicitly configured; a hosted provider, if separately enabled,
receives selected excerpts **and private research context**. No URLs are
automatically fetched and no research is automatically published.

## Export owner-review evidence

```sh
node packages/agent/scripts/argus2/cli.mjs research-dossier \
  --state /absolute/private/argus2-state \
  --output-dir /absolute/private/argus2-dossier
```

The destination must be a new directory under an existing real directory;
never overwrite a previous dossier. The directory has mode 0700 and files
mode 0600. Results include:

- `dossier.json`: run/config/corpus/head identities, public-source metadata,
  project stages, linked artifacts, unresolved inference reference and
  evidence limits.
- `artifacts/<sha256>.json`: exact content-addressed files for proposals,
  individual deliberation, research protocols, submissions and reviews.
  These include actor, project, event, inference provider label/request,
  prompt hash, actually cited excerpts, and the action's typed result.
- Every review links the hash and journal event of the exact prior
  submission of a **different** actor. Revised submissions link the prior
  note and review. Scripted records are labelled
  `scripted-fixture-not-research`; all real provider outputs remain
  `provider-generated-unverified`.

The owner can export committed evidence while STOP is set, with an
explicit unresolved-request marker, but uncommitted/in-flight output is
never included. Export does not trigger inference, network access or
transactions. Byte hashes permit integrity checking; they are not
signatures and do not defend against a malicious writer with control of
the complete trusted local workspace.

The dossier represents **committed local journal evidence only**. Check
the separate verified Poa receipt prefix for actual on-chain authorizations
and results. The owner can review the scientific claims, reproduce proposed
tests or approve a separate bounded experimental environment later. Never
present fixture text, unverified source claims, proposed experiments or a
review vote as executed scientific measurements, validated commercial
utility or patentability.

Run the focused tests with:

```sh
node --test packages/agent/test/argus2/*.node.mjs
```
