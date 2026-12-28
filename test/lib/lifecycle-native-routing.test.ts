// Regression: a scoped native-gas onboarding write must not inherit an
// unrelated org/role's PaymasterHub routing, even with approved credentials in
// the operator's environment. Mock all network and dispatch operations.
import { afterEach,beforeEach,describe,expect,it,vi } from 'vitest';
import { ethers } from 'ethers';
const mocks=vi.hoisted(()=>({execute:vi.fn(), lock:vi.fn(), start:vi.fn(), transition:vi.fn(), recovery:vi.fn()}));
vi.mock('@poa-box/core/execute/ethers',async original=>({...await original<any>(),executeContractTx:mocks.execute}));
vi.mock('../../src/lib/submission-recovery',()=>({
  acquireSubmissionLock:mocks.lock,startSubmission:mocks.start,transitionJournal:mocks.transition,
  persistSubmission:vi.fn(),providerRecoveryReaders:mocks.recovery,
}));
import { executeTx,resolveTransactionSponsorship } from '../../src/lib/tx';
const signer=new ethers.Wallet('0x'+'11'.repeat(32));
let env:NodeJS.ProcessEnv;
beforeEach(()=>{
  env={...process.env};delete process.env.POP_READONLY;
  process.env.POP_PRIVATE_KEY='0x'+'22'.repeat(32);
  process.env.POP_ORG_ID='0x'+'33'.repeat(32);
  process.env.POP_HAT_ID='9';process.env.POP_BUNDLER_URL='http://127.0.0.1:1';
  vi.clearAllMocks();
});
afterEach(()=>{process.env=env;});
describe('direct native-gas lifecycle routing',()=>{
  it('explicit directOnly wins over both inherited and explicitly supplied sponsorship',()=>{
    expect(resolveTransactionSponsorship(signer)).toBeDefined();
    const explicit={privateKey:signer.privateKey as `0x${string}`,orgId:process.env.POP_ORG_ID as `0x${string}`,hatId:9n};
    expect(resolveTransactionSponsorship(signer,{sponsored:explicit})).toBe(explicit);
    expect(resolveTransactionSponsorship(signer,{directOnly:true})).toBeUndefined();
    expect(resolveTransactionSponsorship(signer,{sponsored:explicit,directOnly:true})).toBeUndefined();
    // Even malformed inherited organization policy must not be parsed on a direct write.
    process.env.POP_HAT_ID='not-an-integer';
    expect(resolveTransactionSponsorship(signer,{directOnly:true})).toBeUndefined();
  });
  it('durable executeTx dispatch keeps actual executor sponsorship resolver disabled',async()=>{
    const provider={_isProvider:true,getNetwork:async()=>({chainId:100})};
    const wallet=signer.connect(provider as any);
    const contract={
      address:'0x'+'44'.repeat(20),signer:wallet,provider,
      interface:new ethers.utils.Interface(['function registerAccount(string)']),
      connect:(wrapped:ethers.Signer)=>({signer:wrapped}),
    } as unknown as ethers.Contract;
    const record={phase:'intent'};
    const release=vi.fn();mocks.lock.mockReturnValue(release);mocks.start.mockReturnValue(record);
    mocks.transition.mockReturnValue({...record,phase:'aborted'});
    mocks.execute.mockImplementation(async (_contract,_method,_args,options)=>{
      if(options.dryRun){
        expect(options.sponsored).toBeUndefined();
        return {success:true};
      }
      expect(typeof options.sponsored).toBe('function');
      expect(options.sponsored()).toBeUndefined();
      return {success:false,error:'mocked stop before send'};
    });
    const result=await executeTx(contract,'registerAccount',['probe_agent'],{directOnly:true});
    expect(result.success).toBe(false);
    expect(mocks.execute).toHaveBeenCalledTimes(2);
    expect(mocks.start).toHaveBeenCalledWith(100,wallet.address,expect.objectContaining({to:contract.address,value:'0'}));
    expect(mocks.transition).toHaveBeenCalledWith(record,{type:'abort'});
    expect(mocks.recovery).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledTimes(1);
  });
});
