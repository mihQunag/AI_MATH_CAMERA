const WARP_W = 140;
const WARP_H = 200;
const PROC_WIDTH = 640;
const RANKS = [
  { value: 1, label: "A" },
  { value: 2, label: "2" },
  { value: 3, label: "3" },
  { value: 4, label: "4" },
  { value: 5, label: "5" },
  { value: 6, label: "6" },
  { value: 7, label: "7" },
  { value: 8, label: "8" },
  { value: 9, label: "9" },
];

/**
 * Chờ OpenCV.js WASM cục bộ khởi tạo xong.
 */
export async function waitForOpenCv(timeoutMs = 15000) {
  const start = performance.now();

  while (typeof window.cv === "undefined") {
    if (performance.now() - start > timeoutMs) {
      throw new Error("Không nạp được tệp ./vendor/opencv.js.");
    }
    await new Promise((r) => setTimeout(r, 40));
  }

  let cvObj = window.cv;
  if (cvObj instanceof Promise) {
    cvObj = await cvObj;
    window.cv = cvObj;
  }

  if (cvObj && typeof cvObj.Mat === "function") {
    return cvObj;
  }

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error("Quá thời gian khởi tạo OpenCV WASM."));
    }, timeoutMs);

    const poll = setInterval(() => {
      if (window.cv && typeof window.cv.Mat === "function") {
        clearInterval(poll);
        clearTimeout(timer);
        resolve();
      }
    }, 40);
  });

  return window.cv;
}

function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Sắp xếp 4 đỉnh theo chiều kim đồng hồ [TL, TR, BR, BL] và đặt cạnh ngắn làm chiều rộng.
 */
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

/**
 * Tạo bộ template chữ số A, 2..9 để đối chiếu góc lá bài khi cần phân giải trường hợp khó.
 */
