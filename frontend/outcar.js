export function parseOUTCAR(text) {
  const lines = text.split(/\r?\n/);
  const result = {
    numIons: null,
    ionsPerType: [],
    species: [],
    lattice: null,
    positionsCart: null,
    forces: null,
    velocities: null,
    magmom: null,
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (result.numIons == null) {
      const m = line.match(/NIONS\s*=\s*(\d+)/);
      if (m) result.numIons = parseInt(m[1], 10);
    }
    if (result.ionsPerType.length === 0) {
      const m = line.match(/ions per type\s*=\s*([0-9\s]+)/i);
      if (m) {
        result.ionsPerType = m[1].trim().split(/\s+/).map(v => parseInt(v, 10));
      }
    }
    if (/VRHFIN\s*=/.test(line)) {
      const m = line.match(/VRHFIN\s*=\s*([A-Za-z]{1,2})/);
      if (m) result.species.push(m[1]);
    }
  }

  const parsePositionForceBlocks = () => {
    let pos = [];
    let frs = [];
    let currentPos = [];
    let currentFor = [];
    let reading = false;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/^\s*(POSITION|position)\s+.*(TOTAL-FORCE|force)/i.test(line)) {
        reading = true;
        while (i + 1 < lines.length && /^\s*-+/.test(lines[i + 1])) i++;
        currentPos = [];
        currentFor = [];
        continue;
      }
      if (reading) {
        if (/^\s*total drift/i.test(line) || line.trim() === '' || /--------/.test(line)) {
          if (currentPos.length > 0) {
            pos = currentPos;
            frs = currentFor;
          }
          reading = false;
          continue;
        }
        const parts = line.trim().split(/\s+/).map(Number);
        if (parts.length >= 6 && parts.every(n => Number.isFinite(n))) {
          currentPos.push([parts[0], parts[1], parts[2]]);
          currentFor.push([parts[3], parts[4], parts[5]]);
        }
      }
    }
    if (pos.length) { result.positionsCart = pos; result.forces = frs; }
  };

  const parseDirectLattice = () => {
    for (let i = 0; i < lines.length; i++) {
      if (/direct\s+lattice\s+vectors/i.test(lines[i])) {
        const v = [];
        for (let k = 1; k <= 3 && i + k < lines.length; k++) {
          const parts = lines[i + k].trim().split(/\s+/).map(Number).filter(n => Number.isFinite(n));
          if (parts.length >= 3) {
            v.push([parts[0], parts[1], parts[2]]);
          }
        }
        if (v.length === 3) {
          result.lattice = v;
        }
      }
    }
  };

  const parseVelocities = () => {
    let vels = [];
    let current = [];
    let reading = false;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/velocity of the ions in cartesian coordinates/i.test(line)) {
        reading = true;
        current = [];
        continue;
      }
      if (reading) {
        const parts = line.trim().split(/\s+/).map(Number);
        if (parts.length >= 3 && parts.slice(0,3).every(n => Number.isFinite(n))) {
          current.push([parts[0], parts[1], parts[2]]);
          continue;
        }
        if (current.length) {
          vels = current;
          reading = false;
        }
      }
    }
    if (vels.length) result.velocities = vels;
  };

  const parseMagnetization = () => {
    let mag = [];
    let current = [];
    let reading = false;
    let label = '';
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const mHdr = line.match(/^\s*magnetization\s*\(([^)]+)\)/i);
      if (mHdr) {
        label = (mHdr[1] || '').toLowerCase();
        reading = true;
        current = [];
        continue;
      }
      if (reading) {
        const m = line.match(/^\s*(\d+)\s+(.+?)$/);
        if (m) {
          const parts = m[2].trim().split(/\s+/).map(Number);
          const val = parts.length ? parts[parts.length - 1] : NaN;
          current.push(Number.isFinite(val) ? val : 0);
          continue;
        }
        if (current.length) {
          if (label.includes('tot') || label.includes('total')) {
            mag = current;
          } else if (!mag.length) {
            mag = current;
          }
          reading = false;
        }
      }
    }
    if (mag.length) result.magmom = mag;
  };

  parsePositionForceBlocks();
  parseDirectLattice();
  parseVelocities();
  parseMagnetization();

  return result;
}

export function parseOUTCARFrames(text) {
  const lines = text.split(/\r?\n/);
  const info = {
    species: [],
    ionsPerType: [],
    frames: [],
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (info.ionsPerType.length === 0) {
      const m = line.match(/ions per type\s*=\s*([0-9\s]+)/i);
      if (m) info.ionsPerType = m[1].trim().split(/\s+/).map(v => parseInt(v, 10));
    }
    if (/VRHFIN\s*=/.test(line)) {
      const m = line.match(/VRHFIN\s*=\s*([A-Za-z]{1,2})/);
      if (m) info.species.push(m[1]);
    }
  }
  let currentLattice = null;
  for (let i = 0; i < lines.length; i++) {
    if (/direct\s+lattice\s+vectors/i.test(lines[i])) {
      const v = [];
      for (let k = 1; k <= 3 && i + k < lines.length; k++) {
        const parts = lines[i + k].trim().split(/\s+/).map(Number).filter(n => Number.isFinite(n));
        if (parts.length >= 3) v.push([parts[0], parts[1], parts[2]]);
      }
      if (v.length === 3) currentLattice = v;
    }
    if (/^\s*(POSITION|position)\s+.*(TOTAL-FORCE|force)/i.test(lines[i])) {
      let j = i + 1;
      while (j < lines.length && /^\s*-+/.test(lines[j])) j++;
      const pos = [], frs = [];
      for (; j < lines.length; j++) {
        const line = lines[j];
        if (/^\s*total drift/i.test(line) || line.trim() === '' || /------/.test(line)) {
          break;
        }
        const parts = line.trim().split(/\s+/).map(Number);
        if (parts.length >= 6 && parts.every(n => Number.isFinite(n))) {
          pos.push([parts[0], parts[1], parts[2]]);
          frs.push([parts[3], parts[4], parts[5]]);
        }
      }
      if (pos.length > 0) {
        info.frames.push({ positionsCart: pos, forces: frs, lattice: currentLattice });
      }
      i = j;
    }
  }
  return info;
}


