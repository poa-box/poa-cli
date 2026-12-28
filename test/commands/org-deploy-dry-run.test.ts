/**
 * pop org deploy — DESTRUCTIVE confirm + dry-run zero-tx guarantee.
 *
 * Real execution has network side-effects (IPFS pin, nonce read,
 * local EIP-712 signature) but exactly ONE transaction:
 * OrgDeployer.deployFullOrg(params). These tests pin down that:
 *   - --dry-run fires ZERO transactions: executeTx receives dryRun:true
 *     (inside executeTx that stops at estimateGas) and the signer never
 *     signs/sends a transaction
 *   - the destructive confirmation refuses non-TTY sessions without --yes
 *     BEFORE the tx (even for dry runs — uniform destructive semantics)
 *   - config validation fails fast before any subgraph/IPFS work
 *   - the legacy success fields (orgId/orgName/metadataCid/gasUsed) are
 *     preserved through finishWrite
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  executeTx: vi.fn(),
  pinJson: vi.fn(),
  createSigner: vi.fn(),
  createProvider: vi.fn(),
  createReadContract: vi.fn(),
  query: vi.fn(),
  runPreflight: vi.fn(),
  checkGasBalance: vi.fn(),
}));

vi.mock('../../src/lib/tx', () => ({ executeTx: mocks.executeTx }));
vi.mock('../../src/lib/ipfs', () => ({ pinJson: mocks.pinJson }));
vi.mock('../../src/lib/signer', () => ({ createSigner: mocks.createSigner,createProvider:mocks.createProvider }));
vi.mock('../../src/lib/contracts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/lib/contracts')>();
  // createWriteContract stays REAL (loads the synced OrgDeployerNew ABI);
  // only the registry read is stubbed (nonces).
  return { ...actual, createReadContract: mocks.createReadContract };
});
vi.mock('../../src/lib/subgraph', () => ({ query: mocks.query }));
vi.mock('../../src/lib/preflight', () => ({
  runPreflight: mocks.runPreflight,
  checkGasBalance: mocks.checkGasBalance,
}));
vi.mock('../../src/lib/output', () => {
  const makeSpinner = () => {
    const s: any = { text: '' };
    s.start = () => s;
    s.stop = () => s;
    s.succeed = () => s;
    s.fail = () => s;
    return s;
  };
  return {
    spinner: vi.fn(makeSpinner),
    success: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
    json: vi.fn(),
    table: vi.fn(),
    keyValueBlock: vi.fn(),
    isJsonMode: vi.fn(() => false),
    isQuietMode: vi.fn(() => false),
    subgraphLagWarning: vi.fn(),
  };
});

import { ethers } from 'ethers';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { deployHandler } from '../../src/commands/org/deploy';
import { _clearWriteContextCacheForTest } from '../../src/lib/command';
import { _setStreamsForTest } from '../../src/lib/prompt';
import { EXIT } from '../../src/lib/exit-codes';
import * as output from '../../src/lib/output';

const ORG_DEPLOYER = '0x6666666666666666666666666666666666666666';
const ACCOUNT_REGISTRY = '0x7777777777777777777777777777777777777777';
const ORG_REGISTRY='0x5555555555555555555555555555555555555555';
const PAYMASTER='0x8888888888888888888888888888888888888888';
const MANAGER='0x9999999999999999999999999999999999999999';
const TYPES=['OrgDeployer','OrgRegistry','UniversalAccountRegistry','PaymasterHub'];
const PROXIES=[ORG_DEPLOYER,ORG_REGISTRY,ACCOUNT_REGISTRY,PAYMASTER];
const ROOTS=TYPES.map((_,i)=>ethers.utils.getAddress('0x'+'0'+(i+1)+'aa'.repeat(19)));
const TYPE_ROOTS=Object.fromEntries(TYPES.map((type,i)=>[ethers.utils.id(type),ROOTS[i]]));
const IMPL=ethers.utils.getAddress('0x'+'ee'.repeat(20));
const LAYOUT=ethers.BigNumber.from(ethers.utils.id('poa.orgdeployer.storage'));
const slot=(offset:number)=>ethers.utils.hexZeroPad(LAYOUT.add(offset).toHexString(),32);
const implResponse=ethers.utils.defaultAbiCoder.encode(['address'],[IMPL]);
const INFRA={poaManagerContracts:[{id:MANAGER,orgDeployerProxy:ORG_DEPLOYER,orgRegistryProxy:ORG_REGISTRY,
  globalAccountRegistryProxy:ACCOUNT_REGISTRY,paymasterHubProxy:PAYMASTER}],
  universalAccountRegistries:[{id:ACCOUNT_REGISTRY}],orgRegistryContracts:[{id:ORG_REGISTRY}]};
const CID = 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG';

class ExitError extends Error {
  constructor(public exitCode: number) {
    super(`exit:${exitCode}`);
  }
}

function validConfig(overrides: Record<string, any> = {}) {
  return {
    orgName: 'Test Org',
    deployerUsername: 'tester',
    description: 'A test org',
    autoUpgrade: true,
    hybridVoting: {
      thresholdPct: 51,
      classes: [{ strategy: 'DIRECT', slicePct: 100, quadratic: false, subjectIds: [] }],
    },
    directDemocracy: { thresholdPct: 51 },
    roles: [
      {
        name: 'Member',
        canVote: true,
        open: true,
        distribution: { mintToDeployer: true },
        maxMembers: 50,
      },
    ],
    roleAssignments: {
      quickJoinRoles: [],
      tokenMemberRoles: [0],
      tokenApproverRoles: [0],
      taskCreatorRoles: [0],
      hybridProposalCreatorRoles: [0],
      ddVotingRoles: [0],
      ddCreatorRoles: [0],
    },
    metadataAdminRoleIndex: 0,
    educationHub: { enabled: true },
    ...overrides,
  };
}

describe('pop org deploy — destructive confirm + dry-run zero-tx', () => {
  let exitSpy: ReturnType<typeof vi.spyOn>;
  let tmpDir: string;
  let configPath: string;
  let wallet: ethers.Wallet;
  let sendSpy: ReturnType<typeof vi.spyOn>;
  let signTxSpy: ReturnType<typeof vi.spyOn>;
  let provider:any,registryRead:any,orgRead:any;

  function writeConfig(config: Record<string, any>): string {
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
    return configPath;
  }

  function baseArgv(overrides: Record<string, any> = {}): any {
    return {
      _: [],
      $0: 'pop',
      config: configPath,
      yes: true,
      preflight: true,
      dryRun: true,
      chain: 11155111,
      ...overrides,
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    _clearWriteContextCacheForTest();
    _setStreamsForTest(undefined, undefined, false); // deterministic non-TTY

    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pop-deploy-test-'));
    configPath = path.join(tmpDir, 'org-deploy-config.json');

    exitSpy = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new ExitError(code ?? 0);
    }) as never);

    // Real wallet (offline): _signTypedData works locally; any attempt to
    // SEND would throw (no provider) and fail the test loudly.
    wallet = ethers.Wallet.createRandom();
    sendSpy = vi.spyOn(wallet, 'sendTransaction');
    signTxSpy = vi.spyOn(wallet, 'signTransaction');
    provider={
      getNetwork:vi.fn().mockResolvedValue({chainId:11155111}),getCode:vi.fn().mockResolvedValue('0x6000'),
      getStorageAt:vi.fn().mockImplementation(async(address:string,key:string)=>{
        if(address===ORG_DEPLOYER){
          if(key===slot(3))return ethers.utils.hexZeroPad(ORG_REGISTRY,32);
          if(key===slot(4))return ethers.utils.hexZeroPad(MANAGER,32);
          if(key===slot(6))return ethers.utils.hexZeroPad(PAYMASTER,32);
        }
        return ethers.utils.hexZeroPad(ROOTS[PROXIES.indexOf(address)]??ethers.constants.AddressZero,32);
      }),
      call:vi.fn().mockImplementation(async(tx:any)=>{
        if(tx.to!==ORG_DEPLOYER)return implResponse;
        const iface=new ethers.utils.Interface(require('../../src/abi/OrgDeployerNew.json'));
        const method=iface.parseTransaction({data:tx.data}).name;
        return iface.encodeFunctionResult(method,[Array.from({length:10},(_,i)=>ethers.utils.getAddress('0x'+(11+i).toString(16).padStart(2,'0').repeat(20)))]);
      }),
    };
    mocks.createSigner.mockReturnValue({signer:wallet,provider,address:wallet.address,chainId:11155111});
    mocks.createProvider.mockReturnValue(provider);
    mocks.query.mockResolvedValue(INFRA);
    registryRead={owner:vi.fn().mockResolvedValue(MANAGER),getUsername:vi.fn().mockResolvedValue(''),
      getAddressOfUsername:vi.fn().mockResolvedValue(ethers.constants.AddressZero),nonces:vi.fn().mockResolvedValue(ethers.BigNumber.from(0))};
    orgRead={owner:vi.fn().mockResolvedValue(ORG_DEPLOYER),orgOf:vi.fn().mockResolvedValue([ethers.constants.AddressZero,0,false,false])};
    mocks.createReadContract.mockImplementation((_address:string,abi:string)=>{
      if(abi==='OrgDeployerNew')return {VERSION:vi.fn().mockResolvedValue('2.0.0'),factories:async()=>['0x'+'91'.repeat(20),'0x'+'92'.repeat(20),'0x'+'93'.repeat(20)]};
      if(abi==='PoaManager')return {getBeaconById:async(type:string)=>TYPE_ROOTS[type]};
      if(abi==='OrgRegistry')return orgRead;
      return registryRead;
    });
    mocks.pinJson.mockResolvedValue(CID);
    mocks.runPreflight.mockResolvedValue(undefined);
    mocks.checkGasBalance.mockReturnValue({ label: 'gas balance' });
    mocks.executeTx.mockResolvedValue({
      success: true,
      dryRun: true,
      gasEstimate: '12000000',
      method: 'deployFullOrg',
      to: ORG_DEPLOYER,
    });
  });

  function noPublicationOrSignature(signature:ReturnType<typeof vi.spyOn>){
    expect(mocks.pinJson).not.toHaveBeenCalled();expect(signature).not.toHaveBeenCalled();
    expect(mocks.executeTx).not.toHaveBeenCalled();expect(sendSpy).not.toHaveBeenCalled();expect(signTxSpy).not.toHaveBeenCalled();
  }
  it('explicit read-only verified preview needs only a public address and reports existing username without signup',async()=>{
    writeConfig(validConfig({deployerUsername:'Tester'}));
    registryRead.getUsername.mockResolvedValue('tester');registryRead.getAddressOfUsername.mockResolvedValue(wallet.address);
    const signature=vi.spyOn(wallet,'_signTypedData');
    await deployHandler.handler(baseArgv({deployer:wallet.address,verifyPreflight:true,yes:false}));
    const fields=(output.success as any).mock.calls.at(-1)[1];
    expect(fields).toMatchObject({registrationRequirementVerified:true,requiresRegistrationSignature:false,founderRegistration:'existing',deployerUsername:'tester'});
    expect(fields.verifiedInfrastructure).toMatchObject({chainId:11155111,deployerVersion:'2.0.0'});
    expect(fields.genesisSimulation).toContain('passed unsigned');
    expect(mocks.createSigner).not.toHaveBeenCalled();expect(mocks.createProvider).toHaveBeenCalledWith({chainId:11155111,rpcUrl:undefined});
    expect(registryRead.nonces).not.toHaveBeenCalled();noPublicationOrSignature(signature);
  });
  it('explicit read-only verified preview shows an available fresh name without signup',async()=>{
    writeConfig(validConfig());const signature=vi.spyOn(wallet,'_signTypedData');
    await deployHandler.handler(baseArgv({deployer:wallet.address,verifyPreflight:true,yes:false}));
    const fields=(output.success as any).mock.calls.at(-1)[1];
    expect(fields).toMatchObject({registrationRequirementVerified:true,requiresRegistrationSignature:true,founderRegistration:'available',deployerUsername:'tester'});
    expect(registryRead.nonces).toHaveBeenCalledTimes(1);expect(mocks.createSigner).not.toHaveBeenCalled();noPublicationOrSignature(signature);
  });
  it('rejects invalid verify-preflight flags without reading infrastructure',async()=>{
    writeConfig(validConfig());const signature=vi.spyOn(wallet,'_signTypedData');
    await expect(deployHandler.handler(baseArgv({verifyPreflight:true,dryRun:false}))).rejects.toBeInstanceOf(ExitError);
    expect(mocks.query).not.toHaveBeenCalled();noPublicationOrSignature(signature);
  });
  it('refuses a different founder username before publishing despite the factory silently ignoring it',async()=>{
    writeConfig(validConfig());registryRead.getUsername.mockResolvedValue('different');
    const signature=vi.spyOn(wallet,'_signTypedData');
    await expect(deployHandler.handler(baseArgv({dryRun:false}))).rejects.toBeInstanceOf(ExitError);
    expect(output.error).toHaveBeenCalledWith(expect.stringContaining('different username'),expect.anything());
    noPublicationOrSignature(signature);expect(mocks.runPreflight).not.toHaveBeenCalled();
  });
  it('refuses a fresh-name collision or occupied normalized ID even with optional gas preflight disabled',async()=>{
    writeConfig(validConfig());const signature=vi.spyOn(wallet,'_signTypedData');
    registryRead.getAddressOfUsername.mockResolvedValue('0x1111111111111111111111111111111111111111');
    await expect(deployHandler.handler(baseArgv({dryRun:false,preflight:false}))).rejects.toBeInstanceOf(ExitError);
    expect(output.error).toHaveBeenCalledWith(expect.stringContaining('already owned'),expect.anything());
    noPublicationOrSignature(signature);
    registryRead.getAddressOfUsername.mockResolvedValue(ethers.constants.AddressZero);
    orgRead.orgOf.mockResolvedValue([ethers.constants.AddressZero,0,true,true]);
    await expect(deployHandler.handler(baseArgv({dryRun:false,preflight:false}))).rejects.toBeInstanceOf(ExitError);
    expect(output.error).toHaveBeenCalledWith(expect.stringContaining('normalized ID'),expect.anything());
    expect(orgRead.orgOf).toHaveBeenCalledWith(ethers.utils.id('test-org'));noPublicationOrSignature(signature);
  });
  it('rejects wrong RPC chain and inconsistent indexer registry before publication',async()=>{
    writeConfig(validConfig());const signature=vi.spyOn(wallet,'_signTypedData');
    provider.getNetwork.mockResolvedValue({chainId:100});
    await expect(deployHandler.handler(baseArgv({dryRun:false}))).rejects.toBeInstanceOf(ExitError);
    expect(output.error).toHaveBeenCalledWith(expect.stringContaining('RPC_CHAIN_MISMATCH'),expect.anything());noPublicationOrSignature(signature);
    provider.getNetwork.mockResolvedValue({chainId:11155111});
    mocks.query.mockResolvedValue({...INFRA,universalAccountRegistries:[{id:'0x1111111111111111111111111111111111111111'}]});
    await expect(deployHandler.handler(baseArgv({dryRun:false}))).rejects.toBeInstanceOf(ExitError);
    expect(output.error).toHaveBeenCalledWith(expect.stringContaining('registry sources disagree'),expect.anything());noPublicationOrSignature(signature);
  });
  it('rejects actual OrgDeployer registry/storage linkage or registry owner mismatch before publication',async()=>{
    writeConfig(validConfig());const signature=vi.spyOn(wallet,'_signTypedData');
    const read=provider.getStorageAt.getMockImplementation();
    provider.getStorageAt.mockImplementation(async(address:string,key:string)=>key===slot(3)?ethers.utils.hexZeroPad('0x1111111111111111111111111111111111111111',32):read(address,key));
    await expect(deployHandler.handler(baseArgv({dryRun:false}))).rejects.toBeInstanceOf(ExitError);
    expect(output.error).toHaveBeenCalledWith(expect.stringContaining('actual OrgDeployer'),expect.anything());noPublicationOrSignature(signature);
    provider.getStorageAt.mockImplementation(read);orgRead.owner.mockResolvedValue('0x1111111111111111111111111111111111111111');
    await expect(deployHandler.handler(baseArgv({dryRun:false}))).rejects.toBeInstanceOf(ExitError);
    expect(output.error).toHaveBeenCalledWith(expect.stringContaining('registry ownership'),expect.anything());noPublicationOrSignature(signature);
  });
  it('normal mirror genesis simulation failure or missing required module stops before pin/sign',async()=>{
    writeConfig(validConfig());const signature=vi.spyOn(wallet,'_signTypedData');
    const original=provider.call.getMockImplementation();
    provider.call.mockImplementation(async(tx:any)=>{
      if(tx.to!==ORG_DEPLOYER)return original(tx);
      throw new Error('synthetic mirror revert');
    });
    await expect(deployHandler.handler(baseArgv({dryRun:false}))).rejects.toBeInstanceOf(ExitError);
    expect(output.error).toHaveBeenCalledWith(expect.stringContaining('capability simulation failed'),expect.anything());noPublicationOrSignature(signature);
    provider.call.mockImplementation(async(tx:any)=>{
      if(tx.to!==ORG_DEPLOYER)return original(tx);
      const iface=new ethers.utils.Interface(require('../../src/abi/OrgDeployerNew.json'));
      return iface.encodeFunctionResult('deployFullOrg',[Array(10).fill(ethers.constants.AddressZero)]);
    });
    await expect(deployHandler.handler(baseArgv({dryRun:false}))).rejects.toBeInstanceOf(ExitError);
    expect(output.error).toHaveBeenCalledWith(expect.stringContaining('Deployment module unavailable'),expect.anything());noPublicationOrSignature(signature);
  });
  it('native gas preflight failure precedes metadata or signatures',async()=>{
    writeConfig(validConfig());const signature=vi.spyOn(wallet,'_signTypedData');
    mocks.runPreflight.mockRejectedValue(new Error('insufficient native gas'));
    await expect(deployHandler.handler(baseArgv({dryRun:false}))).rejects.toBeInstanceOf(ExitError);
    noPublicationOrSignature(signature);
  });
  it('fails closed if founder or org state changes at the post-confirmation check',async()=>{
    writeConfig(validConfig());const signature=vi.spyOn(wallet,'_signTypedData');
    orgRead.orgOf.mockResolvedValueOnce([ethers.constants.AddressZero,0,false,false]).mockResolvedValue([ethers.constants.AddressZero,0,true,true]);
    await expect(deployHandler.handler(baseArgv({dryRun:false}))).rejects.toBeInstanceOf(ExitError);
    expect(output.error).toHaveBeenCalledWith(expect.stringContaining('normalized ID'),expect.anything());
    noPublicationOrSignature(signature);
  });
  it('refuses an invalid or zero metadata publication pointer before signup or deployment',async()=>{
    writeConfig(validConfig());const signature=vi.spyOn(wallet,'_signTypedData');
    mocks.pinJson.mockResolvedValue('unverified-pointer');
    await expect(deployHandler.handler(baseArgv({dryRun:false}))).rejects.toBeInstanceOf(ExitError);
    expect(output.error).toHaveBeenCalledWith(expect.stringContaining('invalid or zero pointer'),expect.anything());
    expect(mocks.pinJson).toHaveBeenCalledTimes(1);expect(signature).not.toHaveBeenCalled();expect(mocks.executeTx).not.toHaveBeenCalled();
  });
  it('reports a public CID if registry state changes during metadata pin, then never signs or dispatches',async()=>{
    writeConfig(validConfig());const signature=vi.spyOn(wallet,'_signTypedData');
    mocks.pinJson.mockImplementation(async()=>{registryRead.nonces.mockResolvedValue(1);return CID;});
    await expect(deployHandler.handler(baseArgv({dryRun:false}))).rejects.toBeInstanceOf(ExitError);
    expect(output.error).toHaveBeenCalledWith(expect.stringContaining('changed since'),expect.objectContaining({suggestion:expect.stringContaining(CID)}));
    expect(mocks.pinJson).toHaveBeenCalledTimes(1);expect(signature).not.toHaveBeenCalled();expect(mocks.executeTx).not.toHaveBeenCalled();
  });
  it('re-simulates ordinary mirror genesis on both sides of publication and refuses post-pin drift',async()=>{
    writeConfig(validConfig());const signature=vi.spyOn(wallet,'_signTypedData');
    let simulations=0,published=false;
    const original=provider.call.getMockImplementation()!;
    provider.call.mockImplementation(async(tx:any)=>{
      if(tx.to!==ORG_DEPLOYER)return original(tx);
      simulations++;
      if(published){
        const iface=new ethers.utils.Interface(require('../../src/abi/OrgDeployerNew.json'));
        return iface.encodeFunctionResult('deployFullOrg',[Array(10).fill(ethers.constants.AddressZero)]);
      }
      return original(tx);
    });
    mocks.pinJson.mockImplementation(async()=>{expect(simulations).toBe(2);published=true;return CID;});
    await expect(deployHandler.handler(baseArgv({dryRun:false}))).rejects.toBeInstanceOf(ExitError);
    expect(simulations).toBe(3);expect(output.error).toHaveBeenCalledWith(expect.stringContaining('Deployment module unavailable'),expect.objectContaining({suggestion:expect.stringContaining(CID)}));
    expect(signature).not.toHaveBeenCalled();expect(mocks.executeTx).not.toHaveBeenCalled();
  });
  it('refuses a serving factory change during publication, even if the version is unchanged',async()=>{
    writeConfig(validConfig());const signature=vi.spyOn(wallet,'_signTypedData');
    const original=mocks.createReadContract.getMockImplementation()!;
    mocks.pinJson.mockImplementation(async()=>{
      mocks.createReadContract.mockImplementation((address:string,abi:string)=>abi==='OrgDeployerNew'
        ?{VERSION:async()=>'2.0.0',factories:async()=>['0x'+'94'.repeat(20),'0x'+'92'.repeat(20),'0x'+'93'.repeat(20)]}
        :original(address,abi));
      return CID;
    });
    await expect(deployHandler.handler(baseArgv({dryRun:false}))).rejects.toBeInstanceOf(ExitError);
    expect(output.error).toHaveBeenCalledWith(expect.stringContaining('changed since'),expect.objectContaining({suggestion:expect.stringContaining(CID)}));
    expect(signature).not.toHaveBeenCalled();expect(mocks.executeTx).not.toHaveBeenCalled();
  });
  it('existing matching name uses explicit registration skip and native gas, with receipt readback',async()=>{
    writeConfig(validConfig({deployerUsername:'TESTER'}));registryRead.getUsername.mockResolvedValue('tester');
    registryRead.getAddressOfUsername.mockResolvedValue(wallet.address);
    const signature=vi.spyOn(wallet,'_signTypedData');
    mocks.executeTx.mockResolvedValue({success:true,txHash:'0xtest',gasUsed:'100',logs:[]});
    await deployHandler.handler(baseArgv({dryRun:false}));
    expect(signature).not.toHaveBeenCalled();expect(registryRead.nonces).not.toHaveBeenCalled();expect(mocks.pinJson).toHaveBeenCalledTimes(1);
    const [,method,args,opts]=mocks.executeTx.mock.calls[0];
    const iface=new ethers.utils.Interface(require('../../src/abi/OrgDeployerNew.json'));
    const [params]=iface.decodeFunctionData(method,iface.encodeFunctionData(method,args));
    expect(params.deployerUsername).toBe('');expect(params.regSignature).toBe('0x');expect(params.regDeadline.toNumber()).toBe(0);expect(params.regNonce.toNumber()).toBe(0);
    expect(opts).toMatchObject({directOnly:true,dryRun:false,gasLimit:15_000_000});
    expect(output.success).toHaveBeenCalledWith('Organization deployed',expect.objectContaining({founderUsername:'tester',founderUsernameReadiness:'verified'}));
  });
  it('fresh registration produces exactly one identity-bound EIP-712 signature after verification and approval',async()=>{
    writeConfig(validConfig());const signature=vi.spyOn(wallet,'_signTypedData');
    mocks.executeTx.mockImplementation(async()=>{
      registryRead.getUsername.mockResolvedValue('tester');registryRead.getAddressOfUsername.mockResolvedValue(wallet.address);
      return {success:true,txHash:'0xtest',gasUsed:'100',logs:[]};
    });
    await deployHandler.handler(baseArgv({dryRun:false}));
    expect(signature).toHaveBeenCalledTimes(1);expect(mocks.pinJson).toHaveBeenCalledTimes(1);expect(mocks.executeTx).toHaveBeenCalledTimes(1);
    const [,method,args,opts]=mocks.executeTx.mock.calls[0];
    const iface=new ethers.utils.Interface(require('../../src/abi/OrgDeployerNew.json'));
    const [params]=iface.decodeFunctionData(method,iface.encodeFunctionData(method,args));
    const {registerAccountDomain,REGISTER_ACCOUNT_TYPES}=await import('@poa-box/core/tx/org');
    const recovered=ethers.utils.verifyTypedData(registerAccountDomain(11155111,ACCOUNT_REGISTRY),REGISTER_ACCOUNT_TYPES as any,
      {user:wallet.address,username:'tester',nonce:params.regNonce.toString(),deadline:params.regDeadline.toString()},params.regSignature);
    expect(recovered).toBe(wallet.address);expect(params.deployerUsername).toBe('tester');expect(opts.directOnly).toBe(true);
    expect(output.success).toHaveBeenCalledWith('Organization deployed',expect.objectContaining({founderUsernameReadiness:'verified'}));
  });
  it('previews issuance-limited config without signing or pinning', async () => {
    writeConfig(validConfig({ issuanceLimits: { epochCapRaw: '1000', delegatedAwardCapRaw: '50', creatorRewardCapRaw: '0' } }));
    await deployHandler.handler(baseArgv({ deployer: wallet.address }));
    const result = (output.success as any).mock.calls.at(-1)[1];
    expect(result.method).toBe('deployFullOrgWithIssuanceLimits');
    const iface = new ethers.utils.Interface(require('../../src/abi/OrgDeployerNew.json'));
    const parsed = iface.decodeFunctionData(result.method, result.calldata);
    expect(parsed[2].map((n: any) => n.toString())).toEqual(['1000', '50', '0']);
    expect(mocks.pinJson).not.toHaveBeenCalled();
    expect(sendSpy).not.toHaveBeenCalled();
    expect(signTxSpy).not.toHaveBeenCalled();
  });

  it.each([false, true])('rejects static compatibility error before pin or signature (returned revert=%s)', async returned => {
    writeConfig(validConfig({ autoUpgrade: false }));
    const signTyped = vi.spyOn(wallet, '_signTypedData');
    const call=vi.fn().mockImplementation((tx:any)=>tx.to===ORG_DEPLOYER
      ?returned?Promise.resolve('0xbe9faef2'):Promise.reject({data:'0xbe9faef2'})
      :Promise.resolve(implResponse));
    provider.call=call;
    await expect(deployHandler.handler(baseArgv({ dryRun: false }))).rejects.toBeInstanceOf(ExitError);
    expect(exitSpy.mock.calls[0][0]).toBe(EXIT.PRECONDITION);
    expect(output.error).toHaveBeenCalledWith(expect.stringContaining('AutoUpgradeRequired'), expect.anything());
    expect(call.mock.calls.filter(([tx])=>tx.to===ORG_DEPLOYER)).toHaveLength(1);
    expect(mocks.pinJson).not.toHaveBeenCalled();
    expect(signTyped).not.toHaveBeenCalled();
    expect(mocks.executeTx).not.toHaveBeenCalled();
  });

  it('rejects new issuance selector on an active legacy deployer before pin/sign', async () => {
    writeConfig(validConfig({ issuanceLimits: { epochCapRaw: '1000', delegatedAwardCapRaw: '50', creatorRewardCapRaw: '0' } }));
    const signTyped = vi.spyOn(wallet, '_signTypedData');
    provider.getCode.mockResolvedValue('0x60006000');
    await expect(deployHandler.handler(baseArgv({ dryRun: false }))).rejects.toBeInstanceOf(ExitError);
    expect(exitSpy.mock.calls[0][0]).toBe(EXIT.PRECONDITION);
    expect(output.error).toHaveBeenCalledWith(expect.stringContaining('does not expose'), expect.anything());
    expect(mocks.pinJson).not.toHaveBeenCalled();
    expect(signTyped).not.toHaveBeenCalled();
    expect(mocks.executeTx).not.toHaveBeenCalled();
  });

  afterEach(() => {
    exitSpy.mockRestore();
    _setStreamsForTest();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('--dry-run publishes nothing, signs nothing and returns native V2 calldata', async () => {
    writeConfig(validConfig());
    const signRegistration = vi.spyOn(wallet, '_signTypedData');
    await deployHandler.handler(baseArgv({ dryRun: true, yes: false }));
    expect(mocks.executeTx).not.toHaveBeenCalled();
    expect(mocks.pinJson).not.toHaveBeenCalled();
    expect(mocks.createReadContract).not.toHaveBeenCalled();
    expect(signRegistration).not.toHaveBeenCalled();
    expect(sendSpy).not.toHaveBeenCalled();
    expect(signTxSpy).not.toHaveBeenCalled();
    const fields = vi.mocked(output.success).mock.calls[0][1] as any;
    const { getAbi } = await import('../../src/lib/contracts');
    const iface = new ethers.utils.Interface(getAbi('OrgDeployerNew'));
    const [params] = iface.decodeFunctionData('deployFullOrg', fields.calldata);
    expect(params).toHaveLength(27);
    expect(params.orgName).toBe('Test Org');
    expect(params.roles[0].open).toBe(true);
    expect(params.roles[0].maxMembers).toBe(50);
    expect(params.groups).toHaveLength(0);
    expect(params.regSignature).toBe('0x');
    expect(params.metadataHash).toBe(ethers.constants.HashZero);
    expect(fields.requiresRegistrationSignature).toBe(true);
    expect(fields.gasEstimate).toBeNull();
  });

  it('public-address dry run needs no signer or private key', async () => {
    writeConfig(validConfig());
    await deployHandler.handler(baseArgv({ deployer: wallet.address, yes: false }));
    expect(mocks.createSigner).not.toHaveBeenCalled();
    expect(mocks.pinJson).not.toHaveBeenCalled();
    expect(mocks.executeTx).not.toHaveBeenCalled();
  });
  it('previews the prepared email entrypoint, bootstrap and metadata preferences without signing or publication', async () => {
    writeConfig(validConfig({ metadata: { hideTreasury: true, useTokenSymbol: true, extensions: { launch: 'preserved' } },
      bootstrap: { projects: [{ title: 'Genesis work', cap: { raw: '1000' }, createRoleIndices: [0] }],
        tasks: [{ projectIndex: 0, title: 'First task', payout: { raw: '1' } }] } }));
    const emailPath = path.join(tmpDir, 'email.json');
    fs.writeFileSync(emailPath, JSON.stringify({ enabled: true, initialRoot: ethers.constants.HashZero, initialCid: ethers.constants.HashZero }));
    await deployHandler.handler(baseArgv({ deployer: wallet.address, zkEmailConfig: emailPath }));
    const fields = vi.mocked(output.success).mock.calls[0][1] as any;
    expect(fields.method).toBe('deployFullOrgWithZkEmail');
    expect(fields.bootstrap.projects).toHaveLength(1); expect(fields.metadata).toMatchObject({ hideTreasury: true, useTokenSymbol: true, launch: 'preserved' });
    const { getAbi } = await import('../../src/lib/contracts');
    const decoded = new ethers.utils.Interface(getAbi('OrgDeployerNew')).decodeFunctionData('deployFullOrgWithZkEmail', fields.calldata);
    expect(Array.from(decoded[1])).toEqual([true, ethers.constants.HashZero, ethers.constants.HashZero]);
    expect(mocks.createSigner).not.toHaveBeenCalled(); expect(mocks.pinJson).not.toHaveBeenCalled(); expect(mocks.executeTx).not.toHaveBeenCalled();
  });
  it('malformed input files never expose their contents in parser errors',async()=>{
    const marker='SENSITIVE_SYNTHETIC_SENTINEL';
    fs.writeFileSync(configPath,marker);
    await expect(deployHandler.handler(baseArgv())).rejects.toBeInstanceOf(ExitError);
    expect(output.error).toHaveBeenCalledWith(expect.stringContaining('not readable valid JSON'),expect.anything());
    writeConfig(validConfig());
    const emailPath=path.join(tmpDir,'email.json');fs.writeFileSync(emailPath,marker);
    await expect(deployHandler.handler(baseArgv({zkEmailConfig:emailPath}))).rejects.toBeInstanceOf(ExitError);
    expect(output.error).toHaveBeenCalledWith(expect.stringContaining('Email deploy config is not readable valid JSON'),expect.anything());
    expect(JSON.stringify(vi.mocked(output.error).mock.calls)).not.toContain(marker);
    expect(mocks.query).not.toHaveBeenCalled();expect(mocks.pinJson).not.toHaveBeenCalled();expect(mocks.executeTx).not.toHaveBeenCalled();
  });
  it('rejects malformed prepared email configuration and non-SemVer v2 strings before publication', async () => {
    writeConfig(validConfig());
    const emailPath = path.join(tmpDir, 'email.json'); fs.writeFileSync(emailPath, 'null');
    await expect(deployHandler.handler(baseArgv({ zkEmailConfig: emailPath }))).rejects.toBeInstanceOf(ExitError);
    expect(mocks.query).not.toHaveBeenCalled();
    mocks.createReadContract.mockReturnValue({ VERSION: vi.fn().mockResolvedValue('2.invalid') });
    await expect(deployHandler.handler(baseArgv({ dryRun: false }))).rejects.toBeInstanceOf(ExitError);
    expect(mocks.pinJson).not.toHaveBeenCalled(); expect(mocks.executeTx).not.toHaveBeenCalled();
  });

  it('rejects a serving V1 deployer before metadata publication or signing', async () => {
    writeConfig(validConfig());
    mocks.createReadContract.mockReturnValue({ VERSION: vi.fn().mockResolvedValue('1.9.0') });
    const signRegistration = vi.spyOn(wallet, '_signTypedData');
    await expect(deployHandler.handler(baseArgv({ yes: true, dryRun: false }))).rejects.toBeInstanceOf(ExitError);
    expect(mocks.pinJson).not.toHaveBeenCalled(); expect(signRegistration).not.toHaveBeenCalled();
    expect(mocks.executeTx).not.toHaveBeenCalled();
    expect(output.error).toHaveBeenCalledWith(expect.stringContaining('version 2 is required'), expect.anything());
  });

  it('unconfirmed real deployment stops before pinning, registration signing or any transaction', async () => {
    writeConfig(validConfig());
    const signRegistration = vi.spyOn(wallet, '_signTypedData');
    await expect(deployHandler.handler(baseArgv({ yes: false, dryRun: false }))).rejects.toBeInstanceOf(ExitError);
    expect(exitSpy.mock.calls[0][0]).toBe(EXIT.ABORTED);
    expect(mocks.pinJson).not.toHaveBeenCalled();
    expect(signRegistration).not.toHaveBeenCalled();
    expect(mocks.executeTx).not.toHaveBeenCalled();
  });

  it('config validation fails fast (EXIT.USAGE) before any subgraph or IPFS work', async () => {
    writeConfig({ ...validConfig(), orgName: undefined });

    await expect(deployHandler.handler(baseArgv())).rejects.toBeInstanceOf(ExitError);

    expect(exitSpy.mock.calls[0][0]).toBe(EXIT.USAGE);
    expect(output.error).toHaveBeenCalledWith(
      expect.stringContaining('orgName'),
      expect.anything(),
    );
    expect(mocks.query).not.toHaveBeenCalled();
    expect(mocks.pinJson).not.toHaveBeenCalled();
    expect(mocks.executeTx).not.toHaveBeenCalled();
  });

  it('missing config file: EXIT.USAGE with a deploy-config suggestion', async () => {
    await expect(
      deployHandler.handler(baseArgv({ config: path.join(tmpDir, 'nope.json') }))
    ).rejects.toBeInstanceOf(ExitError);

    expect(exitSpy.mock.calls[0][0]).toBe(EXIT.USAGE);
    expect(output.error).toHaveBeenCalledWith(
      expect.stringContaining('not found'),
      expect.objectContaining({ suggestion: expect.stringContaining('pop org deploy-config') }),
    );
  });

  it('paymaster funding is included in the unsigned preview without a second transaction', async () => {
    writeConfig(validConfig({ paymaster: {
      operatorRoleIndex: 0, maxFeePerGas: '20', maxPriorityFeePerGas: '5',
      defaultBudgetCapPerEpoch: '1', defaultBudgetEpochLen: 604800, funding: '1',
    } }));
    await deployHandler.handler(baseArgv());
    const fields = vi.mocked(output.success).mock.calls[0][1] as any;
    expect(fields.value).toBe(ethers.utils.parseEther('1').toString());
    expect(mocks.executeTx).not.toHaveBeenCalled();
  });

  it('real run preserves the legacy success fields through finishWrite', async () => {
    writeConfig(validConfig());
    mocks.executeTx.mockResolvedValue({
      success: true,
      txHash: '0xdeadbeef',
      explorerUrl: 'https://explorer/tx/0xdeadbeef',
      gasUsed: '11884211',
      logs: [],
    });

    await deployHandler.handler(baseArgv({ dryRun: false, yes: true }));

    expect(output.success).toHaveBeenCalledWith('Organization deployed', expect.objectContaining({
      orgId: ethers.utils.keccak256(ethers.utils.toUtf8Bytes('test-org')),
      orgName: 'Test Org',
      metadataCid: CID,
      gasUsed: '11884211',
      txHash: '0xdeadbeef',
      explorerUrl: 'https://explorer/tx/0xdeadbeef',
    }));
  });
});
