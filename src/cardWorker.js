const WARP_W = 140;
const WARP_H = 200;

self.Module = {
  locateFile: (path) => new URL(`../vendor/${path}`, self.location.href).href,
};

importScripts("../vendor/opencv.js");

let cvInstance = null;
let templates = [];
let mats = null;
let pendingTemplates = null;
let readySent = false;

function waitForWorkerCv(timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const start = performance.now();

    const finish = (cvObj) => {
      if (!cvObj || typeof cvObj.Mat !== "function") {
        reject(new Error("OpenCV WASM không khởi tạo đúng."));
        return;
      }
      try {
        delete cvObj.then;
      } catch {
        // Bỏ qua nếu thuộc tính không thể xóa.
      }
      resolve(cvObj);
    };

    const check = () => {
      const cvObj = self.cv;
      if (!cvObj) {
        if (performance.now() - start > timeoutMs) {
          reject(new Error("Quá thời gian nạp OpenCV.js trong Worker."));
          return;
        }
        setTimeout(check, 20);
        return;
      }

      if (typeof cvObj.Mat === "function") {
        finish(cvObj);
        return;
      }

      if (typeof cvObj.then === "function") {
        const registerReady = cvObj.then.bind(cvObj);
        const timer = setTimeout(() => {
          reject(new Error("Quá thời gian khởi tạo OpenCV WASM."));
        }, timeoutMs);

        registerReady(() => {
          clearTimeout(timer);
          finish(self.cv);
        });
        return;
      }

      const poll = setInterval(() => {
        if (self.cv && typeof self.cv.Mat === "function") {
          clearInterval(poll);
          finish(self.cv);
        } else if (performance.now() - start > timeoutMs) {
          clearInterval(poll);
          reject(new Error("Quá thời gian khởi tạo OpenCV WASM."));
        }
      }, 25);
    };

    check();
  });
}

function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function orderCardCorners(pts) {
  const cx = (pts[0].x + pts[1].x + pts[2].x + pts[3].x) / 4;
  const cy = (pts[0].y + pts[1].y + pts[2].y + pts[3].y) / 4;
  const sorted = [...pts].sort(
    (a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx)
  );

  let tlIdx = 0;
  let bestSum = Infinity;
  for (let i = 0; i < 4; i += 1) {
    const s = sorted[i].x + sorted[i].y;
    if (s < bestSum) {
      bestSum = s;
      tlIdx = i;
    }
  }

  const ordered = [
    sorted[tlIdx],
    sorted[(tlIdx + 1) % 4],
    sorted[(tlIdx + 2) % 4],
    sorted[(tlIdx + 3) % 4],
  ];

  const [tl, tr, br, bl] = ordered;
  const topW = dist(tl, tr);
  const bottomW = dist(bl, br);
  const leftH = dist(tl, bl);
  const rightH = dist(tr, br);
  const avgW = (topW + bottomW) / 2;
  const avgH = (leftH + rightH) / 2;

  if (avgW > avgH) {
    return {
      corners: [tr, br, bl, tl],
      shortSide: avgH,
      longSide: avgW,
      parallelRatioW: Math.min(leftH, rightH) / Math.max(leftH, rightH, 1),
      parallelRatioH: Math.min(topW, bottomW) / Math.max(topW, bottomW, 1),
    };
  }

  return {
    corners: [tl, tr, br, bl],
    shortSide: avgW,
    longSide: avgH,
    parallelRatioW: Math.min(topW, bottomW) / Math.max(topW, bottomW, 1),
    parallelRatioH: Math.min(leftH, rightH) / Math.max(leftH, rightH, 1),
  };
}

function isCornerIndexZone(cx, cy) {
  const left = cx < 25;
  const right = cx > WARP_W - 25;
  const top = cy < 52;
  const bottom = cy > WARP_H - 52;
  return (left && top) || (right && top) || (left && bottom) || (right && bottom);
}

