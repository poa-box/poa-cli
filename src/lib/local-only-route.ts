/** Route the explicit local-only CLI before any dotenv/profile loading or
 * regular CLI graph/provider construction. All unsupported commands fail
 * closed; the agent package owns the single read-only implementation. */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
export function dispatchLocalOnly(argv: string[]): void {
  const requested = argv.some(x => /^--(?:no-)?local(?:-only|Only)(?:=|$)/.test(x))
    || ['1', 'true'].includes(String(process.env.POP_LOCAL_ONLY).toLowerCase())
    || ['rpc', 'argus2'].includes(argv[0]);
  if (!requested) return;
  const fail = (status: string): never => {
    console.log(JSON.stringify({ version: 1, status, localOnly: true, signed: false, sent: false, writeAuthorized: false }));
    process.exit(1);
  };
  if (!['rpc', 'argus2'].includes(argv[0])) fail('unsupported-local-only-command');
  // The subcommand parser is strict, but do not even forward unknown secrets
  // in argv. No private-key flag or inherited wallet/provider config.
  if (argv.some(x => /^--(?:private-key|privateKey)(?:=|$)/.test(x))) fail('policy-rejected');
  const relative = join('scripts', 'argus2', 'local-gnosis-cli.mjs');
  let file = join(__dirname, '..', '..', 'packages', 'agent', relative);
  if (!existsSync(file)) {
    try { file = join(dirname(require.resolve('@poa-box/agent/package.json')), relative); }
    catch { fail('agent-package-required'); }
  }
  if (!existsSync(file)) fail('agent-package-required');
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, LANG: process.env.LANG, POP_GNOSIS_RPC: process.env.POP_GNOSIS_RPC, POP_RPC_URL: process.env.POP_RPC_URL };
  const result = spawnSync(process.execPath, [file, ...argv], { env, stdio: 'inherit', timeout: 120_000 });
  if (result.error || result.status === null) fail('local-process-failed');
  process.exit(result.status ?? 1);
}
