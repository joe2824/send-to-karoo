'use strict';

function parseGeometry(raw) {
  let parsed;
  try {
    parsed = JSON.parse(raw || '[]');
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed
    .filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))
    .map((p) => ({ lat: p[0], lng: p[1], ele: Number.isFinite(p[2]) ? p[2] : null }));
}

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };

function escapeXml(text) {
  return String(text)
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
    .replace(/[&<>"]/g, (c) => ENTITIES[c]);
}

const coord = (n) => Number(n.toFixed(7)).toString();

/** Same document as TREK's own tour export: one track with the whole saved line. */
function buildGpx(name, points) {
  const title = escapeXml(name);
  const trkpts = points.map((p) => {
    const ele = p.ele === null ? '' : `<ele>${coord(p.ele)}</ele>`;
    return `<trkpt lat="${coord(p.lat)}" lon="${coord(p.lng)}">${ele}</trkpt>`;
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="TREK" xmlns="http://www.topografix.com/GPX/1/1">',
    `<metadata><name>${title}</name></metadata>`,
    `<trk><name>${title}</name><trkseg>`,
    ...trkpts,
    '</trkseg></trk>',
    '</gpx>',
  ].join('\n');
}

/** Hammerhead names a route after its file, so spaces and umlauts stay. */
function gpxFilename(name) {
  const base = String(name)
    .replace(/[\x00-\x1f\x7f"\\/:*?<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return `${[...base].slice(0, 80).join('') || 'Tour'}.gpx`;
}

function distanceMeters(points) {
  const rad = Math.PI / 180;
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const h =
      Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
      Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
    total += 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  return Math.round(total);
}

const PREVIEW_POINTS = 80;

/** The line as an SVG path, fitted into a 100 x 100 box with north up. */
function previewPath(points) {
  const step = Math.max(1, (points.length - 1) / (PREVIEW_POINTS - 1));
  const picked = [];
  for (let i = 0; i < points.length - 1; i += step) picked.push(points[Math.round(i)]);
  picked.push(points[points.length - 1]);

  const scale = Math.cos((points[0].lat * Math.PI) / 180);
  const xs = picked.map((p) => p.lng * scale);
  const ys = picked.map((p) => -p.lat);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  const width = Math.max(...xs) - left;
  const height = Math.max(...ys) - top;
  const factor = 100 / (Math.max(width, height) || 1);
  // At least 0: a rounding error a hair below it would print as "-0.0".
  const at = (value, start, size) => Math.max(0, (value - start - size / 2) * factor + 50).toFixed(1);
  return `M${picked.map((_, i) => `${at(xs[i], left, width)} ${at(ys[i], top, height)}`).join('L')}`;
}

module.exports = { parseGeometry, buildGpx, gpxFilename, distanceMeters, previewPath };
