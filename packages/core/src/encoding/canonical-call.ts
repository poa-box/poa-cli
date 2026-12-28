/** Exact canonical calldata decoder shared by pure plan builders and receipt provenance.
 * Keep this leaf independent of execution and transport adapters. */
import type { ethers } from 'ethers';

export function decodeCanonicalCall(iface: ethers.utils.Interface, data: string): ethers.utils.TransactionDescription {
  if (typeof data !== 'string' || data.length > 2_000_002) throw new Error('PROVENANCE_CALLDATA_LIMIT');
  const parsed = iface.parseTransaction({ data });
  if (iface.encodeFunctionData(parsed.signature, parsed.args).toLowerCase() !== data.toLowerCase()) throw new Error('NONCANONICAL_PROVENANCE_CALLDATA');
  return parsed;
}
