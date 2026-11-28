import * as vscode from 'vscode';
import { findDiagrams } from './comments.mjs';
import { fitDiagram, imageData } from './render.mjs';
import { MermaidRenderer } from './renderer-view.mjs';

const languages = ['python', 'javascript', 'javascriptreact', 'typescript', 'typescriptreact'];
const selectors = ['file', 'untitled', 'vscode-remote'].flatMap((scheme) =>
  languages.map((language) => ({ language, scheme })),
);
const previewCommand = 'docstringMermaid.preview';

export function activate(context) {
  const renderer = new MermaidRenderer(context);
  const documents = new WeakMap();
  const rendered = new Map();
  const hiddenSource = vscode.window.createTextEditorDecorationType({
    color: 'transparent',
    rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
  });
  const diagramImages = vscode.window.createTextEditorDecorationType({
    rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
  });
  let panel;
  let refreshTimer;
  let disposed = false;

  function diagramsFor(document) {
    const cached = documents.get(document);
    if (cached?.version === document.version) return cached.diagrams;

    const diagrams = findDiagrams(document.getText(), document.languageId);
    documents.set(document, { version: document.version, diagrams });
    return diagrams;
  }

  function requestImage(code) {
    const theme = vscode.window.activeColorTheme.kind;
    const dark = theme === vscode.ColorThemeKind.Dark || theme === vscode.ColorThemeKind.HighContrast;
    const key = `${dark}:${code}`;
    const cached = rendered.get(key);
    if (cached) return cached;
    const entry = {};
    rendered.set(key, entry);
    entry.result = renderer.render(code, dark).then((image) => {
      entry.image = image;
    }, (error) => {
      entry.error = error instanceof Error ? error.message : String(error);
    }).then(() => {
      if (rendered.size > 64) {
        for (const [oldest, candidate] of rendered) {
          if (oldest === key || (!candidate.image && !candidate.error)) continue;
          rendered.delete(oldest);
          break;
        }
      }
      if (entry.image && !disposed) refreshAll();
      return entry;
    });
    return entry;
  }

  function refresh(editor) {
    const { document } = editor;
    if (!languages.includes(document.languageId)) return;

    const sourceRanges = [];
    const images = [];
    const settings = vscode.workspace.getConfiguration('docstringMermaid', document);
    if (settings.get('inline', true)) {
      const widthLimit = settings.get('maxWidth', 780);
      const { lineHeight, fontSize } = editorMetrics(document);
      const views = editor.visibleRanges;
      for (const diagram of diagramsFor(document)) {
        const viewIndex = views.findIndex((range) => touchesLines(range, diagram));
        if (viewIndex < 0 || editor.selections.some((selection) => touchesLines(selection, diagram))) continue;
        const view = views[viewIndex];
        const crossesFold = (viewIndex > 0 && view.start.line > diagram.startLine)
          || (viewIndex + 1 < views.length && view.end.line < diagram.endLine);
        if (crossesFold) continue;

        const { image } = requestImage(diagram.code);
        if (!image) continue;

        // Decorations use the footprint of the existing fence and its contents.
        const heightLimit = (diagram.endLine - diagram.startLine + 1) * lineHeight - 2;
        const anchorLine = Math.max(diagram.startLine, view.start.line);
        const skipPixels = (anchorLine - diagram.startLine) * lineHeight;
        const fitted = fitDiagram(image, widthLimit, heightLimit, skipPixels);
        if (!fitted && skipPixels === 0) continue;

        const first = document.lineAt(diagram.startLine);
        const last = document.lineAt(diagram.endLine);
        sourceRanges.push(new vscode.Range(first.range.start, last.range.end));
        if (!fitted) continue;

        const tabSize = Number(editor.options.tabSize) || 4;
        const indent = indentationWidth(first.text.slice(0, first.firstNonWhitespaceCharacterIndex), tabSize);
        const anchor = new vscode.Position(anchorLine, 0);
        images.push({
          range: new vscode.Range(anchor, anchor),
          renderOptions: {
            before: {
              contentIconPath: vscode.Uri.parse(fitted.data),
              width: `${fitted.width}px`,
              height: `${fitted.height}px`,
              margin: `0 calc(-${fitted.width}px - ${indent}ch) ${fontSize - fitted.height}px ${indent}ch`,
            },
          },
        });
      }
    }

    editor.setDecorations(hiddenSource, sourceRanges);
    editor.setDecorations(diagramImages, images);
  }

  function refreshAll() {
    for (const editor of vscode.window.visibleTextEditors) refresh(editor);
  }

  async function showPreview(diagram) {
    const editor = vscode.window.activeTextEditor;
    if (!diagram && editor) {
      const diagrams = diagramsFor(editor.document);
      diagram = diagrams.find((candidate) => touchesLines(editor.selection, candidate));
      if (!diagram && diagrams.length === 1) [diagram] = diagrams;
      if (!diagram && diagrams.length > 1) {
        const picked = await vscode.window.showQuickPick(diagrams.map((candidate) => ({
          label: `Line ${candidate.startLine + 1}`,
          description: candidate.code.split('\n')[0],
          diagram: candidate,
        })), { placeHolder: 'Select a Mermaid diagram' });
        if (!picked) return;
        diagram = picked.diagram;
      }
    }
    if (!diagram) {
      void vscode.window.showInformationMessage('No Mermaid diagram found in the current file.');
      return;
    }

    const { image, error } = await requestImage(diagram.code).result;
    if (!image) {
      void vscode.window.showWarningMessage(error);
      return;
    }
    if (!panel) {
      panel = vscode.window.createWebviewPanel('docstringMermaid', 'Mermaid Preview', {
        viewColumn: vscode.ViewColumn.Beside,
        preserveFocus: true,
      }, { enableScripts: false, localResourceRoots: [] });
      panel.onDidDispose(() => { panel = undefined; });
    } else {
      panel.reveal(undefined, true);
    }
    panel.webview.html = previewHtml(image);
  }

  context.subscriptions.push(
    hiddenSource,
    diagramImages,
    vscode.commands.registerCommand(previewCommand, showPreview),
    vscode.languages.registerCodeLensProvider(selectors, {
      provideCodeLenses(document) {
        return diagramsFor(document).map((diagram) => new vscode.CodeLens(document.lineAt(diagram.startLine).range, {
          title: 'Open Mermaid Preview',
          command: previewCommand,
          arguments: [diagram],
        }));
      },
    }),
    vscode.window.onDidChangeVisibleTextEditors(refreshAll),
    vscode.window.onDidChangeTextEditorSelection(({ textEditor }) => refresh(textEditor)),
    vscode.window.onDidChangeTextEditorVisibleRanges(({ textEditor }) => refresh(textEditor)),
    vscode.window.onDidChangeActiveColorTheme(refreshAll),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('editor') || event.affectsConfiguration('docstringMermaid')) refreshAll();
    }),
    vscode.workspace.onDidChangeTextDocument(({ document, contentChanges }) => {
      if (!languages.includes(document.languageId) || !contentChanges.length) return;
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(refreshAll, 120);
    }),
    { dispose() { disposed = true; clearTimeout(refreshTimer); panel?.dispose(); } },
  );
  refreshAll();
}

function touchesLines(range, diagram) {
  return range.start.line <= diagram.endLine && range.end.line >= diagram.startLine;
}

function indentationWidth(indentation, tabSize) {
  let column = 0;
  for (const char of indentation) column += char === '\t' ? tabSize - column % tabSize : 1;
  return column;
}

function editorMetrics(document) {
  const settings = vscode.workspace.getConfiguration('editor', document);
  const fontSize = settings.get('fontSize', 14);
  const configured = settings.get('lineHeight', 0);
  const defaultRatio = process.platform === 'darwin' ? 1.5 : 1.35;
  const height = configured >= 8 ? configured : fontSize * (configured || defaultRatio);
  return { lineHeight: Math.max(8, Math.round(height)), fontSize };
}

function previewHtml({ svg, width, height }) {
  return `<!DOCTYPE html>
<html lang="en">
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'">
<style>
  body { margin: 0; padding: 20px; background-color: var(--vscode-editor-background); }
  img { display: block; }
</style>
<img src="${imageData(svg)}" width="${Math.ceil(width)}" height="${Math.ceil(height)}" alt="Mermaid diagram">
</html>`;
}
