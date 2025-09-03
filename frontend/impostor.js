import * as THREE from "https://esm.sh/three@0.161.0";

export function createImpostorMesh(positions, colors, radii, renderer, camera) {
  const count = radii.length;

  const base = new THREE.BufferGeometry();
  base.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
    -1, -1, 0,
     1, -1, 0,
     1,  1, 0,
    -1,  1, 0,
  ]), 3));
  base.setAttribute('aQuad', new THREE.BufferAttribute(new Float32Array([
    -1, -1,
     1, -1,
     1,  1,
    -1,  1,
  ]), 2));
  base.setIndex([0,1,2, 0,2,3]);

  const geom = new THREE.InstancedBufferGeometry();
  geom.index = base.index;
  geom.setAttribute('position', base.getAttribute('position'));
  geom.setAttribute('aQuad', base.getAttribute('aQuad'));
  geom.setAttribute('iPosition', new THREE.InstancedBufferAttribute(positions, 3));
  geom.setAttribute('iColor', new THREE.InstancedBufferAttribute(colors, 3));
  geom.setAttribute('iRadius', new THREE.InstancedBufferAttribute(radii, 1));
  const ids = new Float32Array(count);
  for (let i = 0; i < count; i++) ids[i] = i;
  geom.setAttribute('iIndex', new THREE.InstancedBufferAttribute(ids, 1));
  geom.instanceCount = count;

  const vert = `
    attribute vec2 aQuad;
    attribute vec3 iPosition;
    attribute vec3 iColor;
    attribute float iRadius;
    varying vec3 vColor;
    varying float vRadius;
    varying vec3 vCenterView;
    varying vec2 vLocal;
    attribute float iIndex;
    varying float vIndex;
    void main() {
      vColor = iColor;
      vRadius = iRadius;
      vIndex = iIndex;
      vec4 mvCenter = modelViewMatrix * vec4(iPosition, 1.0);
      vCenterView = mvCenter.xyz;
      vLocal = aQuad;
      vec4 mvPos = mvCenter + vec4(aQuad.x * iRadius, aQuad.y * iRadius, 0.0, 0.0);
      gl_Position = projectionMatrix * mvPos;
    }
  `;

  const frag = `
    precision highp float;
    varying vec3 vColor;
    varying vec3 vCenterView;
    varying float vRadius;
    varying vec2 vLocal;
    varying float vIndex;
    uniform vec3 uLightDirView;
    uniform float uAmbient;
    uniform float uDiffuse;
    uniform float uSpecular;
    uniform float uShininess;
    uniform float uRim;
    uniform float uNear;
    uniform float uFar;
    uniform float uSelectedIndex;
    void main() {
      vec2 uv = vLocal;
      float r2 = dot(uv, uv);
      if (r2 > 1.0) discard;
      float nz = sqrt(max(0.0, 1.0 - r2));
      vec3 normal = normalize(vec3(uv.xy, nz));
      vec3 pView = vCenterView + normal * vRadius;
      vec3 L = normalize(-uLightDirView);
      vec3 V = normalize(-pView);
      float NoL = max(dot(normal, L), 0.0);
      float NoV = max(dot(normal, V), 0.0);
      vec3 H = normalize(L + V);
      float NoH = max(dot(normal, H), 0.0);
      float spec = pow(NoH, uShininess);
      vec3 base = pow(vColor, vec3(2.2));
      vec3 lit = base * (uAmbient + uDiffuse * NoL) + vec3(uSpecular) * spec;
      float fres = pow(1.0 - NoV, 3.0);
      lit += base * (uRim * fres);
      float selected = abs(vIndex - uSelectedIndex) < 0.5 ? 1.0 : 0.0;
      lit = mix(lit, lit * 1.4 + vec3(0.8, 0.8, 0.2) * 0.4, selected);
      gl_FragColor = vec4(lit, 1.0);
      #ifdef USE_FRAG_DEPTH
        float z = min(pView.z, -uNear);
        float A = (uFar + uNear) / (uNear - uFar);
        float B = (2.0 * uFar * uNear) / (uNear - uFar);
        float z_ndc = (A * z + B) / (-z);
        float fragDepth = 0.5 * z_ndc + 0.5;
        #ifdef GL_EXT_frag_depth
          gl_FragDepthEXT = fragDepth;
        #else
          gl_FragDepth = fragDepth;
        #endif
      #endif
    }
  `;

  const material = new THREE.ShaderMaterial({
    vertexShader: vert,
    fragmentShader: frag,
    transparent: false,
    depthTest: true,
    depthWrite: true,
    blending: THREE.NoBlending,
    side: THREE.DoubleSide,
  });
  material.uniforms = {
    uLightDirView: { value: new THREE.Vector3(0, 0, 1) },
    uAmbient: { value: 0.35 },
    uDiffuse: { value: 0.71 },
    uSpecular: { value: 0.07 },
    uShininess: { value: 12.0 },
    uRim: { value: 0.14 },
    uNear: { value: camera.near },
    uFar: { value: camera.far },
    uSelectedIndex: { value: -1.0 },
  };
  try {
    const gl = renderer.getContext();
    const hasFragDepth = renderer.capabilities.isWebGL2 || !!gl.getExtension('EXT_frag_depth');
    material.extensions = { fragDepth: hasFragDepth };
    material.defines = { USE_FRAG_DEPTH: hasFragDepth ? 1 : 0 };
  } catch {}

  const mesh = new THREE.Mesh(geom, material);
  mesh.frustumCulled = false;
  return mesh;
}

