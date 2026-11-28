import { parser as javascript } from '@lezer/javascript';
import { parser as python } from '@lezer/python';

const parsers = new Map([
  ['python', python],
  ['javascript', javascript],
  ['javascriptreact', javascript.configure({ dialect: 'jsx' })],
  ['typescript', javascript.configure({ dialect: 'ts' })],
  ['typescriptreact', javascript.configure({ dialect: 'ts jsx' })],
]);

export function findDiagrams(source, language) {
  const parser = parsers.get(language);
  if (!parser || !/(?:`{3,}|~{3,})[ \t]*mermaid\b/i.test(source)) return [];

  const offsets = [0];
  for (const match of source.matchAll(/\n/g)) offsets.push(match.index + 1);
  const diagrams = [];
  const lineComments = [];

  parser.parse(source).iterate({
    enter(node) {
      if (language === 'python' && isDocstringScope(node)) {
        const literal = firstStringStatement(node.node);
        if (literal) {
          const raw = source.slice(literal.from, literal.to);
          const quote = /^(?:[ru])?("""|''')/i.exec(raw)?.[1];
          if (quote && raw.endsWith(quote)) {
            collectFences(raw.split(/\r?\n/).slice(1, -1), lineAt(offsets, literal.from) + 1, diagrams);
          }
        }
      }

      if (node.name === 'Comment' || node.name === 'LineComment') {
        const line = lineAt(offsets, node.from);
        if (!source.slice(offsets[line], node.from).trim()) {
          const prefixLength = node.name === 'Comment' ? 1 : 2;
          const body = source.slice(node.from + prefixLength, node.to).replace(/^[ \t]/, '');
          lineComments.push({ line, body });
        }
        return false;
      }

      if (node.name === 'BlockComment') {
        const raw = source.slice(node.from, node.to);
        if (raw.endsWith('*/')) {
          const lines = raw.split(/\r?\n/).slice(1, -1);
          const cleaned = lines.map((line) => line.replace(/^[ \t]*\*[ \t]?/, ''));
          collectFences(cleaned, lineAt(offsets, node.from) + 1, diagrams);
        }
        return false;
      }
    },
  });

  let start = 0;
  while (start < lineComments.length) {
    let end = start + 1;
    while (end < lineComments.length && lineComments[end].line === lineComments[end - 1].line + 1) end++;
    collectFences(lineComments.slice(start, end).map(({ body }) => body), lineComments[start].line, diagrams);
    start = end;
  }

  return diagrams.sort((left, right) => left.startLine - right.startLine);
}

function isDocstringScope(node) {
  if (node.name === 'Script') return true;
  if (node.name !== 'Body') return false;
  const parent = node.node.parent?.name;
  return parent === 'FunctionDefinition' || parent === 'ClassDefinition';
}

function firstStringStatement(scope) {
  let statement = scope.firstChild;
  while (statement && (statement.name === 'Comment' || statement.name === ':')) {
    statement = statement.nextSibling;
  }
  if (statement?.name !== 'ExpressionStatement') return undefined;

  let expression = statement.firstChild;
  if (expression?.nextSibling) return undefined;
  while (expression?.name === 'ParenthesizedExpression') {
    const child = expression.firstChild?.nextSibling;
    if (child?.nextSibling?.name !== ')' || child.nextSibling.nextSibling) return undefined;
    expression = child;
  }
  return expression?.name === 'String' ? expression : undefined;
}

function lineAt(offsets, offset) {
  let low = 0;
  let high = offsets.length;
  while (low + 1 < high) {
    const middle = Math.floor((low + high) / 2);
    if (offsets[middle] <= offset) low = middle;
    else high = middle;
  }
  return low;
}

function collectFences(lines, firstLine, diagrams) {
  let fence;
  for (const [index, line] of lines.entries()) {
    const match = /^[ \t]*(`{3,}|~{3,})([^`~]*)$/.exec(line);
    if (!match) continue;
    const [, marker, info] = match;
    if (!fence) {
      fence = { marker, start: index, mermaid: info.trim().toLowerCase() === 'mermaid' };
      continue;
    }
    if (marker[0] !== fence.marker[0] || marker.length < fence.marker.length || info.trim()) continue;

    if (fence.mermaid) {
      const body = lines.slice(fence.start + 1, index);
      const indent = body.reduce((minimum, line) => line.trim()
        ? Math.min(minimum, /^[ \t]*/.exec(line)[0].length) : minimum, Infinity);
      if (Number.isFinite(indent)) {
        const code = body.map((line) => line.slice(indent)).join('\n').trim();
        diagrams.push({ code, startLine: firstLine + fence.start, endLine: firstLine + index });
      }
    }
    fence = undefined;
  }
}
