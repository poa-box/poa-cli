/**
 * Read-only deployment gate for the current authority OrgDeployer. Static
 * infrastructure is selected by the host, never inferred from a registry
 * that merely answers an indexed query. No signer, pin or transaction exists
 * in this helper.
 */
import { ethers } from 'ethers';
import { createReadContract } from '../contracts';
import { CliError } from '../errors';
import { EXIT } from '../exit-codes';
import { EIP1967_BEACON_SLOT } from '../version';
import { requireSupportedDeployerVersion } from './policy';
import type { InfrastructureAddresses } from '../graph/documents/infrastructure';

type Infra = { manager:string; orgDeployer:string; orgRegistry:string; accountRegistry:string; paymasterHub:string };
type ModuleName = Exclude<keyof Infra,'manager'>;
const MODULE_TYPES:Record<ModuleName,string> = {
  orgDeployer:'OrgDeployer',orgRegistry:'OrgRegistry',accountRegistry:'UniversalAccountRegistry',paymasterHub:'PaymasterHub',
};
// Confirmed production infrastructure, including the proxy-to-manager storage
// links: POP #194/main source and read-only finalized Gnosis 50017269 /
// Arbitrum 537367058. Implementations can upgrade without replacing these
// addresses. An explicit reviewed infrastructure migration updates the pins.
const MAINNET:Record<number,Infra> = {
  100:{
    manager:'0x794fd39e75140ee1545b1b022e5486b7c863789b',
    orgDeployer:'0x1ad59e785e3aec1c53069f78becc24ecfe6a5d1c',
    orgRegistry:'0x3744b372abc41589226313f2bb1db3acaa22a854',
    accountRegistry:'0x55f72ceb09cbc1faaed734b6505b99b0a1dfa1ca',
    paymasterHub:'0xdef1038c297493c0b5f82f0cdb49e929b53b4108',
  },
  42161:{
    manager:'0xff585fae4a944cd173b19158c6fc5e08980b0815',
    orgDeployer:'0x1ad59e785e3aec1c53069f78becc24ecfe6a5d1c',
    orgRegistry:'0x7b023b9566b96616d54935ae8de80579c93f62ac',
    accountRegistry:'0x01a13c92321e9ca2c02577b92a4f8d2fdc4d8513',
    paymasterHub:'0xd6659bcafadcb9cc2f57b7ae923c7f1ca4438a11',
  },
};
// The deployed v2 and #194 candidate have the same exact namespace Layout:
// GovernanceFactory, AccessFactory, ModulesFactory, OrgRegistry, PoaManager,
// retained Hats tree slot, PaymasterHub. No getter exposes these pointers.
const BEACON_IFACE=new ethers.utils.Interface(['function implementation() view returns(address)']);
const DEPLOYER_LAYOUT = ethers.BigNumber.from(ethers.utils.id('poa.orgdeployer.storage'));
const wordSlot=(offset:number)=>ethers.utils.hexZeroPad(DEPLOYER_LAYOUT.add(offset).toHexString(),32);

export interface GenesisDeploymentReadiness {
  chainId:number; infrastructure:Infra; orgId:string; founder:string;
  username:string; registrationRequired:boolean; registrationNonce:ethers.BigNumber|null;
  deployerVersion:string; implementations:Record<ModuleName,string>; factories:{governance:string;access:string;modules:string};
}

function invalid(message:string,code:number=EXIT.PRECONDITION):never{throw new CliError(message,code);}
function nonzeroAddress(value:unknown,label:string):string{
  if(typeof value!=='string'||!ethers.utils.isAddress(value)||ethers.utils.getAddress(value)===ethers.constants.AddressZero)
    invalid('Deployment preflight: missing or invalid '+label,EXIT.INFRA);
  return ethers.utils.getAddress(value);
}
function storageAddress(word:unknown):string{
  if(typeof word!=='string'||!/^0x0{24}[0-9a-fA-F]{40}$/.test(word))invalid('Deployment preflight: malformed infrastructure storage address.');
  return nonzeroAddress('0x'+word.slice(26),'storage address');
}
function indexedInfrastructure(infra:InfrastructureAddresses,chainId:number):Infra{
  const rows=infra.poaManagerContracts??[];
  if(!rows.length)invalid('Could not resolve PoaManager deployment infrastructure',EXIT.INFRA);
  const values=rows.map(row=>({
    manager:nonzeroAddress(row.id,'PoaManager'),
    orgDeployer:nonzeroAddress(row.orgDeployerProxy,'OrgDeployer'),
    orgRegistry:nonzeroAddress(row.orgRegistryProxy,'OrgRegistry'),
    accountRegistry:nonzeroAddress(row.globalAccountRegistryProxy,'UniversalAccountRegistry'),
    paymasterHub:nonzeroAddress(row.paymasterHubProxy,'PaymasterHub'),
  }));
  const selected=values[0];
  const keys=Object.keys(selected) as (keyof Infra)[];
  if(values.some(row=>keys.some(key=>row[key]!==selected[key])))
    invalid('Indexed PoaManager infrastructure addresses disagree.',EXIT.INFRA);
  if((infra.universalAccountRegistries??[]).some(row=>nonzeroAddress(row.id,'indexed account registry')!==selected.accountRegistry)
    ||(infra.orgRegistryContracts??[]).some(row=>nonzeroAddress(row.id,'indexed organization registry')!==selected.orgRegistry))
    invalid('Indexed deployment registry sources disagree.',EXIT.INFRA);
  const pin=MAINNET[chainId];
  if(pin&&keys.some(key=>selected[key]!==ethers.utils.getAddress(pin[key])))
    invalid('Indexed deployment infrastructure does not match the reviewed mainnet chain.',EXIT.INFRA);
  return selected;
}