function buildTemplatesFromBuffers(cv, templatesData) {
  const built = [];
  for (const item of templatesData) {
    let full = null;
    let gray = null;
    let bin = null;
    let cropped = null;
    let resized = null;

    try {
      full = new cv.Mat(item.height, item.width, cv.CV_8UC4);
      full.data.set(new Uint8ClampedArray(item.buffer));
      gray = new cv.Mat();
      bin = new cv.Mat();
      cv.cvtColor(full, gray, cv.COLOR_RGBA2GRAY);
      cv.threshold(gray, bin, 180, 255, cv.THRESH_BINARY_INV);

      const data = bin.data;
      const w = item.width;
      const h = item.height;
      let minX = w;
      let maxX = 0;
      let minY = h;
      let maxY = 0;
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          if (data[y * w + x] > 0) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }

      if (minX > maxX || minY > maxY) {
        minX = 12;
        maxX = 36;
        minY = 10;
        maxY = 38;
      }

      const rx = Math.max(0, minX - 1);
      const ry = Math.max(0, minY - 1);
      const rw = Math.min(w - rx, Math.max(4, maxX - rx + 2));
      const rh = Math.min(h - ry, Math.max(4, maxY - ry + 2));
      cropped = bin.roi(new cv.Rect(rx, ry, rw, rh));
      resized = new cv.Mat();
      cv.resize(cropped, resized, new cv.Size(14, 20), 0, 0, cv.INTER_AREA);
      built.push({ value: item.value, mat: resized });
      resized = null;
    } finally {
      full?.delete();
      gray?.delete();
      bin?.delete();
      cropped?.delete();
      resized?.delete();
    }
  }
  return built;
}

function initReusableMats(cv) {
  return {
    src: null,
    srcW: 0,
    srcH: 0,
    gray: new cv.Mat(),
    blurred: new cv.Mat(),
    edges: new cv.Mat(),
    binary: new cv.Mat(),
    kernel: cv.Mat.ones(3, 3, cv.CV_8U),
    approx: new cv.Mat(),
    srcPts: new cv.Mat(4, 1, cv.CV_32FC2),
    dstPts: cv.matFromArray(4, 1, cv.CV_32FC2, [
      0, 0,
      WARP_W, 0,
      WARP_W, WARP_H,
      0, WARP_H,
    ]),
    M: new cv.Mat(),
    warped: new cv.Mat(),
    green: new cv.Mat(WARP_H, WARP_W, cv.CV_8UC1),
    adaptiveInk: new cv.Mat(),
    globalInk: new cv.Mat(),
    fullInk: new cv.Mat(),
    centerInk: new cv.Mat(),
    labels: new cv.Mat(),
    stats: new cv.Mat(),
    centroids: new cv.Mat(),
    brFlipped: new cv.Mat(),
    matchRes: new cv.Mat(),
  };
}

function collectQuadCandidates(cv, maskMat, retrievalMode, frameArea, candidates) {
  const contours = new cv.MatVector();
  const hierarchy = new cv.Mat();
  const approx = mats.approx;

  try {
    cv.findContours(
      maskMat,
      contours,
      hierarchy,
      retrievalMode,
      cv.CHAIN_APPROX_SIMPLE
    );

    const total = contours.size();
    for (let i = 0; i < total; i += 1) {
      const cnt = contours.get(i);
      try {
        const area = cv.contourArea(cnt);
        if (area < frameArea * 0.008 || area > frameArea * 0.5) continue;

        const peri = cv.arcLength(cnt, true);
        cv.approxPolyDP(cnt, approx, 0.028 * peri, true);
        if (approx.rows !== 4 || !cv.isContourConvex(approx)) continue;

        const data = approx.data32S;
        const pts = [
          { x: data[0], y: data[1] },
          { x: data[2], y: data[3] },
          { x: data[4], y: data[5] },
          { x: data[6], y: data[7] },
        ];

        const ordered = orderCardCorners(pts);
        const ratio = ordered.shortSide / Math.max(ordered.longSide, 1);
        if (ratio < 0.5 || ratio > 0.88) continue;
        if (ordered.parallelRatioW < 0.62 || ordered.parallelRatioH < 0.62) continue;

        const center = {
          x: (pts[0].x + pts[1].x + pts[2].x + pts[3].x) / 4,
          y: (pts[0].y + pts[1].y + pts[2].y + pts[3].y) / 4,
        };

        const duplicate = candidates.some(
          (c) => dist(c.center, center) < Math.min(ordered.shortSide * 0.45, 36)
        );
        if (duplicate) continue;

        candidates.push({
          corners: ordered.corners,
          center,
          area,
        });
      } finally {
        cnt.delete();
      }
    }
  } finally {
    contours.delete();
    hierarchy.delete();
  }
}

