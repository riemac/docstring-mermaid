import * as vscode from 'vscode';

const viewId = 'docstringMermaid.renderer';

export class MermaidRenderer {
  #view;
  #ready = false;
  #startup;
  #requestId = 0;
  #requests = new Map();

  constructor(context) {
    this.assets = vscode.Uri.joinPath(context.extensionUri, 'dist', 'renderer');
    context.subscriptions.push(vscode.window.registerWebviewViewProvider(viewId, this, {
      webviewOptions: { retainContextWhenHidden: true },
    }));
  }

  async render(code, dark) {
    await this.#start();
    if (!this.#view) throw new Error('The Mermaid renderer view closed.');
    const id = ++this.#requestId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.#finish(id, undefined, 'Mermaid rendering timed out.'), 20_000);
      this.#requests.set(id, { resolve, reject, timer });
      const message = { type: 'render', id, code, dark };
      Promise.resolve(this.#view.webview.postMessage(message)).then((delivered) => {
        if (!delivered) this.#finish(id, undefined, 'The Mermaid renderer view is unavailable.');
      }, (error) => this.#finish(id, undefined, String(error)));
    });
  }

  resolveWebviewView(view) {
    this.#view = view;
    const { webview } = view;
    webview.options = { enableScripts: true, localResourceRoots: [this.assets] };
    const messages = webview.onDidReceiveMessage((message) => {
      if (message?.type === 'ready') {
        this.#ready = true;
        if (this.#startup?.opened && view.visible) {
          void vscode.commands.executeCommand('workbench.action.closePanel');
        }
        this.#startup?.resolve();
      } else if (message?.type === 'result') {
        this.#finish(message.id, message.image, message.error);
      }
    });
    view.onDidDispose(() => {
      messages.dispose();
      this.#view = undefined;
      this.#ready = false;
      const error = 'The Mermaid renderer view closed.';
      this.#startup?.reject(new Error(error));
      for (const id of this.#requests.keys()) this.#finish(id, undefined, error);
    });

    const script = webview.asWebviewUri(vscode.Uri.joinPath(this.assets, 'renderer.js'));
    webview.html = `<!DOCTYPE html>
<html lang="en">
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${webview.cspSource}; style-src 'unsafe-inline' ${webview.cspSource}; img-src data:; font-src ${webview.cspSource} data:; base-uri 'none'">
<style>#stage { position: absolute; left: -10000px; width: 1200px; }</style>
<div id="stage" aria-hidden="true"></div>
<script type="module" src="${script}"></script>
</html>`;
  }

  #start() {
    if (this.#ready) return Promise.resolve();
    if (this.#startup) return this.#startup.promise;

    let resolve;
    let reject;
    const ready = new Promise((onReady, onError) => { resolve = onReady; reject = onError; });
    const timer = setTimeout(() => reject(new Error('The Mermaid renderer could not start.')), 8_000);
    const promise = ready.finally(() => {
      clearTimeout(timer);
      this.#startup = undefined;
    });
    this.#startup = { promise, resolve, reject, opened: !this.#view };
    if (!this.#view) {
      Promise.resolve(vscode.commands.executeCommand(`${viewId}.focus`, { preserveFocus: true })).catch(reject);
    }
    return promise;
  }

  #finish(id, image, error) {
    const request = this.#requests.get(id);
    if (!request) return;
    this.#requests.delete(id);
    clearTimeout(request.timer);
    if (image) request.resolve(image);
    else request.reject(new Error(error ?? 'Mermaid returned no image.'));
  }
}
