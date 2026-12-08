import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";

const ROOT = path.resolve("public/images");
const TARGET_W = 560;
const TARGET_H = 420;
const WEBP_QUALITY = 70;

function walk(dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, acc);
    else acc.push(full);
  }
  return acc;
}

const files = walk(ROOT).filter((f) => /\.(jpe?g|png)$/i.test(f));

if (files.length === 0) {
  console.log("No JPG/PNG files to optimize in public/images.");
  process.exit(0);
}

let beforeBytes = 0;
let afterBytes = 0;
let count = 0;

sharp.cache(false);

for (const src of files) {
  const input = fs.readFileSync(src);
  const before = input.length;
  const out = src.replace(/(\.raw)?\.(jpe?g|png)$/i, ".webp");

  const buffer = await sharp(input)
    .rotate()
    .resize(TARGET_W, TARGET_H, { fit: "cover", position: "centre" })
    .webp({ quality: WEBP_QUALITY, effort: 6, smartSubsample: true })
    .toBuffer();

  fs.writeFileSync(out, buffer);
  fs.unlinkSync(src);

  beforeBytes += before;
  afterBytes += buffer.length;
  count++;
}

const savedPct = ((1 - afterBytes / beforeBytes) * 100).toFixed(1);
console.log(
  `Optimized ${count} images to WebP (${TARGET_W}x${TARGET_H}, q=${WEBP_QUALITY}):`,
);
console.log(
  `  Before: ${(beforeBytes / 1024 / 1024).toFixed(2)} MB (avg ${(beforeBytes / count / 1024).toFixed(1)} KB)`,
);
console.log(
  `  After:  ${(afterBytes / 1024 / 1024).toFixed(2)} MB (avg ${(afterBytes / count / 1024).toFixed(1)} KB)`,
);
console.log(`  Saved:  ${savedPct}%`);
