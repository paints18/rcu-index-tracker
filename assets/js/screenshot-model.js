/**
 * Read a screenshot of the in-game pet inventory: find each pet tile, then work out
 * which pet and variant it shows.
 *
 * Two small neural networks do this, both run in the browser with ONNX Runtime
 * (wasm). Nothing about the screenshot leaves the page.
 *
 *   detector.fp16.onnx  finds the tiles. Takes any image size and returns, per 4px
 *                       cell, a tile-centre score, a log tile size and a sub-cell
 *                       offset.
 *   embedder.fp16.onnx  turns a 64x64 tile crop into a 192-number fingerprint.
 *
 * A tile's guess is the pet whose stored fingerprint is closest. Those
 * fingerprints (fingerprints.bin, row order in fingerprints.json) are built from
 * each pet's icon, so a pet added to the game needs a fingerprint, not a retrain.
 * Both are rebuilt by local/ml/fp.py and local/ml/export.py.
 *
 * About 24 MB the first time (the runtime is 15 of it), so this module is only
 * imported when the dialog is first opened. The browser caches it after that.
 */

const BASE = new URL("../ml/", import.meta.url).href;

const MAX_SIDE = 1600; // larger screenshots are scaled down before detection
const HEAT_MIN = 0.35; // lowest tile-centre score kept
const TILE_PX = 64; // embedder input size
// Guesses returned per tile. More than the five shown: the 11 pets the tracker leaves out
// often rank in the first few, and are dropped before the list is shown.
const TOP = 16;

// A pet the tracker leaves out only wins a tile when it beats the best real pet by
// this much (cosine). Those pets have no icon, so their fingerprints are averages of
// a few real tiles and sit closer to most tiles than an icon-built one does; on a
// blurry or unusual tile they win by a hair. Measured on game screenshots: wrong wins
// reach 0.05, while 42 of the 43 labelled genuine tiles win by 0.11 or more.
const IGNORED_MARGIN = 0.08;

let loading = null;

/** Half-precision numbers to Float32. */
function fromHalf(u16) {
  const out = new Float32Array(u16.length);
  for (let i = 0; i < u16.length; i += 1) {
    const h = u16[i];
    const sign = h & 0x8000 ? -1 : 1;
    const exp = (h >> 10) & 31;
    const frac = h & 1023;
    if (exp === 0) out[i] = sign * 2 ** -14 * (frac / 1024);
    else if (exp === 31) out[i] = frac ? NaN : sign * Infinity;
    else out[i] = sign * 2 ** (exp - 15) * (1 + frac / 1024);
  }
  return out;
}

/** Load the runtime, both networks and the fingerprints, once. */
export function loadModels() {
  loading ??= (async () => {
    const [ort, meta, bin] = await Promise.all([
      import(`${BASE}ort.wasm.min.mjs`),
      fetch(`${BASE}fingerprints.json`).then((r) => r.json()),
      fetch(`${BASE}fingerprints.bin`).then((r) => r.arrayBuffer()),
    ]);
    ort.env.wasm.wasmPaths = BASE;
    ort.env.wasm.numThreads = 1; // more needs cross-origin isolation, which Pages cannot send
    const options = { executionProviders: ["wasm"], graphOptimizationLevel: "all" };
    const [detector, embedder] = await Promise.all([
      ort.InferenceSession.create(`${BASE}detector.fp16.onnx`, options),
      ort.InferenceSession.create(`${BASE}embedder.fp16.onnx`, options),
    ]);
    return { ort, detector, embedder, pets: meta.pets, dim: meta.dim, scale: meta.scale, prints: fromHalf(new Uint16Array(bin)) };
  })();
  // A failed load must not be remembered, or Retry would never work.
  loading.catch(() => {
    loading = null;
  });
  return loading;
}

/** RGBA canvas pixels to planar float RGB in 0..1. */
function planar(context, width, height) {
  const data = context.getImageData(0, 0, width, height).data;
  const n = width * height;
  const out = new Float32Array(3 * n);
  for (let i = 0; i < n; i += 1) {
    out[i] = data[4 * i] / 255;
    out[n + i] = data[4 * i + 1] / 255;
    out[2 * n + i] = data[4 * i + 2] / 255;
  }
  return out;
}

