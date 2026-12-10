export const GAME_STATES = {
  IDLE: "IDLE",
  WAIT_LOWER: "WAIT_LOWER",
  READY: "READY",
  HOLDING: "HOLDING",
  FEEDBACK_CORRECT: "FEEDBACK_CORRECT",
  FEEDBACK_WRONG: "FEEDBACK_WRONG",
  FINISHED: "FINISHED",
};

export const TURN_TOTAL_QUESTIONS = 10;
export const HOLD_DURATION_MS = 1400;
export const LOWER_RESET_MS = 220;
export const FEEDBACK_DURATION_MS = 950;

function randInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

/**
 * Sinh phép tính cộng hoặc trừ đơn giản có đáp án nằm trong [1, 10].
 */
export function generateQuestion(opMode = "mixed", previousText = "") {
  for (let attempt = 0; attempt < 15; attempt += 1) {
    const answer = randInt(1, 10);
    let operator = "+";

    if (opMode === "add") {
      operator = "+";
    } else if (opMode === "sub") {
      operator = "-";
    } else {
      operator = Math.random() < 0.5 ? "+" : "-";
    }

    let a;
    let b;

    if (operator === "+") {
      if (answer === 1) {
        a = Math.random() < 0.5 ? 1 : 0;
        b = answer - a;
      } else {
        a = randInt(1, answer - 1);
        b = answer - a;
      }
    } else {
      const maxMinuend = answer >= 8 ? 12 : 10;
      const maxSub = Math.max(1, maxMinuend - answer);
      b = randInt(1, maxSub);
      a = answer + b;
    }

    const symbol = operator === "-" ? "−" : "+";
    const text = `${a} ${symbol} ${b} = ?`;
    if (text !== previousText || attempt === 14) {
      return { a, b, operator, answer, text };
    }
  }
}

export class MathGame {
  constructor(callbacks = {}) {
    this.callbacks = callbacks;
    this.mode = "turn"; // "turn" | "endless"
    this.opMode = "mixed"; // "mixed" | "add" | "sub"
    this.resetToIdle();
  }

  resetToIdle() {
    this.state = GAME_STATES.IDLE;
    this.questionIndex = 0;
    this.correctCount = 0;
    this.wrongCount = 0;
    this.score = 0;
    this.streak = 0;
    this.currentQuestion = null;
    this.holdingValue = null;
    this.holdElapsedMs = 0;
    this.lowerElapsedMs = 0;
    this.feedbackElapsedMs = 0;
    this.lastLockedValue = null;
    this.startTimeMs = 0;
    this.elapsedMs = 0;
    this.lastTickMs = null;
  }

  setMode(mode) {
    this.mode = mode === "endless" ? "endless" : "turn";
  }

  setOpMode(opMode) {
    if (opMode === "add" || opMode === "sub" || opMode === "mixed") {
      this.opMode = opMode;
    }
  }

  start(nowMs, currentFingerCount = 0) {
    this.correctCount = 0;
    this.wrongCount = 0;
    this.score = 0;
    this.streak = 0;
    this.questionIndex = 1;
    this.holdingValue = null;
    this.holdElapsedMs = 0;
    this.lowerElapsedMs = 0;
    this.feedbackElapsedMs = 0;
    this.lastLockedValue = null;
    this.startTimeMs = nowMs;
    this.elapsedMs = 0;
    this.lastTickMs = nowMs;
    this.currentQuestion = generateQuestion(this.opMode);

    // Nếu tay đang ở 0 ngón ngay lúc bấm bắt đầu thì sẵn sàng luôn,
    // ngược lại yêu cầu hạ tay về 0 trước.
    this.state =
      currentFingerCount === 0 ? GAME_STATES.READY : GAME_STATES.WAIT_LOWER;
  }

  skipQuestion(currentFingerCount = 0) {
    if (
      this.state === GAME_STATES.IDLE ||
      this.state === GAME_STATES.FINISHED
    ) {
      return;
    }
    const prevText = this.currentQuestion ? this.currentQuestion.text : "";
    this.currentQuestion = generateQuestion(this.opMode, prevText);
    this.holdingValue = null;
    this.holdElapsedMs = 0;
    this.lowerElapsedMs = 0;
    this.feedbackElapsedMs = 0;
    this.state =
      currentFingerCount === 0 ? GAME_STATES.READY : GAME_STATES.WAIT_LOWER;
  }

