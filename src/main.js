import { CardDetector } from "./cardDetector.js";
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

const toggleOverlayBtn = document.getElementById("toggleOverlayBtn");
const toggleSoundBtn = document.getElementById("toggleSoundBtn");
const aiStatusBadge = document.getElementById("aiStatusBadge");

const hudRedCard = document.getElementById("hudRedCard");
const hudBlackCard = document.getElementById("hudBlackCard");
const raceBars = document.getElementById("raceBars");
const redRaceRow = document.getElementById("redRaceRow");
const redRaceFill = document.getElementById("redRaceFill");
const blackRaceRow = document.getElementById("blackRaceRow");
const blackRaceFill = document.getElementById("blackRaceFill");

const modeSelector = document.getElementById("modeSelector");
const opSelector = document.getElementById("opSelector");
const mainStartBtn = document.getElementById("mainStartBtn");
const skipBtn = document.getElementById("skipBtn");

const teamRedCard = document.getElementById("teamRedCard");
const teamRedStatus = document.getElementById("teamRedStatus");
const redScoreValue = document.getElementById("redScoreValue");
const redWinsMeta = document.getElementById("redWinsMeta");

const progressBadge = document.getElementById("progressBadge");
const timerBadge = document.getElementById("timerBadge");

const teamBlackCard = document.getElementById("teamBlackCard");
const teamBlackStatus = document.getElementById("teamBlackStatus");
const blackScoreValue = document.getElementById("blackScoreValue");
const blackWinsMeta = document.getElementById("blackWinsMeta");

const questionCard = document.getElementById("questionCard");
const questionBadge = document.getElementById("questionBadge");
const phaseBadge = document.getElementById("phaseBadge");
const equationDisplay = document.getElementById("equationDisplay");
const feedbackBanner = document.getElementById("feedbackBanner");
const feedbackTitle = document.getElementById("feedbackTitle");
const feedbackSub = document.getElementById("feedbackSub");

const summaryCard = document.getElementById("summaryCard");
const summaryWinnerTitle = document.getElementById("summaryWinnerTitle");
const sumRedScore = document.getElementById("sumRedScore");
const sumRedWins = document.getElementById("sumRedWins");
const sumBlackScore = document.getElementById("sumBlackScore");
const sumBlackWins = document.getElementById("sumBlackWins");
const sumTimeText = document.getElementById("sumTimeText");
const playAgainBtn = document.getElementById("playAgainBtn");

const detector = new CardDetector();
const sound = new SoundEffects();
const game = new MathGame({
  onTeamConfirmed: () => sound.playTeamConfirmed(),
  onRoundWin: () => sound.playCorrect(),
  onGameComplete: (snapshot) => {
    sound.playRoundComplete();
    showSummary(snapshot);
  },
});

let showOverlay = true;
let soundEnabled = true;
let cameraReady = false;
let isInitializing = false;
let latestDetection = null;
let lastDetectMs = 0;
let rafId = null;

// Nạp trước OpenCV WASM trong Web Worker ngay khi mở trang để giảm thời gian chờ và không đơ giao diện.
setAiStatus("loading", "Đang nạp bộ AI...");
detector
  .init()
  .then(() => {
    if (!cameraReady && !isInitializing) {
      setAiStatus("idle", "AI sẵn sàng • Chưa bật camera");
    }
  })
  .catch((err) => {
    console.warn("Lỗi nạp trước OpenCV:", err);
    if (!cameraReady && !isInitializing) {
      setAiStatus("error", "Lỗi nạp bộ AI");
    }
  });

function formatDuration(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = String(Math.floor(totalSec / 60)).padStart(2, "0");
  const secs = String(totalSec % 60).padStart(2, "0");
  return `${mins}:${secs}`;
}

function formatCardRank(card) {
  if (!card) return "—";
  return card.value === 1 ? "A (1)" : String(card.value);
}

function setAiStatus(type, text) {
  aiStatusBadge.className = `status-badge status-${type}`;
  aiStatusBadge.textContent = text;
}

function updateToggleButtons() {
  toggleOverlayBtn.classList.toggle("active", showOverlay);
  toggleOverlayBtn.setAttribute("aria-pressed", String(showOverlay));
  toggleOverlayBtn.querySelector("span:last-child").textContent =
    `Khung nhận diện: ${showOverlay ? "Bật" : "Tắt"}`;

  toggleSoundBtn.classList.toggle("active", soundEnabled);
  toggleSoundBtn.setAttribute("aria-pressed", String(soundEnabled));
  toggleSoundBtn.querySelector("span:last-child").textContent =
    `Âm thanh: ${soundEnabled ? "Bật" : "Tắt"}`;
}

