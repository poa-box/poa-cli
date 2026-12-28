// An explicitly operator-run stdin/stdout research tool, not an agent tool
// dispatcher. No paths, subprocesses, environment values or network access.
import { runResearchExperiment, formatResearchReport, MAX_INPUT_BYTES } from './research-tools.mjs';

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--help') {
    process.stdout.write('Usage: node research-tools-cli.mjs [--json | --markdown] < explicit-research-input.json\n');
    return;
  }
  if (args.length > 1 || (args.length === 1 && !['--json', '--markdown'].includes(args[0])))
    throw new Error('Unsupported argument. Supply one bounded JSON document on stdin.');
  if (process.stdin.isTTY) throw new Error('Provide an explicitly reviewed JSON input on stdin.');
  let length = 0;
  const chunks = [];
  for await (const chunk of process.stdin) {
    length += chunk.length;
    if (length > MAX_INPUT_BYTES) throw new Error('Research input exceeds bounded size.');
    chunks.push(chunk);
  }
  let raw;
  try {
    const input = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
    raw = JSON.parse(input);
  } catch { throw new Error('Research input must be valid UTF-8 JSON. Input contents omitted.'); }
  const report = runResearchExperiment(raw);
  process.stdout.write(formatResearchReport(report, args[0] === '--markdown' ? 'markdown' : 'json'));
}

try { await main(); }
catch (error) {
  // JSON parsing errors above are always sanitized. Validation messages use
  // only fixed labels, never arbitrary input fields or values.
  process.stderr.write('Research experiment refused: ' +
    (error instanceof Error ? error.message : 'Invalid input') + '\n');
  process.exitCode = 1;
}
