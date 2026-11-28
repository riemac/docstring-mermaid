const channel = acquireVsCodeApi();
const stage = document.getElementById('stage');
let enginePromise;
let renderQueue = Promise.resolve();
let colorTheme;

function loadEngine() {
  enginePromise ??= import('mermaid').then((library) => library.default);
  return enginePromise;
}

async function render({ id, code, dark }) {
  try {
    const mermaid = await loadEngine();
    if (colorTheme !== dark) {
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        suppressErrorRendering: true,
        theme: dark ? 'dark' : 'default',
        fontFamily: 'system-ui, sans-serif',
      });
      colorTheme = dark;
    }

    const { svg } = await mermaid.render(`comment-diagram-${id}`, code, stage);
    const template = document.createElement('template');
    template.innerHTML = svg;
    const graphic = template.content.querySelector('svg');
    if (!graphic) throw new Error('Mermaid returned no SVG.');

    const { x, y, width, height } = graphic.viewBox.baseVal;
    if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) {
      throw new Error('Mermaid returned an invalid diagram size.');
    }

    graphic.style.removeProperty('width');
    graphic.style.removeProperty('height');
    graphic.style.removeProperty('max-width');
    graphic.setAttribute('width', String(width));
    graphic.setAttribute('height', String(height));
    const image = { svg: new XMLSerializer().serializeToString(graphic), x, y, width, height };
    channel.postMessage({ type: 'result', id, image });
  } catch (error) {
    channel.postMessage({ type: 'result', id, error: error instanceof Error ? error.message : String(error) });
  } finally {
    stage.replaceChildren();
  }
}

window.addEventListener('message', ({ data }) => {
  if (data?.type !== 'render' || typeof data.code !== 'string') return;
  renderQueue = renderQueue.then(() => render(data));
});
channel.postMessage({ type: 'ready' });