/** Tile boxes `[score, x, y, size]` in the bitmap's own pixels. */
async function findTiles(models, bitmap) {
  const k = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * k);
  const h = Math.round(bitmap.height * k);
  // The network wants sides divisible by 32; the edge pixels are repeated to fill.
  const W = Math.ceil(w / 32) * 32;
  const H = Math.ceil(h / 32) * 32;
  const canvas = new OffscreenCanvas(W, H);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, 0, 0, w, h);
  if (W > w) context.drawImage(canvas, w - 1, 0, 1, h, w, 0, W - w, h);
  if (H > h) context.drawImage(canvas, 0, h - 1, W, 1, 0, h, W, H - h);

  const input = new models.ort.Tensor("float32", planar(context, W, H), [1, 3, H, W]);
  const { maps } = await models.detector.run({ image: input });
  const [, , rows, cols] = maps.dims;
  const m = maps.data;
  const plane = rows * cols;

  const found = [];
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < cols; x += 1) {
      const score = m[y * cols + x];
      if (score <= HEAT_MIN) continue;
      // Only a local maximum is a tile centre.
      let peak = true;
      for (let dy = -1; dy <= 1 && peak; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const yy = y + dy;
          const xx = x + dx;
          if (yy < 0 || xx < 0 || yy >= rows || xx >= cols) continue;
          if (m[yy * cols + xx] > score) {
            peak = false;
            break;
          }
        }
      }
      if (!peak) continue;
      const size = Math.exp(m[plane + y * cols + x]);
      const cx = (x + m[2 * plane + y * cols + x]) * 4;
      const cy = (y + m[3 * plane + y * cols + x]) * 4;
      found.push([score, (cx - size / 2) / k, (cy - size / 2) / k, size / k]);
    }
  }

  // Strongest first; drop a box that mostly covers one already kept.
  found.sort((a, b) => b[0] - a[0]);
  const kept = [];
  for (const box of found) {
    const [, x, y, s] = box;
    const overlaps = kept.some(([, a, b, t]) => {
      const half = 0.5 * Math.min(s, t);
      return Math.min(x + s, a + t) - Math.max(x, a) > half && Math.min(y + s, b + t) - Math.max(y, b) > half;
    });
    if (!overlaps) kept.push(box);
  }
  return kept;
}

/**
 * Best `TOP` fingerprints for each embedding, with a calibrated probability, and
 * the similarity to every pet (for ranking a name search by look).
 */
function nearest(models, embeddings, count) {
  const { prints, dim, pets, scale } = models;
  const total = pets.length;
  const result = [];
  for (let i = 0; i < count; i += 1) {
    const sims = new Float32Array(total); // indexed like `pets`
    let best = -Infinity;
    for (let j = 0; j < total; j += 1) {
      let dot = 0;
      const at = j * dim;
      for (let d = 0; d < dim; d += 1) dot += embeddings[i * dim + d] * prints[at + d];
      sims[j] = dot;
      if (dot > best) best = dot;
    }
    let sum = 0;
    for (let j = 0; j < total; j += 1) sum += Math.exp(scale * (sims[j] - best));
    const order = Array.from({ length: total }, (_, j) => j)
      .sort((a, b) => sims[b] - sims[a])
      .slice(0, TOP);
    if (pets[order[0]].key.startsWith("ignored:")) {
      const real = order.find((j) => !pets[j].key.startsWith("ignored:"));
      if (real !== undefined && sims[order[0]] - sims[real] < IGNORED_MARGIN) {
        order.splice(order.indexOf(real), 1);
        order.unshift(real);
      }
    }
    result.push({ guesses: order.map((j) => ({ ...pets[j], p: Math.exp(scale * (sims[j] - best)) / sum })), sims });
  }
  return result;
}

/**
 * @param {Blob} file An image file.
 * @returns {Promise<{width: number, height: number, tiles: Array<{box: number[], crop: HTMLCanvasElement, guesses: Array, sims: Float32Array}>}>}
 *   Tiles come in reading order (rows top to bottom, then left to right).
 *   Each guess is `{key, name, variant, icon, p}`; `key` is `"slug|variant"`, or
 *   `"ignored:slug|variant"` for a pet the tracker leaves out.
 */
export async function readScreenshot(file) {
  const models = await loadModels();
  const bitmap = await createImageBitmap(file);
  try {
    const boxes = await findTiles(models, bitmap);

    const batch = new Float32Array(boxes.length * 3 * TILE_PX * TILE_PX);
    const scratch = new OffscreenCanvas(TILE_PX, TILE_PX);
    const context = scratch.getContext("2d", { willReadFrequently: true });
    context.imageSmoothingQuality = "high";
    const crops = boxes.map(([, x, y, s], i) => {
      context.clearRect(0, 0, TILE_PX, TILE_PX);
      context.drawImage(bitmap, x, y, s, s, 0, 0, TILE_PX, TILE_PX);
      batch.set(planar(context, TILE_PX, TILE_PX), i * 3 * TILE_PX * TILE_PX);
      const view = document.createElement("canvas");
      view.width = view.height = TILE_PX;
      view.getContext("2d").drawImage(scratch, 0, 0);
      return view;
    });

    let read = [];
    if (boxes.length) {
      const { emb } = await models.embedder.run({
        tiles: new models.ort.Tensor("float32", batch, [boxes.length, 3, TILE_PX, TILE_PX]),
      });
      read = nearest(models, emb.data, boxes.length);
    }

    const tiles = boxes.map((box, i) => ({ box: box.slice(1), crop: crops[i], ...read[i] }));
    // Reading order. Tiles in a row differ by a few pixels in y, so rows are
    // grouped by half a tile before sorting across.
    tiles.sort((a, b) => {
      const half = Math.min(a.box[2], b.box[2]) / 2;
      return Math.abs(a.box[1] - b.box[1]) > half ? a.box[1] - b.box[1] : a.box[0] - b.box[0];
    });
    return { width: bitmap.width, height: bitmap.height, tiles };
  } finally {
    bitmap.close();
  }
}
