/** Native authority deployment. Dry runs prepare unsigned calldata without pinning or signing. */
import type { Argv, ArgumentsCamelCase } from 'yargs';
import { ethers } from 'ethers';
import fs from 'fs';
import { createWriteContract, createReadContract, getAbi } from '../../lib/contracts';
import { executeTx } from '../../lib/tx';
import { pinJson } from '../../lib/ipfs';
import { metadataPointerToBytes32 } from '@poa-box/core/encoding/cid';
import { query } from '../../lib/subgraph';
import { getWriteContext, confirmWrite, finishWrite } from '../../lib/command';
import { runPreflight } from '../../lib/preflight';
import { checkGasBalance as checkNativeGasBalance } from '@poa-box/core/preflight';
import { createProvider } from '../../lib/signer';
import { getNetworkByChainId } from '../../config/networks';
import { FETCH_INFRASTRUCTURE_ADDRESSES } from '../../queries/infrastructure';
import type { InfrastructureAddresses } from '../../queries/infrastructure';
import { CliError } from '../../lib/errors';
import { EXIT } from '../../lib/exit-codes';
import * as output from '../../lib/output';
import { buildDeploymentParams, deriveOrgId, signRegisterAccount, validateOrgDeployConfig, buildDeployFullOrg, buildDeployFullOrgWithZkEmail, verifyOrgDeploymentCapability, DEPLOY_FULL_ORG_GAS_LIMIT, type PreparedZkEmailDeployConfig } from '@poa-box/core/tx/org';
import { requireDeploymentModuleAddresses } from '@poa-box/core/deployment/policy';
import type { OrgDeployConfig } from '@poa-box/core/tx/org';
import { inspectGenesisDeployment, requireUnchangedGenesisDeployment } from '@poa-box/core/deployment/genesis-preflight';
import { buildOrgDeployMetadata, serializeOrgMetadata } from '@poa-box/core/metadata/org';

interface DeployArgs {
  config: string;
  'zk-email-config'?: string;
  deployer?: string;
  chain?: number;
  rpc?: string;
  'private-key'?: string;
  'dry-run'?: boolean;
  'verify-preflight'?: boolean;
  yes?: boolean;
  preflight?: boolean;
}