function matchCornerRank(cv, fullInk) {
  const scores = new Map();
  let bestValue = null;
  let bestScore = -1;

  let tlRoi = null;
  let brRoi = null;

  try {
    tlRoi = fullInk.roi(new cv.Rect(3, 6, 22, 30));
    brRoi = fullInk.roi(new cv.Rect(WARP_W - 25, WARP_H - 36, 22, 30));
    cv.rotate(brRoi, mats.brFlipped, cv.ROTATE_180);

    for (const tpl of templates) {
      let bestForRank = -1;
      for (const roi of [tlRoi, mats.brFlipped]) {
        cv.matchTemplate(roi, tpl.mat, mats.matchRes, cv.TM_CCOEFF_NORMED);
        const mm = cv.minMaxLoc(mats.matchRes);
        if (Number.isFinite(mm.maxVal) && mm.maxVal > bestForRank) {
          bestForRank = mm.maxVal;
        }
      }
      scores.set(tpl.value, bestForRank);
      if (bestForRank > bestScore) {
        bestScore = bestForRank;
        bestValue = tpl.value;
      }
    }
  } finally {
    tlRoi?.delete();
    brRoi?.delete();
  }

  return { bestValue, bestScore, scores };
}

function countCornerInk(fullInkData) {
  let cornerInkCount = 0;
  // Quét đúng 4 vùng góc index [7..24]x[7..51], [116..132]x[7..51], [7..24]x[149..192], [116..132]x[149..192]
  const yRanges = [
    [7, 52],
    [WARP_H - 51, WARP_H - 7],
  ];
  const xRanges = [
    [7, 25],
    [WARP_W - 24, WARP_W - 7],
  ];

  for (const [y0, y1] of yRanges) {
    for (let y = y0; y < y1; y += 1) {
      const row = y * WARP_W;
      for (const [x0, x1] of xRanges) {
        for (let x = x0; x < x1; x += 1) {
          if (fullInkData[row + x] > 0) {
            cornerInkCount += 1;
          }
        }
      }
    }
  }
  return cornerInkCount;
}