function buildCornerTemplates(cv) {
  const canvas = document.createElement("canvas");
  canvas.width = 48;
  canvas.height = 48;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const templates = [];

  for (const rank of RANKS) {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, 48, 48);
    ctx.fillStyle = "#000000";
    ctx.font = 'bold 30px "Arial Narrow", "Segoe UI", Arial, sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(rank.label, 24, 24);

    let full = null;
    let gray = null;
    let bin = null;
    let cropped = null;
    let resized = null;

    try {
      full = cv.imread(canvas);
      gray = new cv.Mat();
      bin = new cv.Mat();
      cv.cvtColor(full, gray, cv.COLOR_RGBA2GRAY);
      cv.threshold(gray, bin, 180, 255, cv.THRESH_BINARY_INV);

      const data = bin.data;
      let minX = 48;
      let maxX = 0;
      let minY = 48;
      let maxY = 0;
      for (let y = 0; y < 48; y += 1) {
        for (let x = 0; x < 48; x += 1) {
          if (data[y * 48 + x] > 0) {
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
      const rw = Math.min(48 - rx, Math.max(4, maxX - rx + 2));
      const rh = Math.min(48 - ry, Math.max(4, maxY - ry + 2));
      const rect = new cv.Rect(rx, ry, rw, rh);
      cropped = bin.roi(rect);
      resized = new cv.Mat();
      cv.resize(cropped, resized, new cv.Size(14, 20), 0, 0, cv.INTER_AREA);
      templates.push({ value: rank.value, mat: resized });
      resized = null;
    } finally {
      full?.delete();
      gray?.delete();
      bin?.delete();
      cropped?.delete();
      resized?.delete();
    }
  }

  return templates;
}

export class CardDetector {
  constructor() {
    this.cv = null;
    this.initPromise = null;
    this.templates = [];
    this.procCanvas = document.createElement("canvas");
    this.procCtx = this.procCanvas.getContext("2d", { willReadFrequently: true });
    this.teamHistory = {
      red: { frames: [], lastSeenMs: 0, lastCard: null },
      black: { frames: [], lastSeenMs: 0, lastCard: null },
    };
  }

  async init() {
    if (this.cv) return;
    if (!this.initPromise) {
      this.initPromise = (async () => {
        const cv = await waitForOpenCv();
        this.templates = buildCornerTemplates(cv);
        this.cv = cv;
      })();
    }
    return this.initPromise;
  }

  isReady() {
    return Boolean(this.cv);
  }

  resetHistory() {
    this.teamHistory.red = { frames: [], lastSeenMs: 0, lastCard: null };
    this.teamHistory.black = { frames: [], lastSeenMs: 0, lastCard: null };
  }

  detect(videoEl, nowMs) {
    if (!this.cv || videoEl.readyState < 2 || !videoEl.videoWidth) {
      return null;
    }

    const cv = this.cv;
    const vw = videoEl.videoWidth;
    const vh = videoEl.videoHeight;
    const procW = PROC_WIDTH;
    const procH = Math.round((PROC_WIDTH * vh) / vw);

    if (this.procCanvas.width !== procW || this.procCanvas.height !== procH) {
      this.procCanvas.width = procW;
      this.procCanvas.height = procH;
    }

    this.procCtx.drawImage(videoEl, 0, 0, procW, procH);
    const frameArea = procW * procH;

    let src = null;
    let gray = null;
    let blurred = null;
    let edges = null;
    let binary = null;
    let kernel = null;

    const rawDetections = [];

    try {
      src = cv.imread(this.procCanvas);
      gray = new cv.Mat();
      blurred = new cv.Mat();
      edges = new cv.Mat();
      binary = new cv.Mat();
      kernel = cv.Mat.ones(3, 3, cv.CV_8U);

      cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
      cv.GaussianBlur(gray, blurred, new cv.Size(5, 5), 0);

      const candidates = [];

      // Pass 1: Canny bắt viền sắc nét (ổn định cả trên nền sáng).
      cv.Canny(blurred, edges, 35, 110);
      cv.dilate(edges, edges, kernel);
      this._collectQuadCandidates(edges, cv.RETR_LIST, frameArea, candidates);

      // Pass 2: Adaptive Threshold bắt vùng bài sáng (hiệu quả khi viền hơi mềm).
      cv.adaptiveThreshold(
        blurred,
        binary,
        255,
        cv.ADAPTIVE_THRESH_GAUSSIAN_C,
        cv.THRESH_BINARY,
        25,
        -4
      );
      cv.morphologyEx(binary, binary, cv.MORPH_CLOSE, kernel);
      this._collectQuadCandidates(binary, cv.RETR_EXTERNAL, frameArea, candidates);

      candidates.sort((a, b) => b.area - a.area);
      for (const cand of candidates.slice(0, 6)) {
        const card = this._analyzeCandidate(src, cand.corners, procW, procH);
        if (card) {
          rawDetections.push(card);
        }
      }
    } finally {
      src?.delete();
      gray?.delete();
      blurred?.delete();
      edges?.delete();
      binary?.delete();
      kernel?.delete();
    }

    const redRaw = this._pickBestByColor(rawDetections, "red");
    const blackRaw = this._pickBestByColor(rawDetections, "black");

    const redCard = this._smoothTeam("red", redRaw, nowMs);
    const blackCard = this._smoothTeam("black", blackRaw, nowMs);

    return {
      cards: rawDetections,
      redCard,
      blackCard,
      width: vw,
      height: vh,
    };
  }

  _pickBestByColor(detections, color) {
    const matches = detections.filter((d) => d.color === color);
    if (matches.length === 0) return null;
    matches.sort((a, b) => b.score - a.score);
    return matches[0];
  }

  _collectQuadCandidates(maskMat, retrievalMode, frameArea, candidates) {
    const cv = this.cv;
    const contours = new cv.MatVector();
    const hierarchy = new cv.Mat();

    try {
      cv.findContours(
        maskMat,
        contours,
        hierarchy,
        retrievalMode,
        cv.CHAIN_APPROX_SIMPLE
      );

      for (let i = 0; i < contours.size(); i += 1) {
        const cnt = contours.get(i);
        const approx = new cv.Mat();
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
          approx.delete();
        }
      }
    } finally {
      contours.delete();
      hierarchy.delete();
    }
  }

  _analyzeCandidate(src, corners, procW, procH) {
    const cv = this.cv;
    let srcPts = null;
    let dstPts = null;
    let M = null;
    let warped = null;
    let channels = null;
    let green = null;
    let adaptiveInk = null;
    let globalInk = null;
    let fullInk = null;
    let centerInk = null;
    let labels = null;
    let stats = null;
    let centroids = null;

    try {
      srcPts = cv.matFromArray(4, 1, cv.CV_32FC2, [
        corners[0].x, corners[0].y,
        corners[1].x, corners[1].y,
        corners[2].x, corners[2].y,
        corners[3].x, corners[3].y,
      ]);
      dstPts = cv.matFromArray(4, 1, cv.CV_32FC2, [
        0, 0,
        WARP_W, 0,
        WARP_W, WARP_H,
        0, WARP_H,
      ]);

      M = cv.getPerspectiveTransform(srcPts, dstPts);
      warped = new cv.Mat();
      cv.warpPerspective(src, warped, M, new cv.Size(WARP_W, WARP_H));

      const rgba = warped.data;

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
      for (let y = 6; y < WARP_H - 6; y += 2) {
        for (let x = 6; x < WARP_W - 6; x += 2) {
          const onMargin = x < 12 || x >= WARP_W - 12 || y < 12 || y >= WARP_H - 12;
          if (!onMargin) continue;
          marginTotal += 1;
          const i = (y * WARP_W + x) * 4;
          const lum = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
          if (lum > whiteRef * 0.62) {
            marginBright += 1;
          }
        }
      }
      if (marginTotal > 0 && marginBright / marginTotal < 0.62) {
        return null;
      }

      // 2. Tách mực trên kênh Green (cả mực Đỏ lẫn Đen đều tối rõ trên kênh Green).
      channels = new cv.MatVector();
      cv.split(warped, channels);
      green = channels.get(1);

      adaptiveInk = new cv.Mat();
      cv.adaptiveThreshold(
        green,
        adaptiveInk,
        255,
        cv.ADAPTIVE_THRESH_GAUSSIAN_C,
        cv.THRESH_BINARY_INV,
        29,
        13
      );

      globalInk = new cv.Mat();
      cv.threshold(green, globalInk, Math.round(whiteRef * 0.6), 255, cv.THRESH_BINARY_INV);

      fullInk = new cv.Mat();
      cv.bitwise_or(adaptiveInk, globalInk, fullInk);

      // Kiểm tra có mực ở ít nhất 1 vùng góc bài (loại bỏ khung trắng trơn không phải bài).
      const fullInkData = fullInk.data;
      let cornerInkCount = 0;
      for (let y = 7; y < WARP_H - 7; y += 1) {
        for (let x = 7; x < WARP_W - 7; x += 1) {
          if (isCornerIndexZone(x, y) && fullInkData[y * WARP_W + x] > 0) {
            cornerInkCount += 1;
          }
        }
      }
      if (cornerInkCount < 10) {
        return null;
      }

      // 3. Tạo mask trung tâm (xóa viền ngoài & 4 góc index) để đếm pip 1..9.
      centerInk = fullInk.clone();
      const cData = centerInk.data;
      for (let y = 0; y < WARP_H; y += 1) {
        for (let x = 0; x < WARP_W; x += 1) {
          if (
            x < 8 ||
            x >= WARP_W - 8 ||
            y < 8 ||
            y >= WARP_H - 8 ||
            isCornerIndexZone(x, y)
          ) {
            cData[y * WARP_W + x] = 0;
          }
        }
      }

      labels = new cv.Mat();
      stats = new cv.Mat();
      centroids = new cv.Mat();
      const numLabels = cv.connectedComponentsWithStats(
        centerInk,
        labels,
        stats,
        centroids,
        8,
        cv.CV_32S
      );

      const blobs = [];
      for (let lbl = 1; lbl < numLabels; lbl += 1) {
        const left = stats.intAt(lbl, cv.CC_STAT_LEFT);
        const top = stats.intAt(lbl, cv.CC_STAT_TOP);
        const w = stats.intAt(lbl, cv.CC_STAT_WIDTH);
        const h = stats.intAt(lbl, cv.CC_STAT_HEIGHT);
        const area = stats.intAt(lbl, cv.CC_STAT_AREA);
        const cx = centroids.doubleAt(lbl, 0);
        const cy = centroids.doubleAt(lbl, 1);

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

      // Kiểm tra tính đồng đều kích thước pip (với bài 2..9).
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
      const labelData = labels.data32S;
      let totalPipPx = 0;
      let redPipPx = 0;

      for (let i = 0; i < WARP_W * WARP_H; i += 1) {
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
      const cornerMatch = this._matchCornerRank(fullInk);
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
    } finally {
      srcPts?.delete();
      dstPts?.delete();
      M?.delete();
      warped?.delete();
      if (channels) {
        green?.delete();
        channels.delete();
      }
      adaptiveInk?.delete();
      globalInk?.delete();
      fullInk?.delete();
      centerInk?.delete();
      labels?.delete();
      stats?.delete();
      centroids?.delete();
    }
  }

  _matchCornerRank(fullInk) {
    const cv = this.cv;
    const scores = new Map();
    let bestValue = null;
    let bestScore = -1;

    let tlRoi = null;
    let brRoi = null;
    let brFlipped = null;

    try {
      tlRoi = fullInk.roi(new cv.Rect(3, 6, 22, 30));
      brRoi = fullInk.roi(new cv.Rect(WARP_W - 25, WARP_H - 36, 22, 30));
      brFlipped = new cv.Mat();
      cv.rotate(brRoi, brFlipped, cv.ROTATE_180);

      for (const tpl of this.templates) {
        let bestForRank = -1;
        for (const roi of [tlRoi, brFlipped]) {
          const res = new cv.Mat();
          try {
            cv.matchTemplate(roi, tpl.mat, res, cv.TM_CCOEFF_NORMED);
            const mm = cv.minMaxLoc(res);
            if (Number.isFinite(mm.maxVal) && mm.maxVal > bestForRank) {
              bestForRank = mm.maxVal;
            }
          } finally {
            res.delete();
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
      brFlipped?.delete();
    }

    return { bestValue, bestScore, scores };
  }

  _smoothTeam(color, rawCard, nowMs) {
    const slot = this.teamHistory[color];

    if (rawCard) {
      slot.lastSeenMs = nowMs;
      slot.lastCard = rawCard;
      slot.frames.push({ value: rawCard.value, t: nowMs });
      if (slot.frames.length > 5) {
        slot.frames.shift();
      }
    } else if (nowMs - slot.lastSeenMs > 250) {
      slot.frames = [];
      slot.lastCard = null;
      return null;
    }

    // Lọc các frame còn hiệu lực trong 350ms gần nhất và yêu cầu tối thiểu 2 frame đồng thuận.
    const recent = slot.frames.filter((f) => nowMs - f.t <= 350);
    slot.frames = recent;
    if (!slot.lastCard || recent.length < 2) {
      return null;
    }

    const freq = new Map();
    let bestVal = slot.lastCard.value;
    let bestCount = 0;
    for (const f of recent) {
      const c = (freq.get(f.value) || 0) + 1;
      freq.set(f.value, c);
      if (c > bestCount) {
        bestCount = c;
        bestVal = f.value;
      }
    }

    if (bestCount < 2) {
      return null;
    }

    return {
      color,
      value: bestVal,
      quad: slot.lastCard.quad,
    };
  }

  drawOverlay(ctx, detection, showOverlay) {
    const { width, height } = ctx.canvas;
    ctx.clearRect(0, 0, width, height);

    if (!showOverlay || !detection) return;

    const toDraw = [detection.redCard, detection.blackCard].filter(Boolean);

    for (const card of toDraw) {
      const pts = card.quad.map((p) => ({
        x: (1 - p.x) * width,
        y: p.y * height,
      }));

      const isRed = card.color === "red";
      const stroke = isRed ? "#ef4444" : "#f8fafc";
      const bg = isRed ? "rgba(185, 28, 28, 0.9)" : "rgba(15, 23, 42, 0.9)";
      const labelRank = card.value === 1 ? "A (1)" : String(card.value);
      const label = `${isRed ? "ĐỎ ♥♦" : "ĐEN ♠♣"} • ${labelRank}`;

      ctx.save();
      ctx.lineWidth = 4;
      ctx.strokeStyle = stroke;
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      ctx.lineTo(pts[1].x, pts[1].y);
      ctx.lineTo(pts[2].x, pts[2].y);
      ctx.lineTo(pts[3].x, pts[3].y);
      ctx.closePath();
      ctx.stroke();

      const minX = Math.min(...pts.map((p) => p.x));
      const maxX = Math.max(...pts.map((p) => p.x));
      const minY = Math.min(...pts.map((p) => p.y));
      const cx = (minX + maxX) / 2;
      const labelY = Math.max(28, minY - 12);

      ctx.font = "bold 16px 'Segoe UI', sans-serif";
      ctx.textAlign = "center";
      const textW = ctx.measureText(label).width;

      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.roundRect(cx - textW / 2 - 12, labelY - 18, textW + 24, 26, 8);
      ctx.fill();

      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = "#ffffff";
      ctx.fillText(label, cx, labelY);
      ctx.restore();
    }
  }
}
