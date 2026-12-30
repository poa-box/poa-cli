/** Metadata for command discovery/help. The actual local-only entry point
 * dispatches before normal yargs parsing, dotenv, or provider initialization.
 * These handlers intentionally cannot fall through to the ordinary CLI. */
import type { Argv } from 'yargs';
const local = (y: Argv) => y.option('local-only', { type: 'boolean', demandOption: true, describe: 'Require isolated loopback Gnosis reads; no public fallback' });
const unreachable = () => { throw new Error('Use the explicit local-only CLI entry point'); };
export function registerRpcCommands(y: Argv) {
  return y.command('doctor', 'Read-only local Gnosis capability and freshness check', a => local(a)
      .option('manifest', { type: 'string', describe: 'Optional reviewed v2 local manifest JSON' })
      .option('state', { type: 'string', describe: 'Optional checkpoint directory (requires manifest)' }), unreachable)
    .command('read', 'Read one pinned local public account fact (no index or signer)', a => local(a)
      .option('kind', { type: 'string', demandOption: true, choices: ['head','balance','code','nonce'], describe: 'Read operation' })
      .option('manifest', { type: 'string', describe: 'Optional reviewed v2 local manifest JSON' }), unreachable)
    .demandCommand(1, 'Please specify a local RPC action');
}
export function registerArgus2Commands(y: Argv) {
  return y.command('next', 'Read the next typed graph action without model or network calls', a => local(a)
    .option('state', { type: 'string', demandOption: true, describe: 'Owner-only runtime checkpoint directory' })
    .option('manifest', { type: 'string', demandOption: true, describe: 'Reviewed manifest JSON (read only)' })
    .option('actor', { type: 'string', demandOption: true, describe: 'Exact public graph member ID' }), unreachable)
    .command('simulate', 'Simulate the exact next typed Argus II graph action on pinned local state', a => local(a)
    .option('state', { type: 'string', demandOption: true, describe: 'Owner-only runtime checkpoint directory' })
    .option('manifest', { type: 'string', demandOption: true, describe: 'Reviewed manifest JSON (read only)' })
    .option('actor', { type: 'string', demandOption: true, describe: 'Exact public graph member ID' })
    .option('action', { type: 'string', demandOption: true, describe: 'Typed next action or complete reviewed intent JSON' })
    .option('intent-only', { type: 'boolean', describe: 'Complete zero-value module calldata simulation; history/policy unverified, never live approval' }), unreachable)
    .demandCommand(1, 'Please specify an Argus II action');
}
