// Draws a DXF (or a DWG converted to DXF on the server) in <div id="cad" data-url data-font>, with a layer list
// and the viewer's own warnings, which say what it could not draw.
import { DxfViewer } from 'dxf-viewer';
import * as THREE from 'three';

const el = document.getElementById('cad');
if (el) {
  const msg = el.querySelector('.viewer-msg');
  const say = (t) => { if (msg) msg.textContent = t; };
  const warnings = new Map();
  const viewer = new DxfViewer(el, { clearColor: new THREE.Color('#ffffff'), autoResize: true, colorCorrection: true, antialias: true });
  viewer.Subscribe('message', (e) => {
    const m = e.detail?.message ?? String(e.detail);
    warnings.set(m, (warnings.get(m) ?? 0) + 1);
  });
  const PHASE = { font: 'Loading the font…', fetch: 'Downloading…', parse: 'Reading the drawing…', prepare: 'Preparing to draw…' };
  viewer.Load({
    url: el.dataset.url,
    fonts: el.dataset.font ? [el.dataset.font] : null,
    workerFactory: () => new Worker('/viewer/dxf-worker.js'),
    progressCbk: (phase, done, total) => say(phase === 'fetch' && total ? `Downloading… ${Math.round((done / total) * 100)}%` : PHASE[phase] ?? ''),
  }).then(() => {
    msg?.remove();
    const after = document.createElement('div');
    after.className = 'viewer-extra';
    const layers = [...viewer.GetLayers()].sort((a, b) => a.displayName.localeCompare(b.displayName));
    const fit = document.createElement('button');
    fit.type = 'button'; fit.className = 'btn light'; fit.textContent = 'Fit to screen';
    const bounds = viewer.GetBounds(), origin = viewer.GetOrigin();
    fit.onclick = () => bounds && viewer.FitView(bounds.minX - origin.x, bounds.maxX - origin.x, bounds.minY - origin.y, bounds.maxY - origin.y);
    after.append(fit);
    if (layers.length) {
      const d = document.createElement('details');
      d.innerHTML = `<summary>Layers (${layers.length})</summary>`;
      const list = document.createElement('div'); list.className = 'layers';
      for (const l of layers) {
        const lab = document.createElement('label');
        const box = document.createElement('input'); box.type = 'checkbox'; box.checked = true;
        box.onchange = () => viewer.ShowLayer(l.name, box.checked);
        const sw = document.createElement('span'); sw.className = 'swatch'; sw.style.background = `#${(l.color ?? 0).toString(16).padStart(6, '0')}`;
        lab.append(box, sw, document.createTextNode(l.displayName || l.name));
        list.append(lab);
      }
      d.append(list); after.append(d);
    }
    if (warnings.size) {
      const d = document.createElement('details'); d.open = true;
      d.innerHTML = '<summary>What the viewer could not draw</summary>';
      const ul = document.createElement('ul');
      for (const [m, n] of warnings) { const li = document.createElement('li'); li.textContent = n > 1 ? `${m} (x${n})` : m; ul.append(li); }
      d.append(ul); after.append(d);
    }
    el.after(after);
  }).catch((e) => say(`Could not draw this file: ${e?.message ?? e}`));
}
