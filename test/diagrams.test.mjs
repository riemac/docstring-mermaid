import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findDiagrams } from '../src/comments.mjs';
import { fitDiagram } from '../src/render.mjs';

const sequence = [
  'sequenceDiagram',
  '    participant A as 策略网络',
  '    A->>B: process_actions(a_t)',
  '    Note over B: 更新<br/>裁剪至限位',
  '    loop 6 个物理子步',
  '        B->>C: apply_actions()',
  '    end',
].join('\n');
const fence = ['```mermaid', sequence, '```'];

test('finds module-level raw docstrings and uses exact zero-based lines with CRLF', () => {
  const source = ['# coding: utf-8', 'r"""正文', '', ...fence, '', '其他说明', '"""'].join('\n');
  const [diagram] = findDiagrams(source.replaceAll('\n', '\r\n'), 'python');
  assert.deepEqual(diagram, { startLine: 3, endLine: 11, code: sequence });
});

test('finds class and async function docstrings following comments', () => {
  const source = [
    'class Arm:', '    # docstring follows', "    '''Class documentation",
    ...fence.map((line) => line.replace(/^/gm, '    ')), "    '''",
    '    async def act(self):', '        (r"""Function documentation',
    ...fence.map((line) => line.replace(/^/gm, '        ')), '        """)',
  ].join('\n');
  const diagrams = findDiagrams(source, 'python');
  assert.equal(diagrams.length, 2);
  for (const diagram of diagrams) {
    assert.match(diagram.code, /^sequenceDiagram\n/);
    assert.match(diagram.code, /Note over B: 更新<br\/>裁剪至限位/);
  }
});

test('ignores assigned and formatted strings, later standalone strings, and other fences', () => {
  const source = [
    'r"""Docstring', '````python', ...fence, '````', '"""',
    'value = r"""', ...fence, '"""',
    'def fn():', '    f"""', ...fence.map((line) => line.replace(/^/gm, '    ')), '    """',
    '    """', ...fence.map((line) => line.replace(/^/gm, '    ')), '    """',
  ].join('\n');
  assert.deepEqual(findDiagrams(source, 'python'), []);
});

test('finds Mermaid fences in Python, JavaScript, and TypeScript comment tokens', () => {
  const asComment = (prefix) => fence.join('\n').replace(/^/gm, prefix);
  assert.equal(findDiagrams(asComment('# '), 'python')[0].code, sequence);
  assert.equal(findDiagrams(asComment('// '), 'javascript')[0].code, sequence);
  const tsx = ['/**', asComment(' * '), ' */', 'const n: number = 42;', 'const p = <p>{n}</p>;'].join('\n');
  assert.equal(findDiagrams(tsx, 'typescriptreact')[0].code, sequence);
  assert.deepEqual(findDiagrams(['# ```mermaid', '# graph LR', '', '# ```'].join('\n'), 'python'), []);
});

test('fits a cropped SVG without dropping a diagram’s original viewBox origin', () => {
  const diagram = {
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-50 -10 400 200" width="400" height="200"><text>策略网络</text></svg>',
    x: -50, y: -10, width: 400, height: 200,
  };
  const fitted = fitDiagram(diagram, 350, 150, 25);
  assert.equal(fitted.width, 300);
  assert.equal(fitted.height, 125);
  assert.match(Buffer.from(fitted.data.split(',')[1], 'base64').toString(), /viewBox="-50 23\.33[^ ]* 400 166\.66[^ ]*"/);
});

test('dedents front matter while preserving YAML and diagram indentation', () => {
  const code = ['---', 'title: Control', 'config:', '  layout: elk', '---', 'flowchart TD', '  A --> B'].join('\n');
  const source = ['def fn():', '    r"""', ...['```mermaid', code, '```'].map((line) => line.replace(/^/gm, '    ')), '    """'].join('\n');
  assert.equal(findDiagrams(source, 'python')[0].code, code);
});
