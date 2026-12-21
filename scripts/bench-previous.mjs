// Optional local A/B control for the two CPU probes before committing changes.
import {execFileSync} from 'node:child_process';
import {registerHooks} from 'node:module';
import ts from 'typescript';

export async function previous(path) {
  const url = new URL('../'+path+'?previous',import.meta.url).href;
  const input = execFileSync('git',['show','HEAD:'+path],{encoding:'utf8'});
  const source = ts.transpileModule(input,{compilerOptions:{
    target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,
  }}).outputText;
  const hooks=registerHooks({load(id,context,next) {
    return id===url ? {format:'module',shortCircuit:true,source} : next(id,context);
  }});
  try { return await import(url); } finally { hooks.deregister(); }
}
