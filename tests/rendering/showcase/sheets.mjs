/* global document */
import { profiles, subjects } from './studio.mjs';

// Fixed crops in the 1200 × 900 reference frames. Each series uses exactly
// the same window across the five meshes, including the unbeveled control.
const crops = [[911, 565], [1059, 249], [141, 377], [736, 483]];

export function comparisonSheet(detail) {
  const sheet = document.createElement('canvas');
  const width = 440, height = 330, gap = 10, left = 285, top = 166;
  sheet.width = left + profiles.length * (width + gap) + 30;
  sheet.height = top + subjects.length * (height + gap) + 38;
  const ctx = sheet.getContext('2d');
  ctx.fillStyle = '#101820';
  ctx.fillRect(0, 0, sheet.width, sheet.height);
  const label = (text, x, y, size, color = '#f0f4f5', weight = 500) => {
    ctx.fillStyle = color;
    ctx.font = weight + ' ' + size + 'px Arial, sans-serif';
    ctx.fillText(text, x, y);
  };
  const accent = '#6edacc';
  label('M2.5   /   MESH AND GEOMETRY', 38, 49, 21, accent, 700);
  label(detail ? 'Corner detail' : 'Bevels under grazing light', 38, 107, 44, '#f0f4f5', 700);
  label(detail ? 'Same 220 × 165 pixel crop per row, enlarged 2×' : 'Fixed camera, material and lights within each row',
    1880, 94, 26, '#afbecb');
  profiles.forEach((n, i) => {
    const title = ['Flat', 'Chamfer'][i] ?? n + ' segments';
    label(title, left + i * (width + gap), top - 16, 26, n === 3 ? accent : '#f0f4f5', 700);
  });
  subjects.forEach((subject, i) => {
    const y = top + i * (height + gap) + height / 2;
    label('0' + (i + 1), 38, y - 42, 21, accent, 700);
    label(subject.name, 38, y, 27, '#f0f4f5', 700);
    label('Bevel radius ' + subject.radius, 38, y + 40, 23, '#afbecb');
  });
  ctx.imageSmoothingQuality = 'high';
  return {
    draw(frame, row, column) {
      const [cx, cy] = crops[row];
      const w = detail ? 220 : frame.width;
      const h = detail ? 165 : frame.height;
      ctx.drawImage(frame, detail ? cx - w / 2 : 0, detail ? cy - 82 : 0, w, h,
        left + column * (width + gap), top + row * (height + gap), width, height);
    },
    encode: () => sheet.toDataURL('image/webp', 0.97),
  };
}

export function rotationSheet(names) {
  const sheet = document.createElement('canvas');
  const width = 400, height = 300, gap = 10;
  sheet.width = 48 + names.length * (width + gap) - gap;
  sheet.height = 820;
  const ctx = sheet.getContext('2d');
  ctx.fillStyle = '#101820';
  ctx.fillRect(0, 0, sheet.width, sheet.height);
  ctx.fillStyle = '#6edacc';
  ctx.font = 'bold 20px Arial';
  ctx.fillText('M3.6   /   MESH AND GEOMETRY', 24, 36);
  ctx.fillStyle = '#f0f4f5';
  ctx.font = 'bold 28px Arial';
  names.forEach((name, i) => ctx.fillText(name, 24 + i * (width + gap), 87));
  ctx.fillStyle = '#afbecb';
  ctx.font = '22px Arial';
  ctx.fillText('Parent scale  (1.25, 1, 0.8)', 24, 432);
  ctx.fillText('Mirrored parent  (−1.25, 1, 0.8)', 24, 794);
  ctx.imageSmoothingQuality = 'high';
  return {
    draw(frame, row, column) {
      ctx.drawImage(frame, 24 + column * (width + gap), 100 + row * 362, width, height);
    },
    encode: () => sheet.toDataURL('image/webp', 0.97),
  };
}