function showSummary(snapshot) {
  questionCard.hidden = true;
  summaryCard.hidden = false;
  skipBtn.disabled = true;

  if (snapshot.redScore > snapshot.blackScore) {
    summaryWinnerTitle.textContent = "Đội Đỏ (♥♦) Giành Chiến Thắng! 🏆";
  } else if (snapshot.blackScore > snapshot.redScore) {
    summaryWinnerTitle.textContent = "Đội Đen (♠♣) Giành Chiến Thắng! 🏆";
  } else {
    summaryWinnerTitle.textContent = "Hai Đội Hòa Nhau! 🤝";
  }

  sumRedScore.textContent = `${snapshot.redScore} điểm`;
  sumRedWins.textContent = `${snapshot.redWins} câu thắng`;
  sumBlackScore.textContent = `${snapshot.blackScore} điểm`;
  sumBlackWins.textContent = `${snapshot.blackWins} câu thắng`;
  sumTimeText.textContent = `Tổng thời gian thi đấu: ${formatDuration(snapshot.elapsedMs)}`;
}

function hideSummary() {
  summaryCard.hidden = true;
  questionCard.hidden = false;
}

async function ensureCameraAndOpenCv() {
  if (cameraReady) return true;
  if (isInitializing) return false;

  isInitializing = true;
  setAiStatus("loading", "Đang mở camera...");
  mainStartBtn.disabled = true;
  startOverlayBtn.disabled = true;
  placeholderTitle.textContent = "Đang mở webcam...";
  placeholderDesc.textContent =
    "Vui lòng bấm Cho phép (Allow) trên thông báo quyền camera của trình duyệt.";

  try {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Trình duyệt không hỗ trợ truy cập camera (getUserMedia).");
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        width: { ideal: 640 },
        height: { ideal: 480 },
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

    // Hiển thị hình ảnh webcam ngay lập tức, không chặn màn hình chờ OpenCV.
    cameraReady = true;
    cameraPlaceholder.hidden = true;
    startLoop();

    if (!detector.isReady()) {
      setAiStatus("loading", "Đang hoàn tất bộ AI...");
      await detector.init();
    }

    setAiStatus("ready", "AI Camera sẵn sàng");
    return true;
  } catch (err) {
    console.error(err);
    setAiStatus("error", "Lỗi mở camera");
    placeholderTitle.textContent = "Không thể bật AI Camera";
    placeholderDesc.textContent =
      err?.message ||
      "Hãy kiểm tra quyền webcam (hoặc đóng ứng dụng khác đang dùng camera) rồi thử lại.";
    startOverlayBtn.textContent = "Thử lại";
    return false;
  } finally {
    isInitializing = false;
    mainStartBtn.disabled = false;
    startOverlayBtn.disabled = false;
  }
}

async function startNewMatch({ skipSetup = false } = {}) {
  sound.unlock();
  const ready = await ensureCameraAndOpenCv();
  if (!ready) return;

  hideSummary();
  detector.resetHistory();
  game.start(performance.now(), { skipSetup });
  mainStartBtn.textContent = "Phân đội & Đấu lại";
  renderUI(game.getSnapshot(), latestDetection);
}

function startLoop() {
  if (rafId !== null) return;

  const tick = (nowMs) => {
    if (cameraReady) {
      if (detector.isReady() && !detector.isBusy() && nowMs - lastDetectMs >= 40) {
        lastDetectMs = nowMs;
        detector.requestDetect(videoEl, nowMs, (detection) => {
          latestDetection = detection;
          detector.drawOverlay(ctx, detection, showOverlay);
        });
      }

      const redCard = latestDetection?.redCard || null;
      const blackCard = latestDetection?.blackCard || null;
      game.update(redCard, blackCard, nowMs);
      renderUI(game.getSnapshot(), latestDetection);
    }

    rafId = requestAnimationFrame(tick);
  };

  rafId = requestAnimationFrame(tick);
}

