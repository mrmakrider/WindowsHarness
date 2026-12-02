/**
 * sceneStage.js — Zero-dependency interactive 3D Canvas Stage for Media Studio.
 *
 * Implements real 3D perspective projection, orbit/pan/zoom camera, selectable
 * meshes & 3-point light nodes, drag-to-transform gizmos, Blinn-Phong lighting
 * with metallic specular & emissive shading, ground shadows, wireframe mode,
 * composition guides, safe-frame aspect masks, and PNG snapshot export.
 */
import { CAMERA_ANGLES, LIGHTING_PRESETS, ASPECT_RATIOS } from './studioData.js';

function vec3Sub(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
function vec3Add(a, b) {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}
function vec3Scale(a, s) {
  return [a[0] * s, a[1] * s, a[2] * s];
}
function vec3Dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
function vec3Cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function vec3Norm(a) {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}
function hexToRgb(hex) {
  const clean = String(hex || '#ffffff').replace('#', '');
  const full = clean.length === 3 ? clean.replace(/(.)/g, '$1$1') : clean;
  const n = parseInt(full, 16);
  if (!Number.isFinite(n)) return [245, 245, 245];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function buildGeometry(type) {
  const verts = [];
  const faces = [];

  if (type === 'personality') {
    // Stylized sculpted human figure (head + torso + shoulders/arms + base), facing +Z
    const addBox = (cx, cy, cz, sx, sy, sz) => {
      const base = verts.length;
      verts.push(
        [cx - sx, cy - sy, cz + sz], [cx + sx, cy - sy, cz + sz],
        [cx + sx, cy + sy, cz + sz], [cx - sx, cy + sy, cz + sz],
        [cx - sx, cy - sy, cz - sz], [cx + sx, cy - sy, cz - sz],
        [cx + sx, cy + sy, cz - sz], [cx - sx, cy + sy, cz - sz],
      );
      faces.push(
        [base, base + 1, base + 2, base + 3],
        [base + 5, base + 4, base + 7, base + 6],
        [base + 4, base, base + 3, base + 7],
        [base + 1, base + 5, base + 6, base + 2],
        [base + 3, base + 2, base + 6, base + 7],
        [base + 4, base + 5, base + 1, base],
      );
    };
    // Lower stance / legs block
    addBox(0, -1.15, 0, 0.34, 0.65, 0.24);
    // Torso & chest
    addBox(0, -0.05, 0, 0.46, 0.52, 0.27);
    // Shoulders & arms silhouette
    addBox(-0.62, -0.15, 0, 0.14, 0.45, 0.18);
    addBox(0.62, -0.15, 0, 0.14, 0.45, 0.18);
    // Neck
    addBox(0, 0.56, 0, 0.14, 0.12, 0.14);
    // Sculpted head (octagonal prism approximation with visor nose cue on +Z)
    addBox(0, 0.92, 0.02, 0.27, 0.31, 0.27);
    // Subtle front facial plane cue (+Z)
    addBox(0, 0.9, 0.29, 0.14, 0.08, 0.06);
  } else if (type === 'cube') {
    const s = 0.9;
    verts.push(
      [-s, -s, s], [s, -s, s], [s, s, s], [-s, s, s],
      [-s, -s, -s], [s, -s, -s], [s, s, -s], [-s, s, -s],
    );
    faces.push(
      [0, 1, 2, 3], [5, 4, 7, 6], [4, 0, 3, 7],
      [1, 5, 6, 2], [3, 2, 6, 7], [4, 5, 1, 0],
    );
  } else if (type === 'plane') {
    const s = 1.4;
    verts.push([-s, 0, s], [s, 0, s], [s, 0, -s], [-s, 0, -s]);
    faces.push([0, 1, 2, 3], [3, 2, 1, 0]);
  } else if (type === 'pyramid') {
    const s = 1.0;
    verts.push([0, 1.15, 0], [-s, -0.85, s], [s, -0.85, s], [s, -0.85, -s], [-s, -0.85, -s]);
    faces.push([0, 1, 2], [0, 2, 3], [0, 3, 4], [0, 4, 1], [4, 3, 2, 1]);
  } else if (type === 'cylinder' || type === 'cone') {
    const seg = 16;
    const rTop = type === 'cone' ? 0.02 : 0.85;
    const rBot = 0.85;
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      verts.push([Math.cos(a) * rTop, 1.0, Math.sin(a) * rTop]);
      verts.push([Math.cos(a) * rBot, -1.0, Math.sin(a) * rBot]);
    }
    const topCenter = verts.length;
    verts.push([0, 1.0, 0]);
    const botCenter = verts.length;
    verts.push([0, -1.0, 0]);
    for (let i = 0; i < seg; i++) {
      const n = (i + 1) % seg;
      faces.push([i * 2 + 1, n * 2 + 1, n * 2, i * 2]);
      if (type !== 'cone') faces.push([topCenter, i * 2, n * 2]);
      faces.push([botCenter, n * 2 + 1, i * 2 + 1]);
    }
  } else if (type === 'torus') {
    const R = 0.85;
    const r = 0.3;
    const uSeg = 18;
    const vSeg = 10;
    for (let i = 0; i < uSeg; i++) {
      const u = (i / uSeg) * Math.PI * 2;
      for (let j = 0; j < vSeg; j++) {
        const v = (j / vSeg) * Math.PI * 2;
        verts.push([
          (R + r * Math.cos(v)) * Math.cos(u),
          r * Math.sin(v),
          (R + r * Math.cos(v)) * Math.sin(u),
        ]);
      }
    }
    for (let i = 0; i < uSeg; i++) {
      const ni = (i + 1) % uSeg;
      for (let j = 0; j < vSeg; j++) {
        const nj = (j + 1) % vSeg;
        faces.push([i * vSeg + j, ni * vSeg + j, ni * vSeg + nj, i * vSeg + nj]);
      }
    }
  } else if (type === 'arch') {
    // Architectural portal made from two pillars + lintel
    const addBox = (cx, cy, cz, sx, sy, sz) => {
      const base = verts.length;
      verts.push(
        [cx - sx, cy - sy, cz + sz], [cx + sx, cy - sy, cz + sz],
        [cx + sx, cy + sy, cz + sz], [cx - sx, cy + sy, cz + sz],
        [cx - sx, cy - sy, cz - sz], [cx + sx, cy - sy, cz - sz],
        [cx + sx, cy + sy, cz - sz], [cx - sx, cy + sy, cz - sz],
      );
      faces.push(
        [base, base + 1, base + 2, base + 3],
        [base + 5, base + 4, base + 7, base + 6],
        [base + 4, base, base + 3, base + 7],
        [base + 1, base + 5, base + 6, base + 2],
        [base + 3, base + 2, base + 6, base + 7],
        [base + 4, base + 5, base + 1, base],
      );
    };
    addBox(-0.75, -0.1, 0, 0.25, 0.9, 0.35);
    addBox(0.75, -0.1, 0, 0.25, 0.9, 0.35);
    addBox(0, 0.95, 0, 1.05, 0.25, 0.38);
  } else {
    // UV Sphere (default)
    const lat = 10;
    const lon = 16;
    const r = 1.05;
    for (let i = 0; i <= lat; i++) {
      const theta = (i / lat) * Math.PI;
      for (let j = 0; j < lon; j++) {
        const phi = (j / lon) * Math.PI * 2;
        verts.push([
          r * Math.sin(theta) * Math.cos(phi),
          r * Math.cos(theta),
          r * Math.sin(theta) * Math.sin(phi),
        ]);
      }
    }
    for (let i = 0; i < lat; i++) {
      for (let j = 0; j < lon; j++) {
        const nj = (j + 1) % lon;
        const a = i * lon + j;
        const b = (i + 1) * lon + j;
        const c = (i + 1) * lon + nj;
        const d = i * lon + nj;
        if (i > 0) faces.push([a, b, d]);
        if (i < lat - 1) faces.push([b, c, d]);
      }
    }
  }
  return { verts, faces };
}

const GEOMETRY_CACHE = new Map();
function getGeometry(type) {
  if (!GEOMETRY_CACHE.has(type)) GEOMETRY_CACHE.set(type, buildGeometry(type));
  return GEOMETRY_CACHE.get(type);
}

function rotatePoint(p, rot) {
  const [rx, ry, rz] = rot || [0, 0, 0];
  let [x, y, z] = p;
  if (rx) {
    const c = Math.cos(rx);
    const s = Math.sin(rx);
    const ny = y * c - z * s;
    const nz = y * s + z * c;
    y = ny;
    z = nz;
  }
  if (ry) {
    const c = Math.cos(ry);
    const s = Math.sin(ry);
    const nx = x * c + z * s;
    const nz = -x * s + z * c;
    x = nx;
    z = nz;
  }
  if (rz) {
    const c = Math.cos(rz);
    const s = Math.sin(rz);
    const nx = x * c - y * s;
    const ny = x * s + y * c;
    x = nx;
    y = ny;
  }
  return [x, y, z];
}

export function computeCameraTelemetry(state) {
  const cam = state.camera.position;
  const tgt = state.camera.target;
  const delta = vec3Sub(cam, tgt);
  const dist = Math.hypot(delta[0], delta[1], delta[2]) || 1;
  const elevRad = Math.asin(clamp(delta[1] / dist, -1, 1));
  const elevDeg = (elevRad * 180) / Math.PI;
  const azimDeg = (Math.atan2(delta[0], delta[2]) * 180) / Math.PI;

  let elevationLabel = 'eye-level angle';
  if (elevDeg > 55) elevationLabel = "bird's-eye overhead angle";
  else if (elevDeg > 22) elevationLabel = 'high-angle perspective';
  else if (elevDeg < -8) elevationLabel = 'low-angle hero perspective';

  let azimuthLabel = 'front three-quarter view';
  const absAz = Math.abs(azimDeg);
  if (absAz < 18) azimuthLabel = 'front-facing view';
  else if (absAz > 150) azimuthLabel = 'rear backlit view';
  else if (absAz > 70 && absAz < 110) azimuthLabel = azimDeg > 0 ? 'right profile view' : 'left profile view';
  else azimuthLabel = azimDeg > 0 ? 'right three-quarter view' : 'left three-quarter view';

  let shotDistance = 'medium shot';
  if (dist < 5.5) shotDistance = 'close-up shot';
  else if (dist > 13.5) shotDistance = 'wide establishing shot';

  const fl = Number(state.camera.focalLength || 50);
  let lensLabel = `${fl}mm standard lens`;
  if (fl <= 24) lensLabel = `${fl}mm ultra-wide lens`;
  else if (fl <= 38) lensLabel = `${fl}mm cinematic wide lens`;
  else if (fl >= 80 && fl < 120) lensLabel = `${fl}mm portrait telephoto lens`;
  else if (fl >= 120) lensLabel = `${fl}mm compressed telephoto lens`;

  const keyInt = Number(state.lights.key?.intensity ?? 1.2);
  const fillInt = Math.max(0.05, Number(state.lights.fill?.intensity ?? 0.3));
  const ratio = (keyInt / fillInt).toFixed(1);
  const lightingRatio = `Key:Fill ${ratio}:1`;

  // Main personality / focus object telemetry
  const primary = Array.isArray(state.objects)
    ? state.objects.find(o => o.isPrimary && o.visible !== false) || state.objects.find(o => o.visible !== false)
    : null;

  let subjectType = primary?.type || 'personality';
  let subjectFacingLabel = 'facing camera directly';
  let subjectPlacementLabel = 'centered in frame';
  let subjectScaleLabel = 'medium framing';
  let lightingDirectionLabel = 'three-quarter key light';

  if (primary) {
    const yaw = Number(primary.rotation?.[1] || 0);
    // Object's local +Z rotated around Y by yaw: (sin(yaw), 0, cos(yaw))
    const fwdX = Math.sin(yaw);
    const fwdZ = Math.cos(yaw);
    const toCamX = cam[0] - primary.position[0];
    const toCamZ = cam[2] - primary.position[2];
    const horizLen = Math.hypot(toCamX, toCamZ) || 1;
    const ux = toCamX / horizLen;
    const uz = toCamZ / horizLen;
    // Signed angle from object forward to camera vector
    const dot = clamp(fwdX * ux + fwdZ * uz, -1, 1);
    const crossY = fwdX * uz - fwdZ * ux;
    const relDeg = (Math.acos(dot) * 180) / Math.PI;
    if (relDeg < 22) subjectFacingLabel = 'facing camera directly';
    else if (relDeg < 68) subjectFacingLabel = crossY >= 0 ? 'turned three-quarter left' : 'turned three-quarter right';
    else if (relDeg < 115) subjectFacingLabel = crossY >= 0 ? 'left side profile' : 'right side profile';
    else if (relDeg < 155) subjectFacingLabel = 'three-quarter over-the-shoulder rear view';
    else subjectFacingLabel = 'viewed from behind';

    // Screen-space offset relative to camera target
    const forward = vec3Norm(vec3Sub(tgt, cam));
    const worldUp = Math.abs(forward[1]) > 0.98 ? [0, 0, -1] : [0, 1, 0];
    const right = vec3Norm(vec3Cross(forward, worldUp));
    const up = vec3Cross(right, forward);
    const relObj = vec3Sub(primary.position, tgt);
    const screenX = vec3Dot(relObj, right);
    const screenY = vec3Dot(relObj, up);
    if (screenX < -0.75) subjectPlacementLabel = 'positioned on left third';
    else if (screenX > 0.75) subjectPlacementLabel = 'positioned on right third';
    else if (screenY > 0.85) subjectPlacementLabel = 'elevated in upper frame';
    else if (screenY < -0.65) subjectPlacementLabel = 'grounded in lower frame';
    else subjectPlacementLabel = 'centered in frame';

    const avgScale = ((primary.scale?.[0] || 1) + (primary.scale?.[1] || 1)) * 0.5;
    const ratioDist = dist / Math.max(0.4, avgScale);
    if (ratioDist < 4.5) subjectScaleLabel = 'intimate close-up framing';
    else if (ratioDist < 8.5) subjectScaleLabel = 'medium portrait framing';
    else if (ratioDist < 12.5) subjectScaleLabel = 'three-quarter figure framing';
    else subjectScaleLabel = 'wide full-figure framing';

    // Key light direction relative to camera
    if (state.lights?.key?.position) {
      const kVec = vec3Norm(vec3Sub(state.lights.key.position, primary.position));
      const kRight = vec3Dot(kVec, right);
      const kFront = vec3Dot(kVec, vec3Scale(forward, -1));
      const kUp = vec3Dot(kVec, up);
      if (kFront < -0.35) lightingDirectionLabel = 'dramatic backlit key';
      else if (kUp > 0.72) lightingDirectionLabel = 'overhead top-down key light';
      else if (kRight < -0.3) lightingDirectionLabel = 'key-lit from camera-left';
      else if (kRight > 0.3) lightingDirectionLabel = 'key-lit from camera-right';
      else lightingDirectionLabel = 'front-axial key light';
    }
  }

  return {
    distance: Number(dist.toFixed(1)),
    elevationDeg: Math.round(elevDeg),
    azimuthDeg: Math.round(azimDeg),
    elevationLabel,
    azimuthLabel,
    shotDistance,
    lensLabel,
    lightingRatio,
    subjectType,
    subjectFacingLabel,
    subjectPlacementLabel,
    subjectScaleLabel,
    lightingDirectionLabel,
  };
}

export function createSceneStage(canvas, callbacks = {}) {
  const ctx = canvas.getContext('2d');
  let destroyed = false;
  let rafId = null;

  const state = {
    camera: {
      position: [7.5, 4.2, 7.5],
      target: [0, 0.3, 0],
      focalLength: 50,
    },
    environment: {
      backgroundType: 'studio',
      bgColor: '#111522',
      showGround: true,
      showGrid: true,
      wireframe: false,
      showAxes: true,
    },
    overlay: {
      guide: 'rule-of-thirds',
      aspectRatio: '1:1',
    },
    material: {
      color: '#e2e8f0',
      metalness: 0.75,
      roughness: 0.18,
      emissive: false,
      emissiveColor: '#6366f1',
    },
    lights: {
      preset: 'three-point',
      ambient: 0.35,
      key: { intensity: 1.4, position: [5, 7, 5], color: '#fff7ed' },
      fill: { intensity: 0.45, position: [-5, 3, 4], color: '#93c5fd' },
      back: { intensity: 0.75, position: [0, 5, -7], color: '#f472b6' },
    },
    objects: [
      {
        id: 'hero-1',
        type: 'personality',
        name: 'Main Personality',
        position: [0, 0.4, 0],
        scale: [1.0, 1.0, 1.0],
        rotation: [0, 0, 0],
        visible: true,
        isPrimary: true,
      },
    ],
    selectedId: 'hero-1',
    transformMode: 'orbit', // 'orbit' | 'move' | 'scale' | 'rotate'
  };

  let hitTargets = [];
  let pointerState = null;
  let needsRender = true;

  function notifyChange(kind = 'scene') {
    needsRender = true;
    if (callbacks.onChange) callbacks.onChange(kind, state, computeCameraTelemetry(state));
  }

  function getCameraBasis() {
    const forward = vec3Norm(vec3Sub(state.camera.target, state.camera.position));
    const worldUp = Math.abs(forward[1]) > 0.98 ? [0, 0, -1] : [0, 1, 0];
    const right = vec3Norm(vec3Cross(forward, worldUp));
    const up = vec3Cross(right, forward);
    return { forward, right, up };
  }

  function project(worldPt, width, height, basis) {
    const rel = vec3Sub(worldPt, state.camera.position);
    const vx = vec3Dot(rel, basis.right);
    const vy = vec3Dot(rel, basis.up);
    const vz = vec3Dot(rel, basis.forward);
    if (vz <= 0.15) return null;
    const fovRad = ((50 * (50 / Number(state.camera.focalLength || 50))) * Math.PI) / 180;
    const f = (height * 0.5) / Math.tan(clamp(fovRad, 0.18, 2.2) * 0.5);
    const sx = width * 0.5 + (vx / vz) * f;
    const sy = height * 0.5 - (vy / vz) * f;
    return { x: sx, y: sy, depth: vz, scale: f / vz };
  }

  function drawBackground(w, h) {
    const bgType = state.environment.backgroundType;
    const bgHex = state.environment.bgColor || '#111522';
    if (bgType === 'solid') {
      ctx.fillStyle = bgHex;
      ctx.fillRect(0, 0, w, h);
      return;
    }
    const grad = ctx.createRadialGradient(w * 0.5, h * 0.35, 20, w * 0.5, h * 0.55, Math.max(w, h) * 0.78);
    if (bgType === 'outdoor') {
      grad.addColorStop(0, '#38bdf8');
      grad.addColorStop(0.55, '#1e3a5f');
      grad.addColorStop(1, '#0b1324');
    } else if (bgType === 'studio') {
      grad.addColorStop(0, '#232942');
      grad.addColorStop(0.6, bgHex);
      grad.addColorStop(1, '#06080f');
    } else {
      grad.addColorStop(0, bgHex);
      grad.addColorStop(1, '#05070e');
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  }

  function drawGridAndGround(w, h, basis) {
    const groundY = -1.7;
    if (state.environment.showGround) {
      const corners = [
        [-12, groundY, -12],
        [12, groundY, -12],
        [12, groundY, 12],
        [-12, groundY, 12],
      ]
        .map(p => project(p, w, h, basis))
        .filter(Boolean);
      if (corners.length === 4) {
        ctx.beginPath();
        ctx.moveTo(corners[0].x, corners[0].y);
        for (let i = 1; i < 4; i++) ctx.lineTo(corners[i].x, corners[i].y);
        ctx.closePath();
        ctx.fillStyle = 'rgba(255, 255, 255, 0.035)';
        ctx.fill();
      }
    }

    if (state.environment.showGrid) {
      ctx.lineWidth = 1;
      for (let i = -8; i <= 8; i++) {
        const isMajor = i === 0;
        ctx.strokeStyle = isMajor ? 'rgba(129, 140, 248, 0.35)' : 'rgba(148, 163, 184, 0.14)';
        const a1 = project([i, groundY, -8], w, h, basis);
        const a2 = project([i, groundY, 8], w, h, basis);
        if (a1 && a2) {
          ctx.beginPath();
          ctx.moveTo(a1.x, a1.y);
          ctx.lineTo(a2.x, a2.y);
          ctx.stroke();
        }
        const b1 = project([-8, groundY, i], w, h, basis);
        const b2 = project([8, groundY, i], w, h, basis);
        if (b1 && b2) {
          ctx.beginPath();
          ctx.moveTo(b1.x, b1.y);
          ctx.lineTo(b2.x, b2.y);
          ctx.stroke();
        }
      }
    }

    if (state.environment.showAxes) {
      const origin = project([0, groundY + 0.02, 0], w, h, basis);
      if (origin) {
        const axes = [
          { end: [2.2, groundY + 0.02, 0], color: '#ef4444', label: 'X' },
          { end: [0, groundY + 2.2, 0], color: '#22c55e', label: 'Y' },
          { end: [0, groundY + 0.02, 2.2], color: '#3b82f6', label: 'Z' },
        ];
        for (const ax of axes) {
          const p = project(ax.end, w, h, basis);
          if (!p) continue;
          ctx.strokeStyle = ax.color;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(origin.x, origin.y);
          ctx.lineTo(p.x, p.y);
          ctx.stroke();
          ctx.fillStyle = ax.color;
          ctx.font = '600 10px Inter, sans-serif';
          ctx.fillText(ax.label, p.x + 3, p.y - 3);
        }
      }
    }
  }

  function shadeFace(normal, center, baseRgb) {
    const viewDir = vec3Norm(vec3Sub(state.camera.position, center));
    const amb = Number(state.lights.ambient ?? 0.35);
    let r = baseRgb[0] * amb;
    let g = baseRgb[1] * amb;
    let b = baseRgb[2] * amb;

    const metal = Number(state.material.metalness ?? 0.6);
    const rough = Number(state.material.roughness ?? 0.25);
    const shininess = clamp((1 - rough) * 90 + 6, 6, 96);
    const specStrength = clamp(0.25 + metal * 0.85 - rough * 0.45, 0.05, 1.1);

    const lightList = [state.lights.key, state.lights.fill, state.lights.back];
    for (const l of lightList) {
      if (!l || l.intensity <= 0) continue;
      const lDir = vec3Norm(vec3Sub(l.position, center));
      const diff = Math.max(0, vec3Dot(normal, lDir));
      const half = vec3Norm(vec3Add(lDir, viewDir));
      const spec = Math.pow(Math.max(0, vec3Dot(normal, half)), shininess) * specStrength;
      const lc = hexToRgb(l.color || '#ffffff');
      const inten = Number(l.intensity);
      r += (baseRgb[0] * diff * (1 - metal * 0.35) + lc[0] * spec) * (lc[0] / 255) * inten * 0.72;
      g += (baseRgb[1] * diff * (1 - metal * 0.35) + lc[1] * spec) * (lc[1] / 255) * inten * 0.72;
      b += (baseRgb[2] * diff * (1 - metal * 0.35) + lc[2] * spec) * (lc[2] / 255) * inten * 0.72;
    }

    if (state.material.emissive) {
      const em = hexToRgb(state.material.emissiveColor || '#6366f1');
      r += em[0] * 0.42;
      g += em[1] * 0.42;
      b += em[2] * 0.42;
    }

    return `rgb(${clamp(Math.round(r), 0, 255)}, ${clamp(Math.round(g), 0, 255)}, ${clamp(Math.round(b), 0, 255)})`;
  }

  function drawSceneObjects(w, h, basis) {
    const groundY = -1.7;
    const baseRgb = hexToRgb(state.material.color || '#e2e8f0');
    const faceQueue = [];

    for (const obj of state.objects) {
      if (obj.visible === false) continue;

      // Cast soft ground shadow ellipse
      if (state.environment.showGround) {
        const sp = project([obj.position[0], groundY + 0.01, obj.position[2]], w, h, basis);
        if (sp) {
          const rx = Math.max(8, obj.scale[0] * sp.scale * 0.95);
          const ry = Math.max(4, rx * 0.42);
          ctx.save();
          ctx.beginPath();
          ctx.ellipse(sp.x, sp.y, rx, ry, 0, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(0, 0, 0, 0.38)';
          ctx.fill();
          ctx.restore();
        }
      }

      const geom = getGeometry(obj.type);
      const worldVerts = geom.verts.map(v => {
        const scaled = [v[0] * obj.scale[0], v[1] * obj.scale[1], v[2] * obj.scale[2]];
        const rotated = rotatePoint(scaled, obj.rotation);
        return vec3Add(rotated, obj.position);
      });
      const projVerts = worldVerts.map(v => project(v, w, h, basis));

      const centerProj = project(obj.position, w, h, basis);
      if (centerProj) {
        hitTargets.push({
          id: obj.id,
          kind: 'object',
          x: centerProj.x,
          y: centerProj.y,
          radius: clamp(Math.max(obj.scale[0], obj.scale[1]) * centerProj.scale * 1.15, 22, 110),
        });
      }

      for (const f of geom.faces) {
        const pts = f.map(idx => projVerts[idx]);
        if (pts.some(p => !p)) continue;

        const w0 = worldVerts[f[0]];
        const w1 = worldVerts[f[1]];
        const w2 = worldVerts[f[2]];
        const normal = vec3Norm(vec3Cross(vec3Sub(w1, w0), vec3Sub(w2, w0)));
        const fCenter = f
          .reduce((acc, idx) => vec3Add(acc, worldVerts[idx]), [0, 0, 0])
          .map(c => c / f.length);

        const toCam = vec3Sub(state.camera.position, fCenter);
        if (!state.environment.wireframe && vec3Dot(normal, toCam) < -0.05) continue;

        const avgDepth = pts.reduce((sum, p) => sum + p.depth, 0) / pts.length;
        faceQueue.push({
          pts,
          depth: avgDepth,
          color: shadeFace(normal, fCenter, baseRgb),
          selected: obj.id === state.selectedId,
        });
      }

      // Orientation markers on primary subject (Front=Red, Back=Blue), rotated with object
      if (obj.isPrimary) {
        const frontOffset = rotatePoint([0, 0, obj.scale[2] * 0.95], obj.rotation);
        const backOffset = rotatePoint([0, 0, -obj.scale[2] * 0.95], obj.rotation);
        const frontPt = project(vec3Add(obj.position, frontOffset), w, h, basis);
        const backPt = project(vec3Add(obj.position, backOffset), w, h, basis);
        if (frontPt) {
          faceQueue.push({ kind: 'marker', pt: frontPt, depth: frontPt.depth, fill: '#ef4444', label: 'FRONT' });
        }
        if (backPt) {
          faceQueue.push({ kind: 'marker', pt: backPt, depth: backPt.depth, fill: '#3b82f6', label: 'BACK' });
        }
      }
    }

    faceQueue.sort((a, b) => b.depth - a.depth);

    for (const item of faceQueue) {
      if (item.kind === 'marker') {
        const r = clamp(0.24 * item.pt.scale, 5, 13);
        ctx.beginPath();
        ctx.arc(item.pt.x, item.pt.y, r, 0, Math.PI * 2);
        ctx.fillStyle = item.fill;
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.75)';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        continue;
      }

      ctx.beginPath();
      ctx.moveTo(item.pts[0].x, item.pts[0].y);
      for (let i = 1; i < item.pts.length; i++) ctx.lineTo(item.pts[i].x, item.pts[i].y);
      ctx.closePath();

      if (state.environment.wireframe) {
        ctx.strokeStyle = item.selected ? '#a5b4fc' : 'rgba(148, 163, 184, 0.72)';
        ctx.lineWidth = item.selected ? 1.4 : 0.9;
        ctx.stroke();
      } else {
        ctx.fillStyle = item.color;
        ctx.fill();
        ctx.strokeStyle = item.selected ? 'rgba(165, 180, 252, 0.35)' : 'rgba(15, 23, 42, 0.16)';
        ctx.lineWidth = 0.6;
        ctx.stroke();
      }
    }

    // Selection gizmo brackets
    const selObj = state.objects.find(o => o.id === state.selectedId);
    if (selObj && selObj.visible !== false) {
      const p = project(selObj.position, w, h, basis);
      if (p) {
        const box = clamp(Math.max(selObj.scale[0], selObj.scale[1]) * p.scale * 1.15, 20, 90);
        ctx.strokeStyle = '#818cf8';
        ctx.lineWidth = 1.8;
        ctx.setLineDash([5, 4]);
        ctx.strokeRect(p.x - box, p.y - box, box * 2, box * 2);
        ctx.setLineDash([]);
      }
    }
  }

  function drawLights(w, h, basis) {
    const entries = [
      { id: 'light:key', key: 'key', label: 'KEY', light: state.lights.key },
      { id: 'light:fill', key: 'fill', label: 'FILL', light: state.lights.fill },
      { id: 'light:back', key: 'back', label: 'RIM', light: state.lights.back },
    ];
    for (const item of entries) {
      if (!item.light) continue;
      const p = project(item.light.position, w, h, basis);
      if (!p) continue;
      const selected = state.selectedId === item.id;
      const r = selected ? 11 : 8;
      hitTargets.push({ id: item.id, kind: 'light', lightKey: item.key, x: p.x, y: p.y, radius: 18 });

      const glow = ctx.createRadialGradient(p.x, p.y, 1, p.x, p.y, r * 2.5);
      glow.addColorStop(0, item.light.color || '#ffffff');
      glow.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r * 2.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fillStyle = item.light.color || '#ffffff';
      ctx.fill();
      ctx.strokeStyle = selected ? '#6366f1' : '#0f172a';
      ctx.lineWidth = selected ? 2.5 : 1.5;
      ctx.stroke();

      ctx.fillStyle = 'rgba(248, 250, 252, 0.9)';
      ctx.font = '600 10px Inter, sans-serif';
      ctx.fillText(`${item.label} ${Number(item.light.intensity).toFixed(1)}`, p.x + r + 5, p.y + 3);
    }
  }

  function drawCompositionOverlay(w, h) {
    const ar = ASPECT_RATIOS[state.overlay.aspectRatio]?.ratio || 1;
    let fw = w * 0.86;
    let fh = fw / ar;
    if (fh > h * 0.86) {
      fh = h * 0.86;
      fw = fh * ar;
    }
    const fx = (w - fw) * 0.5;
    const fy = (h - fh) * 0.5;

    // Safe frame mask outside aspect box
    ctx.fillStyle = 'rgba(5, 7, 14, 0.42)';
    ctx.fillRect(0, 0, w, fy);
    ctx.fillRect(0, fy + fh, w, h - (fy + fh));
    ctx.fillRect(0, fy, fx, fh);
    ctx.fillRect(fx + fw, fy, w - (fx + fw), fh);

    ctx.strokeStyle = 'rgba(165, 180, 252, 0.55)';
    ctx.lineWidth = 1.25;
    ctx.strokeRect(fx, fy, fw, fh);

    const guide = state.overlay.guide;
    if (guide === 'none') return;

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.lineWidth = 1;

    if (guide === 'rule-of-thirds') {
      for (const frac of [1 / 3, 2 / 3]) {
        ctx.beginPath();
        ctx.moveTo(fx + fw * frac, fy);
        ctx.lineTo(fx + fw * frac, fy + fh);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(fx, fy + fh * frac);
        ctx.lineTo(fx + fw, fy + fh * frac);
        ctx.stroke();
      }
    } else if (guide === 'golden-ratio') {
      for (const frac of [0.382, 0.618]) {
        ctx.beginPath();
        ctx.moveTo(fx + fw * frac, fy);
        ctx.lineTo(fx + fw * frac, fy + fh);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(fx, fy + fh * frac);
        ctx.lineTo(fx + fw, fy + fh * frac);
        ctx.stroke();
      }
    } else if (guide === 'crosshair') {
      ctx.beginPath();
      ctx.moveTo(fx + fw * 0.5, fy);
      ctx.lineTo(fx + fw * 0.5, fy + fh);
      ctx.moveTo(fx, fy + fh * 0.5);
      ctx.lineTo(fx + fw, fy + fh * 0.5);
      ctx.stroke();
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(fx, fy);
      ctx.lineTo(fx + fw, fy + fh);
      ctx.moveTo(fx + fw, fy);
      ctx.lineTo(fx, fy + fh);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  function renderFrame() {
    if (destroyed) return;
    if (needsRender) {
      needsRender = false;
      const rect = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const w = Math.max(240, Math.round(rect.width || canvas.width || 640));
      const h = Math.max(200, Math.round(rect.height || canvas.height || 420));
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      ctx.save();
      ctx.scale(dpr, dpr);
      hitTargets = [];

      drawBackground(w, h);
      const basis = getCameraBasis();
      drawGridAndGround(w, h, basis);
      drawSceneObjects(w, h, basis);
      drawLights(w, h, basis);
      drawCompositionOverlay(w, h);
      ctx.restore();
    }
    rafId = window.requestAnimationFrame(renderFrame);
  }

  // Pointer interaction: orbit, pan, drag selected object/light, wheel zoom
  function getCanvasPos(e) {
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function onPointerDown(e) {
    const pos = getCanvasPos(e);
    canvas.setPointerCapture?.(e.pointerId);

    // Check hit targets (lights first, then objects)
    let hit = null;
    for (let i = hitTargets.length - 1; i >= 0; i--) {
      const t = hitTargets[i];
      if (Math.hypot(pos.x - t.x, pos.y - t.y) <= t.radius) {
        hit = t;
        break;
      }
    }

    let mode = state.transformMode;
    if (e.shiftKey || e.button === 1) mode = 'pan';
    else if (hit && state.transformMode !== 'orbit') mode = state.transformMode;
    else if (hit && hit.kind === 'light') mode = 'move';

    if (hit && hit.id !== state.selectedId) {
      state.selectedId = hit.id;
      notifyChange('selection');
    }

    pointerState = {
      startX: pos.x,
      startY: pos.y,
      lastX: pos.x,
      lastY: pos.y,
      mode,
      hit,
      moved: false,
    };
  }

  function onPointerMove(e) {
    if (!pointerState) return;
    const pos = getCanvasPos(e);
    const dx = pos.x - pointerState.lastX;
    const dy = pos.y - pointerState.lastY;
    pointerState.lastX = pos.x;
    pointerState.lastY = pos.y;
    if (Math.hypot(pos.x - pointerState.startX, pos.y - pointerState.startY) > 3) {
      pointerState.moved = true;
    }

    const basis = getCameraBasis();

    if (pointerState.mode === 'pan') {
      const shift = vec3Add(vec3Scale(basis.right, -dx * 0.015), vec3Scale(basis.up, dy * 0.015));
      state.camera.position = vec3Add(state.camera.position, shift);
      state.camera.target = vec3Add(state.camera.target, shift);
      notifyChange('camera');
      return;
    }

    if (pointerState.mode === 'move' && state.selectedId) {
      const delta = vec3Add(vec3Scale(basis.right, dx * 0.02), vec3Scale(basis.up, -dy * 0.02));
      if (state.selectedId.startsWith('light:')) {
        const key = state.selectedId.split(':')[1];
        if (state.lights[key]) {
          state.lights[key].position = vec3Add(state.lights[key].position, delta);
          notifyChange('lighting');
        }
      } else {
        const obj = state.objects.find(o => o.id === state.selectedId);
        if (obj) {
          obj.position = vec3Add(obj.position, delta);
          notifyChange('object');
        }
      }
      return;
    }

    if (pointerState.mode === 'scale' && state.selectedId && !state.selectedId.startsWith('light:')) {
      const obj = state.objects.find(o => o.id === state.selectedId);
      if (obj) {
        const factor = clamp(1 + (dx - dy) * 0.008, 0.85, 1.15);
        obj.scale = obj.scale.map(s => clamp(Number((s * factor).toFixed(2)), 0.2, 6));
        notifyChange('object');
      }
      return;
    }

    if (pointerState.mode === 'rotate' && state.selectedId && !state.selectedId.startsWith('light:')) {
      const obj = state.objects.find(o => o.id === state.selectedId);
      if (obj) {
        obj.rotation[1] += dx * 0.015;
        obj.rotation[0] += dy * 0.015;
        notifyChange('object');
      }
      return;
    }

    // Default: Orbit camera around target
    const rel = vec3Sub(state.camera.position, state.camera.target);
    const radius = Math.hypot(rel[0], rel[1], rel[2]) || 1;
    let theta = Math.atan2(rel[0], rel[2]) - dx * 0.008;
    let phi = Math.acos(clamp(rel[1] / radius, -0.999, 0.999)) - dy * 0.008;
    phi = clamp(phi, 0.12, Math.PI - 0.12);
    state.camera.position = [
      state.camera.target[0] + radius * Math.sin(phi) * Math.sin(theta),
      state.camera.target[1] + radius * Math.cos(phi),
      state.camera.target[2] + radius * Math.sin(phi) * Math.cos(theta),
    ];
    notifyChange('camera');
  }

  function onPointerUp(e) {
    if (!pointerState) return;
    if (!pointerState.moved && !pointerState.hit) {
      state.selectedId = null;
      notifyChange('selection');
    }
    canvas.releasePointerCapture?.(e.pointerId);
    pointerState = null;
  }

  function onWheel(e) {
    e.preventDefault();
    const rel = vec3Sub(state.camera.position, state.camera.target);
    const dist = Math.hypot(rel[0], rel[1], rel[2]) || 1;
    const nextDist = clamp(dist * (e.deltaY > 0 ? 1.09 : 0.91), 2.5, 32);
    const dir = vec3Norm(rel);
    state.camera.position = vec3Add(state.camera.target, vec3Scale(dir, nextDist));
    notifyChange('camera');
  }

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });

  let resizeObs = null;
  if (typeof ResizeObserver !== 'undefined') {
    resizeObs = new ResizeObserver(() => {
      needsRender = true;
    });
    resizeObs.observe(canvas);
  }
  rafId = window.requestAnimationFrame(renderFrame);

  return {
    getState: () => structuredClone(state),
    getTelemetry: () => computeCameraTelemetry(state),
    setTransformMode(mode) {
      state.transformMode = mode;
      notifyChange('mode');
    },
    selectObject(id) {
      state.selectedId = id;
      notifyChange('selection');
    },
    addObject(type) {
      const id = `${type}-${Date.now().toString(36).slice(-4)}`;
      const count = state.objects.length + 1;
      const obj = {
        id,
        type,
        name: `${type.charAt(0).toUpperCase() + type.slice(1)} ${count}`,
        position: [Number(((Math.random() - 0.5) * 3.5).toFixed(1)), 0.4, Number(((Math.random() - 0.5) * 3.5).toFixed(1))],
        scale: [1, 1, 1],
        rotation: [0, 0, 0],
        visible: true,
        isPrimary: state.objects.length === 0,
      };
      state.objects.push(obj);
      state.selectedId = id;
      notifyChange('object');
      return obj;
    },
    duplicateSelected() {
      const src = state.objects.find(o => o.id === state.selectedId);
      if (!src) return null;
      const copy = structuredClone(src);
      copy.id = `${src.type}-${Date.now().toString(36).slice(-4)}`;
      copy.name = `${src.name} Copy`;
      copy.isPrimary = false;
      copy.position = [copy.position[0] + 1.2, copy.position[1], copy.position[2] + 0.6];
      state.objects.push(copy);
      state.selectedId = copy.id;
      notifyChange('object');
      return copy;
    },
    removeObject(id) {
      const targetId = id || state.selectedId;
      if (!targetId || targetId.startsWith('light:')) return;
      state.objects = state.objects.filter(o => o.id !== targetId);
      if (state.selectedId === targetId) state.selectedId = state.objects[0]?.id || null;
      notifyChange('object');
    },
    toggleVisibility(id) {
      const obj = state.objects.find(o => o.id === id);
      if (obj) {
        obj.visible = obj.visible === false;
        notifyChange('object');
      }
    },
    updateObject(id, patch) {
      const targetId = id || state.selectedId;
      const obj = state.objects.find(o => o.id === targetId);
      if (!obj || !patch) return;
      if (Array.isArray(patch.position) && patch.position.length === 3) obj.position = patch.position.map(Number);
      if (Array.isArray(patch.scale) && patch.scale.length === 3) {
        obj.scale = patch.scale.map(n => clamp(Number(n) || 1, 0.1, 8));
      }
      if (Array.isArray(patch.rotation) && patch.rotation.length === 3) obj.rotation = patch.rotation.map(Number);
      if (typeof patch.name === 'string') obj.name = patch.name;
      notifyChange('object');
    },
    resetAll() {
      this.applyCameraAngle('three-quarter');
      this.applyLightingPreset('three-point');
      this.setMaterial({ color: '#e2e8f0', metalness: 0.75, roughness: 0.18, emissive: false, emissiveColor: '#6366f1' });
      this.setEnvironment({ backgroundType: 'studio', bgColor: '#111522', showGround: true, showGrid: true, wireframe: false, showAxes: true });
      this.clearObjects();
    },
    clearObjects() {
      state.objects = [
        {
          id: 'hero-1',
          type: 'personality',
          name: 'Main Personality',
          position: [0, 0.4, 0],
          scale: [1.0, 1.0, 1.0],
          rotation: [0, 0, 0],
          visible: true,
          isPrimary: true,
        },
      ];
      state.selectedId = 'hero-1';
      notifyChange('object');
    },
    setCamera(pos, target, focalLength) {
      if (Array.isArray(pos) && pos.length === 3) state.camera.position = pos.map(Number);
      if (Array.isArray(target) && target.length === 3) state.camera.target = target.map(Number);
      if (focalLength !== undefined) state.camera.focalLength = clamp(Number(focalLength) || 50, 12, 200);
      notifyChange('camera');
    },
    applyCameraAngle(angleKey) {
      const cfg = CAMERA_ANGLES[angleKey];
      if (!cfg) return;
      state.camera.position = [...cfg.position];
      state.camera.target = [...cfg.target];
      state.camera.focalLength = cfg.focalLength;
      notifyChange('camera');
    },
    applyLightingPreset(presetKey) {
      const cfg = LIGHTING_PRESETS[presetKey];
      if (!cfg) return;
      state.lights.preset = presetKey;
      state.lights.ambient = cfg.ambient;
      state.lights.key = { ...cfg.key, position: [...cfg.key.position] };
      state.lights.fill = { ...cfg.fill, position: [...cfg.fill.position] };
      state.lights.back = { ...cfg.back, position: [...cfg.back.position] };
      notifyChange('lighting');
    },
    setLight(key, patch) {
      if (key === 'ambient') {
        state.lights.ambient = clamp(Number(patch), 0, 1.5);
      } else if (state.lights[key]) {
        Object.assign(state.lights[key], patch);
      }
      notifyChange('lighting');
    },
    setMaterial(patch) {
      Object.assign(state.material, patch);
      notifyChange('material');
    },
    setEnvironment(patch) {
      Object.assign(state.environment, patch);
      notifyChange('environment');
    },
    setOverlay(patch) {
      Object.assign(state.overlay, patch);
      notifyChange('overlay');
    },
    applyScenePreset(preset) {
      if (!preset) return;
      if (preset.backgroundType) state.environment.backgroundType = preset.backgroundType;
      if (preset.bgColor) state.environment.bgColor = preset.bgColor;
      if (Array.isArray(preset.objects)) {
        state.objects = preset.objects.map(o => ({ ...o, visible: true }));
        state.selectedId = state.objects[0]?.id || null;
      }
      if (preset.lightingPreset) this.applyLightingPreset(preset.lightingPreset);
      if (preset.cameraAngle) this.applyCameraAngle(preset.cameraAngle);
      notifyChange('preset');
    },
    loadState(saved) {
      if (!saved) return;
      if (saved.camera) Object.assign(state.camera, saved.camera);
      if (saved.environment) Object.assign(state.environment, saved.environment);
      if (saved.material) Object.assign(state.material, saved.material);
      if (saved.lights) Object.assign(state.lights, saved.lights);
      if (Array.isArray(saved.objects)) state.objects = structuredClone(saved.objects);
      if (saved.overlay) Object.assign(state.overlay, saved.overlay);
      state.selectedId = state.objects[0]?.id || null;
      notifyChange('load');
    },
    captureSnapshot() {
      needsRender = true;
      const rect = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const w = Math.max(240, Math.round(rect.width || 640));
      const h = Math.max(200, Math.round(rect.height || 420));
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      ctx.save();
      ctx.scale(dpr, dpr);
      drawBackground(w, h);
      const basis = getCameraBasis();
      drawGridAndGround(w, h, basis);
      drawSceneObjects(w, h, basis);
      drawLights(w, h, basis);
      ctx.restore();
      return canvas.toDataURL('image/png');
    },
    destroy() {
      destroyed = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      if (resizeObs) resizeObs.disconnect();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('wheel', onWheel);
    },
  };
}