export const deployHandler = {
  builder: (yargs: Argv) => yargs
    .option('config', { type: 'string', demandOption: true, describe: 'Path to native authority org deploy config JSON file' })
    .option('deployer', { type: 'string', describe: 'Public deployer address for an unsigned dry run (no private key needed)' })
    .option('verify-preflight', { type: 'boolean', describe: 'With --dry-run --deployer, explicitly verify actual RPC infrastructure, unused org ID and founder registration; no pin/sign/send' })
    .option('zk-email-config', { type: 'string', describe: 'Prepared email deployment JSON: enabled, initialRoot, initialCid (bytes32). Zero root/CID leaves enabled email dormant.' })
    .example('pop org deploy --config org-deploy-config.json', 'Deploy a native authority organization')
    .example('pop org deploy --config org.json --dry-run --deployer 0xYourAddress', 'Validate and preview unsigned calldata without publishing or signing'),

  handler: async (argv: ArgumentsCamelCase<DeployArgs>) => {
    const spin = output.spinner('Preparing organization deployment...');
    spin.start();
    try {
      if (!fs.existsSync(argv.config)) throw new CliError(`Config file not found: ${argv.config}`, EXIT.USAGE, 'Generate one with: pop org deploy-config --name "My Org" --username me');
      let config: OrgDeployConfig;
      try { config = JSON.parse(fs.readFileSync(argv.config, 'utf-8')); }
      catch { throw new CliError("Config file is not readable valid JSON. Use the public organization deploy config, not a wallet or .env file.", EXIT.USAGE); }
      validateOrgDeployConfig(config);
      const { orgId, normalizedName } = deriveOrgId(config.orgName);
      const deployerUsername = config.deployerUsername || normalizedName;
      const metadata = buildOrgDeployMetadata({ description: config.description, links: config.links, ...config.metadata });
      // Encode once with placeholders before any network work to reject malformed ABI inputs.
      const placeholders = {
        orgId, metadataHash: ethers.constants.HashZero, registryAddr: ethers.constants.AddressZero,
        deployerAddress: ethers.constants.AddressZero, deployerUsername: '', regDeadline: 0, regNonce: 0, regSignature: '0x',
      };
      const iface = new ethers.utils.Interface(getAbi('OrgDeployerNew'));
      let zkConfig: PreparedZkEmailDeployConfig | undefined;
      if (argv.zkEmailConfig !== undefined) {
        try { zkConfig = JSON.parse(fs.readFileSync(argv.zkEmailConfig, 'utf8')); }
        catch { throw new CliError('Email deploy config is not readable valid JSON. Use the prepared public email configuration.', EXIT.USAGE); }
      }
      if (argv.zkEmailConfig !== undefined && (!zkConfig || typeof zkConfig !== 'object' || Array.isArray(zkConfig))) {
        throw new CliError('Email deploy configuration must be a prepared JSON object', EXIT.USAGE);
      }
      const buildIntent = (orgDeployerAddress: string, deployParams: unknown[]) => zkConfig
        ? buildDeployFullOrgWithZkEmail({ orgDeployerAddress, deployParams, zkConfig, issuanceLimits: config.issuanceLimits, orgId, orgName: config.orgName })
        : buildDeployFullOrg({ orgDeployerAddress, deployParams, issuanceLimits: config.issuanceLimits, orgId, orgName: config.orgName });
      const preview = buildIntent(ethers.constants.AddressZero, buildDeploymentParams(config, placeholders));
      iface.encodeFunctionData(preview.method, preview.args);
      const txValue = config.paymaster?.funding ? ethers.utils.parseEther(config.paymaster.funding) : undefined;
      if (txValue?.lt(0)) throw new CliError('Paymaster funding must not be negative', EXIT.USAGE);
      if (argv.verifyPreflight && (!argv.dryRun || !argv.deployer)) throw new CliError('--verify-preflight requires --dry-run and an explicit public --deployer address',EXIT.USAGE);
      if (argv.deployer && !argv.dryRun) throw new CliError('--deployer is only for unsigned dry runs; real deployments use the signer address', EXIT.USAGE);
      if (argv.deployer && !ethers.utils.isAddress(argv.deployer)) throw new CliError('Invalid --deployer address', EXIT.USAGE);
      const ctx = argv.dryRun && argv.deployer ? null : await getWriteContext(argv, { needsOrg: false });
      const address = argv.deployer || ctx!.address;
      if (address === ethers.constants.AddressZero) throw new CliError('Deployer address must be nonzero', EXIT.USAGE);
      const chainId = ctx?.chainId ?? argv.chain ?? (process.env.POP_DEFAULT_CHAIN ? Number(process.env.POP_DEFAULT_CHAIN) : 100);
      const infra = await query<InfrastructureAddresses>(FETCH_INFRASTRUCTURE_ADDRESSES, {}, chainId);
      const orgDeployerAddr = infra.poaManagerContracts?.[0]?.orgDeployerProxy;
      const registryAddr = infra.poaManagerContracts?.[0]?.globalAccountRegistryProxy;
      if (!orgDeployerAddr) throw new CliError('Could not resolve OrgDeployer address', EXIT.INFRA);
      if (!registryAddr) throw new CliError('Could not resolve UniversalAccountRegistry address', EXIT.INFRA);
      const readinessCheck=(provider:ethers.providers.Provider)=>({
        provider,chainId,infra,orgId,founder:address,requestedUsername:config.deployerUsername,
        fallbackUsername:normalizedName,strictDeployerVersion:true,readContract:createReadContract,
      });
      if (argv.dryRun) {
        // Ordinary unsigned previews retain their no-RPC-read behavior. The
        // optional verified preview expressly performs read-only chain checks
        // with a public address, never a signing context.
        const verifiedProvider=argv.verifyPreflight ? createProvider({chainId,rpcUrl:argv.rpc}) : undefined;
        const verified=verifiedProvider ? await inspectGenesisDeployment(readinessCheck(verifiedProvider)) : undefined;
        const to=verified?.infrastructure.orgDeployer??orgDeployerAddr;
        const registry=verified?.infrastructure.accountRegistry??registryAddr;
        const params=buildDeploymentParams(config,{...placeholders,registryAddr:registry,deployerAddress:address});
        const intent=buildIntent(to,params);
        if(verifiedProvider){
          await verifyOrgDeploymentCapability(verifiedProvider,config,intent,address,txValue,{simulateMirror:true});
          await runPreflight(verifiedProvider,[checkNativeGasBalance(address,txValue?txValue.add(ethers.utils.parseEther('0.0001')):undefined)],{skip:!argv.preflight});
        }
        spin.stop();
        output.success('DRY RUN — unsigned deployment preview', {
          method:intent.method,to,orgId,orgName:config.orgName,
          metadataCid:null,gasUsed:null,gasEstimate:null,dryRun:true,
          calldata:iface.encodeFunctionData(intent.method,intent.args),value:txValue?.toString()??'0',
          metadata,deployerUsername:verified?.username??deployerUsername,
          requiresRegistrationSignature:verified?.registrationRequired??true,
          registrationRequirementVerified:Boolean(verified),
          founderRegistration:verified?(verified.registrationRequired?'available':'existing'):'unverified',
          verifiedInfrastructure:verified?{chainId,addresses:verified.infrastructure,implementations:verified.implementations,factories:verified.factories,deployerVersion:verified.deployerVersion}:null,
          bootstrap:config.bootstrap??{projects:[],tasks:[]},zkEmail:zkConfig??null,
          issuanceLimits:config.issuanceLimits??null,
          genesisSimulation:verified?'passed unsigned simulation (no registration or metadata publication)':'not-run',
          deployerCompatibility:verified?'verified read-only preflight (not a transaction guarantee)':'unverified unsigned preview',
          note:verified?'Read-only latest state and unsigned genesis simulated at the deployment gas cap; calldata still uses zero metadata hash and no registration signature. It is not the final signed transaction or deployed modules. Refresh before execution.'
            :'Preview uses zero metadata hash and no registration signature. Actual execution verifies unused organization ID and founder username before consent, publication and any needed signature.',
        });
        return;
      }
      if(ethers.utils.getAddress(await ctx!.signer.getAddress())!==ethers.utils.getAddress(address)){
        throw new CliError('Deployment founder does not match the selected signing wallet.',EXIT.PRECONDITION);
      }
      const check=readinessCheck(ctx!.provider);
      const readiness=await inspectGenesisDeployment(check);
      const target=readiness.infrastructure.orgDeployer;
      const accountRegistry=readiness.infrastructure.accountRegistry;
      const unsigned=buildDeploymentParams(config,{...placeholders,registryAddr:accountRegistry,deployerAddress:readiness.founder});
      await verifyOrgDeploymentCapability(ctx!.provider,config,buildIntent(target,unsigned),readiness.founder,txValue,{simulateMirror:true});
      // The new organization cannot provide sponsorship before creation, and
      // an unrelated prior org must not fund this deployment implicitly.
      const checkGas=()=>runPreflight(ctx!.provider,[checkNativeGasBalance(address,txValue?txValue.add(ethers.utils.parseEther('0.0001')):undefined)],{skip:!argv.preflight});
      await checkGas();
      spin.stop();
      await confirmWrite(argv, {
        org: config.orgName, orgId, chain: ctx!.networkName, deployer: `${readiness.founder} (@${readiness.username})`,
        founderRegistration: readiness.registrationRequired ? 'New username registration signature' : 'Existing verified username; no registration signature',
        paymentRoute:'Direct native gas (no prior organization sponsorship)',
        roles: `${config.roles.length} (${config.roles.map(r => r.name).join(', ')})`,
        groups: (config.groups || []).length,
        votingClasses: config.hybridVoting.classes.map(c => `${c.strategy} ${c.slicePct}%`).join(' + '),
        paymasterFunding: config.paymaster?.funding ? `${config.paymaster.funding} ${getNetworkByChainId(chainId)?.nativeCurrency.symbol ?? 'ETH'}` : undefined,
        autoUpgrade: String(config.autoUpgrade ?? true),
        bootstrapProjects: config.bootstrap?.projects.length, bootstrapTasks: config.bootstrap?.tasks.length,
        email: zkConfig ? (zkConfig.enabled ? 'enabled' : 'disabled') : undefined,
        issuanceLimits: config.issuanceLimits === undefined ? 'Not specified; #194 defaults to zero until governance sets limits' : JSON.stringify(config.issuanceLimits),
      }, { destructive: true, actionLabel: 'About to DEPLOY a new organization' });
      // An interactive pause may invalidate the reviewed facts. Re-check
      // them before irreversible publication, then once more before signing.
      requireUnchangedGenesisDeployment(readiness,await inspectGenesisDeployment(check));
      await verifyOrgDeploymentCapability(ctx!.provider,config,buildIntent(target,unsigned),readiness.founder,txValue,{simulateMirror:true});
      await checkGas();
      const metaCid=await pinJson(serializeOrgMetadata(metadata));
      let metadataHash:string;
      try{metadataHash=metadataPointerToBytes32(metaCid);}
      catch{throw new CliError('Metadata publication returned an invalid or zero pointer; no deployment transaction or registration signature was created.',EXIT.INFRA,
        'Inspect the metadata publication service before retrying.');}
      let regDeadline=0,regNonce:ethers.BigNumberish=0,regSignature='0x',registrationUsername='';
      try{
        requireUnchangedGenesisDeployment(readiness,await inspectGenesisDeployment(check));
        await verifyOrgDeploymentCapability(ctx!.provider,config,buildIntent(target,unsigned),readiness.founder,txValue,{simulateMirror:true});
        if(readiness.registrationRequired){
          regNonce=readiness.registrationNonce!;
          regDeadline=Math.floor(Date.now()/1000)+900;
          registrationUsername=readiness.username;
          regSignature=await signRegisterAccount(ctx!.signer,{
            registryAddress:accountRegistry,chainId,user:readiness.founder,username:registrationUsername,nonce:regNonce,deadline:regDeadline,
          });
        }
      }catch(error){
        if(error instanceof CliError)throw new CliError(error.message,error.code,
          'Public metadata was already pinned as '+metaCid+'. Inspect the current state before retrying.');
        throw new CliError('Registration preparation failed before any deployment transaction.',EXIT.PRECONDITION,
          'Public metadata was already pinned as '+metaCid+'. Inspect the selected wallet before retrying.');
      }
      const params=buildDeploymentParams(config,{orgId,metadataHash,registryAddr:accountRegistry,deployerAddress:readiness.founder,
        deployerUsername:registrationUsername,regDeadline,regNonce,regSignature});
      const intent=buildIntent(target,params);
      const contract=createWriteContract(target,'OrgDeployerNew',ctx!.signer);
      const result=await executeTx(contract,intent.method,intent.args,{dryRun:false,directOnly:true,gasLimit:DEPLOY_FULL_ORG_GAS_LIMIT,value:txValue});
      if(!result.success)result.suggestion=(result.suggestion?result.suggestion+' ':'')+
        'Public deployment metadata was already pinned as '+metaCid+'. Inspect transaction/recovery status before retrying.';
      let founderUsernameReadiness='unavailable';
      if(result.success){
        // The current factory does not enforce a pre-existing username at
        // inclusion. Do not turn a confirmed deployment into a false failure,
        // but report whether the expected founder name was actually observed.
        try{
          const registry=createReadContract(accountRegistry,'UniversalAccountRegistry',ctx!.provider);
          const current=await registry.getUsername(readiness.founder);
          const owner=await registry.getAddressOfUsername(readiness.username);
          founderUsernameReadiness=typeof current==='string'&&current.toLowerCase()===readiness.username.toLowerCase()
            &&ethers.utils.getAddress(owner)===readiness.founder?'verified':'mismatch';
        }catch{/* Unavailable readback must remain explicit. */}
      }
      const deployed = result.logs?.find(row => row.name === 'OrgDeployed')?.args;
      const deploymentModules = deployed ? Object.fromEntries(['membershipAuthority', 'executor', 'hybridVoting', 'directDemocracyVoting', 'taskManager', 'participationToken', 'paymentManager', 'educationHub']
        .map(key => [key, deployed[key]])) : {};
      let moduleReadiness = 'unavailable';
      try { requireDeploymentModuleAddresses(deploymentModules, ['membershipAuthority', 'executor', 'hybridVoting', 'directDemocracyVoting', 'taskManager']); moduleReadiness = 'ready'; }
      catch { /* Successful receipt remains successful; absent module evidence stays explicit. */ }
      finishWrite(result, {
        successMsg: 'Organization deployed',
        fields: { orgId, orgName: config.orgName, metadataCid: metaCid, gasUsed: result.gasUsed, nextStep: `pop org status --org ${orgId}`,
          deploymentModules, moduleReadiness, founderUsername:readiness.username, founderUsernameReadiness, emailReadiness: zkConfig?.enabled ? 'requires-indexed-verification' : 'not-requested' },
      });
    } catch (err: any) {
      spin.stop();
      if (err instanceof CliError) { output.error(err.message, { suggestion: err.suggestion }); process.exit(err.code); }
      output.error(err?.message || String(err));
      process.exit(EXIT.USAGE);
    }
  },
};
