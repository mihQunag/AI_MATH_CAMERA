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
 * Tạo dữ liệu ảnh template chữ số A, 2..9 trên canvas nhẹ để gửi sang Worker.
 */
function renderCornerTemplateBuffers() {
  const canvas = document.createElement("canvas");
  canvas.width = 48;
  canvas.height = 48;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const items = [];
  const transferables = [];

  for (const rank of RANKS) {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, 48, 48);
    ctx.fillStyle = "#000000";
    ctx.font = 'bold 30px "Arial Narrow", "Segoe UI", Arial, sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(rank.label, 24, 24);

    const img = ctx.getImageData(0, 0, 48, 48);
    items.push({
      value: rank.value,
      width: 48,
      height: 48,
      buffer: img.data.buffer,
    });
    transferables.push(img.data.buffer);
  }

  return { items, transferables };
}

export class CardDetector {
  constructor() {
    this.worker = null;
    this.ready = false;
    this.busy = false;
    this.initPromise = null;
    this.epoch = 0;
    this.onResultCallback = null;
    this.procCanvas = document.createElement("canvas");
    this.procCtx = this.procCanvas.getContext("2d", { willReadFrequently: true });
    this.teamHistory = {
      red: { frames: [], lastSeenMs: 0, lastCard: null },
      black: { frames: [], lastSeenMs: 0, lastCard: null },
    };
  }

  async init() {
    if (this.ready) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = new Promise((resolve, reject) => {
      if (typeof Worker === "undefined") {
        reject(new Error("Trình duyệt không hỗ trợ Web Worker."));
        return;
      }

      const worker = new Worker(new URL("./cardWorker.js", import.meta.url));
      this.worker = worker;

      const timer = setTimeout(() => {
        if (!this.ready) {
          this.initPromise = null;
          reject(new Error("Quá thời gian khởi tạo bộ AI."));
        }
      }, 20000);

      worker.onmessage = (event) => {
        const msg = event.data;
        if (!msg) return;

        if (msg.type === "ready") {
          clearTimeout(timer);
          this.ready = true;
          resolve();
          return;
        }

        if (msg.type === "error") {
          this.busy = false;
          if (!this.ready) {
            clearTimeout(timer);
            this.initPromise = null;
            reject(new Error(msg.message || "Lỗi nạp bộ AI."));
          } else {
            console.warn("Lỗi xử lý AI:", msg.message);
          }
          return;
        }

        if (msg.type === "dropped") {
          this.busy = false;
          return;
        }

        if (msg.type === "result") {
          this.busy = false;
          if (msg.epoch !== this.epoch) return;

          const rawDetections = msg.rawDetections || [];
          const redRaw = this._pickBestByColor(rawDetections, "red");
          const blackRaw = this._pickBestByColor(rawDetections, "black");

          const redCard = this._smoothTeam("red", redRaw, msg.nowMs);
          const blackCard = this._smoothTeam("black", blackRaw, msg.nowMs);

          const detection = {
            cards: rawDetections,
            redCard,
            blackCard,
            width: msg.vw,
            height: msg.vh,
          };

          this.onResultCallback?.(detection);
        }
      };

      worker.onerror = (err) => {
        clearTimeout(timer);
        this.busy = false;
        if (!this.ready) {
          this.initPromise = null;
          reject(new Error(err?.message || "Không thể khởi chạy AI Worker."));
        }
      };

      const { items, transferables } = renderCornerTemplateBuffers();
      worker.postMessage({ type: "init", templatesData: items }, transferables);
    });

    return this.initPromise;
  }

  isReady() {
    return this.ready;
  }

  isBusy() {
    return this.busy;
  }

  resetHistory() {
    this.epoch += 1;
    this.teamHistory.red = { frames: [], lastSeenMs: 0, lastCard: null };
    this.teamHistory.black = { frames: [], lastSeenMs: 0, lastCard: null };
  }

  requestDetect(videoEl, nowMs, onResult) {
    if (!this.ready || this.busy || !this.worker) return false;
    if (videoEl.readyState < 2 || !videoEl.videoWidth) return false;

    const vw = videoEl.videoWidth;
    const vh = videoEl.videoHeight;
    const procW = PROC_WIDTH;
    const procH = Math.round((PROC_WIDTH * vh) / vw);

    if (this.procCanvas.width !== procW || this.procCanvas.height !== procH) {
      this.procCanvas.width = procW;
      this.procCanvas.height = procH;
    }

    this.procCtx.drawImage(videoEl, 0, 0, procW, procH);
    const imageData = this.procCtx.getImageData(0, 0, procW, procH);
    const buffer = imageData.data.buffer;

    this.busy = true;
    this.onResultCallback = onResult;
    this.worker.postMessage(
      {
        type: "frame",
        epoch: this.epoch,
        nowMs,
        vw,
        vh,
        width: procW,
        height: procH,
        buffer,
      },
      [buffer]
    );

    return true;
  }

  _pickBestByColor(detections, color) {
    const matches = detections.filter((d) => d.color === color);
    if (matches.length === 0) return null;
    matches.sort((a, b) => b.score - a.score);
    return matches[0];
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
