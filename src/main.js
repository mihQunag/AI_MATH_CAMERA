import { HandTracker } from "./handTracker.js";
import { GAME_STATES, MathGame, TURN_TOTAL_QUESTIONS } from "./mathGame.js";
import { SoundEffects } from "./soundEffects.js";

const videoEl = document.getElementById("webcamVideo");
const canvasEl = document.getElementById("overlayCanvas");
const ctx = canvasEl.getContext("2d");
const cameraStage = document.getElementById("cameraStage");

const cameraPlaceholder = document.getElementById("cameraPlaceholder");
const placeholderTitle = document.getElementById("placeholderTitle");
const placeholderDesc = document.getElementById("placeholderDesc");
const startOverlayBtn = document.getElementById("startOverlayBtn");

const toggleSkeletonBtn = document.getElementById("toggleSkeletonBtn");
const toggleSoundBtn = document.getElementById("toggleSoundBtn");
const aiStatusBadge = document.getElementById("aiStatusBadge");

const detectedFingersValue = document.getElementById("detectedFingersValue");
const handsDetailText = document.getElementById("handsDetailText");
const holdBarWrap = document.getElementById("holdBarWrap");
const holdBarLabel = document.getElementById("holdBarLabel");
const holdBarPercent = document.getElementById("holdBarPercent");
const holdBarFill = document.getElementById("holdBarFill");

const modeSelector = document.getElementById("modeSelector");
const opSelector = document.getElementById("opSelector");
const mainStartBtn = document.getElementById("mainStartBtn");
const skipBtn = document.getElementById("skipBtn");

const progressStat = document.getElementById("progressStat");
const scoreStat = document.getElementById("scoreStat");
const streakStat = document.getElementById("streakStat");
const fourthStatLabel = document.getElementById("fourthStatLabel");
const fourthStatValue = document.getElementById("fourthStatValue");

const questionCard = document.getElementById("questionCard");
const questionBadge = document.getElementById("questionBadge");
const wrongCountBadge = document.getElementById("wrongCountBadge");
const equationDisplay = document.getElementById("equationDisplay");
const feedbackBanner = document.getElementById("feedbackBanner");
const feedbackTitle = document.getElementById("feedbackTitle");
const feedbackSub = document.getElementById("feedbackSub");

const summaryCard = document.getElementById("summaryCard");
const sumScore = document.getElementById("sumScore");
const sumCorrect = document.getElementById("sumCorrect");
const sumWrong = document.getElementById("sumWrong");
const sumTime = document.getElementById("sumTime");
const playAgainBtn = document.getElementById("playAgainBtn");

const tracker = new HandTracker();
const sound = new SoundEffects();
const game = new MathGame({
  onCorrect: () => sound.playCorrect(),
  onWrong: () => sound.playWrong(),
  onRoundComplete: (snapshot) => {
    sound.playRoundComplete();
    showSummary(snapshot);
  },
});

let showSkeleton = true;
let soundEnabled = true;
let cameraReady = false;
let isInitializing = false;
let latestFingerCount = 0;
let latestDetection = null;
let rafId = null;

function formatDuration(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = String(Math.floor(totalSec / 60)).padStart(2, "0");
  const secs = String(totalSec % 60).padStart(2, "0");
  return `${mins}:${secs}`;
}

function setAiStatus(type, text) {
  aiStatusBadge.className = `status-badge status-${type}`;
  aiStatusBadge.textContent = text;
}

function updateToggleButtons() {
  toggleSkeletonBtn.classList.toggle("active", showSkeleton);
  toggleSkeletonBtn.setAttribute("aria-pressed", String(showSkeleton));
  toggleSkeletonBtn.querySelector("span:last-child").textContent =
    `Khung xương: ${showSkeleton ? "Bật" : "Tắt"}`;

  toggleSoundBtn.classList.toggle("active", soundEnabled);
  toggleSoundBtn.setAttribute("aria-pressed", String(soundEnabled));
  toggleSoundBtn.querySelector("span:last-child").textContent =
    `Âm thanh: ${soundEnabled ? "Bật" : "Tắt"}`;
}

function showSummary(snapshot) {
  questionCard.hidden = true;
  summaryCard.hidden = false;
  sumScore.textContent = String(snapshot.score);
  sumCorrect.textContent = `${snapshot.correctCount} / ${snapshot.totalQuestions}`;
  sumWrong.textContent = String(snapshot.wrongCount);
  sumTime.textContent = formatDuration(snapshot.elapsedMs);
  skipBtn.disabled = true;
}

function hideSummary() {
  summaryCard.hidden = true;
  questionCard.hidden = false;
}

