import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
const version=process.argv[2];
const noPlan=process.env.DSH_NO_PLAN==='1';
const base=`/tmp/dsh-compat/npm/${version}`;
const fixture=mkdtempSync('/tmp/dsh-compat/plugin-test-');
process.env.XDG_STATE_HOME=join(fixture,'state');
const repo=join(fixture,'repo'); mkdirSync(repo);
const git=(...args)=>execFileSync('git',args,{cwd:repo,encoding:'utf8'}).trim();
git('init','-q');git('config','user.email','compat@example.invalid');git('config','user.name','Compatibility Fixture');
writeFileSync(join(repo,'tracked.txt'),'original\n');git('add','.');git('commit','-qm','baseline');
writeFileSync(join(repo,'tracked.txt'),'pre-existing dirty\n');writeFileSync(join(repo,'existing-untracked.txt'),'before\n');
if(!process.env.DSH_ADVISOR_INSTALLED) {
 mkdirSync(`${base}/plugin`,{recursive:true});
 cpSync('/workspace/dsh-advisor-flow/lib',`${base}/plugin/lib`,{recursive:true});
 writeFileSync(`${base}/plugin/package.json`,JSON.stringify({type:'module'}));
}
const require=createRequire(`${base}/package.json`);const load=name=>import(require.resolve(`@deepseek-ai/${name}`));
const {Context}=await load('cordis');
const {default:Llm,LlmAdapter}=await load('dsh-llm');
const {default:Sessions,SessionId}=await load('dsh-session');
const {default:Projections}=await load('dsh-session-projection');
const {default:SystemPrompt}=await load('dsh-system-prompt');
const {default:Tools}=await load('dsh-tools');
let Native;try{Native=await load('dsh-tool-executor-native');}catch(error){if(error.code!=='MODULE_NOT_FOUND')throw error;Native=await load('dsh-tool-registry-native');}
const {default:Agents}=await load('dsh-agent');
const {default:Loop}=await load('dsh-agent-loop');
const {default:Commands}=await load('dsh-commands');
const {default:Questions}=await load('dsh-user-questions');
const {default:Plan}=await load('dsh-plan-mode');
const advisor=await import(process.env.DSH_ADVISOR_INSTALLED ? require.resolve('dsh-advisor-flow') : `${base}/plugin/lib/index.js`);
let decision='revise';let instance;const trace=[];const requests=[];
class Adapter extends LlmAdapter {
 async resolveModel(provider,model){return {provider,id:model,name:model};}
 async *stream(options){
   assert.equal(options.purpose,undefined);assert.ok(!options.tools?.length);
   requests.push(options); trace.push('advisor:'+decision);
   const text=`Decision: ${decision}\n${decision==='proceed'?'Changes are acceptable.':'Please fix the incomplete requirements.'}`;
   yield {type:'block-start',index:0,blockType:'text'};yield {type:'text-delta',index:0,text};
   yield {type:'block-end',index:0,block:{type:'text',text}};yield {type:'usage',usage:{inputTokens:1,outputTokens:1}};yield {type:'finish',reason:{kind:'stop'}};
 }
}
const ctx=new Context();
try {
 for(const plugin of [Llm,Sessions,Projections,SystemPrompt,Tools,Native,Agents])await ctx.plugin(plugin);
 await ctx.plugin(Loop,{agents:[]});await ctx.plugin(Commands);await ctx.plugin(Questions);if(!noPlan)await ctx.plugin(Plan,{section:'Plan carefully.'});
 ctx.llm.registerAdapter(['fixture'],new Adapter());
 await ctx.plugin({...advisor.default,apply(inner,config){instance=advisor.apply(inner,config);}}, {advisor:{provider:'fixture',model:'fixture',callTimeoutMs:1000},presentation:'direct',privacy:{untrackedContent:true}});
 assert.ok(instance);
 const agent=await ctx.agentLoop.create(SessionId('plugin-test'),{provider:'fixture',model:'fixture'},{cwd:repo});
 ctx.on('user-questions/request',async request=>{trace.push('user-approval');return {answers:request.questions.map(q=>({id:q.id,selected:[q.options[0].label]}))};});
 ctx.tools.register({name:'write',description:'fixture write',parameters:{},output:{schema:{type:'boolean'},render:()=>[]},isConcurrencySafe:true,execute:async()=>{const state=instance.implementationReview.status(agent);assert.ok(state.baseline);assert.equal(state.baseline.reason,noPlan?'first-mutation':'plan-approved');trace.push('write');writeFileSync(join(repo,'new.txt'),'implementation change\n');return true;}});
 const signal=new AbortController().signal;
 if(noPlan){
  decision='proceed';
  const result=await ctx.tools.execute({agent,signal,calls:[{type:'tool-call',id:'write',name:'write',arguments:'{}'}]});
  assert.equal(result.results[0].result.value,true,JSON.stringify(result));
 }else{
 ctx.planMode.set(agent,true);agent.session.append('turn/start',{turn:0});
 const toolSet=typeof ctx.tools.resolve==='function' ? await ctx.tools.resolve({agent,modelSelection:agent.model.current(),signal}) : undefined;
 const call=(id,plan)=>({type:'tool-call',id,name:'exit_plan_mode',arguments:JSON.stringify({plan})});
 const denied=await ctx.tools.execute({agent,signal,toolSet,calls:[call('deny','# Plan\nIncomplete.')]});
 assert.ok(denied.results[0].result.isError,JSON.stringify(denied));assert.ok(!trace.includes('user-approval'));
 decision='proceed';
 const approved=await ctx.tools.execute({agent,signal,toolSet,maxParallelToolCalls:8,calls:[call('approve','# Plan\nComplete and corrected.'),{type:'tool-call',id:'write',name:'write',arguments:'{}'}]});
 assert.equal(approved.results[0].result.value?.approved,true,JSON.stringify(approved));assert.equal(approved.results[1].result.value,true,JSON.stringify(approved));
 }
 const record=instance.implementationReview.status(agent);assert.equal(record.baseline.headCommitId,git('rev-parse','HEAD'));assert.notEqual(record.baseline.snapshotId,record.baseline.headCommitId);
 const review=await instance.implementationReview.command('code-review',agent,signal);assert.equal(review.kind,'success',JSON.stringify(review));
 assert.ok(instance.implementationReview.status(agent).reviewed);
 const text=JSON.stringify(requests.at(-1));assert.ok(text.includes('new.txt'));assert.ok(text.includes(record.baseline.snapshotId));
 assert.equal(instance.config().mode,'soft');
 console.log(JSON.stringify({version,noPlan,result:'PASS',checks:noPlan?['real plugin mount without optional plan service','first mutation baseline capture','dirty and untracked snapshot','baseline code review','Advisor tool-less stream','soft default']:['real plugin mount','hard plan deny before user approval','hard plan proceed before user approval','baseline capture before later same-batch write','dirty and untracked baseline snapshot','Advisor baseline code review','Advisor tool-less stream and no purpose','soft default'],trace,fixture}));
} finally {instance?.dispose();await ctx.fiber.dispose();}
