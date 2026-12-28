import type { Argv, ArgumentsCamelCase } from 'yargs';
import { ethers } from 'ethers';
import { resolveNetworkConfig } from '../../config/networks';
import { query, getTransportStatus } from '../../lib/subgraph';
import { FETCH_INFRASTRUCTURE_ADDRESSES } from '../../queries/infrastructure';
import * as output from '../../lib/output';

export const validateHandler = {
  builder: (yargs: Argv) => yargs
    .option('strict', { type: 'boolean', default: false, describe: 'Exit nonzero on failed checks even with --json; require a configured chain, RPC and subgraph' })
    .option('expected-address', { type: 'string', describe: 'Verify the active signer or observer is this address (independent of --address)' })
    .option('require-signer', { type: 'boolean', default: false, describe: 'Fail if a signing key is missing or POP_READONLY is enabled' }),

  handler: async (argv: ArgumentsCamelCase<any>) => {
    const results: Array<{ check: string; status: string; detail?: string }> = [];

    // Check chain config
    let chainId: number | undefined;
    try {
      chainId = argv.chain as number ?? (process.env.POP_DEFAULT_CHAIN ? Number(process.env.POP_DEFAULT_CHAIN) : undefined);
      if (!chainId) {
        results.push({ check: 'Chain', status: argv.strict ? 'FAIL' : 'SKIP', detail: 'No chain configured' });
      } else {
        resolveNetworkConfig(chainId);
        results.push({ check: 'Chain', status: 'OK', detail: `Chain ID ${chainId}` });
      }
    } catch (e: any) {
      results.push({ check: 'Chain', status: 'FAIL', detail: 'Unsupported or invalid chain configuration' });
    }

    // Check RPC
    if (chainId) {
      try {
        const config = resolveNetworkConfig(chainId);
        const provider = new ethers.providers.JsonRpcProvider(argv.rpc || config.resolvedRpc, chainId);
        const detected = await provider.getNetwork();
        if (detected.chainId !== chainId) throw new Error('Chain mismatch');
        const blockNumber = await provider.getBlockNumber();
        results.push({ check: 'RPC', status: 'OK', detail: `Block #${blockNumber}` });
      } catch (e: any) {
        results.push({ check: 'RPC', status: 'FAIL', detail: 'Endpoint unavailable or reports a different chain' });
      }
    }

    // Which subgraph transport will serve reads (free Studio vs paid gateway),
    // and whether GRAPH_API_KEY was detected. Local-only, no network call, and
    // never prints the key. Deliberately never FAILs — an unusable transport
    // already shows up as a Subgraph FAIL below, and this row is diagnostic.
    //
    // Computed here but APPENDED after Gas: the --json payload is a positional
    // array that pre-dates this row, so the new row must not shift the indexes
    // of Subgraph/Wallet/Gas for any out-of-tree consumer.
    let transportRow: { check: string; status: string; detail?: string } | undefined;
    if (chainId) {
      try {
        const t = getTransportStatus(chainId);
        transportRow = {
          check: 'Transport',
          status: t.activeTier ? 'OK' : 'WARN',
          detail: t.summary,
        };
      } catch (e: any) {
        transportRow = { check: 'Transport', status: 'SKIP', detail: 'Transport unavailable' };
      }
    }

    // Check subgraph
    if (chainId) {
      try {
        const infra = await query<any>(FETCH_INFRASTRUCTURE_ADDRESSES, {}, chainId);
        if (argv.strict && ![infra.poaManagerContracts?.[0]?.orgDeployerProxy, infra.poaManagerContracts?.[0]?.globalAccountRegistryProxy]
          .every(address => typeof address === 'string' && ethers.utils.isAddress(address) && address.toLowerCase() !== ethers.constants.AddressZero)) {
          throw new Error('Infrastructure incomplete');
        }
        const orgCount = infra.orgRegistryContracts?.[0]?.totalOrgs || '?';
        results.push({ check: 'Subgraph', status: 'OK', detail: `${orgCount} orgs indexed` });
      } catch (e: any) {
        results.push({ check: 'Subgraph', status: 'FAIL', detail: 'Subgraph request failed' });
      }
    }

    // Check private key
    const key = (argv.privateKey as string) || process.env.POP_PRIVATE_KEY;
    let walletAddress: string | undefined;
    if (key) {
      try {
        const wallet = new ethers.Wallet(key);
        walletAddress = wallet.address;
        results.push({ check: 'Wallet', status: 'OK', detail: wallet.address });
      } catch {
        results.push({ check: 'Wallet', status: 'FAIL', detail: 'Invalid private key format' });
      }
    } else {
      results.push({ check: 'Wallet', status: 'SKIP', detail: 'No private key configured' });
    }

    // Check wallet balance (gas)
    if (walletAddress && chainId) {
      try {
        const config = resolveNetworkConfig(chainId);
        const provider = new ethers.providers.JsonRpcProvider(argv.rpc || config.resolvedRpc, chainId);
        const balance = await provider.getBalance(walletAddress);
        const balanceFormatted = ethers.utils.formatEther(balance);
        const symbol = config.nativeCurrency.symbol;
        const LOW_GAS_THRESHOLD = ethers.utils.parseEther('0.01');

        if (balance.lt(LOW_GAS_THRESHOLD)) {
          results.push({ check: 'Gas', status: 'WARN', detail: `${balanceFormatted} ${symbol} — low, fund wallet for reliable transacting` });
        } else {
          results.push({ check: 'Gas', status: 'OK', detail: `${balanceFormatted} ${symbol}` });
        }
      } catch {
        results.push({ check: 'Gas', status: 'SKIP', detail: 'Could not query balance' });
      }
    }

    if (transportRow) results.push(transportRow);
    // Compare the public observer and the wallet separately so a stale
    // POP_ADDRESS cannot silently make an agent observe as a different actor.
    const observe = argv.address || process.env.POP_ADDRESS;
    if (observe || argv.expectedAddress) {
      try {
        const observed = observe ? ethers.utils.getAddress(observe) : walletAddress;
        const expected = argv.expectedAddress ? ethers.utils.getAddress(argv.expectedAddress) : walletAddress;
        if (observed && expected && observed !== expected || walletAddress && expected && walletAddress !== expected || !observed) {
          throw new Error('identity mismatch');
        }
        results.push({ check: 'Identity', status: 'OK', detail: observed });
      } catch {
        results.push({ check: 'Identity', status: 'FAIL', detail: 'Wallet, observer and expected address do not agree' });
      }
    }
    if (argv.requireSigner) results.push({ check: 'Signer', status: walletAddress && process.env.POP_READONLY !== '1' ? 'OK' : 'FAIL',
      detail: walletAddress && process.env.POP_READONLY !== '1' ? walletAddress : 'Signing is unavailable' });

    // Output
    if (output.isJsonMode()) {
      output.json(results);
    } else {
      console.log('');
      for (const r of results) {
        const icon = r.status === 'OK' ? '\x1b[32m✓\x1b[0m' : r.status === 'FAIL' ? '\x1b[31m✗\x1b[0m' : r.status === 'WARN' ? '\x1b[33m!\x1b[0m' : '\x1b[33m-\x1b[0m';
        console.log(`  ${icon} ${r.check.padEnd(10)} ${r.detail || ''}`);
      }
      console.log('');

    }
    if (results.some(r => r.status === 'FAIL') && (!output.isJsonMode() || argv.strict || argv.expectedAddress || argv.requireSigner)) process.exitCode = 1;
  },
};
