/**
 * dom.js — CSP-safe, zero-innerHTML DOM construction utilities for Media Studio.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

function applyProps(node, props) {
  if (!props) return;
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'className') {
      node.className = String(v);
    } else if (k === 'textContent') {
      node.textContent = String(v);
    } else if (k === 'htmlFor') {
      node.setAttribute('for', String(v));
    } else if (k === 'style' && typeof v === 'object') {
      Object.assign(node.style, v);
    } else if (k === 'dataset' && typeof v === 'object') {
      for (const [dk, dv] of Object.entries(v)) {
        if (dv !== undefined && dv !== null) node.dataset[dk] = String(dv);
      }
    } else if (k.startsWith('on') && typeof v === 'function') {
      node.addEventListener(k.slice(2).toLowerCase(), v);
    } else if (k in node && k !== 'list' && k !== 'type' && typeof v !== 'object') {
      try {
        node[k] = v;
      } catch {
        node.setAttribute(k, v === true ? '' : String(v));
      }
    } else {
      node.setAttribute(k, v === true ? '' : String(v));
    }
  }
}

function appendChildren(parent, children) {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (Array.isArray(child)) {
      appendChildren(parent, child);
    } else if (typeof child === 'string' || typeof child === 'number') {
      parent.appendChild(parent.ownerDocument.createTextNode(String(child)));
    } else {
      parent.appendChild(child);
    }
  }
}

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  applyProps(node, props);
  appendChildren(node, children);
  return node;
}

export function svgEl(tag, attrs = {}, ...children) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    node.setAttribute(k, String(v));
  }
  appendChildren(node, children);
  return node;
}

export function clearNode(node) {
  if (node) node.replaceChildren();
}

const ICON_PATHS = {
  studio: 'M13 2L3 14h7l-1 8 10-12h-7l1-8z',
  library: 'M4 19.5A2.5 2.5 0 016.5 17H20M4 19.5A2.5 2.5 0 006.5 22H20V2H6.5A2.5 2.5 0 004 4.5v15z',
  gallery: 'M3 5a2 2 0 012-2h14a2 2 0 012 2v14a2 2 0 01-2 2H5a2 2 0 01-2-2V5zM8.5 10a1.5 1.5 0 100-3 1.5 1.5 0 000 3zM21 15l-5-4-5 5-3-3-5 5',
  projects: 'M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z',
  analytics: 'M3 3v18h18M7 15v3M12 11v7M17 7v11',
  stage: 'M12 3l7 4v6c0 4-3 6-7 8-4-2-7-4-7-8V7l7-4z',
  render: 'M3 4h18v16H3V4zM3 15l5-5 4 4 4-3 5 4',
  compare: 'M3 5a2 2 0 012-2h5v18H5a2 2 0 01-2-2V5zM14 3h5a2 2 0 012 2v14a2 2 0 01-2 2h-5V3z',
  wand: 'M14 4l2.5 2.5L7.5 15.5 5 13 14 4zM4 19h8M5 16l-1.5 1.5M18.5 9.5L20 8M3 3l3 3',
  generate: 'M13 2L3 14h7l-1 8 10-12h-7l1-8z',
  trash: 'M3 6h18M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2m3 0v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6h14z',
  add: 'M12 5v14M5 12h14',
  refresh: 'M21 12a9 9 0 11-9-9M21 3v6h-6',
  send: 'M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z',
  check: 'M20 6L9 17l-5-5',
  copy: 'M9 9h11a1 1 0 011 1v10a1 1 0 01-1 1H9a1 1 0 01-1-1V10a1 1 0 011-1zM5 15H4a1 1 0 01-1-1V4a1 1 0 011-1h10a1 1 0 011 1v1',
  variables: 'M4 7h16M4 12h10M4 17h6',
  seed: 'M12 3a6 6 0 016 6c0 3-2 4.5-3.5 6S13 18 13 21h-2c0-4 1-5.5 2.5-7S15 11 15 9a3 3 0 00-6 0c0 1 .5 2 1.5 3',
  download: 'M21 15v3a2 2 0 01-2 2H5a2 2 0 01-2-2v-3M7 10l5 5 5-5M12 15V3',
  settings: 'M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 11-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 11-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 11-2.83-2.83l.06-.06a1.65 1.65 0 00.33-1.82 1.65 1.65 0 00-1.51-1H3a2 2 0 110-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 112.83-2.83l.06.06a1.65 1.65 0 001.82.33H9a1.65 1.65 0 001-1.51V3a2 2 0 114 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 112.83 2.83l-.06.06a1.65 1.65 0 00-.33 1.82V9a1.65 1.65 0 001.51 1H21a2 2 0 110 4h-.09a1.65 1.65 0 00-1.51 1z',
  edit: 'M17 3a2.85 2.85 0 114 4L7.5 20.5 2 22l1.5-5.5L17 3z',
  star: 'M12 2l3 6.5 7 .8-5.2 4.7 1.4 6.9L12 17.8 5.8 20.9l1.4-6.9L2 9.3l7-.8L12 2z',
  image: 'M4 5h16a1 1 0 011 1v12a1 1 0 01-1 1H4a1 1 0 01-1-1V6a1 1 0 011-1zm1 2v10h14V7H5zm2 2a1.5 1.5 0 110 3 1.5 1.5 0 010-3zm2.5 6.5L12 13l3 4h-7.5z',
  video: 'M3 6h12a1 1 0 011 1v10a1 1 0 01-1 1H3a1 1 0 01-1-1V7a1 1 0 011-1zm2 3v6l4-3-4-3zm10 0v6h2V9h-2zM18 9h3v6h-3z',
  audio: 'M9 18V6l8-2v12M9 10l8-2M7 20a2 2 0 110-4 2 2 0 010 4zm8-2a2 2 0 110-4 2 2 0 010 4z',
  eye: 'M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12zM12 15a3 3 0 100-6 3 3 0 000 6z',
  'eye-off': 'M2 2l20 20M6.6 6.6A10.9 10.9 0 002 12s3.5 6 10 6c1.4 0 2.7-.25 3.9-.67M9.9 5.3A11.5 11.5 0 0112 5c6.5 0 10 7 10 7a18.6 18.6 0 01-2.3 3.1M9.9 9.9a3 3 0 004.2 4.2',
  search: 'M10 4a6 6 0 103.65 10.8l4.28 4.27 1.42-1.41-4.28-4.28A6 6 0 0010 4zm0 2a4 4 0 110 8 4 4 0 010-8z',
  target: 'M12 2a10 10 0 100 20 10 10 0 000-20zm0 2a8 8 0 110 16 8 8 0 010-16zm0 3a5 5 0 100 10 5 5 0 000-10zm0 2a3 3 0 110 6 3 3 0 010-6z',
  heart: 'M12 21s-7.5-4.7-9.7-8.9C1 9.5 2.4 6 5.5 6c1.8 0 3.2 1 3.9 2.4C10.1 7 11.5 6 13.3 6c3.1 0 4.5 3.5 3.2 6.1C14.3 16.3 12 21 12 21z',
};

/**
 * icon(name, size=14) -> inline SVG element (stroke, currentColor).
 * CSP-safe, no innerHTML. Names come from ICON_PATHS.
 */
export function icon(name, size = 14) {
  const path = ICON_PATHS[name] || ICON_PATHS.studio;
  const svg = svgEl('svg', {
    width: String(size),
    height: String(size),
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '2',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
  });
  svg.appendChild(svgEl('path', { d: path }));
  return svg;
}

export function toast(message, type = 'info', duration = 3800) {
  if (typeof window !== 'undefined' && typeof window.showToast === 'function') {
    window.showToast(message, type, duration);
  }
}

export function downloadBlob(content, filename, mimeType = 'application/json') {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadUrl(url, filename) {
  const a = document.createElement('a');
  a.href = url;
  a.download = filename || 'media-asset';
  a.target = '_blank';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}
