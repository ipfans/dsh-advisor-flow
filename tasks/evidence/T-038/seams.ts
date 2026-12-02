import type { Context } from '@deepseek-ai/cordis';
import type { Agent } from '@deepseek-ai/dsh-agent';
import type { GenerateOptions, Message } from '@deepseek-ai/dsh-llm';
import type { ToolDefinition, ToolExecution, ToolExecutionResult, PreToolDecision, PostToolDecision } from '@deepseek-ai/dsh-tools';
import type { CommandDefinition } from '@deepseek-ai/dsh-commands';
import '@deepseek-ai/dsh-plan-mode';
import '@deepseek-ai/dsh-system-prompt';
import '@deepseek-ai/dsh-session';
declare const ctx: Context;
declare const agent: Agent;
declare const tool: ToolDefinition;
const messages: Message[] = agent.session.deriveMessages();
const current = agent.model.current();
if(current) {
 const options: GenerateOptions = {provider:current.provider,model:current.model,messages};
 ctx.llm.stream(options);
}
ctx.tools.register(tool);
ctx.systemPrompt.section({name:'advisor-flow:compatibility',order:5,text:'Advisor guidance'});
ctx.planMode.get(agent);
ctx.planMode.set(agent,true);
ctx.sessions.get(agent.session.id);
const cwd: string | undefined = agent.session.header.cwd;
const parent = agent.session.header.origin === 'subagent' ? agent.session.header.parentSession : undefined;
ctx.on('tools/pre-execute',async(exec:ToolExecution,next:()=>Promise<PreToolDecision>)=>next(),{global:true});
ctx.on('tools/post-execute',async(exec:ToolExecution,result:Readonly<ToolExecutionResult>,next:()=>Promise<PostToolDecision>)=>{
 if(!result.isError && typeof result.value==='object' && result.value!==null && !Array.isArray(result.value)) { const approved=result.value.approved===true; }
 return next();
},{global:true});
ctx.on('tools/result',(exec:Readonly<ToolExecution>,result:Readonly<ToolExecutionResult>)=>undefined,{global:true});
ctx.on('session/event',(session,event)=>{if(event.type==='plan/mode'){const active:boolean=event.data.active;}},{global:true});
ctx.on('agent/turn-stopping',async({agent,turn,signal})=>{agent.model.current();},{global:true});
const command:CommandDefinition={name:'advisor',description:'Advisor controls',handler:({agent,rawInput,signal})=>({kind:'success',text:agent.session.id})};
ctx.commands.register(command);

import '@deepseek-ai/dsh-subagent';
for (const event of agent.session.snapshotEvents()) {
 if (event.type === 'subagent/catalog') {
  const child = ctx.sessions.get(event.data.childId);
  child?.snapshotEvents();
 }
}