async function ensureCameraAndModel() {
  if (cameraReady) return true;
  if (isInitializing) return false;

  isInitializing = true;
  setAiStatus("loading", "Đang tải AI & mở camera...");
  mainStartBtn.disabled = true;
  startOverlayBtn.disabled = true;
  placeholderTitle.textContent = "Đang khởi động AI Camera...";
  placeholderDesc.textContent =
    "Vui lòng cho phép truy cập webcam và đợi vài giây để tải mô hình nhận diện bàn tay.";

  try {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Trình duyệt không hỗ trợ truy cập camera (getUserMedia).");
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        width: { ideal: 1280 },
        height: { ideal: 720 },
        facingMode: "user",
      },
      audio: false,
    });

    videoEl.srcObject = stream;
    if (videoEl.readyState < 1) {
      await new Promise((resolve) => {
        videoEl.addEventListener("loadedmetadata", resolve, { once: true });
      });
    }
    await videoEl.play();

    const vw = videoEl.videoWidth || 640;
    const vh = videoEl.videoHeight || 480;
    canvasEl.width = vw;
    canvasEl.height = vh;
    cameraStage.style.aspectRatio = `${vw} / ${vh}`;

    await tracker.init();

    cameraReady = true;
    cameraPlaceholder.hidden = true;
    setAiStatus("ready", "AI Camera sẵn sàng");
    startLoop();
    return true;
  } catch (err) {
    console.error(err);
    setAiStatus("error", "Lỗi mở camera / AI");
    placeholderTitle.textContent = "Không thể bật AI Camera";
    placeholderDesc.textContent =
      err?.message ||
      "Hãy kiểm tra quyền truy cập webcam trên trình duyệt rồi thử lại.";
    startOverlayBtn.textContent = "Thử lại";
    return false;
  } finally {
    isInitializing = false;
    mainStartBtn.disabled = false;
    startOverlayBtn.disabled = false;
  }
}

async function startOrRestartGame() {
  sound.unlock();
  const ready = await ensureCameraAndModel();
  if (!ready) return;

  hideSummary();
  tracker.resetSmoothing();
  game.start(performance.now(), latestFingerCount);
  mainStartBtn.textContent = "Chơi lại từ đầu";
  skipBtn.disabled = false;
  renderUI(game.getSnapshot(), latestDetection);
}

function startLoop() {
  if (rafId !== null) return;

  const tick = (nowMs) => {
    if (cameraReady) {
      const detection = tracker.detect(videoEl, nowMs);
      if (detection) {
        latestDetection = detection;
        latestFingerCount = detection.totalFingers;
        tracker.drawSkeleton(ctx, detection, showSkeleton);
      }

      game.update(latestFingerCount, nowMs);
      renderUI(game.getSnapshot(), latestDetection);
    }

    rafId = requestAnimationFrame(tick);
  };

  rafId = requestAnimationFrame(tick);
}