function analyzeCandidate(cv, src, corners, procW, procH) {
  mats.srcPts.data32F.set([
    corners[0].x, corners[0].y,
    corners[1].x, corners[1].y,
    corners[2].x, corners[2].y,
    corners[3].x, corners[3].y,
  ]);

  const M = cv.getPerspectiveTransform(mats.srcPts, mats.dstPts);
  try {
    cv.warpPerspective(src, mats.warped, M, new cv.Size(WARP_W, WARP_H));
  } finally {
    M.delete();
  }

  const rgba = mats.warped.data;

  // 1. Kiểm tra nền trắng sáng và viền trắng sạch của lá bài.
  const lumSamples = [];
  for (let y = 14; y < WARP_H - 14; y += 3) {
    for (let x = 14; x < WARP_W - 14; x += 3) {
      const i = (y * WARP_W + x) * 4;
      lumSamples.push(0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]);
    }
  }
  lumSamples.sort((a, b) => a - b);
  const whiteRef = lumSamples[Math.floor(lumSamples.length * 0.78)] || 0;
  if (whiteRef < 108) return null;

  let marginTotal = 0;
  let marginBright = 0;
  const marginLimit = whiteRef * 0.62;
  for (let y = 6; y < WARP_H - 6; y += 2) {
    for (let x = 6; x < WARP_W - 6; x += 2) {
      if (x >= 12 && x < WARP_W - 12 && y >= 12 && y < WARP_H - 12) continue;
      marginTotal += 1;
      const i = (y * WARP_W + x) * 4;
      const lum = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
      if (lum > marginLimit) {
        marginBright += 1;
      }
    }
  }
  if (marginTotal > 0 && marginBright / marginTotal < 0.62) {
    return null;
  }

  // 2. Tách mực trên kênh Green (cả mực Đỏ lẫn Đen đều tối rõ trên kênh Green).
  const greenData = mats.green.data;
  const totalWarpPx = WARP_W * WARP_H;
  for (let i = 0, p = 1; i < totalWarpPx; i += 1, p += 4) {
    greenData[i] = rgba[p];
  }

  cv.adaptiveThreshold(
    mats.green,
    mats.adaptiveInk,
    255,
    cv.ADAPTIVE_THRESH_GAUSSIAN_C,
    cv.THRESH_BINARY_INV,
    29,
    13
  );

  cv.threshold(
    mats.green,
    mats.globalInk,
    Math.round(whiteRef * 0.6),
    255,
    cv.THRESH_BINARY_INV
  );

  cv.bitwise_or(mats.adaptiveInk, mats.globalInk, mats.fullInk);

  if (countCornerInk(mats.fullInk.data) < 10) {
    return null;
  }

  // 3. Tạo mask trung tâm (xóa viền ngoài 8px & 4 góc index) để đếm pip 1..9.
  mats.fullInk.copyTo(mats.centerInk);
  const cData = mats.centerInk.data;
  cData.fill(0, 0, 8 * WARP_W);
  cData.fill(0, (WARP_H - 8) * WARP_W, WARP_H * WARP_W);
  for (let y = 8; y < WARP_H - 8; y += 1) {
    const row = y * WARP_W;
    if (y < 52 || y > WARP_H - 52) {
      cData.fill(0, row, row + 25);
      cData.fill(0, row + WARP_W - 24, row + WARP_W);
    } else {
      cData.fill(0, row, row + 8);
      cData.fill(0, row + WARP_W - 8, row + WARP_W);
    }
  }

  const numLabels = cv.connectedComponentsWithStats(
    mats.centerInk,
    mats.labels,
    mats.stats,
    mats.centroids,
    8,
    cv.CV_32S
  );

  const blobs = [];
  for (let lbl = 1; lbl < numLabels; lbl += 1) {
    const left = mats.stats.intAt(lbl, cv.CC_STAT_LEFT);
    const top = mats.stats.intAt(lbl, cv.CC_STAT_TOP);
    const w = mats.stats.intAt(lbl, cv.CC_STAT_WIDTH);
    const h = mats.stats.intAt(lbl, cv.CC_STAT_HEIGHT);
    const area = mats.stats.intAt(lbl, cv.CC_STAT_AREA);
    const cx = mats.centroids.doubleAt(lbl, 0);
    const cy = mats.centroids.doubleAt(lbl, 1);

    if (isCornerIndexZone(cx, cy)) continue;
    if (left <= 8 || top <= 8 || left + w >= WARP_W - 8 || top + h >= WARP_H - 8) {
      continue;
    }
    if (area < 32 || area > 5400) continue;

    const aspect = w / Math.max(h, 1);
    if (aspect < 0.32 || aspect > 2.5) continue;

    blobs.push({ lbl, area, cx, cy });
  }

  if (blobs.length === 0) return null;

  let filtered = blobs;
  if (blobs.length >= 2) {
    const areas = blobs.map((b) => b.area).sort((a, b) => a - b);
    const medianArea = areas[Math.floor(areas.length / 2)];
    filtered = blobs.filter(
      (b) => b.area >= medianArea * 0.36 && b.area <= medianArea * 2.8
    );
  }

  if (filtered.length === 0 || filtered.length > 9) return null;

  if (filtered.length >= 2) {
    const areas = filtered.map((b) => b.area);
    const minA = Math.min(...areas);
    const maxA = Math.max(...areas);
    if (maxA / Math.max(minA, 1) > 3.2) {
      return null;
    }
  }

  // 4. Phân loại màu Đỏ vs Đen chỉ trên các pixel thuộc pip hợp lệ.
  const validSet = new Set(filtered.map((b) => b.lbl));
  const labelData = mats.labels.data32S;
  let totalPipPx = 0;
  let redPipPx = 0;
  const totalPx = WARP_W * WARP_H;

  for (let i = 0; i < totalPx; i += 1) {
    const lbl = labelData[i];
    if (lbl === 0 || !validSet.has(lbl)) continue;
    totalPipPx += 1;

    const p = i * 4;
    const r = rgba[p];
    const g = rgba[p + 1];
    const b = rgba[p + 2];
    if (r - Math.max(g, b) > 22 && r > g * 1.18 && r > b * 1.18 && r > 65) {
      redPipPx += 1;
    }
  }

  if (totalPipPx < 30) return null;
  const redRatio = redPipPx / totalPipPx;

  let color = null;
  if (redRatio >= 0.35) {
    color = "red";
  } else if (redRatio <= 0.16) {
    color = "black";
  } else {
    return null;
  }

  // 5. Đối chiếu template góc để xử lý các trường hợp đặc biệt (VD: Át Bích có họa tiết).
  const cornerMatch = matchCornerRank(cv, mats.fullInk);
  let value = filtered.length;

  if (
    (value === 2 || value === 3) &&
    cornerMatch.bestValue === 1 &&
    cornerMatch.bestScore > 0.45
  ) {
    const allCentral = filtered.every(
      (b) => Math.abs(b.cx - WARP_W / 2) < 28 && Math.abs(b.cy - WARP_H / 2) < 38
    );
    if (allCentral) {
      value = 1;
    }
  }

  const cornerBoost = cornerMatch.scores.get(value) || 0;
  const score = 1 + Math.max(0, cornerBoost);

  return {
    color,
    value,
    score,
    quad: corners.map((p) => ({ x: p.x / procW, y: p.y / procH })),
  };
}

