import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const file = path => readFileSync(new URL(path, import.meta.url));

for (const [key, limit] of Object.entries({ title: 30, short_description: 80, full_description: 4000 })) {
  const text = file(key + '.txt').toString('utf8').trim();
  const length = Array.from(text).length;
  assert.ok(length > 0 && length <= limit, key);
  if (key !== 'full_description') assert.ok(!text.includes('\n'), key);
  console.log(key, length, '/', limit);
}

function checkPng(path, width, height, maxBytes) {
  const png = file('images/' + path);
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', path);
  assert.equal(png.subarray(12, 16).toString(), 'IHDR', path);
  assert.equal(png.readUInt32BE(16), width, path);
  assert.equal(png.readUInt32BE(20), height, path);
  assert.equal(png[24], 8, path);
  assert.equal(png[25], 2, path);
  assert.ok(png.length <= maxBytes, path);
  console.log(path, width, '×', height, png.length, 'bytes');
}

checkPng('icon.png', 512, 512, 1024 * 1024);
assert.ok(file('images/icon.png').equals(file('../../../mobile/assets/icon.png')), 'O ícone do APK mudou');
checkPng('featureGraphic.png', 1024, 500, 15 * 1024 * 1024);
const screens = readdirSync(new URL('images/phoneScreenshots/', import.meta.url)).sort();
assert.ok(screens.length >= 4 && screens.length <= 8);
for (const screen of screens) checkPng('phoneScreenshots/' + screen, 1080, 1920, 8 * 1024 * 1024);