function renderUI(snapshot, detection) {
  // HUD nhận diện bàn tay
  if (!cameraReady || !detection) {
    detectedFingersValue.textContent = "—";
    handsDetailText.textContent = "0 bàn tay";
  } else {
    detectedFingersValue.textContent = String(detection.totalFingers);
    const handCount = detection.hands.length;
    if (handCount === 0) {
      handsDetailText.textContent = "Không thấy tay";
    } else if (handCount === 1) {
      handsDetailText.textContent = `1 tay (${detection.perHandCounts[0]} ngón)`;
    } else {
      handsDetailText.textContent = `2 tay (${detection.perHandCounts.join(" + ")})`;
    }
  }

  // Chỉ số game
  if (snapshot.mode === "turn") {
    const shownProgress =
      snapshot.state === GAME_STATES.IDLE
        ? 0
        : Math.min(snapshot.correctCount, TURN_TOTAL_QUESTIONS);
    progressStat.textContent = `${shownProgress} / ${snapshot.totalQuestions}`;
    fourthStatLabel.textContent = "Thời gian";
    fourthStatValue.textContent = formatDuration(snapshot.elapsedMs);
  } else {
    progressStat.textContent = `${snapshot.correctCount} câu`;
    fourthStatLabel.textContent = "Đã làm";
    fourthStatValue.textContent = `#${snapshot.questionIndex || 0}`;
  }

  scoreStat.textContent = String(snapshot.score);
  streakStat.textContent = String(snapshot.streak);
  wrongCountBadge.textContent = `Sai: ${snapshot.wrongCount}`;

  // Phép tính
  if (snapshot.currentQuestion) {
    equationDisplay.textContent = snapshot.currentQuestion.text;
    questionBadge.textContent =
      snapshot.mode === "turn"
        ? `Câu ${Math.min(snapshot.questionIndex, snapshot.totalQuestions)} / ${snapshot.totalQuestions}`
        : `Câu #${snapshot.questionIndex}`;
  } else {
    equationDisplay.textContent = "? + ? = ?";
    questionBadge.textContent = "Chờ bắt đầu";
  }

  // Thanh tiến trình giữ tay
  if (snapshot.state === GAME_STATES.HOLDING && snapshot.holdingValue !== null) {
    const pct = Math.round(snapshot.holdProgress * 100);
    holdBarWrap.hidden = false;
    holdBarLabel.textContent = `Đang giữ số ${snapshot.holdingValue}...`;
    holdBarPercent.textContent = `${pct}%`;
    holdBarFill.style.width = `${pct}%`;
  } else {
    holdBarWrap.hidden = true;
    holdBarFill.style.width = "0%";
  }

  // Banner phản hồi
  feedbackBanner.className = "feedback-banner";
  switch (snapshot.state) {
    case GAME_STATES.IDLE:
      feedbackBanner.classList.add("state-idle");
      feedbackTitle.textContent = 'Nhấn "Bắt đầu chơi" để nhận phép tính';
      feedbackSub.textContent = "Đáp án luôn nằm trong khoảng từ 1 đến 10.";
      break;
    case GAME_STATES.WAIT_LOWER:
      feedbackBanner.classList.add("state-lower");
      feedbackTitle.textContent = "Hãy hạ tay xuống (0 ngón) rồi giơ lại!";
      feedbackSub.textContent =
        "Nắm tay về 0 ngón hoặc đưa tay ra khỏi khung hình để bắt đầu trả lời.";
      break;
    case GAME_STATES.READY:
      feedbackBanner.classList.add("state-ready");
      feedbackTitle.textContent = "Mời bạn giơ số ngón tay đáp án (1–10)";
      feedbackSub.textContent = "Giữ ổn định 1.4 giây để hệ thống chốt đáp án.";
      break;
    case GAME_STATES.HOLDING:
      feedbackBanner.classList.add("state-ready");
      feedbackTitle.textContent = `Đang giữ đáp án: ${snapshot.holdingValue} ngón`;
      feedbackSub.textContent = "Giữ nguyên thêm chút nữa để chốt...";
      break;
    case GAME_STATES.FEEDBACK_CORRECT:
      feedbackBanner.classList.add("state-correct");
      feedbackTitle.textContent = `Chính xác! Đáp án là ${snapshot.currentQuestion.answer} (+10 điểm)`;
      feedbackSub.textContent = "Chuẩn bị chuyển sang phép tính tiếp theo...";
      break;
    case GAME_STATES.FEEDBACK_WRONG:
      feedbackBanner.classList.add("state-wrong");
      feedbackTitle.textContent = `Chưa đúng! Bạn vừa giơ ${snapshot.lastLockedValue} ngón (−5 điểm)`;
      feedbackSub.textContent = "Hãy hạ tay xuống rồi thử giơ lại nhé!";
      break;
    case GAME_STATES.FINISHED:
      feedbackBanner.classList.add("state-correct");
      feedbackTitle.textContent = "Hoàn thành lượt chơi!";
      feedbackSub.textContent = "Xem tổng kết kết quả ở bên dưới.";
      break;
    default:
      break;
  }
}

// Event Listeners
toggleSkeletonBtn.addEventListener("click", () => {
  showSkeleton = !showSkeleton;
  updateToggleButtons();
  if (!showSkeleton) {
    ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
  } else if (latestDetection) {
    tracker.drawSkeleton(ctx, latestDetection, true);
  }
});

toggleSoundBtn.addEventListener("click", () => {
  soundEnabled = !soundEnabled;
  sound.unlock();
  sound.setEnabled(soundEnabled);
  updateToggleButtons();
});

modeSelector.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-mode]");
  if (!btn) return;
  const selected = btn.dataset.mode;
  for (const el of modeSelector.querySelectorAll(".seg-btn")) {
    el.classList.toggle("active", el === btn);
  }
  game.setMode(selected);
  if (cameraReady && game.state !== GAME_STATES.IDLE) {
    hideSummary();
    game.start(performance.now(), latestFingerCount);
    skipBtn.disabled = false;
  }
  renderUI(game.getSnapshot(), latestDetection);
});

opSelector.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-op]");
  if (!btn) return;
  const selected = btn.dataset.op;
  for (const el of opSelector.querySelectorAll(".seg-btn")) {
    el.classList.toggle("active", el === btn);
  }
  game.setOpMode(selected);
  if (cameraReady && game.state !== GAME_STATES.IDLE) {
    hideSummary();
    game.start(performance.now(), latestFingerCount);
    skipBtn.disabled = false;
  }
  renderUI(game.getSnapshot(), latestDetection);
});

mainStartBtn.addEventListener("click", startOrRestartGame);
startOverlayBtn.addEventListener("click", startOrRestartGame);
playAgainBtn.addEventListener("click", startOrRestartGame);

skipBtn.addEventListener("click", () => {
  sound.unlock();
  game.skipQuestion(latestFingerCount);
  renderUI(game.getSnapshot(), latestDetection);
});

updateToggleButtons();
renderUI(game.getSnapshot(), null);
