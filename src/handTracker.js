import {
  HandLandmarker,
  FilesetResolver,
} from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/vision_bundle.mjs";

const WASM_BASE_URL =
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm";
const MODEL_ASSET_URL =
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [0, 9], [9, 10], [10, 11], [11, 12],
  [0, 13], [13, 14], [14, 15], [15, 16],
  [0, 17], [17, 18], [18, 19], [19, 20],
  [5, 9], [9, 13], [13, 17],
];

const FINGER_SPECS = [
  { mcp: 5, pip: 6, tip: 8 },   // Ngón trỏ
  { mcp: 9, pip: 10, tip: 12 }, // Ngón giữa
  { mcp: 13, pip: 14, tip: 16 }, // Ngón áp út
  { mcp: 17, pip: 18, tip: 20 }, // Ngón út
];

function toPoint(lm, width, height) {
  return { x: lm.x * width, y: lm.y * height };
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function jointCosine(a, b, c) {
  const v1x = b.x - a.x;
  const v1y = b.y - a.y;
  const v2x = c.x - b.x;
  const v2y = c.y - b.y;
  const norm = Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y);
  if (norm < 1e-6) return 0;
  return (v1x * v2x + v1y * v2y) / norm;
}

/**
 * Đếm số ngón đang giơ trên một bàn tay bằng hình học 2D chuẩn hóa tỉ lệ khung hình.
 * Không phụ thuộc tay trái/phải hay góc nghiêng nhẹ của bàn tay.
 */
export function countFingersOnHand(landmarks, width, height) {
  const pts = landmarks.map((lm) => toPoint(lm, width, height));
  const wrist = pts[0];
  const indexMcp = pts[5];
  const pinkyMcp = pts[17];
  const palmWidth = Math.max(distance(indexMcp, pinkyMcp), 1e-3);

  let count = 0;

  // Ngón cái: đầu ngón (4) phải vươn xa khớp gốc ngón út (17) hơn khớp (2,3),
  // tách khỏi gốc ngón trỏ (5) và không bị gập sâu.
  const thumbTip = pts[4];
  const thumbIp = pts[3];
  const thumbMcp = pts[2];
  const thumbExtended =
    distance(thumbTip, pinkyMcp) > distance(thumbIp, pinkyMcp) * 1.07 &&
    distance(thumbTip, pinkyMcp) > distance(thumbMcp, pinkyMcp) * 1.05 &&
    distance(thumbTip, indexMcp) > palmWidth * 0.55 &&
    jointCosine(thumbMcp, thumbIp, thumbTip) > 0.45;

  if (thumbExtended) {
    count += 1;
  }

  // 4 ngón còn lại: đầu ngón xa cổ tay hơn khớp PIP và độ duỗi thẳng đủ lớn.
  for (const spec of FINGER_SPECS) {
    const mcp = pts[spec.mcp];
    const pip = pts[spec.pip];
    const tip = pts[spec.tip];

    const tipFarther = distance(wrist, tip) > distance(wrist, pip) * 1.08;
    const straightEnough = jointCosine(mcp, pip, tip) > 0.52;
    if (tipFarther && straightEnough) {
      count += 1;
    }
  }

  return count;
}

export class HandTracker {
  constructor() {
    this.landmarker = null;
    this.lastVideoTime = -1;
    this.countHistory = [];
    this.historySize = 5;
  }

  async init() {
    if (this.landmarker) return;

    const vision = await FilesetResolver.forVisionTasks(WASM_BASE_URL);
    const baseOptions = { modelAssetPath: MODEL_ASSET_URL };

    try {
      this.landmarker = await HandLandmarker.createFromOptions(vision, {
        baseOptions: { ...baseOptions, delegate: "GPU" },
        runningMode: "VIDEO",
        numHands: 2,
        minHandDetectionConfidence: 0.6,
        minHandPresenceConfidence: 0.6,
        minTrackingConfidence: 0.6,
      });
    } catch {
      // Fallback sang CPU nếu trình duyệt không hỗ trợ WebGL GPU delegate.
      this.landmarker = await HandLandmarker.createFromOptions(vision, {
        baseOptions: { ...baseOptions, delegate: "CPU" },
        runningMode: "VIDEO",
        numHands: 2,
        minHandDetectionConfidence: 0.6,
        minHandPresenceConfidence: 0.6,
        minTrackingConfidence: 0.6,
      });
    }
  }

