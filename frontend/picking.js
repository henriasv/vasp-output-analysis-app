import { pickImpostorAtomAt } from './impostor.js';

export function setupHoverPicking(renderer, camera, options) {
  const { getStructure, getAttributes, getAtomsMesh, getMaterial } = options;
  const tooltip = document.getElementById('tooltip');
  if (!renderer || !camera || !tooltip) return;

  function setSelectedIndex(idx) {
    const mat = getMaterial && getMaterial();
    if (mat && mat.uniforms && mat.uniforms.uSelectedIndex) {
      mat.uniforms.uSelectedIndex.value = idx;
    }
  }

  let rafPending = false;
  let lastIdx = -1;
  let lastX = 0, lastY = 0;
  const onMove = (event) => {
    lastX = event.clientX; lastY = event.clientY;
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => {
      rafPending = false;
      const hoverEnabled = document.getElementById('enableHover')?.checked;
      if (!hoverEnabled) { tooltip.hidden = true; setSelectedIndex(-1); lastIdx = -1; return; }
      const structure = getStructure && getStructure();
      if (!structure) { tooltip.hidden = true; setSelectedIndex(-1); lastIdx = -1; return; }
      const mesh = getAtomsMesh && getAtomsMesh();
      if (!mesh) { tooltip.hidden = true; setSelectedIndex(-1); lastIdx = -1; return; }
      const rect = renderer.domElement.getBoundingClientRect();
      const atomIdx = pickImpostorAtomAt(mesh, camera, renderer, lastX, lastY, rect);
      if (atomIdx >= 0) {
        if (atomIdx !== lastIdx) {
          const atom = structure.atoms[atomIdx];
          const pos = atom.cartesian;
          const attrs = getAttributes && getAttributes();
          const lines = [
            `${atom.element} (#${atomIdx+1})`,
            `r = [${pos.map(v=>v.toFixed(3)).join(', ')}] Å`,
          ];
          const preferredOrder = ["ΔF(eV/Å)", "force(eV/Å)", "velocity(Å/fs)", "magmom(μB)", "position(cart)"];
          const keys = Object.keys(attrs || {})
            .filter(k => Array.isArray(attrs[k]))
            .sort((a,b)=>preferredOrder.indexOf(a)-preferredOrder.indexOf(b));
          for (const key of keys) {
            if (key === 'position(cart)') continue;
            const arr = attrs[key];
            if (!arr || atomIdx >= arr.length) continue;
            const val = arr[atomIdx];
            if (Array.isArray(val)) {
              const mag = Math.hypot.apply(null, val);
              const comp = val.map(v => Number.isFinite(v) ? v.toFixed(3) : String(v)).join(', ');
              lines.push(`${key} = [${comp}]${Number.isFinite(mag) ? ` (|·|=${mag.toFixed(3)})` : ''}`);
            } else if (Number.isFinite(val)) {
              lines.push(`${key} = ${val.toFixed(3)}`);
            } else if (val != null) {
              lines.push(`${key} = ${String(val)}`);
            }
          }
          tooltip.innerHTML = lines.join('<br/>' );
          setSelectedIndex(atomIdx);
          lastIdx = atomIdx;
        }
        tooltip.style.left = `${lastX + 12}px`;
        tooltip.style.top = `${lastY + 12}px`;
        tooltip.hidden = false;
      } else {
        tooltip.hidden = true;
        setSelectedIndex(-1);
        lastIdx = -1;
      }
    });
  };
  renderer.domElement.addEventListener('pointermove', onMove);
}