/** Actual UAR v4 and #194 candidate _validate: 1–64 ASCII bytes, _, -, digits,
 * case-insensitive. Do not inadvertently reject legacy valid names with the
 * narrower user-facing username preference. */
function validRegistryName(value:unknown):value is string{
  return typeof value==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(value);
}

export async function inspectGenesisDeployment(input:{
  provider:ethers.providers.Provider; chainId:number; infra:InfrastructureAddresses;
  orgId:string; founder:string; requestedUsername?:string; fallbackUsername:string;
  strictDeployerVersion?:boolean;
  /** Host's trusted read-contract factory; defaults to the standard ethers reader. */
  readContract?:typeof createReadContract;
}):Promise<GenesisDeploymentReadiness>{
  const {provider,chainId,infra,orgId,requestedUsername,fallbackUsername}=input;
  const reader=input.readContract??createReadContract;
  if(!Number.isSafeInteger(chainId)||chainId<=0||!ethers.utils.isHexString(orgId,32)||orgId===ethers.constants.HashZero)
    invalid('Invalid deployment chain or normalized organization ID.',EXIT.USAGE);
  const founder=nonzeroAddress(input.founder,'founder wallet');
  if(requestedUsername!==undefined&&requestedUsername!==''&&!validRegistryName(requestedUsername))
    invalid('Founder username must contain 1–64 ASCII letters, digits, underscores or hyphens.',EXIT.USAGE);
  let phase='selected RPC chain';
  try{
    if((await provider.getNetwork()).chainId!==chainId)invalid('RPC_CHAIN_MISMATCH — selected deployment RPC reports another chain.');
    phase='indexed infrastructure and runtime code';
    const addresses=indexedInfrastructure(infra,chainId);
    const codes=await Promise.all(Object.values(addresses).map(address=>provider.getCode(address)));
    if(codes.some(code=>typeof code!=='string'||!ethers.utils.isHexString(code)||code==='0x'))
      invalid('Deployment infrastructure has missing runtime code on the selected RPC.');
    phase='live deployment version and factories';
    const deployer=reader(addresses.orgDeployer,'OrgDeployerNew',provider);
    const deployerVersion=await deployer.VERSION();
    requireSupportedDeployerVersion(deployerVersion,{strict:input.strictDeployerVersion===true});
    const servingFactories=await deployer.factories();
    const factories={
      governance:nonzeroAddress(servingFactories?.governance??servingFactories?.[0],'governance factory'),
      access:nonzeroAddress(servingFactories?.access??servingFactories?.[1],'access factory'),
      modules:nonzeroAddress(servingFactories?.modules??servingFactories?.[2],'modules factory'),
    };
    if(new Set(Object.values(factories)).size!==3||(await Promise.all(Object.values(factories).map(factory=>provider.getCode(factory)))).some(code=>code==='0x'))
      invalid('Live OrgDeployer factory addresses are invalid or missing runtime code.');
    phase='OrgDeployer infrastructure storage pointers';
    const manager=reader(addresses.manager,'PoaManager',provider);
    const [orgSlot,managerSlot,paymasterSlot]=await Promise.all([3,4,6].map(offset=>provider.getStorageAt(addresses.orgDeployer,wordSlot(offset))));
    if(storageAddress(orgSlot)!==addresses.orgRegistry||storageAddress(managerSlot)!==addresses.manager||storageAddress(paymasterSlot)!==addresses.paymasterHub)
      invalid('Indexed infrastructure disagrees with the actual OrgDeployer registry, manager or paymaster pointers.');
    phase='active infrastructure beacons and implementations';
    const implementations={} as Record<ModuleName,string>;
    for(const [key,type] of Object.entries(MODULE_TYPES) as [ModuleName,string][]){
      const [slot,root]=await Promise.all([provider.getStorageAt(addresses[key],EIP1967_BEACON_SLOT),manager.getBeaconById(ethers.utils.id(type))]);
      const actual=storageAddress(slot),canonical=nonzeroAddress(root,type+' live manager beacon');
      if(actual!==canonical||await provider.getCode(actual)==='0x')invalid(type+' proxy beacon does not match the selected PoaManager.');
      const raw=await provider.call({to:actual,data:BEACON_IFACE.encodeFunctionData('implementation')});
      const implementation=nonzeroAddress(BEACON_IFACE.decodeFunctionResult('implementation',raw)[0],type+' active implementation');
      if(await provider.getCode(implementation)==='0x')invalid(type+' active implementation has no runtime code.');
      implementations[key]=implementation;
    }
    phase='registry owners, organization existence and founder identity';
    const orgRegistry=reader(addresses.orgRegistry,'OrgRegistry',provider);
    const accountRegistry=reader(addresses.accountRegistry,'UniversalAccountRegistry',provider);
    const [orgOwner,accountOwner,org,currentUsername]=await Promise.all([
      orgRegistry.owner(),accountRegistry.owner(),orgRegistry.orgOf(orgId),accountRegistry.getUsername(founder),
    ]);
    if(nonzeroAddress(orgOwner,'OrgRegistry owner')!==addresses.orgDeployer||nonzeroAddress(accountOwner,'account registry owner')!==addresses.manager)
      invalid('Deployment registry ownership disagrees with the actual infrastructure.');
    const exists=org?.exists??org?.[3];
    if(typeof exists!=='boolean'||(org?.exists!==undefined&&org?.[3]!==undefined&&org.exists!==org[3]))
      invalid('OrgRegistry returned an unverifiable organization existence result.');
    if(exists)invalid('An organization already exists with this normalized ID. Choose a distinct organization name; deployment will not overwrite it.');
    if(typeof currentUsername!=='string'||(currentUsername!==''&&!validRegistryName(currentUsername)))
      invalid('UniversalAccountRegistry returned an invalid founder username.');
    if(currentUsername){
      if(requestedUsername&&currentUsername.toLowerCase()!==requestedUsername.toLowerCase())
        invalid('The founder already owns a different username. Use the actual existing name or omit deployerUsername; deployment does not rename it.');
      phase='existing founder username ownership';
      const owner=nonzeroAddress(await accountRegistry.getAddressOfUsername(currentUsername),'founder username owner');
      if(owner!==founder)invalid('Founder registry username ownership is inconsistent with the selected wallet.');
      return {chainId,infrastructure:addresses,orgId,founder,username:currentUsername,registrationRequired:false,registrationNonce:null,deployerVersion,implementations,factories};
    }
    const username=requestedUsername||fallbackUsername;
    if(!validRegistryName(username))
      invalid('No existing founder username and the default is not registry-valid. Set deployerUsername to 1–64 ASCII letters, digits, underscores or hyphens.',EXIT.USAGE);
    phase='available founder username ownership';
    const owner=await accountRegistry.getAddressOfUsername(username);
    if(typeof owner!=='string'||!ethers.utils.isAddress(owner))invalid('UniversalAccountRegistry returned an unverifiable username owner.');
    if(ethers.utils.getAddress(owner)!==ethers.constants.AddressZero)
      invalid('The requested founder username is already owned by another wallet or the registration records disagree.');
    phase='fresh founder registration nonce';
    const nonce=ethers.BigNumber.from(await accountRegistry.nonces(founder));
    if(nonce.lt(0)||nonce.gt(ethers.constants.MaxUint256))invalid('Founder registration nonce is invalid.');
    return {chainId,infrastructure:addresses,orgId,founder,username,registrationRequired:true,registrationNonce:nonce,deployerVersion,implementations,factories};
  }catch(error){
    if(error instanceof CliError)throw error;
    // An RPC exception can contain a private endpoint token or request body.
    // Do not expose raw transport errors from the critical launch gate.
    throw new CliError('Read-only deployment preflight could not verify '+phase+'. Check RPC/subgraph before publication or signing.',EXIT.PRECONDITION);
  }
}

/** Refuse stale user approval or a stale registration nonce. A fresh call to
 * inspectGenesisDeployment is required; a successful check is not a lock on
 * chain state and cannot guarantee the subsequent transaction's inclusion. */
export function requireUnchangedGenesisDeployment(before:GenesisDeploymentReadiness,after:GenesisDeploymentReadiness):void{
  if(before.chainId!==after.chainId||before.orgId!==after.orgId||before.founder!==after.founder
    ||before.username!==after.username||before.registrationRequired!==after.registrationRequired
    ||before.deployerVersion!==after.deployerVersion
    ||Object.keys(before.factories).some(key=>before.factories[key as keyof typeof before.factories]!==after.factories[key as keyof typeof after.factories])
    ||Object.keys(before.implementations).some(key=>before.implementations[key as ModuleName]!==after.implementations[key as ModuleName])
    ||before.registrationNonce?.toString()!==after.registrationNonce?.toString()
    ||Object.keys(before.infrastructure).some(key=>before.infrastructure[key as keyof Infra]!==after.infrastructure[key as keyof Infra]))
    invalid('Deployment preflight changed since the reviewed state. Review the current deployment again before publishing or signing.');
}