  update(fingerCount, nowMs) {
    if (
      this.state === GAME_STATES.IDLE ||
      this.state === GAME_STATES.FINISHED
    ) {
      this.lastTickMs = nowMs;
      return;
    }

    const dt =
      this.lastTickMs === null ? 0 : Math.min(120, Math.max(0, nowMs - this.lastTickMs));
    this.lastTickMs = nowMs;
    this.elapsedMs = nowMs - this.startTimeMs;

    switch (this.state) {
      case GAME_STATES.WAIT_LOWER: {
        if (fingerCount === 0) {
          this.lowerElapsedMs += dt;
          if (this.lowerElapsedMs >= LOWER_RESET_MS) {
            this.lowerElapsedMs = 0;
            this.holdingValue = null;
            this.holdElapsedMs = 0;
            this.state = GAME_STATES.READY;
          }
        } else {
          this.lowerElapsedMs = 0;
        }
        break;
      }

      case GAME_STATES.READY: {
        if (fingerCount >= 1 && fingerCount <= 10) {
          this.holdingValue = fingerCount;
          this.holdElapsedMs = dt;
          this.state = GAME_STATES.HOLDING;
        }
        break;
      }

      case GAME_STATES.HOLDING: {
        if (fingerCount === 0) {
          this.holdingValue = null;
          this.holdElapsedMs = 0;
          this.state = GAME_STATES.READY;
        } else if (fingerCount !== this.holdingValue) {
          this.holdingValue = fingerCount;
          this.holdElapsedMs = dt;
        } else {
          this.holdElapsedMs += dt;
          if (this.holdElapsedMs >= HOLD_DURATION_MS) {
            this._lockAnswer(this.holdingValue);
          }
        }
        break;
      }

      case GAME_STATES.FEEDBACK_CORRECT: {
        this.feedbackElapsedMs += dt;
        if (this.feedbackElapsedMs >= FEEDBACK_DURATION_MS) {
          if (
            this.mode === "turn" &&
            this.correctCount >= TURN_TOTAL_QUESTIONS
          ) {
            this.state = GAME_STATES.FINISHED;
            this.callbacks.onRoundComplete?.(this.getSnapshot());
          } else {
            this.questionIndex += 1;
            const prevText = this.currentQuestion
              ? this.currentQuestion.text
              : "";
            this.currentQuestion = generateQuestion(this.opMode, prevText);
            this.holdingValue = null;
            this.holdElapsedMs = 0;
            this.lowerElapsedMs = 0;
            this.state = GAME_STATES.WAIT_LOWER;
          }
        }
        break;
      }

      case GAME_STATES.FEEDBACK_WRONG: {
        this.feedbackElapsedMs += dt;
        if (this.feedbackElapsedMs >= FEEDBACK_DURATION_MS) {
          this.holdingValue = null;
          this.holdElapsedMs = 0;
          this.lowerElapsedMs = 0;
          this.state = GAME_STATES.WAIT_LOWER;
        }
        break;
      }

      default:
        break;
    }
  }

  _lockAnswer(value) {
    this.lastLockedValue = value;
    this.holdElapsedMs = HOLD_DURATION_MS;
    this.feedbackElapsedMs = 0;

    if (value === this.currentQuestion.answer) {
      this.correctCount += 1;
      this.streak += 1;
      this.score += 10;
      this.state = GAME_STATES.FEEDBACK_CORRECT;
      this.callbacks.onCorrect?.(this.getSnapshot());
    } else {
      this.wrongCount += 1;
      this.streak = 0;
      this.score = Math.max(0, this.score - 5);
      this.state = GAME_STATES.FEEDBACK_WRONG;
      this.callbacks.onWrong?.(this.getSnapshot());
    }
  }

  getSnapshot() {
    return {
      state: this.state,
      mode: this.mode,
      opMode: this.opMode,
      questionIndex: this.questionIndex,
      totalQuestions: TURN_TOTAL_QUESTIONS,
      correctCount: this.correctCount,
      wrongCount: this.wrongCount,
      score: this.score,
      streak: this.streak,
      currentQuestion: this.currentQuestion,
      holdingValue: this.holdingValue,
      holdProgress: Math.min(1, this.holdElapsedMs / HOLD_DURATION_MS),
      lastLockedValue: this.lastLockedValue,
      elapsedMs: this.elapsedMs,
    };
  }
}
