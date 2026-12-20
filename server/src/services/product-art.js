import sharp from 'sharp';
import { clamp, truncate } from '../utils/helpers.js';
import { getCategoryProfile } from './catalog-templates.js';

const FONT = "'PingFang SC', 'Hiragino Sans GB', 'Heiti SC', 'Microsoft YaHei', sans-serif";

export const CATEGORY_ART_DEFAULTS = {
  美妆个护: { shape: 'dropper', palette: ['#F6C6C9', '#FBE6D8', '#B93358', '#F4D28A', '#FFF8F2'], decor: 'petals' },
  食品饮料: { shape: 'pouch', palette: ['#E8BE88', '#F9EAD1', '#6D4524', '#F0A65A', '#FFF9EF'], decor: 'leaves' },
  家居生活: { shape: 'diffuser', palette: ['#CBBBA6', '#F0E8DC', '#4D382A', '#E1BE8C', '#FDFAF5'], decor: 'moon' },
  数码配件: { shape: 'earbuds', palette: ['#AFB8F4', '#E8EBFC', '#23264F', '#8CE1D7', '#F8F9FF'], decor: 'soundwaves' },
};

function esc(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function decorSvg(kind, palette) {
  const [c0, c1, dark, accent] = palette;
  const petals = (cx, cy, color, opacity = 0.75) => `
    <g transform="translate(${cx} ${cy})" opacity="${opacity}">
      <ellipse cx="0" cy="-34" rx="20" ry="38" fill="${color}"/>
      <ellipse cx="30" cy="0" rx="38" ry="20" fill="${color}"/>
      <ellipse cx="0" cy="34" rx="20" ry="38" fill="${color}"/>
      <ellipse cx="-30" cy="0" rx="38" ry="20" fill="${color}"/>
      <circle r="13" fill="${palette[4]}"/>
    </g>`;
  switch (kind) {
    case 'petals':
      return `${petals(112, 168, accent, 0.9)}${petals(700, 610, '#FFFFFF', 0.55)}<circle cx="688" cy="148" r="9" fill="${accent}" opacity=".7"/><circle cx="96" cy="640" r="6" fill="#fff" opacity=".6"/>`;
    case 'beans':
      return `<g opacity=".85">${[[118, 168, 34, '#5A3A26'], [676, 180, -28, '#4A2F1E'], [104, 632, 70, '#6B452C'], [690, 612, -42, '#5A3A26']].map(([x, y, r, c]) => `<ellipse cx="${x}" cy="${y}" rx="20" ry="32" fill="${c}" transform="rotate(${r} ${x} ${y})"/><path d="M${x - 14} ${y + 8} Q ${x} ${y - 4} ${x + 14} ${y - 10}" stroke="#D9AE7F" stroke-width="4" fill="none" opacity=".55" transform="rotate(${r} ${x} ${y})"/>`).join('')}</g>`;
    case 'leaves':
      return `<g fill="none" stroke="${dark}" stroke-width="5" opacity=".35"><path d="M80 250 Q 150 180 230 210 Q 170 270 80 250 Z" fill="${dark}" stroke="none"/><path d="M690 600 Q 640 530 560 540 Q 600 610 690 600 Z" fill="${dark}" stroke="none"/><path d="M88 246 Q 150 210 224 212"/><path d="M686 596 Q 640 564 562 542"/></g>`;
    case 'moon':
      return `<path d="M690 128 A 52 52 0 1 0 736 208 A 42 42 0 0 1 690 128 Z" fill="${palette[4]}" opacity=".85"/><circle cx="640" cy="112" r="5" fill="#fff" opacity=".75"/><circle cx="706" cy="248" r="4" fill="#fff" opacity=".6"/><circle cx="112" cy="150" r="4" fill="#fff" opacity=".7"/>`;
    case 'hills':
      return `<path d="M0 650 Q 130 560 270 640 T 560 630 T 800 600 V 800 H 0 Z" fill="${dark}" opacity=".22"/><path d="M0 706 Q 180 640 360 700 T 800 676 V 800 H 0 Z" fill="${dark}" opacity=".26"/>`;
    case 'bubbles':
      return `<g fill="none" stroke="#fff" opacity=".55"><circle cx="120" cy="180" r="28" stroke-width="6"/><circle cx="178" cy="122" r="14" stroke-width="5"/><circle cx="690" cy="610" r="36" stroke-width="6"/><circle cx="640" cy="676" r="13" stroke-width="4"/><circle cx="704" cy="180" r="9" stroke-width="4" fill="#fff"/></g>`;
    case 'soundwaves':
      return `<g fill="none" stroke="${accent}" stroke-width="7" opacity=".7" stroke-linecap="round"><path d="M90 128 Q 128 180 90 232"/><path d="M122 108 Q 180 180 122 252"/><path d="M154 90 Q 232 180 154 270"/><path d="M710 590 Q 672 640 710 690"/><path d="M678 570 Q 620 640 678 710"/></g>`;
    case 'reeds':
      return `<g stroke="${accent}" stroke-width="6" opacity=".45" stroke-linecap="round"><path d="M86 220 L 150 96"/><path d="M120 230 L 142 100"/><path d="M714 610 L 660 720"/><path d="M680 600 L 650 706"/></g>`;
    default:
      return '';
  }
}

function labelSvg({ art, x, y, w, h }) {
  const lines = Array.isArray(art.labelLines) && art.labelLines.length >= 3
    ? art.labelLines
    : [art.brand || '星集严选', truncate(art.title || '星集好物', 7), art.spec || `${getCategoryProfile(art.category).emoji} 精选`];
  const [brand, line2, line3] = lines;
  const innerW = w - 28;
  const fontFor = (text, max, floor = 12) => clamp(Math.floor(innerW / Math.max(1, String(text).length)), floor, max);
  const f2 = fontFor(line2, 30, 13);
  const f3 = fontFor(line3, 18, 10);
  const baseY = y + h * 0.40;
  return `
    <g>
      <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="16" fill="${art.palette?.[4] || '#FFF9F2'}" opacity=".97"/>
      <rect x="${x + 12}" y="${y + 12}" width="${w - 24}" height="${h - 24}" rx="10" fill="none" stroke="${art.palette?.[2] || '#4A2F26'}" stroke-opacity=".25" stroke-width="2"/>
      <text x="${x + w / 2}" y="${y + h * 0.25}" text-anchor="middle" font-family="${FONT}" font-size="${clamp(fontFor(brand, 22), 12, 22)}" font-weight="600" letter-spacing="2" fill="${art.palette?.[2] || '#4A2F26'}" opacity=".85">${esc(brand)}</text>
      <line x1="${x + w * 0.28}" y1="${y + h * 0.325}" x2="${x + w * 0.72}" y2="${y + h * 0.325}" stroke="${art.palette?.[3] || '#D8B07A'}" stroke-width="2.5"/>
      <text x="${x + w / 2}" y="${baseY}" text-anchor="middle" font-family="${FONT}" font-size="${f2}" font-weight="700" fill="${art.palette?.[2] || '#4A2F26'}">${esc(line2)}</text>
      <text x="${x + w / 2}" y="${y + h * 0.66}" text-anchor="middle" font-family="${FONT}" font-size="${f3}" fill="${art.palette?.[2] || '#4A2F26'}" opacity=".72">${esc(line3)}</text>
    </g>`;
}

function shapeSvg(shape, palette, art) {
  const [c0, c1, dark, accent, cream] = palette;
  const bodyGradient = `<linearGradient id="body" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c0}"/></linearGradient>`;
  switch (shape) {
    case 'dropper':
      return `<defs>${bodyGradient}</defs>
        <ellipse cx="400" cy="700" rx="150" ry="24" fill="${dark}" opacity=".18"/>
        <rect x="352" y="330" width="96" height="60" rx="14" fill="${dark}" opacity=".92"/>
        <rect x="300" y="362" width="200" height="330" rx="58" fill="url(#body)" stroke="#fff" stroke-opacity=".5" stroke-width="4"/>
        <rect x="322" y="382" width="28" height="190" rx="14" fill="#fff" opacity=".32"/>
        <rect x="344" y="232" width="112" height="90" rx="20" fill="${dark}"/>
        <rect x="368" y="140" width="64" height="112" rx="30" fill="${dark}"/>
        <rect x="374" y="150" width="14" height="82" rx="7" fill="#fff" opacity=".18"/>
        <circle cx="400" cy="292" r="10" fill="${accent}"/>
        ${labelSvg({ art, x: 322, y: 400, w: 156, h: 250 })}`;
    case 'box':
      return `<defs>${bodyGradient}</defs>
        <ellipse cx="406" cy="658" rx="170" ry="26" fill="${dark}" opacity=".2"/>
        <g transform="rotate(-4 400 450)">
          <rect x="262" y="274" width="300" height="360" rx="26" fill="${cream}"/>
          <rect x="262" y="250" width="300" height="382" rx="26" fill="${cream}" stroke="#fff" stroke-opacity=".6" stroke-width="3"/>
          <rect x="262" y="250" width="300" height="102" rx="26" fill="${dark}"/>
          <rect x="262" y="326" width="300" height="26" fill="${dark}"/>
          <rect x="262" y="352" width="300" height="10" fill="${accent}" opacity=".8"/>
          <circle cx="400" cy="292" r="22" fill="none" stroke="${accent}" stroke-width="5"/>
          <path d="M388 292 L 396 300 L 414 282" fill="none" stroke="${accent}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>
          ${labelSvg({ art, x: 300, y: 392, w: 210, h: 204 })}
        </g>
        <circle cx="604" cy="592" r="12" fill="${accent}" opacity=".85"/>`;
    case 'jar':
      return `<defs>${bodyGradient}</defs>
        <ellipse cx="400" cy="674" rx="150" ry="24" fill="${dark}" opacity=".18"/>
        <rect x="286" y="224" width="228" height="78" rx="26" fill="${dark}"/>
        <rect x="304" y="238" width="70" height="14" rx="7" fill="#fff" opacity=".2"/>
        <rect x="284" y="296" width="232" height="356" rx="54" fill="url(#body)" stroke="#fff" stroke-opacity=".5" stroke-width="4"/>
        <rect x="306" y="318" width="24" height="190" rx="12" fill="#fff" opacity=".3"/>
        ${labelSvg({ art, x: 316, y: 366, w: 170, h: 216 })}
        <circle cx="400" cy="318" r="7" fill="${accent}"/>`;
    case 'bottle':
      return `<defs>${bodyGradient}</defs>
        <ellipse cx="400" cy="690" rx="130" ry="22" fill="${dark}" opacity=".18"/>
        <rect x="312" y="214" width="176" height="60" rx="22" fill="${dark}"/>
        <rect x="332" y="226" width="50" height="12" rx="6" fill="#fff" opacity=".2"/>
        <rect x="300" y="272" width="200" height="400" rx="44" fill="url(#body)" stroke="#fff" stroke-opacity=".5" stroke-width="4"/>
        <rect x="322" y="296" width="26" height="190" rx="13" fill="#fff" opacity=".3"/>
        <path d="M500 330 Q 566 340 556 420 Q 548 488 500 482" fill="none" stroke="${dark}" stroke-width="20" stroke-linecap="round"/>
        ${shapeSvg.handle || ''}
        <path d="M352 190 Q 400 164 448 190" fill="none" stroke="${dark}" stroke-width="14" stroke-linecap="round"/>
        ${labelSvg({ art, x: 322, y: 366, w: 156, h: 236 })}`;
    case 'pouch':
      return `<defs>${bodyGradient}</defs>
        <ellipse cx="400" cy="672" rx="160" ry="24" fill="${dark}" opacity=".18"/>
        <path d="M292 260 L508 260 L546 606 Q 400 664 254 606 Z" fill="url(#body)" stroke="#fff" stroke-opacity=".5" stroke-width="4"/>
        <rect x="284" y="228" width="232" height="48" rx="12" fill="${dark}"/>
        <line x1="300" y1="252" x2="500" y2="252" stroke="#fff" stroke-opacity=".25" stroke-width="4" stroke-dasharray="10 10"/>
        <circle cx="398" cy="300" r="9" fill="${dark}" opacity=".7"/>
        <rect x="270" y="286" width="20" height="260" rx="10" fill="#fff" opacity=".2"/>
        ${labelSvg({ art, x: 316, y: 366, w: 168, h: 214 })}
        <circle cx="452" cy="604" r="8" fill="${accent}" opacity=".8"/>`;
    case 'pillow':
      return `<defs>${bodyGradient}</defs>
        <ellipse cx="400" cy="664" rx="190" ry="26" fill="${dark}" opacity=".16"/>
        <g transform="rotate(-8 400 430)">
          <path d="M196 302 C 300 246, 500 246, 604 302 C 658 398, 658 482, 604 572 C 500 628, 300 628, 196 572 C 142 482, 142 398, 196 302 Z" fill="url(#body)" stroke="#fff" stroke-opacity=".6" stroke-width="6"/>
          <path d="M236 330 C 320 292, 480 292, 564 330" fill="none" stroke="#fff" stroke-opacity=".45" stroke-width="4" stroke-linecap="round"/>
          <path d="M214 548 C 300 594, 500 594, 586 548" fill="none" stroke="${dark}" stroke-opacity=".22" stroke-width="4" stroke-linecap="round"/>
          <rect x="322" y="350" width="160" height="176" rx="20" fill="${cream}" opacity=".97"/>
          <text x="402" y="394" text-anchor="middle" font-family="${FONT}" font-size="18" font-weight="600" letter-spacing="2" fill="${dark}" opacity=".82">${esc(art.brand || '星集严选')}</text>
          <line x1="360" y1="410" x2="444" y2="410" stroke="${accent}" stroke-width="2.5"/>
          <text x="402" y="452" text-anchor="middle" font-family="${FONT}" font-size="25" font-weight="700" fill="${dark}">${esc(art.line2 || '云感好物')}</text>
          <text x="402" y="492" text-anchor="middle" font-family="${FONT}" font-size="14" fill="${dark}" opacity=".68">${esc(art.line3 || '舒适每一天')}</text>
        </g>`;
    case 'earbuds':
      return `<defs>${bodyGradient}</defs>
        <ellipse cx="400" cy="676" rx="170" ry="24" fill="${dark}" opacity=".2"/>
        <rect x="250" y="252" width="300" height="286" rx="96" fill="url(#body)" stroke="#fff" stroke-opacity=".55" stroke-width="4"/>
        <path d="M262 352 Q 400 300 538 352" fill="none" stroke="${dark}" stroke-opacity=".5" stroke-width="5"/>
        <circle cx="400" cy="496" r="8" fill="${accent}"/>
        <g>
          <path d="M322 322 Q 296 360 312 412 Q 322 446 350 438 Q 374 430 370 392 L 366 356 Q 360 318 322 322 Z" fill="${cream}" stroke="${dark}" stroke-opacity=".25" stroke-width="3"/>
          <rect x="344" y="424" width="17" height="74" rx="8.5" fill="${cream}" stroke="${dark}" stroke-opacity=".25" stroke-width="3" transform="rotate(10 352 460)"/>
          <circle cx="330" cy="364" r="11" fill="${dark}" opacity=".7"/>
        </g>
        <g>
          <path d="M478 322 Q 504 360 488 412 Q 478 446 450 438 Q 426 430 430 392 L 434 356 Q 440 318 478 322 Z" fill="${cream}" stroke="${dark}" stroke-opacity=".25" stroke-width="3"/>
          <rect x="439" y="424" width="17" height="74" rx="8.5" fill="${cream}" stroke="${dark}" stroke-opacity=".25" stroke-width="3" transform="rotate(-10 448 460)"/>
          <circle cx="470" cy="364" r="11" fill="${dark}" opacity=".7"/>
        </g>
        <rect x="300" y="566" width="200" height="128" rx="18" fill="${cream}" opacity=".97"/>
        <text x="400" y="598" text-anchor="middle" font-family="${FONT}" font-size="16" font-weight="600" letter-spacing="2" fill="${dark}" opacity=".82">${esc(art.brand || '星集严选')}</text>
        <text x="400" y="638" text-anchor="middle" font-family="${FONT}" font-size="24" font-weight="700" fill="${dark}">${esc(art.line2 || '声屿蓝牙耳机')}</text>
        <text x="400" y="668" text-anchor="middle" font-family="${FONT}" font-size="13" fill="${dark}" opacity=".65">${esc(art.line3 || '轻巧随行 · 好声音')}</text>`;
    case 'diffuser':
      return `<defs>${bodyGradient}</defs>
        <ellipse cx="400" cy="684" rx="148" ry="24" fill="${dark}" opacity=".18"/>
        <g stroke="${dark}" stroke-width="7" stroke-linecap="round" opacity=".9">
          <line x1="378" y1="386" x2="288" y2="150"/>
          <line x1="392" y1="384" x2="346" y2="118"/>
          <line x1="408" y1="384" x2="430" y2="126"/>
          <line x1="422" y1="386" x2="508" y2="164"/>
        </g>
        <g fill="${accent}">
          <circle cx="288" cy="150" r="10" /><circle cx="346" cy="118" r="9" /><circle cx="430" cy="126" r="10" /><circle cx="508" cy="164" r="9" />
        </g>
        <rect x="358" y="360" width="84" height="50" rx="14" fill="${dark}"/>
        <rect x="326" y="400" width="148" height="276" rx="34" fill="url(#body)" stroke="#fff" stroke-opacity=".5" stroke-width="4"/>
        <rect x="344" y="420" width="20" height="150" rx="10" fill="#fff" opacity=".28"/>
        ${labelSvg({ art, x: 342, y: 456, w: 116, h: 168 })}
        <circle cx="400" cy="420" r="6" fill="${accent}"/>`;
    default:
      return `<defs>${bodyGradient}</defs><rect x="270" y="280" width="260" height="330" rx="44" fill="url(#body)"/>${labelSvg({ art, x: 316, y: 356, w: 168, h: 190 })}`;
  }
}

/**
 * 生成一张 800x800 的商品主视觉插画（未依赖外部图片素材）。
 */
export function buildProductArtSvg({ title, brand, category, spec, art }) {
  const profile = getCategoryProfile(category);
  const defaults = CATEGORY_ART_DEFAULTS[category] || CATEGORY_ART_DEFAULTS['家居生活'];
  const finalArt = {
    shape: art?.shape || defaults.shape,
    palette: art?.palette || defaults.palette,
    decor: art?.decor || defaults.decor,
    labelLines: art?.labelLines,
    brand: art?.brand || brand || '星集严选',
    title: art?.title || title || '星集好物',
    category,
  };
  if (!finalArt.labelLines) {
    const cleanTitle = String(title || '星集好物').replace(/\s+/g, ' ');
    finalArt.labelLines = [
      finalArt.brand || '星集严选',
      truncate(cleanTitle, 7),
      spec || profile.defaultSpec,
    ];
  }
  finalArt.line2 = finalArt.labelLines[1];
  finalArt.line3 = finalArt.labelLines[2];
  const palette = finalArt.palette;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800" viewBox="0 0 800 800">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="${palette[0]}"/><stop offset="1" stop-color="${palette[1]}"/>
      </linearGradient>
      <radialGradient id="glow" cx="0.5" cy="0.42" r="0.62">
        <stop offset="0" stop-color="#ffffff" stop-opacity=".62"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <rect width="800" height="800" fill="url(#bg)"/>
    <circle cx="640" cy="140" r="190" fill="${palette[3]}" opacity=".32"/>
    <circle cx="120" cy="690" r="170" fill="#ffffff" opacity=".22"/>
    <rect width="800" height="800" fill="url(#glow)"/>
    ${decorSvg(finalArt.decor, palette)}
    ${shapeSvg(finalArt.shape, palette, finalArt)}
    <rect x="26" y="26" width="748" height="748" rx="44" fill="none" stroke="#ffffff" stroke-opacity=".5" stroke-width="3"/>
    <g transform="translate(46 738)">
      <rect x="0" y="-30" width="190" height="44" rx="22" fill="#ffffff" opacity=".82"/>
      <text x="95" y="0" text-anchor="middle" font-family="${FONT}" font-size="20" font-weight="600" fill="${palette[2]}">${esc(finalArt.brand)} · 星集优选</text>
    </g>
  </svg>`;
}

export async function writeProductArtPng(outputPath, product, size = 800) {
  const svg = buildProductArtSvg(product);
  await sharp(Buffer.from(svg)).resize(size, size).png({ compressionLevel: 9 }).toFile(outputPath);
  return outputPath;
}

export async function renderProductArtBuffer(product, size = 800) {
  const svg = buildProductArtSvg(product);
  return sharp(Buffer.from(svg)).resize(size, size).png({ compressionLevel: 9 }).toBuffer();
}