  resetSmoothing() {
    this.countHistory = [];
  }

  /**
   * Chạy nhận diện trên frame hiện tại của thẻ <video>.
   * Trả về null nếu video chưa có frame mới.
   */
  detect(videoEl, timestampMs) {
    if (!this.landmarker || videoEl.readyState < 2) return null;
    if (videoEl.currentTime === this.lastVideoTime) return null;
    this.lastVideoTime = videoEl.currentTime;

    const width = videoEl.videoWidth || 640;
    const height = videoEl.videoHeight || 480;
    const result = this.landmarker.detectForVideo(videoEl, timestampMs);
    const hands = result.landmarks || [];

    const perHandCounts = hands.map((lm) => countFingersOnHand(lm, width, height));
    const rawTotal = Math.min(
      10,
      perHandCounts.reduce((sum, n) => sum + n, 0)
    );

    const smoothedTotal = this._smoothCount(rawTotal);

    return {
      hands,
      perHandCounts,
      rawTotal,
      totalFingers: smoothedTotal,
      width,
      height,
    };
  }

  _smoothCount(rawCount) {
    this.countHistory.push(rawCount);
    if (this.countHistory.length > this.historySize) {
      this.countHistory.shift();
    }

    const freq = new Map();
    let bestVal = rawCount;
    let bestCount = 0;

    for (const val of this.countHistory) {
      const next = (freq.get(val) || 0) + 1;
      freq.set(val, next);
      if (next > bestCount) {
        bestCount = next;
        bestVal = val;
      }
    }

    return bestVal;
  }

  /**
   * Vẽ khung xương bàn tay khớp với video đã lật gương.
   */
  drawSkeleton(ctx, detection, showSkeleton) {
    const { width, height } = ctx.canvas;
    ctx.clearRect(0, 0, width, height);

    if (!showSkeleton || !detection || detection.hands.length === 0) {
      return;
    }

    // Vẽ đường nối & khớp trong không gian lật gương khớp với <video>.
    ctx.save();
    ctx.scale(-1, 1);
    ctx.translate(-width, 0);

    for (const landmarks of detection.hands) {
      ctx.lineWidth = 3;
      ctx.strokeStyle = "rgba(56, 189, 248, 0.9)";

      for (const [startIdx, endIdx] of HAND_CONNECTIONS) {
        const a = landmarks[startIdx];
        const b = landmarks[endIdx];
        ctx.beginPath();
        ctx.moveTo(a.x * width, a.y * height);
        ctx.lineTo(b.x * width, b.y * height);
        ctx.stroke();
      }

      for (let i = 0; i < landmarks.length; i += 1) {
        const pt = landmarks[i];
        const isTip = i === 4 || i === 8 || i === 12 || i === 16 || i === 20;
        ctx.beginPath();
        ctx.arc(pt.x * width, pt.y * height, isTip ? 6 : 4, 0, Math.PI * 2);
        ctx.fillStyle = isTip ? "#22c55e" : "#f8fafc";
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = "#0f172a";
        ctx.stroke();
      }
    }

    ctx.restore();

    // Vẽ nhãn số ngón cho từng bàn tay (không bị lật ngược chữ).
    ctx.save();
    ctx.font = "bold 15px 'Segoe UI', sans-serif";
    ctx.textAlign = "center";

    detection.hands.forEach((landmarks, idx) => {
      const wrist = landmarks[0];
      const mirroredX = (1 - wrist.x) * width;
      const y = Math.min(height - 16, wrist.y * height + 26);
      const label = `${detection.perHandCounts[idx]} ngón`;
      const textWidth = ctx.measureText(label).width;

      ctx.fillStyle = "rgba(2, 6, 23, 0.8)";
      ctx.beginPath();
      ctx.roundRect(mirroredX - textWidth / 2 - 10, y - 16, textWidth + 20, 24, 8);
      ctx.fill();

      ctx.fillStyle = "#7dd3fc";
      ctx.fillText(label, mirroredX, y + 1);
    });

    ctx.restore();
  }
}