function renderUI(snapshot, detection) {
  // HUD camera
  hudRedCard.textContent = formatCardRank(detection?.redCard);
  hudBlackCard.textContent = formatCardRank(detection?.blackCard);

  // Bảng điểm 2 đội
  redScoreValue.textContent = String(snapshot.redScore);
  redWinsMeta.textContent = `${snapshot.redWins} câu thắng`;
  blackScoreValue.textContent = String(snapshot.blackScore);
  blackWinsMeta.textContent = `${snapshot.blackWins} câu thắng`;

  teamRedCard.classList.toggle("ready-glow", snapshot.redConfirmed);
  teamBlackCard.classList.toggle("ready-glow", snapshot.blackConfirmed);

  teamRedStatus.textContent = snapshot.redConfirmed ? "Đã sẵn sàng ✓" : "Chờ lá Đỏ";
  teamRedStatus.className = `team-status ${snapshot.redConfirmed ? "confirmed" : ""}`;
  teamBlackStatus.textContent = snapshot.blackConfirmed ? "Đã sẵn sàng ✓" : "Chờ lá Đen";
  teamBlackStatus.className = `team-status ${snapshot.blackConfirmed ? "confirmed" : ""}`;

  // Tiến độ & đồng hồ
  if (snapshot.mode === "turn") {
    progressBadge.textContent = `${Math.min(snapshot.answeredCount, TURN_TOTAL_QUESTIONS)} / ${snapshot.totalQuestions}`;
  } else {
    progressBadge.textContent = `${snapshot.answeredCount} câu`;
  }
  timerBadge.textContent = formatDuration(snapshot.elapsedMs);

  // Nút Đổi câu chỉ bật khi đang thi đấu
  skipBtn.disabled =
    snapshot.state !== GAME_STATES.PLAYING &&
    snapshot.state !== GAME_STATES.WAIT_LOWER;

  // Thanh đua giữ bài đúng
  const showRedRace =
    snapshot.state === GAME_STATES.PLAYING && snapshot.redHoldProgress > 0;
  const showBlackRace =
    snapshot.state === GAME_STATES.PLAYING && snapshot.blackHoldProgress > 0;

  raceBars.hidden = !showRedRace && !showBlackRace;
  redRaceRow.hidden = !showRedRace;
  blackRaceRow.hidden = !showBlackRace;
  redRaceFill.style.width = `${Math.round(snapshot.redHoldProgress * 100)}%`;
  blackRaceFill.style.width = `${Math.round(snapshot.blackHoldProgress * 100)}%`;

  // Hiển thị câu hỏi & banner trạng thái
  feedbackBanner.className = "feedback-banner";

  switch (snapshot.state) {
    case GAME_STATES.IDLE:
      questionBadge.textContent = "Chờ bắt đầu";
      phaseBadge.textContent = "Chuẩn bị";
      equationDisplay.textContent = "ĐỘI ĐỎ vs ĐỘI ĐEN";
      feedbackBanner.classList.add("state-idle");
      feedbackTitle.textContent = 'Nhấn "Bắt đầu trận đấu" để phân đội';
      feedbackSub.textContent =
        "Mỗi người chơi giơ 1 lá bài Đỏ hoặc Đen trước camera để vào đội.";
      break;

    case GAME_STATES.TEAM_SETUP: {
      questionBadge.textContent = "Bước 1: Phân đội";
      phaseBadge.textContent = "Chọn màu bài";
      equationDisplay.textContent = "GIƠ BÀI PHÂN ĐỘI";
      feedbackBanner.classList.add("state-setup");

      if (!snapshot.redConfirmed && !snapshot.blackConfirmed) {
        feedbackTitle.textContent = "Cả 2 người hãy giơ lá bài Đỏ (♥♦) và Đen (♠♣)";
        feedbackSub.textContent =
          "Có thể giơ cùng lúc hoặc lần lượt từng lá trước camera (~0.6 giây).";
      } else if (!snapshot.redConfirmed) {
        feedbackTitle.textContent = "Đội Đen đã sẵn sàng! Chờ lá bài màu ĐỎ (♥♦)...";
        feedbackSub.textContent = "Người chơi còn lại hãy giơ 1 lá bài Đỏ bất kỳ (A–9).";
      } else {
        feedbackTitle.textContent = "Đội Đỏ đã sẵn sàng! Chờ lá bài màu ĐEN (♠♣)...";
        feedbackSub.textContent = "Người chơi còn lại hãy giơ 1 lá bài Đen bất kỳ (A–9).";
      }
      break;
    }

    case GAME_STATES.WAIT_LOWER:
      questionBadge.textContent =
        snapshot.mode === "turn"
          ? `Câu ${Math.min(snapshot.questionIndex, snapshot.totalQuestions)} / ${snapshot.totalQuestions}`
          : `Câu #${snapshot.questionIndex}`;
      phaseBadge.textContent = "Chuẩn bị câu mới";
      equationDisplay.textContent = "HẠ LÁ BÀI XUỐNG...";
      feedbackBanner.classList.add("state-lower");
      feedbackTitle.textContent = "Cả 2 đội hạ lá bài khỏi camera để bắt đầu công bằng!";
      feedbackSub.textContent = "Ngay khi hạ hết bài, phép tính sẽ xuất hiện.";
      break;

    case GAME_STATES.PLAYING:
      questionBadge.textContent =
        snapshot.mode === "turn"
          ? `Câu ${Math.min(snapshot.questionIndex, snapshot.totalQuestions)} / ${snapshot.totalQuestions}`
          : `Câu #${snapshot.questionIndex}`;
      phaseBadge.textContent = "Đang tranh điểm";
      equationDisplay.textContent = snapshot.currentQuestion.text;
      feedbackBanner.classList.add("state-ready");
      feedbackTitle.textContent = "Ai giơ lá bài đúng đáp án trước sẽ thắng câu này!";
      feedbackSub.textContent =
        "Giơ lá bài A (1) đến 9 theo đúng màu đội của bạn trước camera.";
      break;

    case GAME_STATES.FEEDBACK_WIN: {
      const isRedWin = snapshot.roundWinner === "red";
      questionBadge.textContent =
        snapshot.mode === "turn"
          ? `Câu ${Math.min(snapshot.questionIndex, snapshot.totalQuestions)} / ${snapshot.totalQuestions}`
          : `Câu #${snapshot.questionIndex}`;
      phaseBadge.textContent = "Chốt điểm!";
      equationDisplay.textContent = snapshot.currentQuestion.text.replace(
        "?",
        String(snapshot.currentQuestion.answer)
      );
      feedbackBanner.classList.add(isRedWin ? "state-win-red" : "state-win-black");
      feedbackTitle.textContent = isRedWin
        ? "ĐỘI ĐỎ (♥♦) NHANH HƠN! +10 điểm"
        : "ĐỘI ĐEN (♠♣) NHANH HƠN! +10 điểm";
      feedbackSub.textContent = "Đội còn lại 0 điểm • Chuẩn bị sang câu hỏi mới...";
      break;
    }

    case GAME_STATES.FINISHED:
      questionBadge.textContent = "Kết thúc";
      phaseBadge.textContent = "Tổng kết";
      feedbackBanner.classList.add("state-ready");
      feedbackTitle.textContent = "Trận đấu đã kết thúc!";
      feedbackSub.textContent = "Xem bảng kết quả bên dưới.";
      break;

    default:
      break;
  }
}