export function updateImpostorUniforms(material, camera, dirLight) {
  if (!material || !material.uniforms) return;
  if (material.uniforms.uNear) material.uniforms.uNear.value = camera.near;
  if (material.uniforms.uFar) material.uniforms.uFar.value = camera.far;
  if (material.uniforms.uLightDirView) {
    const targetWorld = new THREE.Vector3();
    const lightWorld = new THREE.Vector3();
    dirLight.target.getWorldPosition(targetWorld);
    dirLight.getWorldPosition(lightWorld);
    const lightDirWorld = targetWorld.sub(lightWorld).normalize();
    const lightDirView = lightDirWorld.clone().applyMatrix3(new THREE.Matrix3().setFromMatrix4(camera.matrixWorldInverse)).normalize();
    material.uniforms.uLightDirView.value.copy(lightDirView);
  }
}

export function updateImpostorRadii(mesh, radii) {
  if (!mesh || !mesh.geometry) return false;
  const radAttr = mesh.geometry.getAttribute('iRadius');
  if (!radAttr || radAttr.count !== radii.length) return false;
  radAttr.array.set(radii);
  radAttr.needsUpdate = true;
  return true;
}

export function updateImpostorPositions(mesh, positions) {
  if (!mesh || !mesh.geometry) return false;
  const posAttr = mesh.geometry.getAttribute('iPosition');
  if (!posAttr || posAttr.count * 3 !== positions.length) return false;
  for (let i = 0, j = 0; i < posAttr.count; i++, j += 3) {
    posAttr.setX(i, positions[j]);
    posAttr.setY(i, positions[j+1]);
    posAttr.setZ(i, positions[j+2]);
  }
  posAttr.needsUpdate = true;
  return true;
}

export function pickImpostorAtomAt(mesh, camera, renderer, clientX, clientY, cachedRect) {
  if (!mesh || !mesh.geometry) return -1;
  const geom = mesh.geometry;
  const posAttr = geom.getAttribute('iPosition');
  const radAttr = geom.getAttribute('iRadius');
  if (!posAttr || !radAttr) return -1;
  const rect = cachedRect || renderer.domElement.getBoundingClientRect();
  let bestIdx = -1;
  let bestDepth = Infinity;
  const worldPos = new THREE.Vector3();
  const viewPos = new THREE.Vector3();
  const clipPos = new THREE.Vector3();
  const posArr = posAttr.array;
  const radArr = radAttr.array;
  const f = 1.0 / Math.tan((camera.fov * Math.PI / 180) * 0.5);
  const viewportH = rect.height;
  for (let i = 0, j = 0; i < posAttr.count; i++, j += 3) {
    const px = posArr[j];
    const py = posArr[j + 1];
    const pz = posArr[j + 2];
    worldPos.set(px, py, pz).applyMatrix4(mesh.matrixWorld);
    clipPos.copy(worldPos).project(camera);
    const cx = ((clipPos.x + 1) * 0.5) * rect.width + rect.left;
    const cy = ((-clipPos.y + 1) * 0.5) * rect.height + rect.top;
    viewPos.copy(worldPos).applyMatrix4(camera.matrixWorldInverse);
    const zCenter = viewPos.z;
    const radius = radArr[i];
    const sizePx = (radius * f * viewportH) / Math.max(1e-6, -zCenter);
    if (!(sizePx > 1.0)) continue;
    const dx = clientX - cx;
    const dy = clientY - cy;
    const rPix = sizePx * 0.5;
    if ((dx*dx + dy*dy) > (rPix*rPix)) continue;
    const ux = dx / rPix;
    const uy = dy / rPix;
    const r2 = ux*ux + uy*uy;
    if (r2 > 1.0) continue;
    const nz = Math.sqrt(Math.max(0, 1.0 - r2));
    const zSurf = zCenter + nz * radius;
    const near = camera.near, far = camera.far;
    const zClamped = Math.min(zSurf, -near);
    const A = (far + near) / (near - far);
    const B = (2 * far * near) / (near - far);
    const z_ndc = (A * zClamped + B) / (-zClamped);
    const depth = 0.5 * z_ndc + 0.5;
    if (depth < bestDepth) { bestDepth = depth; bestIdx = i; }
  }
  return bestIdx;
}



