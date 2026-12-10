const WARP_W = 140;
const WARP_H = 200;
const PROC_WIDTH = 480;

function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Sắp xếp 4 đỉnh thành [TL, TR, BR, BL] và xoay sao cho cạnh ngắn là chiều rộng lá bài.
 */
function orderCardCorners(pts) {
  const cx = (pts[0].x + pts[1].x + pts[2].x + pts[3].x) / 4;
  const cy = (pts[0].y + pts[1].y + pts[2].y + pts[3].y) / 4;
  const sorted = [...pts].sort(
    (a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx)
  );

  // Tìm đỉnh trên-trái (x + y nhỏ nhất) làm điểm bắt đầu theo chiều kim đồng hồ.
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
    };
  }

  return {
    corners: [tl, tr, br, bl],
    shortSide: avgW,
    longSide: avgH,
  };
}

/**
 * Convex Hull (Monotone Chain) trên tập điểm (x, y).
 */
function convexHull(points) {
  if (points.length <= 3) return points;
  const pts = [...points].sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));
  const cross = (o, a, b) =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

  const lower = [];
  for (const p of pts) {
    while (
      lower.length >= 2 &&
      cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0
    ) {
      lower.pop();
    }
    lower.push(p);
  }

  const upper = [];
  for (let i = pts.length - 1; i >= 0; i -= 1) {
    const p = pts[i];
    while (
      upper.length >= 2 &&
      cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0
    ) {
      upper.pop();
    }
    upper.push(p);
  }

  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/**
 * Tìm hình chữ nhật xoay nhỏ nhất và 4 góc tương ứng trên convex hull.
 */
function fitCardQuadFromHull(hull) {
  if (hull.length < 4) return null;

  let bestArea = Infinity;
  let bestAngle = 0;
  let bestW = 0;
  let bestH = 0;
  let bestCx = 0;
  let bestCy = 0;

  for (let i = 0; i < hull.length; i += 1) {
    const p1 = hull[i];
    const p2 = hull[(i + 1) % hull.length];
    const angle = Math.atan2(p2.y - p1.y, p2.x - p1.x);
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);

    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;

    for (const p of hull) {
      const u = p.x * cos + p.y * sin;
      const v = -p.x * sin + p.y * cos;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }

    const w = maxU - minU;
    const h = maxV - minV;
    const area = w * h;
    if (area < bestArea) {
      bestArea = area;
      bestAngle = angle;
      bestW = w;
      bestH = h;
      const cu = (minU + maxU) / 2;
      const cv = (minV + maxV) / 2;
      bestCx = cu * cos - cv * sin;
      bestCy = cu * sin + cv * cos;
    }
  }

  const shortSide = Math.min(bestW, bestH);
  const longSide = Math.max(bestW, bestH);
  if (longSide < 24 || shortSide < 16) return null;
  const ratio = shortSide / longSide;
  if (ratio < 0.48 || ratio > 0.88) return null;

  // Chiếu theo trục chính để bắt 4 góc thực tế (hỗ trợ nghiêng phối cảnh nhẹ).
  const cos = Math.cos(bestAngle);
  const sin = Math.sin(bestAngle);
  let qTL = hull[0];
  let qTR = hull[0];
  let qBR = hull[0];
  let qBL = hull[0];
  let sTL = -Infinity;
  let sTR = -Infinity;
  let sBR = -Infinity;
  let sBL = -Infinity;

  for (const p of hull) {
    const dx = p.x - bestCx;
    const dy = p.y - bestCy;
    const u = dx * cos + dy * sin;
    const v = -dx * sin + dy * cos;

    if (-u - v > sTL) { sTL = -u - v; qTL = p; }
    if (u - v > sTR) { sTR = u - v; qTR = p; }
    if (u + v > sBR) { sBR = u + v; qBR = p; }
    if (-u + v > sBL) { sBL = -u + v; qBL = p; }
  }

  const ordered = orderCardCorners([qTL, qTR, qBR, qBL]);
  return {
    corners: ordered.corners,
    boxArea: bestArea,
    center: { x: bestCx, y: bestCy },
    shortSide: ordered.shortSide,
    longSide: ordered.longSide,
  };
}

/**
 * Giải ma trận Homography 3x3 ánh xạ từ (0..W, 0..H) sang 4 đỉnh quad trên ảnh gốc.
 */