// Event Listeners
toggleOverlayBtn.addEventListener("click", () => {
  showOverlay = !showOverlay;
  updateToggleButtons();
  if (!showOverlay) {
    ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
  } else if (latestDetection) {
    detector.drawOverlay(ctx, latestDetection, true);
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
  for (const el of modeSelector.querySelectorAll(".seg-btn")) {
    el.classList.toggle("active", el === btn);
  }
  game.setMode(btn.dataset.mode);
  if (cameraReady && game.state !== GAME_STATES.IDLE) {
    hideSummary();
    game.start(performance.now(), {
      skipSetup: game.redConfirmed && game.blackConfirmed,
    });
  }
  renderUI(game.getSnapshot(), latestDetection);
});

opSelector.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-op]");
  if (!btn) return;
  for (const el of opSelector.querySelectorAll(".seg-btn")) {
    el.classList.toggle("active", el === btn);
  }
  game.setOpMode(btn.dataset.op);
  if (cameraReady && game.state !== GAME_STATES.IDLE) {
    hideSummary();
    game.start(performance.now(), {
      skipSetup: game.redConfirmed && game.blackConfirmed,
    });
  }
  renderUI(game.getSnapshot(), latestDetection);
});

mainStartBtn.addEventListener("click", () => startNewMatch({ skipSetup: false }));
startOverlayBtn.addEventListener("click", () => startNewMatch({ skipSetup: false }));
playAgainBtn.addEventListener("click", () => startNewMatch({ skipSetup: false }));

skipBtn.addEventListener("click", () => {
  sound.unlock();
  game.skipQuestion();
  renderUI(game.getSnapshot(), latestDetection);
});

updateToggleButtons();
renderUI(game.getSnapshot(), null);