function detectFrame(rgbaBuffer, procW, procH) {
  const cv = cvInstance;
  if (!cv || !mats) return [];

  if (!mats.src || mats.srcW !== procW || mats.srcH !== procH) {
    mats.src?.delete();
    mats.src = new cv.Mat(procH, procW, cv.CV_8UC4);
    mats.srcW = procW;
    mats.srcH = procH;
  }

  mats.src.data.set(new Uint8ClampedArray(rgbaBuffer));

  const frameArea = procW * procH;
  cv.cvtColor(mats.src, mats.gray, cv.COLOR_RGBA2GRAY);
  cv.GaussianBlur(mats.gray, mats.blurred, new cv.Size(5, 5), 0);

  const candidates = [];

  // Pass 1: Canny bắt viền sắc nét (ổn định cả trên nền sáng).
  cv.Canny(mats.blurred, mats.edges, 35, 110);
  cv.dilate(mats.edges, mats.edges, mats.kernel);
  collectQuadCandidates(cv, mats.edges, cv.RETR_LIST, frameArea, candidates);

  // Pass 2: Adaptive Threshold bắt vùng bài sáng (hiệu quả khi viền hơi mềm).
  cv.adaptiveThreshold(
    mats.blurred,
    mats.binary,
    255,
    cv.ADAPTIVE_THRESH_GAUSSIAN_C,
    cv.THRESH_BINARY,
    25,
    -4
  );
  cv.morphologyEx(mats.binary, mats.binary, cv.MORPH_CLOSE, mats.kernel);
  collectQuadCandidates(cv, mats.binary, cv.RETR_EXTERNAL, frameArea, candidates);

  candidates.sort((a, b) => b.area - a.area);
  const rawDetections = [];
  for (const cand of candidates.slice(0, 8)) {
    const card = analyzeCandidate(cv, mats.src, cand.corners, procW, procH);
    if (card) {
      rawDetections.push(card);
    }
  }
  return rawDetections;
}

const cvReadyPromise = waitForWorkerCv().then((cv) => {
  cvInstance = cv;
  mats = initReusableMats(cv);
  maybeFinishInit();
  return true;
});

function maybeFinishInit() {
  if (readySent || !cvInstance || !pendingTemplates) return;
  templates = buildTemplatesFromBuffers(cvInstance, pendingTemplates);
  pendingTemplates = null;
  readySent = true;
  self.postMessage({ type: "ready" });
}

self.onmessage = async (event) => {
  const msg = event.data;
  if (!msg) return;

  if (msg.type === "init") {
    pendingTemplates = msg.templatesData;
    try {
      await cvReadyPromise;
      maybeFinishInit();
    } catch (err) {
      self.postMessage({
        type: "error",
        message: err?.message || "Lỗi khởi tạo bộ AI.",
      });
    }
    return;
  }

  if (msg.type === "frame") {
    if (!readySent) {
      self.postMessage({ type: "dropped", epoch: msg.epoch });
      return;
    }
    try {
      const rawDetections = detectFrame(msg.buffer, msg.width, msg.height);
      self.postMessage({
        type: "result",
        epoch: msg.epoch,
        nowMs: msg.nowMs,
        vw: msg.vw,
        vh: msg.vh,
        rawDetections,
      });
    } catch (err) {
      self.postMessage({
        type: "error",
        message: err?.message || "Lỗi xử lý khung hình AI.",
      });
    }
  }
};