function computeHomography(dstCorners) {
  const src = [
    [0, 0],
    [WARP_W, 0],
    [WARP_W, WARP_H],
    [0, WARP_H],
  ];

  // Hệ 8x8: A * h = b
  const A = [];
  const b = [];
  for (let i = 0; i < 4; i += 1) {
    const [x, y] = src[i];
    const u = dstCorners[i].x;
    const v = dstCorners[i].y;
    A.push([x, y, 1, 0, 0, 0, -x * u, -y * u]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -x * v, -y * v]);
    b.push(v);
  }

  // Khử Gauss với partial pivoting.
  const n = 8;
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let r = col + 1; r < n; r += 1) {
      if (Math.abs(A[r][col]) > Math.abs(A[pivot][col])) {
        pivot = r;
      }
    }
    [A[col], A[pivot]] = [A[pivot], A[col]];
    [b[col], b[pivot]] = [b[pivot], b[col]];

    const div = A[col][col];
    if (Math.abs(div) < 1e-9) return null;

    for (let j = col; j < n; j += 1) A[col][j] /= div;
    b[col] /= div;

    for (let r = 0; r < n; r += 1) {
      if (r === col) continue;
      const factor = A[r][col];
      for (let j = col; j < n; j += 1) {
        A[r][j] -= factor * A[col][j];
      }
      b[r] -= factor * b[col];
    }
  }

  return [b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7], 1];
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
    this.procCanvas = document.createElement("canvas");
    this.procCtx = this.procCanvas.getContext("2d", { willReadFrequently: true });
    this.warpedRgba = new Uint8ClampedArray(WARP_W * WARP_H * 4);
    this.pipMask = new Uint8Array(WARP_W * WARP_H);
    this.pipVisited = new Uint8Array(WARP_W * WARP_H);
    this.pipQueue = new Int32Array(WARP_W * WARP_H);
    this.teamHistory = {
      red: { values: [], lastSeenMs: 0, lastCard: null },
      black: { values: [], lastSeenMs: 0, lastCard: null },
    };
  }

  async init() {
    // Bộ nhận diện thuần JS khởi động tức thì, không cần tải WASM ngoài.
    return Promise.resolve();
  }

  resetHistory() {
    this.teamHistory.red = { values: [], lastSeenMs: 0, lastCard: null };
    this.teamHistory.black = { values: [], lastSeenMs: 0, lastCard: null };
  }

  detect(videoEl, nowMs) {
    if (videoEl.readyState < 2 || !videoEl.videoWidth) {
      return null;
    }

    const vw = videoEl.videoWidth;
    const vh = videoEl.videoHeight;
    const procW = PROC_WIDTH;
    const procH = Math.round((PROC_WIDTH * vh) / vw);

    if (this.procCanvas.width !== procW || this.procCanvas.height !== procH) {
      this.procCanvas.width = procW;
      this.procCanvas.height = procH;
      const total = procW * procH;
      this.lumBuf = new Uint8Array(total);
      this.chromaBuf = new Uint8Array(total);
      this.whiteMask = new Uint8Array(total);
      this.visited = new Uint8Array(total);
      this.queue = new Int32Array(total);
    }

    this.procCtx.drawImage(videoEl, 0, 0, procW, procH);
    const imgData = this.procCtx.getImageData(0, 0, procW, procH).data;

    const total = procW * procH;
    const lumBuf = this.lumBuf;
    const chromaBuf = this.chromaBuf;
    const whiteMask = this.whiteMask;

    for (let i = 0; i < total; i += 1) {
      const p = i * 4;
      const r = imgData[p];
      const g = imgData[p + 1];
      const b = imgData[p + 2];
      lumBuf[i] = (r * 77 + g * 150 + b * 29) >> 8;
      chromaBuf[i] = Math.max(r, g, b) - Math.min(r, g, b);
    }

    // Tách vùng trắng lá bài với rào cản biên gradient để tách lá bài khỏi nền sáng.
    whiteMask.fill(0);
    for (let y = 1; y < procH - 1; y += 1) {
      const row = y * procW;
      for (let x = 1; x < procW - 1; x += 1) {
        const idx = row + x;
        const lum = lumBuf[idx];
        if (lum < 105 || chromaBuf[idx] > 58) continue;

        const gx = Math.abs(lumBuf[idx + 1] - lumBuf[idx - 1]);
        const gy = Math.abs(lumBuf[idx + procW] - lumBuf[idx - procW]);
        if (gx + gy < 46) {
          whiteMask[idx] = 1;
        }
      }
    }

    // Tìm các vùng trắng liên thông ứng viên.
    const visited = this.visited;
    const queue = this.queue;
    visited.fill(0);

    const minArea = total * 0.012;
    const maxArea = total * 0.48;
    const candidates = [];

    for (let startIdx = 0; startIdx < total; startIdx += 1) {
      if (!whiteMask[startIdx] || visited[startIdx]) continue;

      let head = 0;
      let tail = 0;
      queue[tail++] = startIdx;
      visited[startIdx] = 1;

      const boundary = [];
      let minX = procW;
      let maxX = 0;
      let minY = procH;
      let maxY = 0;

      while (head < tail) {
        const idx = queue[head++];
        const x = idx % procW;
        const y = (idx - x) / procW;

        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;

        let isEdge = false;
        // 4-lân cận
        if (x > 0) {
          const n = idx - 1;
          if (!whiteMask[n]) isEdge = true;
          else if (!visited[n]) { visited[n] = 1; queue[tail++] = n; }
        } else isEdge = true;

        if (x < procW - 1) {
          const n = idx + 1;
          if (!whiteMask[n]) isEdge = true;
          else if (!visited[n]) { visited[n] = 1; queue[tail++] = n; }
        } else isEdge = true;

        if (y > 0) {
          const n = idx - procW;
          if (!whiteMask[n]) isEdge = true;
          else if (!visited[n]) { visited[n] = 1; queue[tail++] = n; }
        } else isEdge = true;

        if (y < procH - 1) {
          const n = idx + procW;
          if (!whiteMask[n]) isEdge = true;
          else if (!visited[n]) { visited[n] = 1; queue[tail++] = n; }
        } else isEdge = true;

        if (isEdge) {
          boundary.push({ x, y });
        }
      }

      if (tail < minArea || tail > maxArea || boundary.length < 20) continue;

      // Bỏ qua vật thể quá dẹt.
      const bw = maxX - minX + 1;
      const bh = maxY - minY + 1;
      if (bw < 20 || bh < 20) continue;

      const hull = convexHull(boundary);
      const quad = fitCardQuadFromHull(hull);
      if (!quad) continue;

      const fillRatio = tail / Math.max(quad.boxArea, 1);
      if (fillRatio < 0.48) continue;

      candidates.push(quad);
    }

    candidates.sort((a, b) => b.boxArea - a.boxArea);
    const rawDetections = [];

    for (const cand of candidates.slice(0, 6)) {
      const duplicate = rawDetections.some(
        (d) => dist(d.centerPx, cand.center) < Math.min(cand.shortSide * 0.45, 36)
      );
      if (duplicate) continue;

      const card = this._analyzeQuad(imgData, procW, procH, cand);
      if (card) {
        rawDetections.push(card);
      }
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

  _analyzeQuad(imgData, procW, procH, cand) {
    const H = computeHomography(cand.corners);
    if (!H) return null;

    const warped = this.warpedRgba;
    for (let y = 0; y < WARP_H; y += 1) {
      for (let x = 0; x < WARP_W; x += 1) {
        const w = H[6] * x + H[7] * y + H[8];
        const sx = Math.round((H[0] * x + H[1] * y + H[2]) / w);
        const sy = Math.round((H[3] * x + H[4] * y + H[5]) / w);
        const dstIdx = (y * WARP_W + x) * 4;

        if (sx < 0 || sx >= procW || sy < 0 || sy >= procH) {
          warped[dstIdx] = 0;
          warped[dstIdx + 1] = 0;
          warped[dstIdx + 2] = 0;
          warped[dstIdx + 3] = 255;
        } else {
          const srcIdx = (sy * procW + sx) * 4;
          warped[dstIdx] = imgData[srcIdx];
          warped[dstIdx + 1] = imgData[srcIdx + 1];
          warped[dstIdx + 2] = imgData[srcIdx + 2];
          warped[dstIdx + 3] = 255;
        }
      }
    }

    const lumSamples = [];
    for (let y = 16; y < WARP_H - 16; y += 3) {
      for (let x = 16; x < WARP_W - 16; x += 3) {
        const idx = (y * WARP_W + x) * 4;
        lumSamples.push(
          0.299 * warped[idx] + 0.587 * warped[idx + 1] + 0.114 * warped[idx + 2]
        );
      }
    }
    lumSamples.sort((a, b) => a - b);
    const whiteRef = lumSamples[Math.floor(lumSamples.length * 0.78)] || 0;
    if (whiteRef < 115) return null;

    let redPixels = 0;
    let blackPixels = 0;

    for (let y = 14; y < WARP_H - 14; y += 1) {
      for (let x = 14; x < WARP_W - 14; x += 1) {
        if (isCornerIndexZone(x, y)) continue;
        const idx = (y * WARP_W + x) * 4;
        const r = warped[idx];
        const g = warped[idx + 1];
        const b = warped[idx + 2];
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        const chroma = Math.max(r, g, b) - Math.min(r, g, b);
        const redness = r - Math.max(g, b);

        if (redness > 26 && r > g * 1.22 && r > b * 1.22 && r > 70) {
          redPixels += 1;
        } else if (lum < whiteRef * 0.67 && lum < 148 && chroma < 46) {
          blackPixels += 1;
        }
      }
    }

    let color = null;
    if (redPixels >= 45 && redPixels > blackPixels * 1.15) {
      color = "red";
    } else if (blackPixels >= 45 && blackPixels > redPixels * 1.15) {
      color = "black";
    } else {
      return null;
    }

    // Dựng mask pip nhị phân cho đúng màu đã phân loại.
    const pipMask = this.pipMask;
    pipMask.fill(0);

    for (let y = 10; y < WARP_H - 10; y += 1) {
      for (let x = 10; x < WARP_W - 10; x += 1) {
        if (isCornerIndexZone(x, y)) continue;
        const idx = (y * WARP_W + x) * 4;
        const r = warped[idx];
        const g = warped[idx + 1];
        const b = warped[idx + 2];
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        const chroma = Math.max(r, g, b) - Math.min(r, g, b);
        const redness = r - Math.max(g, b);

        const match =
          color === "red"
            ? redness > 24 && r > g * 1.2 && r > b * 1.2 && r > 65
            : lum < whiteRef * 0.68 && lum < 150 && chroma < 48;

        if (match) {
          pipMask[y * WARP_W + x] = 1;
        }
      }
    }

    // Đếm connected components 8-lân cận trong pipMask.
    const visited = this.pipVisited;
    const queue = this.pipQueue;
    visited.fill(0);

    const blobs = [];
    for (let i = 0; i < WARP_W * WARP_H; i += 1) {
      if (!pipMask[i] || visited[i]) continue;

      let head = 0;
      let tail = 0;
      queue[tail++] = i;
      visited[i] = 1;

      let minX = WARP_W;
      let maxX = 0;
      let minY = WARP_H;
      let maxY = 0;
      let sumX = 0;
      let sumY = 0;

      while (head < tail) {
        const idx = queue[head++];
        const x = idx % WARP_W;
        const y = (idx - x) / WARP_W;

        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        sumX += x;
        sumY += y;

        for (let dy = -1; dy <= 1; dy += 1) {
          const ny = y + dy;
          if (ny < 0 || ny >= WARP_H) continue;
          for (let dx = -1; dx <= 1; dx += 1) {
            if (dx === 0 && dy === 0) continue;
            const nx = x + dx;
            if (nx < 0 || nx >= WARP_W) continue;
            const nIdx = ny * WARP_W + nx;
            if (pipMask[nIdx] && !visited[nIdx]) {
              visited[nIdx] = 1;
              queue[tail++] = nIdx;
            }
          }
        }
      }

      const cx = sumX / tail;
      const cy = sumY / tail;
      const w = maxX - minX + 1;
      const h = maxY - minY + 1;
      const aspect = w / Math.max(h, 1);

      if (isCornerIndexZone(cx, cy)) continue;
      if (minX <= 7 || minY <= 7 || maxX >= WARP_W - 7 || maxY >= WARP_H - 7) continue;
      if (tail < 36 || tail > 5400) continue;
      if (aspect < 0.35 || aspect > 2.4) continue;

      blobs.push({ area: tail, cx, cy });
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

    const value = filtered.length;
    if (value < 1 || value > 9) return null;

    return {
      color,
      value,
      centerPx: cand.center,
      quad: cand.corners.map((p) => ({ x: p.x / procW, y: p.y / procH })),
    };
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
