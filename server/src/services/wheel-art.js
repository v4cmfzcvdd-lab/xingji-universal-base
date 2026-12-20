import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { config } from '../config.js';
import { hashString, truncate } from '../utils/helpers.js';

const FONT = "'PingFang SC', 'Hiragino Sans GB', 'Heiti SC', 'Microsoft YaHei', sans-serif";
const FALLBACK_COLORS = ['#FF6B4A', '#FFC93C', '#2EC4B6', '#7C5CFC', '#FF8FAB', '#4D96FF', '#F4A261', '#06D6A0'];

function esc(text) {
  return String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function polar(cx, cy, r, angleFromTop) {
  const rad = ((angleFromTop - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function isLight(hex) {
  const clean = String(hex || '').replace('#', '');
  if (clean.length !== 6) return false;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return (0.299 * r + 0.587 * g + 0.114 * b) > 165;
}

export function buildWheelSvg(activity) {
  const prizes = (activity.config?.prizes || activity.config?.drawPool || []).slice(0, 8);
  const n = Math.max(2, prizes.length);
  const cx = 360;
  const cy = 360;
  const radius = 322;
  const angle = 360 / n;
  const theme = activity.theme || {};
  const primary = theme.primary || '#FF6B4A';
  const accent = theme.accent || '#FFC93C';
  const colors = [primary, accent, ...FALLBACK_COLORS.filter((c) => c !== primary && c !== accent)].slice(0, n);

  const slices = [];
  const labels = [];
  for (let i = 0; i < n; i += 1) {
    const start = i * angle;
    const end = (i + 1) * angle;
    const p0 = polar(cx, cy, radius, start);
    const p1 = polar(cx, cy, radius, end);
    const largeArc = angle > 180 ? 1 : 0;
    const color = colors[i % colors.length];
    slices.push(`<path d="M ${cx} ${cy} L ${p0.x.toFixed(2)} ${p0.y.toFixed(2)} A ${radius} ${radius} 0 ${largeArc} 1 ${p1.x.toFixed(2)} ${p1.y.toFixed(2)} Z" fill="${color}" stroke="#ffffff" stroke-opacity=".55" stroke-width="2.5"/>`);
    const mid = start + angle / 2;
    const lp = polar(cx, cy, radius * 0.64, mid);
    const rawLabel = prizes[i]?.shortName || prizes[i]?.name || '好礼';
    const label = truncate(String(rawLabel), 6);
    const fontSize = label.length <= 4 ? 31 : label.length === 5 ? 27 : 23;
    const fill = isLight(color) ? '#3A2517' : '#FFFFFF';
    // 下半圈的标签旋转 180°，避免文字倒置，提升可读性。
    const labelRotation = mid > 90 && mid < 270 ? mid + 180 : mid;
    labels.push(`<g transform="rotate(${labelRotation.toFixed(2)} ${lp.x.toFixed(2)} ${lp.y.toFixed(2)})">
      <text x="${lp.x.toFixed(2)}" y="${(lp.y + 1).toFixed(2)}" text-anchor="middle" dominant-baseline="middle" font-family="${FONT}" font-size="${fontSize}" font-weight="800" fill="rgba(0,0,0,.28)" transform="translate(0 2)">${esc(label)}</text>
      <text x="${lp.x.toFixed(2)}" y="${lp.y.toFixed(2)}" text-anchor="middle" dominant-baseline="middle" font-family="${FONT}" font-size="${fontSize}" font-weight="800" fill="${fill}">${esc(label)}</text>
    </g>`);
  }

  const dots = [];
  for (let i = 0; i < 24; i += 1) {
    const p = polar(cx, cy, 346, i * 15);
    dots.push(`<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${i % 2 === 0 ? 5.5 : 3.5}" fill="${i % 2 === 0 ? accent : '#FFFFFF'}" opacity="${i % 2 === 0 ? 0.95 : 0.7}"/>`);
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="720" viewBox="0 0 720 720">
    <defs>
      <radialGradient id="outer" cx="50%" cy="42%" r="62%">
        <stop offset="0" stop-color="${primary}"/><stop offset="1" stop-color="${theme.dark || '#3B1F1A'}"/>
      </radialGradient>
      <radialGradient id="gloss" cx="50%" cy="30%" r="70%">
        <stop offset="0" stop-color="#ffffff" stop-opacity=".32"/><stop offset=".55" stop-color="#ffffff" stop-opacity="0"/><stop offset="1" stop-color="#000000" stop-opacity=".16"/>
      </radialGradient>
      <filter id="soft" x="-20%" y="-20%" width="140%" height="140%">
        <feDropShadow dx="0" dy="12" stdDeviation="16" flood-color="#2A120C" flood-opacity=".35"/>
      </filter>
    </defs>
    <circle cx="360" cy="360" r="358" fill="url(#outer)"/>
    <circle cx="360" cy="360" r="352" fill="none" stroke="#ffffff" stroke-opacity=".35" stroke-width="3" stroke-dasharray="4 10"/>
    ${dots.join('')}
    <g filter="url(#soft)">
      <circle cx="360" cy="360" r="${radius}" fill="${primary}"/>
      ${slices.join('')}
      <circle cx="360" cy="360" r="${radius}" fill="url(#gloss)"/>
      <circle cx="360" cy="360" r="${radius}" fill="none" stroke="#ffffff" stroke-width="8" stroke-opacity=".9"/>
    </g>
    ${labels.join('')}
    <circle cx="360" cy="360" r="82" fill="#FFFDF8" stroke="${accent}" stroke-width="10"/>
    <circle cx="360" cy="360" r="68" fill="none" stroke="${primary}" stroke-opacity=".25" stroke-width="3" stroke-dasharray="5 6"/>
    <text x="360" y="348" text-anchor="middle" font-family="${FONT}" font-size="28" font-weight="800" fill="${theme.dark || '#3B1F1A'}">星集</text>
    <text x="360" y="382" text-anchor="middle" font-family="${FONT}" font-size="22" font-weight="700" fill="${primary}">抽奖</text>
  </svg>`;
}

export async function getWheelPng(activity) {
  const key = hashString(`${JSON.stringify(activity.config?.prizes || [])}|${JSON.stringify(activity.theme || {})}`);
  const filename = `wheel-${activity.id}-${key}.png`;
  const output = path.join(config.uploadDir, filename);
  if (!fs.existsSync(output)) {
    fs.mkdirSync(config.uploadDir, { recursive: true });
    const buffer = await sharp(Buffer.from(buildWheelSvg(activity))).png({ compressionLevel: 9 }).toBuffer();
    fs.writeFileSync(output, buffer);
    return buffer;
  }
  return fs.readFileSync(output);
}

export const wheelArtInternals = { polar, isLight };
