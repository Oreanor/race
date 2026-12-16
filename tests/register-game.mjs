import { registerHooks } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import ts from 'typescript';
// Exercise the production streamer without WebGL or browser workers. Resolve
// the same aliases as Next, and compile TS parameter properties for Node.
registerHooks({ load(url, context, next) {
  if (url.startsWith(new URL('../src/', import.meta.url).href) && url.endsWith('.ts')) {
    return { format: 'module', shortCircuit: true, source: ts.transpileModule(readFileSync(new URL(url), 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText };
  }
  return next(url, context);
}, resolve(specifier, context, next) {
  if (specifier.startsWith('@/')) {
    const base = new URL('../src/' + specifier.slice(2), import.meta.url);
    for (const suffix of ['', '.ts', '.tsx', '/index.ts']) {
      const url = new URL(base.href + suffix);
      if (existsSync(url)) { try { return next(url.href, context); } catch {} }
    }
  }
  return next(specifier, context);
} });
