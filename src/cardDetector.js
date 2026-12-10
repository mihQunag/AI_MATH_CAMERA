const WARP_W = 140;
const WARP_H = 200;
const PROC_WIDTH = 640;

/**
 * Chờ OpenCV.js WASM khởi tạo hoàn tất (hỗ trợ cả dạng Promise lẫn onRuntimeInitialized).
 */
export async function waitForOpenCv(timeoutMs = 25000) {
  const start = performance.now();

  while (typeof window.cv === "undefined") {
    if (performance.now() - start > timeoutMs) {
      throw new Error("Quá thời gian nạp thư viện OpenCV.js từ CDN.");
    }
    await new Promise((r) => setTimeout(r, 80));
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
      reject(new Error("Không thể khởi tạo OpenCV.js WASM."));
    }, timeoutMs);

    if (cvObj && "onRuntimeInitialized" in cvObj) {
      const prev = cvObj.onRuntimeInitialized;
      cvObj.onRuntimeInitialized = () => {
        clearTimeout(timer);
        if (typeof prev === "function") prev();
        resolve();
      };
    } else {
      const poll = setInterval(() => {
        if (window.cv && typeof window.cv.Mat === "function") {
          clearInterval(poll);
          clearTimeout(timer);
          resolve();
        }
      }, 60);
    }
  });

  return window.cv;
}

function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Sắp xếp 4 đỉnh thành [TL, TR, BR, BL] và xoay sao cho cạnh ngắn luôn là chiều rộng lá bài.
 */
