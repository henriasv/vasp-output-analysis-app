/* global Chart */
(function () {
  const listEl = document.getElementById('list');
  const titleEl = document.getElementById('title');
  const metaEl = document.getElementById('meta');
  const filterEl = document.getElementById('filter');
  const globEl = document.getElementById('glob');
  const reloadBtn = document.getElementById('reload');
  const resizer = document.getElementById('sidebarResizer');
  const optR2 = document.getElementById('optR2');
  const optPre = document.getElementById('optPre');
  const canvasPbe = document.getElementById('chartPbe');
  const canvasR2 = document.getElementById('chartR2');
  const incarPbeEl = document.getElementById('incarPbe');
  const incarR2El = document.getElementById('incarR2');
  const viewerPbe = document.getElementById('viewerPbe');
  const viewerR2 = document.getElementById('viewerR2');
  const viewerPbeCaption = document.getElementById('viewerPbeCaption');
  const viewerR2Caption = document.getElementById('viewerR2Caption');
  const sizePbeEl = document.getElementById('sizePbe');
  const sizeR2El = document.getElementById('sizeR2');
  const deltaMinEl = document.getElementById('deltaMin');
  const deltaMaxEl = document.getElementById('deltaMax');
  const rangeMinPbe = document.getElementById('rangeMinPbe');
  const rangeMaxPbe = document.getElementById('rangeMaxPbe');
  const rangeMinR2 = document.getElementById('rangeMinR2');
  const rangeMaxR2 = document.getElementById('rangeMaxR2');
  const autoPbeBtn = document.getElementById('autoPbe');
  const autoR2Btn = document.getElementById('autoR2');
  const colorPbeRadios = () => Array.from(document.querySelectorAll('input[name="colorPbe"]'));
  const colorR2Radios = () => Array.from(document.querySelectorAll('input[name="colorR2"]'));

  // Debug logging helper (force-enabled)
  const DEBUG_VIEW = true;
  function dlog(...args) { try { console.log('[viewer]', ...args); } catch {} }

  // Disable all Chart.js animations globally
  if (window.Chart && Chart.defaults) {
    Chart.defaults.animation = false;
    if (Chart.defaults.animations) {
      Chart.defaults.animations.colors = false;
      Chart.defaults.animations.numbers = { type: 'number', duration: 0 };
    }
    if (Chart.defaults.transitions) {
      if (Chart.defaults.transitions.active) {
        Chart.defaults.transitions.active.animation = { duration: 0 };
      }
      if (Chart.defaults.transitions.show) {
        Chart.defaults.transitions.show.animations = { x: { duration: 0 }, y: { duration: 0 } };
      }
      if (Chart.defaults.transitions.hide) {
        Chart.defaults.transitions.hide.animations = { x: { duration: 0 }, y: { duration: 0 } };
      }
    }
  }

  /** @type {Chart | null} */
  let chartPbe = null;
  /** @type {Chart | null} */
  let chartR2 = null;
  /** @type {Array} */
  let data = [];
  /** @type {Array} */
  let filtered = [];
  /** @type {Array} */
  let currentItems = [];
  /** @type {Array<HTMLElement>} */
  let currentEls = [];
  /** @type {number} */
  let currentIndex = -1;

  async function loadData() {
    const pattern = globEl.value || localStorage.getItem('glob') || '';
    if (!pattern) {
      listEl.innerHTML = '<li>Enter a glob pattern above and press Reload.</li>';
      titleEl.textContent = 'Select a simulation';
      metaEl.textContent = '';
      destroyCharts();
      return;
    }
    const qp = pattern ? `?pattern=${encodeURIComponent(pattern)}` : '';
    const url = `/api/scan${qp}`;
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error('Failed to load scan list');
    data = await res.json();
    data.sort((a, b) => (b.mtime || 0) - (a.mtime || 0));
    filtered = data.slice();
    renderList();
  }

  function renderList() {
    const q = filterEl.value.toLowerCase();
    const items = filtered.filter(r => (r.file_display || r.file || '').toLowerCase().includes(q));
    listEl.innerHTML = '';
    currentItems = items;
    currentEls = [];
    currentIndex = items.length > 0 ? 0 : -1;
    items.forEach((r, idx) => {
      const li = document.createElement('li');
      const statusClass = r.scf_converged === 'True' ? 'converged' : (r.scf_converged === 'False' ? 'not-converged' : 'unknown');
      li.className = `sim-item ${statusClass}`;
      const when = r.mtime_iso ? new Date(r.mtime_iso).toLocaleString() : '';
      li.innerHTML = `
        <div class="sim-idx">${idx + 1}</div>
        <div>
          <div title="${r.file_full}">${r.file_display || r.file}</div>
          <div class="sim-meta">
            <span>NIONS: ${r.nions ?? 'N/A'}</span>
            <span>SCF: ${r.scf_converged}</span>
            <span>${r.wildcard || ''}</span>
            <span>${when}</span>
          </div>
        </div>`;
      li.addEventListener('click', () => {
        setActiveIndex(idx);
      });
      listEl.appendChild(li);
      currentEls.push(li);
    });
    if (currentIndex === 0 && currentEls[0]) {
      setActiveIndex(0);
    }
  }

  function setActiveIndex(idx) {
    if (idx < 0 || idx >= currentItems.length) return;
    if (currentIndex >= 0 && currentEls[currentIndex]) {
      currentEls[currentIndex].classList.remove('active');
    }
    currentIndex = idx;
    const el = currentEls[currentIndex];
    if (el) {
      el.classList.add('active');
      el.scrollIntoView({ block: 'nearest' });
    }
    const rec = currentItems[currentIndex];
    if (rec) plotRecord(rec);
  }

  function stepSelection(delta) {
    if (!currentItems.length) return;
    let next = currentIndex + delta;
    if (next < 0) next = currentItems.length - 1;
    if (next >= currentItems.length) next = 0;
    setActiveIndex(next);
  }

  function concatDE(loops) {
    const xs = [];
    const ys = [];
    let offset = 0;
    for (const arr of loops || []) {
      const len = Array.isArray(arr) ? arr.length : 0;
      for (let j = 0; j < len; j++) {
        xs.push(offset + j + 1);
        ys.push(Math.abs(arr[j]));
      }
      offset += len;
    }
    return { xs, ys };
  }

  async function plotRecord(r) {
    titleEl.textContent = r.file_display || r.file;
    metaEl.textContent = `(NIONS: ${r.nions ?? 'N/A'}; SCF: ${r.scf_converged})`;
    const qp = `?path=${encodeURIComponent(r.file_full)}`;
    const res = await fetch(`/api/de${qp}`, { cache: 'no-store' });
    if (!res.ok) { destroyCharts(); return; }
    const de = await res.json();
    const xs = de.xs || [];
    const ys = de.ys_abs || [];
    const bounds = de.loop_boundaries || [];
    // Split into PBE (loop 0) and r2SCAN (loop 1)
    const split = (xsArr, ysArr, start, end) => xsArr.slice(start, end).map((x, i) => ({ x, y: ysArr[start + i] }));
    // PBE indices: 0 .. boundary0-1
    // r2SCAN indices: boundary0 .. boundary1-1 (or end)
    const b0 = Array.isArray(bounds) && bounds.length >= 1 ? bounds[0] : xs.length;
    const b1 = Array.isArray(bounds) && bounds.length >= 2 ? bounds[1] : xs.length;
    const dsPbe = [{
      label: 'PBE',
      data: split(xs, ys, 0, b0),
      borderColor: '#2563eb',
      backgroundColor: 'rgba(37, 99, 235, 0.2)',
      borderWidth: 1.2,
      pointRadius: 0,
      tension: 0,
    }];
    let dsR2 = [];
    if (!optR2 || optR2.checked) {
      const lenR2 = Math.max(0, b1 - b0);
      const dataR2 = Array.from({ length: lenR2 }, (_, i) => ({ x: i, y: ys[b0 + i] }));
      dsR2 = [{
        label: 'r2SCAN',
        data: dataR2,
        borderColor: '#16a34a',
        backgroundColor: 'rgba(22, 163, 74, 0.2)',
        borderWidth: 1.2,
        pointRadius: 0,
        tension: 0,
      }];
    }

    renderCharts(dsPbe, dsR2);

    // Save force snapshots for delta-coloring
    r._forces_pre = Array.isArray(de.forces_pre) ? de.forces_pre : null;
    r._forces_main = Array.isArray(de.forces_main) ? de.forces_main : null;

    // Render INCAR contents
    if (incarPbeEl && incarR2El) {
      incarPbeEl.textContent = '';
      incarR2El.textContent = '';
      if (de.incar_pbe && de.incar_r2) {
        incarPbeEl.textContent = `# ${de.incar_pbe.name}\n` + (de.incar_pbe.content || '');
        incarR2El.textContent = `# ${de.incar_r2.name}\n` + (de.incar_r2.content || '');
      } else if (de.incar_single) {
        incarPbeEl.textContent = `# ${de.incar_single.name}\n` + (de.incar_single.content || '');
      }
    }

    // Auto-load OUTCAR 3D viewers for the selected simulation
    loadOutcarAndRender(viewerPbe, r, getColorMode('PBE'), viewerPbeCaption);
    if (!optR2 || optR2.checked) {
      loadOutcarAndRender(viewerR2, r, getColorMode('R2'), viewerR2Caption);
    } else if (viewerR2) {
      viewerR2.innerHTML = '';
    }
  }

  function getColorMode(which) {
    const group = which === 'PBE' ? colorPbeRadios() : colorR2Radios();
    const sel = group.find(r => r.checked);
    return sel ? sel.value : 'force';
  }

  async function loadOutcarAndRender(container, rec, colorMode, captionEl) {
    const isPbe = (container === viewerPbe);
    const role = isPbe ? 'pbe' : 'r2';
    const expected = Number.isFinite(rec.nions) ? `&expected_nions=${encodeURIComponent(rec.nions)}` : '';
    const qp = `?path=${encodeURIComponent(rec.file_full)}&role=${encodeURIComponent(role)}${expected}`;
    dlog('loadOutcarAndRender:', { role, expected_nions: rec.nions, file_full: rec.file_full, colorMode });
    let res;
    try {
      res = await fetch(`/api/outcar${qp}`, { cache: 'no-store' });
    } catch (e) {
      if (container) container.textContent = 'Failed to request OUTCAR';
      console.error(e);
      return;
    }
    if (!res.ok) {
      const msg = await res.text().catch(()=> '');
      if (container) container.textContent = `Failed to load OUTCAR${msg ? ': ' + msg : ''}`;
      return;
    }
    let out;
    try { out = await res.json(); } catch (e) { out = null; }
    try {
      // If server sent full text, parse in browser using local library
      if (out && out.text) {
        dlog('OUTCAR name:', out.name || 'unknown');
        const mod = await import('./outcar.js');
        let parsed = mod.parseOUTCAR(out.text);
        if (!parsed || !parsed.positionsCart || parsed.positionsCart.length === 0) {
          const frames = mod.parseOUTCARFrames(out.text);
          if (frames && frames.frames && frames.frames.length > 0) {
            parsed = { positionsCart: frames.frames[frames.frames.length-1].positionsCart, forces: frames.frames[frames.frames.length-1].forces };
          }
        }
        dlog('parsed OUTCAR:', { positions: parsed.positionsCart?.length || 0, forces: parsed.forces?.length || 0, species: parsed.species?.length || 0, ionsPerType: parsed.ionsPerType?.join(',') });
        await render3D(container, { positionsCart: parsed.positionsCart || [], forces: parsed.forces || [], species: parsed.species || [], ionsPerType: parsed.ionsPerType || [] }, colorMode, (out.name || rec.file_full), captionEl);
      } else {
        await render3D(container, out || {}, colorMode, rec.file_full, captionEl);
      }
    } catch (e) {
      if (container) container.textContent = 'Failed to render 3D viewer';
      console.error(e);
    }
  }

  let THREE_REF = null;
  let OrbitControlsRef = null;
  const viewerState = new WeakMap();
  let COLOR_LIB = null; // periodicColors.js
  let VDW_LIB = null;   // vdwRadii.js
  async function ensureThree() {
    if (!THREE_REF) {
      let mod;
      try {
        mod = await import('https://esm.sh/three@0.161.0');
      } catch (e) {
        mod = await import('https://unpkg.com/three@0.161.0/build/three.module.js');
      }
      THREE_REF = mod;
      let ctrl;
      try {
        ctrl = await import('https://esm.sh/three@0.161.0/examples/jsm/controls/OrbitControls.js');
        OrbitControlsRef = ctrl.OrbitControls || ctrl.default || null;
      } catch (e1) {
        try {
          ctrl = await import('https://unpkg.com/three@0.161.0/examples/jsm/controls/OrbitControls.js?module');
          OrbitControlsRef = ctrl.OrbitControls || ctrl.default || null;
        } catch (e2) {
          OrbitControlsRef = null;
        }
      }
    }
    return { THREE: THREE_REF, OrbitControls: OrbitControlsRef };
  }

  async function ensureChemLibs() {
    if (!COLOR_LIB) {
      try { COLOR_LIB = await import('./periodicColors.js'); } catch {}
    }
    if (!VDW_LIB) {
      try { VDW_LIB = await import('./vdwRadii.js'); } catch {}
    }
    return {
      getElementColor: COLOR_LIB?.getElementColor,
      getVdwRadiusAngstrom: VDW_LIB?.getVdwRadiusAngstrom,
    };
  }

  // Global resize helper to ensure viewers respond to layout changes
  function forceResizeAll() {
    try {
      document.querySelectorAll('.viewer').forEach((container) => {
        const st = viewerState.get(container);
        if (!st || !st.renderer || !st.camera) return;
        const r = container.getBoundingClientRect();
        const w = Math.max(1, Math.floor(r.width || 1));
        const h = Math.max(1, Math.floor(r.height || 1));
        st.renderer.setSize(w, h, false);
        st.camera.aspect = w / h;
        st.camera.updateProjectionMatrix();
      });
    } catch {}
  }
  try { window.addEventListener('resize', forceResizeAll, { passive: true }); } catch {}
  try {
    const roGlobal = new ResizeObserver(() => forceResizeAll());
    const contentEl = document.querySelector('.content') || document.body;
    if (contentEl) roGlobal.observe(contentEl);
  } catch {}

  function disposeContainer(container) {
    if (!container) return;
    const st = viewerState.get(container);
    if (st) {
      try { cancelAnimationFrame(st.animId); } catch {}
      try { st.controls?.dispose?.(); } catch {}
      try { st.renderer?.dispose?.(); } catch {}
      try { st.renderer?.forceContextLoss?.(); } catch {}
      try { st.resizeObs?.disconnect?.(); } catch {}
      try { if (st.resizeHandler) window.removeEventListener('resize', st.resizeHandler); } catch {}
      viewerState.delete(container);
    }
    // Remove only the WebGL canvas; keep overlay controls/captions
    const canvases = Array.from(container.querySelectorAll('canvas'));
    for (const c of canvases) {
      try {
        const gl = c.getContext('webgl');
        if (gl) gl.getExtension('WEBGL_lose_context')?.loseContext();
      } catch {}
      try { c.remove(); } catch {}
    }
  }

  async function render3D(container, frame, colorMode, fileFull, captionEl) {
    if (!container) return;
    let THREE, OrbitControls;
    try {
      ({ THREE, OrbitControls } = await ensureThree());
    } catch (e) {
      container.textContent = 'Failed to load 3D libraries';
      console.error(e);
      return;
    }
    const rect = container.getBoundingClientRect();
    const width = Math.max(1, Math.floor(rect.width || 600));
    const height = Math.max(1, Math.floor(rect.height || 600));

    // Determine atom count up front; if it changes, rebuild viewer from scratch
    const pos = frame.positions || frame.positionsCart || [];
    const frc = frame.forces || [];
    const n = pos.length;
    if (n === 0) { container.textContent = 'No atoms in OUTCAR'; return; }
    let state = viewerState.get(container);
    if (state && typeof state.count === 'number' && state.count !== n) {
      dlog('atom count changed → full dispose', { prev: state.count, next: n });
      disposeContainer(container);
      state = undefined;
    }
    // Prepare or reuse renderer/canvas to avoid creating new contexts
    state = state || viewerState.get(container);
    let renderer, scene, camera, controls;
    if (state && state.renderer) {
      try { cancelAnimationFrame(state.animId); } catch {}
      renderer = state.renderer;
      scene = state.scene;
      camera = state.camera;
      // Recreate controls to ensure correct domElement binding after reuses/overlays
      try { state.controls?.dispose?.(); } catch {}
      try {
        const ControlsCtor = OrbitControls || null;
        if (ControlsCtor) {
          controls = new ControlsCtor(camera, (renderer && renderer.domElement) ? renderer.domElement : (container || document.body));
          controls.enableDamping = true;
        } else {
          controls = { update: ()=>{}, dispose: ()=>{}, target: new THREE.Vector3() };
        }
      } catch (e) {
        console.error('Failed to re-init controls', e);
        controls = { update: ()=>{}, dispose: ()=>{}, target: new THREE.Vector3() };
      }
      // Clear scene
      try {
        const keepMesh = scene.__impostorMesh;
        const toRemove = scene.children.filter(obj => obj !== keepMesh);
        toRemove.forEach(obj => {
          if (obj.isMesh && obj !== keepMesh) {
            try { obj.geometry?.dispose?.(); } catch {}
            try { obj.material?.dispose?.(); } catch {}
          }
          scene.remove(obj);
        });
        // Ensure kept mesh is present in scene if we intend to reuse it
        if (keepMesh && !scene.children.includes(keepMesh)) {
          scene.add(keepMesh);
        }
        dlog('reusing renderer/scene');
      } catch {}
      // Ensure canvas receives interactions after reuse
      try {
        if (renderer && renderer.domElement) {
          renderer.domElement.style.pointerEvents = 'auto';
          renderer.domElement.style.touchAction = 'none';
          if (!renderer.domElement.hasAttribute('tabindex')) renderer.domElement.setAttribute('tabindex', '0');
        }
      } catch {}
    } else {
      // Reuse existing canvas if present to avoid leaking contexts
      let canvas = container.querySelector('canvas');
      if (!canvas) {
        canvas = document.createElement('canvas');
        canvas.style.display = 'block';
        try { container.insertBefore(canvas, container.firstChild || null); } catch { container.appendChild(canvas); }
      }
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power', preserveDrawingBuffer: false, depth: true, stencil: false, canvas });
      renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
      // Insert canvas beneath overlays so controls/captions stay visible
      try { container.insertBefore(renderer.domElement, container.firstChild || null); } catch { container.appendChild(renderer.domElement); }
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      renderer.domElement.style.pointerEvents = 'auto';
      renderer.domElement.style.touchAction = 'none';
      renderer.domElement.setAttribute('tabindex', '0');

      scene = new THREE.Scene();
      camera = new THREE.PerspectiveCamera(45, width/height, 0.1, 1000);
      camera.position.set(0,0,10);
      try {
        const ControlsCtor = OrbitControls || null;
        if (ControlsCtor) {
          controls = new ControlsCtor(camera, (renderer && renderer.domElement) ? renderer.domElement : (container || document.body));
          controls.enableDamping = true;
        } else {
          controls = { update: ()=>{}, dispose: ()=>{}, target: new THREE.Vector3() };
        }
      } catch (e) {
        console.error('Failed to init controls', e);
        controls = { update: ()=>{}, dispose: ()=>{}, target: new THREE.Vector3() };
      }
      // Resize hooks
      const doResize = () => {
        const r = container.getBoundingClientRect();
        const w = Math.max(1, Math.floor(r.width || 600));
        const h = Math.max(1, Math.floor(r.height || 600));
        renderer.setSize(w, h, false);
        camera.aspect = w / h; camera.updateProjectionMatrix();
      };
      const ro = (typeof ResizeObserver !== 'undefined') ? new ResizeObserver(() => doResize()) : null;
      if (ro) ro.observe(container);
      const resizeHandler = () => doResize();
      window.addEventListener('resize', resizeHandler, { passive: true });
      doResize();
      viewerState.set(container, { renderer, scene, camera, controls, animId: 0, resizeObs: ro, resizeHandler, count: n });
      state = viewerState.get(container);
    }
    renderer.setSize(width, height);

    const ambient = new THREE.AmbientLight(0xffffff, 0.6);
    const dir = new THREE.DirectionalLight(0xffffff, 0.8);
    dir.position.set(1, 1, 1);
    scene.add(ambient);
    scene.add(dir);

    // pos, frc, n already computed above

    const positions = new Float32Array(n * 3);
    const colors = new Float32Array(n * 3);
    const radii = new Float32Array(n);
    let elements = [];
    if (Array.isArray(frame.species) && Array.isArray(frame.ionsPerType)) {
      for (let si=0; si<frame.species.length; si++) {
        const sym = frame.species[si];
        const cnt = frame.ionsPerType[si] || 0;
        for (let k=0;k<cnt;k++) elements.push(sym);
      }
    } else {
      elements = new Array(n).fill('X');
    }
    let maxF = 0;
    const fmag = new Float32Array(n);
    // Compute |F| for force coloring
    for (let i=0;i<n;i++) {
      const p = pos[i];
      positions[i*3+0] = p[0];
      positions[i*3+1] = p[1];
      positions[i*3+2] = p[2];
      const f = (i < frc.length && Array.isArray(frc[i])) ? frc[i] : [0,0,0];
      const m = Math.hypot(f[0], f[1], f[2]);
      fmag[i] = m; if (m > maxF) maxF = m;
    }
    if (maxF <= 0) maxF = 1;
    // Rainbow colormap helper matching the colorbar gradient
    function colorFromT(t) {
      const clamp = (x) => Math.max(0, Math.min(1, x));
      const lerp = (a, b, u) => a + (b - a) * u;
      t = clamp(t);
      // Stops: 0:#0000ff, 0.25:#00ffff, 0.5:#00ff00, 0.75:#ffff00, 1:#ff0000
      if (t <= 0.25) {
        const u = t / 0.25; // blue -> cyan
        return [0, u, 1];
      } else if (t <= 0.5) {
        const u = (t - 0.25) / 0.25; // cyan -> green
        return [0, 1, 1 - u];
      } else if (t <= 0.75) {
        const u = (t - 0.5) / 0.25; // green -> yellow
        return [u, 1, 0];
      } else {
        const u = (t - 0.75) / 0.25; // yellow -> red
        return [1, 1 - u, 0];
      }
    }
    // Color + radii
    let sizeScale = 0.35; // default scale for element sizes; also used as base for force mode
    // Track auto ranges for UI (used by Auto buttons)
    let autoForceMin = undefined, autoForceMax = undefined;
    let autoDeltaMin = undefined, autoDeltaMax = undefined;
    if (container === viewerPbe && sizePbeEl) sizeScale = parseFloat(sizePbeEl.value) || sizeScale;
    if (container === viewerR2 && sizeR2El) sizeScale = parseFloat(sizeR2El.value) || sizeScale;
    if (colorMode === 'element') {
      const { getElementColor, getVdwRadiusAngstrom } = await ensureChemLibs();
      for (let i=0;i<n;i++) {
        const sym = elements[i] || 'X';
        const colHex = getElementColor(sym);
        const r = ((colHex>>16)&255)/255, g=((colHex>>8)&255)/255, b=(colHex&255)/255;
        colors[i*3+0]=r; colors[i*3+1]=g; colors[i*3+2]=b;
        const rad = getVdwRadiusAngstrom(sym) || 1.5;
        radii[i] = rad * sizeScale;
      }
    } else if (colorMode === 'delta') {
      // Magnitude of force difference between r2 (main) and PBE (pre)
      const rec = currentItems[currentIndex];
      let fPre = rec?._forces_pre || [];
      let fMain = rec?._forces_main || [];
      // If not available from /api/de, fetch OUTCAR texts client-side and parse
      if ((!Array.isArray(fPre) || fPre.length === 0) || (!Array.isArray(fMain) || fMain.length === 0)) {
        try {
          const mod = await import('./outcar.js');
          const roleP = 'pbe';
          const roleR = 'r2';
          const expected = Number.isFinite(rec.nions) ? `&expected_nions=${encodeURIComponent(rec.nions)}` : '';
          const qpP = `?path=${encodeURIComponent(rec.file_full)}&role=${roleP}${expected}`;
          const qpR = `?path=${encodeURIComponent(rec.file_full)}&role=${roleR}${expected}`;
          const [resP, resR] = await Promise.all([
            fetch(`/api/outcar${qpP}`, { cache: 'no-store' }),
            fetch(`/api/outcar${qpR}`, { cache: 'no-store' }),
          ]);
          const [outP, outR] = await Promise.all([resP.ok ? resP.json() : null, resR.ok ? resR.json() : null]);
          const parsedP = (outP && outP.text) ? mod.parseOUTCAR(outP.text) : null;
          const parsedR = (outR && outR.text) ? mod.parseOUTCAR(outR.text) : null;
          fPre = Array.isArray(parsedP?.forces) ? parsedP.forces : [];
          fMain = Array.isArray(parsedR?.forces) ? parsedR.forces : [];
          rec._forces_pre = fPre; rec._forces_main = fMain;
          dlog('delta: fetched client-side forces', { pre: fPre.length, main: fMain.length });
        } catch (e) { dlog('delta: failed to fetch/parse OUTCAR for forces', e); }
      }
      // Compute |ΔF|
      const del = new Float32Array(n);
      let maxD = 1e-9, minD = Infinity;
      for (let i=0;i<n;i++) {
        const a = (i < fPre.length && Array.isArray(fPre[i])) ? fPre[i] : [0,0,0];
        const b = (i < fMain.length && Array.isArray(fMain[i])) ? fMain[i] : [0,0,0];
        const dx = (b[0] || 0) - (a[0] || 0);
        const dy = (b[1] || 0) - (a[1] || 0);
        const dz = (b[2] || 0) - (a[2] || 0);
        const m = Math.hypot(dx, dy, dz);
        del[i] = m; if (m > maxD) maxD = m; if (m < minD) minD = m;
      }
      // Store auto range for delta
      autoDeltaMin = Number.isFinite(minD) ? minD : 0;
      autoDeltaMax = Number.isFinite(maxD) ? maxD : 1;
      // Apply user range if provided (from R2 inputs)
      let lo = (rangeMinR2 && rangeMinR2.value !== '' && Number.isFinite(parseFloat(rangeMinR2.value))) ? parseFloat(rangeMinR2.value) : autoDeltaMin;
      let hi = (rangeMaxR2 && rangeMaxR2.value !== '' && Number.isFinite(parseFloat(rangeMaxR2.value))) ? parseFloat(rangeMaxR2.value) : autoDeltaMax;
      if (!(Number.isFinite(lo) && lo >= 0)) lo = 0;
      if (!(Number.isFinite(hi) && hi > 0)) hi = autoDeltaMax;
      if (hi <= lo) hi = lo + 1e-9;
      // Map using rainbow colormap (low->high)
      for (let i=0;i<n;i++) {
        const t = Math.min(1, Math.max(0, (del[i] - lo) / (hi - lo)));
        const [r,g,b] = colorFromT(t);
        colors[i*3+0]=r; colors[i*3+1]=g; colors[i*3+2]=b;
        radii[i] = 0.6; // size independent of delta
      }
      // Update colorbar consistently
      if (container === viewerR2) {
        const loTxt = Number.isFinite(lo) ? lo.toExponential(2) : '0';
        const hiTxt = Number.isFinite(hi) ? hi.toExponential(2) : 'auto';
        updateBar('R2', loTxt, hiTxt);
      }
    } else {
      // Force magnitude mapping with rainbow
      let minF = Infinity, maxF2 = 0;
      for (let i=0;i<n;i++) { const m = fmag[i]; if (m < minF) minF = m; if (m > maxF2) maxF2 = m; }
      // Store auto range for force
      autoForceMin = Number.isFinite(minF) ? minF : 0;
      autoForceMax = Number.isFinite(maxF2) ? maxF2 : 1;
      // Allow user override per-viewer
      const minInput = (container === viewerPbe ? rangeMinPbe : rangeMinR2);
      const maxInput = (container === viewerPbe ? rangeMaxPbe : rangeMaxR2);
      let baseMin = Number.isFinite(minF) ? minF : 0;
      let baseMax = Number.isFinite(maxF2) ? maxF2 : 1;
      if (minInput && minInput.value !== '' && Number.isFinite(parseFloat(minInput.value))) baseMin = parseFloat(minInput.value);
      if (maxInput && maxInput.value !== '' && Number.isFinite(parseFloat(maxInput.value))) baseMax = parseFloat(maxInput.value);
      if (baseMax <= baseMin) baseMax = baseMin + 1e-12;
      const span = baseMax - baseMin;
      for (let i=0;i<n;i++) {
        const t = Math.min(1, Math.max(0, (fmag[i] - baseMin) / span));
        const [r,g,b] = colorFromT(t);
        colors[i*3+0] = r; colors[i*3+1] = g; colors[i*3+2] = b;
        // Use per-element base radius scaled by slider even in force mode
        let base = 1.5;
        if (Array.isArray(frame.species) && Array.isArray(frame.ionsPerType)) {
          const si = Math.min(i, elements.length - 1);
          const sym = elements[si] || 'X';
          const { getVdwRadiusAngstrom } = await ensureChemLibs();
          base = getVdwRadiusAngstrom ? (getVdwRadiusAngstrom(sym) || base) : base;
        }
        radii[i] = base * sizeScale;
      }
    }

    // Use impostor spheres for better visual quality & performance
    const { createImpostorMesh, updateImpostorUniforms, updateImpostorRadii } = await import('./impostor.js');
    const { setupHoverPicking } = await import('./picking.js');
    // Reuse existing impostor mesh if possible; recreate if particle count changes
    let mesh = scene.__impostorMesh;
    const recreateMesh = () => {
      try { if (mesh) { mesh.geometry?.dispose?.(); mesh.material?.dispose?.(); scene.remove(mesh); } } catch {}
      mesh = createImpostorMesh(positions, colors, radii, renderer, camera);
      scene.add(mesh);
      scene.__impostorMesh = mesh;
      dlog('created new impostor mesh', { count: n });
    };
    if (!mesh) {
      recreateMesh();
    } else {
      try {
        const posAttr = mesh.geometry.getAttribute('iPosition');
        const colAttr = mesh.geometry.getAttribute('iColor');
        const countMatches = !!posAttr && posAttr.count === n && !!colAttr && colAttr.count === n;
        if (!countMatches) {
          dlog('mesh count mismatch → recreate', { posAttrCount: posAttr?.count, colAttrCount: colAttr?.count, needed: n });
          recreateMesh();
        } else {
          // Update attributes in-place
          posAttr.array.set(positions); posAttr.needsUpdate = true;
          colAttr.array.set(colors); colAttr.needsUpdate = true;
          const ok = updateImpostorRadii(mesh, radii);
          try { if (mesh.geometry && typeof mesh.geometry.instanceCount === 'number') mesh.geometry.instanceCount = n; } catch {}
          if (!ok) recreateMesh();
          dlog('updated impostor mesh in-place', { count: n });
        }
      } catch {
        recreateMesh();
      }
    }

    // Fit camera using positions bounding sphere
    const geomTmp = new THREE.BufferGeometry();
    geomTmp.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geomTmp.computeBoundingSphere();
    const bs = geomTmp.boundingSphere;
    if (bs) {
      controls.target.copy(bs.center);
      camera.position.copy(bs.center.clone().add(new THREE.Vector3(0,0,bs.radius*3+1e-6)));
      camera.near = Math.max(0.01, bs.radius/100);
      camera.far = bs.radius*10 + 100;
      camera.updateProjectionMatrix();
    }

    function animate() {
      controls.update();
      // Keep light aligned with camera direction (headlight)
      try {
        dir.position.copy(camera.position);
        if (dir.target) {
          dir.target.position.copy(controls.target || new THREE.Vector3());
          dir.target.updateMatrixWorld();
        }
      } catch {}
      try { updateImpostorUniforms?.(mesh.material, camera, dir); } catch {}
      renderer.render(scene, camera);
      const st = viewerState.get(container);
      // Avoid stacking multiple RAF loops: only schedule next frame if this is the active one
      const id = requestAnimationFrame(animate);
      if (st) st.animId = id;
    }
    // Keep render size and camera aspect in sync with container
    function doResize() {
      const r = container.getBoundingClientRect();
      const w = Math.max(1, Math.floor(r.width || 600));
      const h = Math.max(1, Math.floor(r.height || 600));
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }
    const ro = (typeof ResizeObserver !== 'undefined') ? new ResizeObserver(() => doResize()) : null;
    if (ro) ro.observe(container);
    const resizeHandler = () => doResize();
    window.addEventListener('resize', resizeHandler, { passive: true });
    doResize();

    const stNow2 = viewerState.get(container) || {};
    stNow2.renderer = renderer; stNow2.scene = scene; stNow2.camera = camera; stNow2.controls = controls; stNow2.resizeObs = stNow2.resizeObs; stNow2.resizeHandler = stNow2.resizeHandler; stNow2.animId = 0; stNow2.count = n;
    if (Number.isFinite(autoForceMin)) stNow2.forceMin = autoForceMin;
    if (Number.isFinite(autoForceMax)) stNow2.forceMax = autoForceMax;
    if (Number.isFinite(autoDeltaMin)) stNow2.deltaAutoMin = autoDeltaMin;
    if (Number.isFinite(autoDeltaMax)) stNow2.deltaAutoMax = autoDeltaMax;
    viewerState.set(container, stNow2);
    animate();

    // Install hover picking for this viewer
    try {
      setupHoverPicking(renderer, camera, {
        getStructure: () => {
          // Construct a minimal structure representation for tooltip
          return {
            atoms: Array.from({ length: n }, (_, i) => ({
              element: elements[i] || 'X',
              cartesian: [positions[i*3+0], positions[i*3+1], positions[i*3+2]],
            })),
          };
        },
        getAttributes: () => {
          const attrs = {};
          // If in delta mode on R2 viewer, compute ΔF = |F_r2 - F_pbe| per atom with components
          const mode = (container === viewerR2) ? getColorMode('R2') : getColorMode('PBE');
          if (container === viewerR2 && mode === 'delta') {
            const rec = currentItems[currentIndex];
            const fPre = rec?._forces_pre || [];
            const fMain = rec?._forces_main || [];
            if (Array.isArray(fPre) && Array.isArray(fMain) && fPre.length === n && fMain.length === n) {
              const del = new Array(n);
              for (let i=0;i<n;i++) {
                const a = Array.isArray(fPre[i]) ? fPre[i] : [0,0,0];
                const b = Array.isArray(fMain[i]) ? fMain[i] : [0,0,0];
                del[i] = [ (b[0]||0)-(a[0]||0), (b[1]||0)-(a[1]||0), (b[2]||0)-(a[2]||0) ];
              }
              attrs['ΔF(eV/Å)'] = del;
              return attrs;
            }
          }
          if (Array.isArray(frame.forces) && frame.forces.length === n) attrs['force(eV/Å)'] = frame.forces;
          return attrs;
        },
        getAtomsMesh: () => scene.__impostorMesh,
        getMaterial: () => scene.__impostorMesh?.material,
      });
    } catch {}

    // Hide colorbar unless delta mode on r2 viewer
    // Update colorbar for current mode and viewer
    function updateBar(which, lo, hi) {
      const bar = document.getElementById(`colorbar${which}`);
      const lab = document.getElementById(`colorbar${which}Labels`);
      const inp = document.getElementById(`colorbarInputs${which}`);
      if (!bar || !lab) return;
      bar.style.display = 'block'; lab.style.display = 'flex'; if (inp) inp.style.display = 'flex';
      // rainbow gradient
      bar.style.background = 'linear-gradient(90deg, #0000ff, #00ffff, #00ff00, #ffff00, #ff0000)';
      const [leftEl, rightEl] = [lab.querySelector('.left'), lab.querySelector('.right')];
      if (leftEl) leftEl.textContent = (lo ?? '').toString();
      if (rightEl) rightEl.textContent = (hi ?? '').toString();
    }
    if (container === viewerR2 && colorMode === 'delta') {
      const loVal = (rangeMinR2 && rangeMinR2.value !== '') ? parseFloat(rangeMinR2.value) : ((deltaMinEl && deltaMinEl.value !== '') ? parseFloat(deltaMinEl.value) : 0);
      const hiVal = (rangeMaxR2 && rangeMaxR2.value !== '') ? parseFloat(rangeMaxR2.value) : ((deltaMaxEl && deltaMaxEl.value !== '') ? parseFloat(deltaMaxEl.value) : undefined);
      const loTxt = Number.isFinite(loVal) ? loVal.toExponential(2) : '0';
      const hiTxt = Number.isFinite(hiVal) ? hiVal.toExponential(2) : 'auto';
      updateBar('R2', loTxt, hiTxt);
    } else if (colorMode === 'force') {
      // For force magnitude, show min/max of |F|
      let minF3 = Infinity, maxF3 = 0;
      for (let i=0;i<n;i++) { const m = fmag[i]; if (m < minF3) minF3 = m; if (m > maxF3) maxF3 = m; }
      // Respect user-set range
      const useMin = (container === viewerPbe ? rangeMinPbe : rangeMinR2);
      const useMax = (container === viewerPbe ? rangeMaxPbe : rangeMaxR2);
      const lo = (useMin && useMin.value !== '' && Number.isFinite(parseFloat(useMin.value))) ? parseFloat(useMin.value) : (Number.isFinite(minF3) ? minF3 : 0);
      const hi = (useMax && useMax.value !== '' && Number.isFinite(parseFloat(useMax.value))) ? parseFloat(useMax.value) : (Number.isFinite(maxF3) ? maxF3 : 1);
      if (container === viewerPbe) updateBar('Pbe', lo.toExponential(2), hi.toExponential(2)); else updateBar('R2', lo.toExponential(2), hi.toExponential(2));
    } else {
      // Element mode: hide both bars
      [ 'Pbe', 'R2' ].forEach(s => { const b = document.getElementById(`colorbar${s}`); const l = document.getElementById(`colorbar${s}Labels`); const i = document.getElementById(`colorbarInputs${s}`); if (b) b.style.display = 'none'; if (l) l.style.display = 'none'; if (i) i.style.display = 'none'; });
    }

    // Set caption to filename (basename)
    if (captionEl && typeof fileFull === 'string') {
      try {
        const base = fileFull.split('/').pop();
        captionEl.textContent = base || fileFull;
      } catch { captionEl.textContent = fileFull || ''; }
    }

    // Hook color mode radio changes to re-render (clean up old handlers to avoid stacking)
    const prev = viewerState.get(container);
    const group = container === viewerPbe ? colorPbeRadios() : colorR2Radios();
    if (prev && prev.colorHandler) {
      group.forEach(r => r.removeEventListener('change', prev.colorHandler));
    }
    const applyColorModeChange = () => {
      const mode = container === viewerPbe ? getColorMode('PBE') : getColorMode('R2');
      // Re-render in place without creating new DOM outside the viewer to avoid layout shifts
      render3D(container, frame, mode, fileFull, captionEl);
    };
    group.forEach(r => r.addEventListener('change', applyColorModeChange));

    // Hook size sliders for element radii scaling, updating radii in place
    const slider = container === viewerPbe ? sizePbeEl : sizeR2El;
    if (slider) {
      if (prev && prev.sizeHandler) {
        slider.removeEventListener('input', prev.sizeHandler);
        slider.removeEventListener('change', prev.sizeHandler);
      }
      const handler = async () => {
        const s = parseFloat(slider.value) || sizeScale;
        // Recompute radii based on current color mode
        const newR = new Float32Array(n);
        if (colorMode === 'element') {
          const { getVdwRadiusAngstrom } = await ensureChemLibs();
          for (let i=0;i<n;i++) {
            const sym = elements[i] || 'X';
            const rad = getVdwRadiusAngstrom(sym) || 1.5;
            newR[i] = rad * s;
          }
        } else {
          // Force mode: still scale per-element base radii
          const { getVdwRadiusAngstrom: getVdw } = await ensureChemLibs();
          for (let i=0;i<n;i++) {
            const sym = elements[i] || 'X';
            const base = getVdw ? (getVdw(sym) || 1.5) : 1.5;
            newR[i] = base * s;
          }
        }
        updateImpostorRadii(mesh, newR);
      };
      slider.addEventListener('input', handler);
      // Ensure slider affects current render even if moved before color mode changes
      slider.addEventListener('change', handler);
      // Store handlers for cleanup on next render
      const stNow = viewerState.get(container) || {};
      stNow.sizeHandler = handler;
      stNow.colorHandler = applyColorModeChange;
      viewerState.set(container, stNow);
    }
  }

  function renderCharts(dsPbe, dsR2) {
    destroyCharts();
    const cfgCommon = {
      type: 'line',
      options: {
        responsive: true,
        maintainAspectRatio: false,
        parsing: false,
        animation: { duration: 0 },
        animations: {
          colors: false,
          x: { type: 'number', duration: 0 },
          y: { type: 'number', duration: 0 },
        },
        transitions: {
          active: { animation: { duration: 0 } },
          show: { animations: { x: { duration: 0 }, y: { duration: 0 } } },
          hide: { animations: { x: { duration: 0 }, y: { duration: 0 } } },
        },
        scales: {
          x: { type: 'logarithmic', title: { display: true, text: 'SCF step' } },
          y: { type: 'logarithmic', title: { display: true, text: '|dE|' }, ticks: {
            callback: (val) => {
              const v = Number(val);
              if (!Number.isFinite(v) || v <= 0) return '';
              const exp = Math.log10(v);
              const eRound = Math.round(exp);
              if (Math.abs(exp - eRound) < 1e-12) {
                return eRound === 0 ? '1' : `1e${eRound}`;
              }
              return '';
            },
          } },
        },
        plugins: { legend: { display: false } },
      },
    };
    const cfgPbe = { ...cfgCommon, data: { datasets: dsPbe } };
    const cfgR2 = { ...cfgCommon, data: { datasets: dsR2 }, options: {
      ...cfgCommon.options,
      scales: {
        ...cfgCommon.options.scales,
        x: { type: 'logarithmic', title: { display: true, text: 'SCF step (r2SCAN)' }, ticks: { precision: 0 } },
      },
    } };
    chartPbe = new Chart(canvasPbe.getContext('2d'), cfgPbe);
    chartR2 = new Chart(canvasR2.getContext('2d'), cfgR2);
  }

  function destroyCharts() {
    if (chartPbe) { chartPbe.destroy(); chartPbe = null; }
    if (chartR2) { chartR2.destroy(); chartR2 = null; }
  }

  filterEl.addEventListener('input', renderList);
  reloadBtn.addEventListener('click', () => {
    const val = globEl.value.trim();
    if (val) localStorage.setItem('glob', val);
    loadData().catch(err => alert(err.message));
  });

  // Persist and react to options
  function saveOpts() {
    if (optR2) localStorage.setItem('optR2', optR2.checked ? '1' : '0');
    if (optPre) localStorage.setItem('optPre', optPre.checked ? '1' : '0');
  }
  function loadOpts() {
    if (optR2) optR2.checked = (localStorage.getItem('optR2') ?? '1') === '1';
    if (optPre) optPre.checked = (localStorage.getItem('optPre') ?? '1') === '1';
  }
  loadOpts();
  if (optR2) optR2.addEventListener('change', () => { saveOpts(); if (currentIndex >= 0) setActiveIndex(currentIndex); });
  if (optPre) optPre.addEventListener('change', () => { saveOpts(); recomputeConvergence(); renderList(); if (currentIndex >= 0) setActiveIndex(currentIndex); });

  // Wire colorbar inputs and Auto buttons
  function reRenderCurrent() { if (currentIndex >= 0) setActiveIndex(currentIndex); }
  [rangeMinPbe, rangeMaxPbe, rangeMinR2, rangeMaxR2].forEach(inp => { if (inp) { inp.addEventListener('change', reRenderCurrent); inp.addEventListener('input', reRenderCurrent); } });
  if (autoPbeBtn) autoPbeBtn.addEventListener('click', () => {
    const cont = viewerPbe;
    const st = viewerState.get(cont);
    if (st && Number.isFinite(st.forceMin) && Number.isFinite(st.forceMax)) {
      if (rangeMinPbe) rangeMinPbe.value = String(st.forceMin);
      if (rangeMaxPbe) rangeMaxPbe.value = String(st.forceMax);
      reRenderCurrent();
    }
  });
  if (autoR2Btn) autoR2Btn.addEventListener('click', () => {
    const cont = viewerR2;
    const st = viewerState.get(cont);
    const mode = getColorMode('R2');
    if (mode === 'delta') {
      if (st && Number.isFinite(st.deltaAutoMin) && Number.isFinite(st.deltaAutoMax)) {
        if (rangeMinR2) rangeMinR2.value = String(st.deltaAutoMin);
        if (rangeMaxR2) rangeMaxR2.value = String(st.deltaAutoMax);
        reRenderCurrent();
      }
    } else {
      if (st && Number.isFinite(st.forceMin) && Number.isFinite(st.forceMax)) {
        if (rangeMinR2) rangeMinR2.value = String(st.forceMin);
        if (rangeMaxR2) rangeMaxR2.value = String(st.forceMax);
        reRenderCurrent();
      }
    }
  });

  function recomputeConvergence() {
    const usePre = !optPre || optPre.checked;
    filtered.forEach((r) => {
      if (!usePre) {
        // Treat only first loop (PBE); if it finished and no nonconv -> True else False/N/A
        const lm = r.loops_meta || [];
        if (lm.length >= 1) {
          const l0 = lm[0];
          r.scf_converged = (l0.finished && !l0.nonconv) ? 'True' : 'False';
        } else {
          r.scf_converged = 'N/A';
        }
      } else {
        // keep server-provided status
      }
    });
  }

  // Initialize glob input from localStorage
  globEl.value = localStorage.getItem('glob') || '';
  globEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const val = globEl.value.trim();
      if (val) localStorage.setItem('glob', val);
      loadData().catch(err => alert(err.message));
    }
  });

  // Keyboard navigation (ArrowUp/ArrowDown or ArrowLeft/ArrowRight)
  document.addEventListener('keydown', (e) => {
    const tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : '';
    if (tag === 'input' || tag === 'textarea') return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
      e.preventDefault();
      stepSelection(1);
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
      e.preventDefault();
      stepSelection(-1);
    }
  });

  // Sidebar resize logic
  (function initResize() {
    const root = document.documentElement;
    const saved = localStorage.getItem('sidebarWidthPx');
    if (saved) root.style.setProperty('--sidebar-width', `${parseInt(saved, 10)}px`);

    let dragging = false;

    function onMove(clientX) {
      const appRect = document.querySelector('.app').getBoundingClientRect();
      let w = clientX - appRect.left;
      const minW = 240;
      const maxW = Math.max(360, Math.floor(window.innerWidth * 0.7));
      w = Math.max(minW, Math.min(maxW, w));
      root.style.setProperty('--sidebar-width', `${w}px`);
    }

    function onMouseMove(e) { if (!dragging) return; onMove(e.clientX); }
    function onTouchMove(e) { if (!dragging) return; if (e.touches && e.touches[0]) onMove(e.touches[0].clientX); }
    function stop() { if (!dragging) return; dragging = false; localStorage.setItem('sidebarWidthPx', getComputedStyle(root).getPropertyValue('--sidebar-width').replace('px','').trim()); document.removeEventListener('mousemove', onMouseMove); document.removeEventListener('mouseup', stop); document.removeEventListener('touchmove', onTouchMove); document.removeEventListener('touchend', stop); }
    function start(e) { dragging = true; document.addEventListener('mousemove', onMouseMove); document.addEventListener('mouseup', stop); document.addEventListener('touchmove', onTouchMove, { passive: false }); document.addEventListener('touchend', stop); e.preventDefault(); }

    if (resizer) {
      resizer.addEventListener('mousedown', start);
      resizer.addEventListener('touchstart', start, { passive: false });
    }
  })();

  loadData().catch(err => {
    console.error(err);
    listEl.innerHTML = '<li>Failed to load data (ensure scripts/scan.json exists)</li>';
  });
})();


