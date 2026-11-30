import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SRC = __dirname;
const CONTINUOUS_EVENTS = new Set([
  'mousemove', 'mouseover', 'mouseenter', 'mouseleave', 'mouseout',
  'pointermove', 'pointerover', 'pointerenter', 'touchmove', 'move', 'drag', 'render',
]);
const GLOBAL_NETWORK = ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'sendBeacon', 'Image'];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

function exportedNames(file: string): string[] {
  const sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const names: string[] = [];
  sf.forEachChild((n) => {
    const exported = ts.canHaveModifiers(n) && ts.getModifiers(n)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    if (!exported) return;
    if (ts.isFunctionDeclaration(n) && n.name) names.push(n.name.text);
    if (ts.isClassDeclaration(n) && n.name) names.push(n.name.text);
    if (ts.isVariableStatement(n)) for (const d of n.declarationList.declarations) if (ts.isIdentifier(d.name)) names.push(d.name.text);
  });
  return names;
}

function findNetworkInContinuousHandlers(code: string, networkNames: string[], fileName = 'x.ts'): string[] {
  const sf = ts.createSourceFile(fileName, code, ts.ScriptTarget.Latest, true, fileName.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const banned = new Set([...GLOBAL_NETWORK, ...networkNames]);

  sf.forEachChild((n) => {
    if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier) && /(^|\/)net\//.test(n.moduleSpecifier.text)) {
      const bindings = n.importClause?.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) for (const el of bindings.elements) banned.add(el.name.text);
    }
  });

  const locals = new Map<string, ts.Node>();
  const collect = (n: ts.Node) => {
    if (ts.isFunctionDeclaration(n) && n.name && n.body) locals.set(n.name.text, n.body);
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer))) {
      locals.set(n.name.text, n.initializer.body);
    }
    ts.forEachChild(n, collect);
  };
  collect(sf);

  const identifiers = (node: ts.Node): string[] => {
    const out: string[] = [];
    const visit = (n: ts.Node) => {
      if (ts.isIdentifier(n)) out.push(n.text);
      ts.forEachChild(n, visit);
    };
    visit(node);
    return out;
  };

  const tainted = new Set<string>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const [name, body] of locals) {
      if (tainted.has(name)) continue;
      if (identifiers(body).some((id) => banned.has(id) || tainted.has(id))) {
        tainted.add(name);
        changed = true;
      }
    }
  }

  const problems: string[] = [];
  const check = (handler: ts.Node, event: string) => {
    let body: ts.Node | undefined = handler;
    if (ts.isIdentifier(handler)) {
      if (tainted.has(handler.text)) problems.push(`${event} handler ${handler.text} reaches the network`);
      return;
    }
    if (ts.isArrowFunction(handler) || ts.isFunctionExpression(handler)) body = handler.body;
    const hit = identifiers(body).find((id) => banned.has(id) || tainted.has(id));
    if (hit) problems.push(`${event} handler uses ${hit}`);
  };

  const visit = (n: ts.Node) => {
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
      const method = n.expression.name.text;
      if ((method === 'on' || method === 'once' || method === 'addEventListener') && n.arguments.length) {
        const [first, ...rest] = n.arguments;
        if (ts.isStringLiteral(first) && CONTINUOUS_EVENTS.has(first.text)) {
          for (const arg of rest) if (!ts.isStringLiteral(arg)) check(arg, first.text);
        }
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return problems;
}

describe('no network on continuous pointer or move events', () => {
  const netDir = join(SRC, 'lib', 'net');
  const networkNames = readdirSync(netDir).filter((f) => f.endsWith('.ts')).flatMap((f) => exportedNames(join(netDir, f)));

  it('knows which functions are network calls', () => {
    expect(networkNames).toEqual(expect.arrayContaining(['arcgisQuery', 'fetchParcelTile', 'lookupPlanning', 'searchAddresses']));
  });

  it('no mousemove-style handler in src reaches fetch or a lib/net function', () => {
    const problems = sourceFiles(SRC).flatMap((file) =>
      findNetworkInContinuousHandlers(readFileSync(file, 'utf8'), networkNames, file).map((p) => `${relative(SRC, file)}: ${p}`),
    );
    expect(problems).toEqual([]);
  });

  it('flags a mousemove handler that fetches, directly or via a local helper', () => {
    const direct = `map.on('mousemove', 'l', (e) => { fetch('/x'); });`;
    const viaHelper = `import { lookupPlanning } from './lib/net/planning';
      const go = () => lookupPlanning(1, 2, s);
      const h = () => go();
      map.on('mousemove', 'l', h);`;
    const clickOk = `map.on('click', 'l', () => { fetch('/x'); });`;
    expect(findNetworkInContinuousHandlers(direct, networkNames)).toHaveLength(1);
    expect(findNetworkInContinuousHandlers(viaHelper, networkNames)).toHaveLength(1);
    expect(findNetworkInContinuousHandlers(clickOk, networkNames)).toEqual([]);
  });
});