function orderCardCorners(pts) {
  const sortedBySum = [...pts].sort((a, b) => a.x + a.y - (b.x + b.y));
  const tl = sortedBySum[0];
  const br = sortedBySum[3];

  const remaining = [sortedBySum[1], sortedBySum[2]].sort(
    (a, b) => a.y - a.x - (b.y - b.x)
  );
  const tr = remaining[0];
  const bl = remaining[1];

  const topW = dist(tl, tr);
  const bottomW = dist(bl, br);
  const leftH = dist(tl, bl);
  const rightH = dist(tr, br);

  const avgW = (topW + bottomW) / 2;
  const avgH = (leftH + rightH) / 2;

  // Nếu lá bài đang nằm ngang (rộng > cao), xoay 90 độ để warp đúng tỉ lệ dọc 140x200.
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

export class CardDetector {
  constructor() {
    this.cv = null;
    this.procCanvas = document.createElement("canvas");
    this.procCtx = this.procCanvas.getContext("2d", { willReadFrequently: true });
    this.teamHistory = {
      red: { values: [], lastSeenMs: 0, lastCard: null },
      black: { values: [], lastSeenMs: 0, lastCard: null },
    };
  }

  async init() {
    if (this.cv) return;
    this.cv = await waitForOpenCv();
  }

  resetHistory() {
    this.teamHistory.red = { values: [], lastSeenMs: 0, lastCard: null };
    this.teamHistory.black = { values: [], lastSeenMs: 0, lastCard: null };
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
    let kernel = null;
    let contours = null;
    let hierarchy = null;

    const rawDetections = [];

    try {
      src = cv.imread(this.procCanvas);
      gray = new cv.Mat();
      blurred = new cv.Mat();
      edges = new cv.Mat();
      kernel = cv.Mat.ones(3, 3, cv.CV_8U);
      contours = new cv.MatVector();
      hierarchy = new cv.Mat();

      cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
      cv.GaussianBlur(gray, blurred, new cv.Size(5, 5), 0);
      cv.Canny(blurred, edges, 45, 135);
      cv.dilate(edges, edges, kernel);

      cv.findContours(
        edges,
        contours,
        hierarchy,
        cv.RETR_LIST,
        cv.CHAIN_APPROX_SIMPLE
      );

      const candidates = [];
      for (let i = 0; i < contours.size(); i += 1) {
        const cnt = contours.get(i);
        const approx = new cv.Mat();
        try {
          const area = cv.contourArea(cnt);
          if (area < frameArea * 0.012 || area > frameArea * 0.52) continue;

          const peri = cv.arcLength(cnt, true);
          cv.approxPolyDP(cnt, approx, 0.025 * peri, true);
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
          if (ordered.parallelRatioW < 0.65 || ordered.parallelRatioH < 0.65) continue;

          const center = {
            x: (pts[0].x + pts[1].x + pts[2].x + pts[3].x) / 4,
            y: (pts[0].y + pts[1].y + pts[2].y + pts[3].y) / 4,
          };

          // Khử trùng lặp contour kép do dilate biên.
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

      // Phân tích tối đa 6 ứng viên lớn nhất mỗi frame để giữ 30fps mượt.
      candidates.sort((a, b) => b.area - a.area);
      const topCandidates = candidates.slice(0, 6);

      for (const cand of topCandidates) {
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
      kernel?.delete();
      contours?.delete();
      hierarchy?.delete();
    }

    const redRaw = rawDetections.find((d) => d.color === "red") || null;
    const blackRaw = rawDetections.find((d) => d.color === "black") || null;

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

  _analyzeCandidate(src, corners, procW, procH) {
    const cv = this.cv;
    let srcPts = null;
    let dstPts = null;
    let M = null;
    let warped = null;
    let pipMask = null;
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

      const data = warped.data;
      const lumSamples = [];

      // Lấy mẫu độ sáng nền trắng bên trong lá bài.
      for (let y = 16; y < WARP_H - 16; y += 3) {
        for (let x = 16; x < WARP_W - 16; x += 3) {
          const idx = (y * WARP_W + x) * 4;
          const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
          lumSamples.push(lum);
        }
      }

      lumSamples.sort((a, b) => a - b);
      const whiteRef = lumSamples[Math.floor(lumSamples.length * 0.78)] || 0;
      if (whiteRef < 118) {
        return null; // Không phải nền trắng lá bài.
      }

      // Đếm pixel mực Đỏ vs Đen trong vùng lõi (loại bỏ góc index).
      let redPixels = 0;
      let blackPixels = 0;

      for (let y = 14; y < WARP_H - 14; y += 1) {
        for (let x = 14; x < WARP_W - 14; x += 1) {
          if (isCornerIndexZone(x, y)) continue;
          const idx = (y * WARP_W + x) * 4;
          const r = data[idx];
          const g = data[idx + 1];
          const b = data[idx + 2];
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          const chroma = Math.max(r, g, b) - Math.min(r, g, b);
          const redness = r - Math.max(g, b);

          if (redness > 26 && r > g * 1.22 && r > b * 1.22 && r > 70) {
            redPixels += 1;
          } else if (lum < whiteRef * 0.67 && lum < 148 && chroma < 45) {
            blackPixels += 1;
          }
        }
      }

      let color = null;
      if (redPixels >= 50 && redPixels > blackPixels * 1.15) {
        color = "red";
      } else if (blackPixels >= 50 && blackPixels > redPixels * 1.15) {
        color = "black";
      } else {
        return null;
      }

      // Tạo mask nhị phân chỉ giữ các pip thuộc màu đã nhận diện.
      pipMask = new cv.Mat.zeros(WARP_H, WARP_W, cv.CV_8UC1);
      const maskData = pipMask.data;

      for (let y = 10; y < WARP_H - 10; y += 1) {
        for (let x = 10; x < WARP_W - 10; x += 1) {
          if (isCornerIndexZone(x, y)) continue;
          const idx = (y * WARP_W + x) * 4;
          const r = data[idx];
          const g = data[idx + 1];
          const b = data[idx + 2];
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          const chroma = Math.max(r, g, b) - Math.min(r, g, b);
          const redness = r - Math.max(g, b);

          const isMatch =
            color === "red"
              ? redness > 24 && r > g * 1.2 && r > b * 1.2 && r > 65
              : lum < whiteRef * 0.68 && lum < 150 && chroma < 48;

          if (isMatch) {
            maskData[y * WARP_W + x] = 255;
          }
        }
      }

      labels = new cv.Mat();
      stats = new cv.Mat();
      centroids = new cv.Mat();
      const numLabels = cv.connectedComponentsWithStats(
        pipMask,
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
        if (left <= 7 || top <= 7 || left + w >= WARP_W - 7 || top + h >= WARP_H - 7) {
          continue;
        }
        if (area < 42 || area > 5400) continue;

        const aspect = w / Math.max(h, 1);
        if (aspect < 0.35 || aspect > 2.4) continue;

        blobs.push({ area, cx, cy });
      }

      if (blobs.length === 0) return null;

      // Lọc nhiễu nhỏ so với kích thước pip trung vị khi có từ 2 pip trở lên.
      let filtered = blobs;
      if (blobs.length >= 2) {
        const areas = blobs.map((b) => b.area).sort((a, b) => a - b);
        const medianArea = areas[Math.floor(areas.length / 2)];
        filtered = blobs.filter(
          (b) => b.area >= medianArea * 0.36 && b.area <= medianArea * 2.8
        );
      }

      const value = filtered.length;
      if (value < 1 || value > 9) return null;

      return {
        color,
        value,
        quad: corners.map((p) => ({ x: p.x / procW, y: p.y / procH })),
      };
    } finally {
      srcPts?.delete();
      dstPts?.delete();
      M?.delete();
      warped?.delete();
      pipMask?.delete();
      labels?.delete();
      stats?.delete();
      centroids?.delete();
    }
  }

  _smoothTeam(color, rawCard, nowMs) {
    const slot = this.teamHistory[color];

    if (rawCard) {
      slot.lastSeenMs = nowMs;
      slot.lastCard = rawCard;
      slot.values.push(rawCard.value);
      if (slot.values.length > 5) {
        slot.values.shift();
      }
    } else if (nowMs - slot.lastSeenMs > 240) {
      slot.values = [];
      slot.lastCard = null;
      return null;
    }

    if (!slot.lastCard || slot.values.length === 0) {
      return null;
    }

    const freq = new Map();
    let bestVal = slot.lastCard.value;
    let bestCount = 0;
    for (const v of slot.values) {
      const c = (freq.get(v) || 0) + 1;
      freq.set(v, c);
      if (c > bestCount) {
        bestCount = c;
        bestVal = v;
      }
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
        x: (1 - p.x) * width, // Khớp video đã lật gương.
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
