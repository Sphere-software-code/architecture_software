// Shows an IFC model in 3D in <div id="ifc" data-url>: web-ifc reads the file (WebAssembly), three.js draws it.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { IfcAPI } from 'web-ifc';

const el = document.getElementById('ifc');
if (el) start(el);

async function start(el) {
  const msg = el.querySelector('.viewer-msg');
  const say = (t) => { if (msg) msg.textContent = t; };
  try {
    say('Downloading the model…');
    const res = await fetch(el.dataset.url);
    if (!res.ok) throw new Error(`download failed (${res.status})`);
    const data = new Uint8Array(await res.arrayBuffer());
    say('Reading the model…');
    const api = new IfcAPI();
    api.SetWasmPath('/viewer/', true);
    await api.Init();
    const model = api.OpenModel(data, { COORDINATE_TO_ORIGIN: true });
    const schema = api.GetModelSchema(model);
    const group = new THREE.Group();
    const materials = new Map();
    let parts = 0;
    api.StreamAllMeshes(model, (mesh) => {
      for (let i = 0; i < mesh.geometries.size(); i++) {
        const pg = mesh.geometries.get(i);
        const g = api.GetGeometry(model, pg.geometryExpressID);
        const v = api.GetVertexArray(g.GetVertexData(), g.GetVertexDataSize());
        const idx = api.GetIndexArray(g.GetIndexData(), g.GetIndexDataSize());
        g.delete();
        if (!idx.length) continue;
        const pos = new Float32Array(v.length / 2), nor = new Float32Array(v.length / 2);
        for (let k = 0, j = 0; k < v.length; k += 6, j += 3) {
          pos[j] = v[k]; pos[j + 1] = v[k + 1]; pos[j + 2] = v[k + 2];
          nor[j] = v[k + 3]; nor[j + 1] = v[k + 4]; nor[j + 2] = v[k + 5];
        }
        const geom = new THREE.BufferGeometry();
        geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        geom.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
        geom.setIndex(new THREE.BufferAttribute(idx, 1));
        const c = pg.color, key = `${c.x},${c.y},${c.z},${c.w}`;
        let m = materials.get(key);
        if (!m) {
          m = new THREE.MeshLambertMaterial({ color: new THREE.Color(c.x, c.y, c.z), transparent: c.w < 1, opacity: c.w, side: THREE.DoubleSide, depthWrite: c.w >= 1 });
          materials.set(key, m);
        }
        const obj = new THREE.Mesh(geom, m);
        obj.matrixAutoUpdate = false;
        obj.matrix.fromArray(pg.flatTransformation);
        group.add(obj);
        parts++;
      }
    });
    api.CloseModel(model);
    if (!parts) throw new Error('the file has no shapes to draw');

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#f4f3f1');
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8a8a, 2.4));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(0.6, 1, 0.8);
    scene.add(sun, group);
    group.updateMatrixWorld(true);
    // Frame the bulk of the model: a stray far-off point (a site marker, an empty placement) shouldn't shrink it.
    const centres = group.children.map((o) => new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3()));
    const pick = (axis, q) => { const v = centres.map((c) => c[axis]).sort((a, b) => a - b); return v[Math.min(v.length - 1, Math.floor(q * v.length))]; };
    const lo = new THREE.Vector3(pick('x', 0.05), pick('y', 0.05), pick('z', 0.05)), hi = new THREE.Vector3(pick('x', 0.95), pick('y', 0.95), pick('z', 0.95));
    const box = new THREE.Box3();
    for (const o of group.children) {
      const b = new THREE.Box3().setFromObject(o), c = b.getCenter(new THREE.Vector3());
      const pad = hi.clone().sub(lo).multiplyScalar(0.5);
      if (c.x >= lo.x - pad.x && c.x <= hi.x + pad.x && c.y >= lo.y - pad.y && c.y <= hi.y + pad.y && c.z >= lo.z - pad.z && c.z <= hi.z + pad.z) box.union(b);
    }
    if (box.isEmpty()) box.setFromObject(group);
    const size = box.getSize(new THREE.Vector3()).length() || 10;
    const centre = box.getCenter(new THREE.Vector3());

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    const camera = new THREE.PerspectiveCamera(45, 1, size / 2000, size * 50);
    camera.position.copy(centre).add(new THREE.Vector3(0.7, 0.55, 0.9).multiplyScalar(size));
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(centre);
    const render = () => renderer.render(scene, camera);
    controls.addEventListener('change', render);
    controls.update();
    const fit = () => {
      const w = el.clientWidth, h = el.clientHeight;
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      render();
    };
    msg?.remove();
    el.append(renderer.domElement);
    new ResizeObserver(fit).observe(el);
    fit();
    const info = document.createElement('div');
    info.className = 'viewer-extra';
    info.textContent = `${schema} · ${parts.toLocaleString()} shapes`;
    el.after(info);
  } catch (e) {
    say(`Could not show this model: ${e?.message ?? e}`);
  }
}
