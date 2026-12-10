export const GAME_STATES = {
  IDLE: "IDLE",
  TEAM_SETUP: "TEAM_SETUP",
  WAIT_LOWER: "WAIT_LOWER",
  PLAYING: "PLAYING",
  FEEDBACK_WIN: "FEEDBACK_WIN",
  FINISHED: "FINISHED",
};

export const TURN_TOTAL_QUESTIONS = 10;
export const SETUP_HOLD_MS = 600;
export const ANSWER_HOLD_MS = 480;
export const LOWER_RESET_MS = 280;
export const FEEDBACK_DURATION_MS = 1100;

function randInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

/**
 * Sinh phép tính cộng hoặc trừ đơn giản có đáp án nằm trong [1, 9] (tương ứng bài A–9).
 */
export function generateQuestion(opMode = "mixed", previousText = "") {
  for (let attempt = 0; attempt < 15; attempt += 1) {
    const answer = randInt(1, 9);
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
      const maxMinuend = answer >= 7 ? 12 : 10;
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
    this.answeredCount = 0;
    this.redScore = 0;
    this.blackScore = 0;
    this.redWins = 0;
    this.blackWins = 0;
    this.redConfirmed = false;
    this.blackConfirmed = false;
    this.redSetupMs = 0;
    this.blackSetupMs = 0;
    this.redHoldMs = 0;
    this.blackHoldMs = 0;
    this.lowerElapsedMs = 0;
    this.feedbackElapsedMs = 0;
    this.roundWinner = null;
    this.currentQuestion = null;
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

  start(nowMs, { skipSetup = false } = {}) {
    this.answeredCount = 0;
    this.redScore = 0;
    this.blackScore = 0;
    this.redWins = 0;
    this.blackWins = 0;
    this.redHoldMs = 0;
    this.blackHoldMs = 0;
    this.lowerElapsedMs = 0;
    this.feedbackElapsedMs = 0;
    this.roundWinner = null;
    this.lastTickMs = nowMs;

    if (skipSetup && this.redConfirmed && this.blackConfirmed) {
      this.questionIndex = 1;
      this.currentQuestion = generateQuestion(this.opMode);
      this.startTimeMs = nowMs;
      this.elapsedMs = 0;
      this.state = GAME_STATES.WAIT_LOWER;
    } else {
      this.redConfirmed = false;
      this.blackConfirmed = false;
      this.redSetupMs = 0;
      this.blackSetupMs = 0;
      this.questionIndex = 0;
      this.currentQuestion = null;
      this.startTimeMs = nowMs;
      this.elapsedMs = 0;
      this.state = GAME_STATES.TEAM_SETUP;
    }
  }

  skipQuestion() {
    if (
      this.state !== GAME_STATES.PLAYING &&
      this.state !== GAME_STATES.WAIT_LOWER
    ) {
      return;
    }
    const prevText = this.currentQuestion ? this.currentQuestion.text : "";
    this.currentQuestion = generateQuestion(this.opMode, prevText);
    this.redHoldMs = 0;
    this.blackHoldMs = 0;
    this.lowerElapsedMs = 0;
    this.state = GAME_STATES.WAIT_LOWER;
  }

  update(redCard, blackCard, nowMs) {
    if (
      this.state === GAME_STATES.IDLE ||
      this.state === GAME_STATES.FINISHED
    ) {
      this.lastTickMs = nowMs;
      return;
    }

    const dt =
      this.lastTickMs === null
        ? 0
        : Math.min(120, Math.max(0, nowMs - this.lastTickMs));
    this.lastTickMs = nowMs;

    if (
      this.state === GAME_STATES.PLAYING ||
      this.state === GAME_STATES.WAIT_LOWER ||
      this.state === GAME_STATES.FEEDBACK_WIN
    ) {
      this.elapsedMs = nowMs - this.startTimeMs;
    }

    switch (this.state) {
      case GAME_STATES.TEAM_SETUP: {
        if (!this.redConfirmed) {
          if (redCard) {
            this.redSetupMs += dt;
            if (this.redSetupMs >= SETUP_HOLD_MS) {
              this.redConfirmed = true;
              this.callbacks.onTeamConfirmed?.("red");
            }
          } else {
            this.redSetupMs = 0;
          }
        }

        if (!this.blackConfirmed) {
          if (blackCard) {
            this.blackSetupMs += dt;
            if (this.blackSetupMs >= SETUP_HOLD_MS) {
              this.blackConfirmed = true;
              this.callbacks.onTeamConfirmed?.("black");
            }
          } else {
            this.blackSetupMs = 0;
          }
        }

        if (this.redConfirmed && this.blackConfirmed) {
          this.questionIndex = 1;
          this.currentQuestion = generateQuestion(this.opMode);
          this.startTimeMs = nowMs;
          this.elapsedMs = 0;
          this.lowerElapsedMs = 0;
          this.state = GAME_STATES.WAIT_LOWER;
        }
        break;
      }

      case GAME_STATES.WAIT_LOWER: {
        if (!redCard && !blackCard) {
          this.lowerElapsedMs += dt;
          if (this.lowerElapsedMs >= LOWER_RESET_MS) {
            this.lowerElapsedMs = 0;
            this.redHoldMs = 0;
            this.blackHoldMs = 0;
            this.state = GAME_STATES.PLAYING;
          }
        } else {
          this.lowerElapsedMs = 0;
        }
        break;
      }

      case GAME_STATES.PLAYING: {
        const target = this.currentQuestion.answer;

        if (redCard && redCard.value === target) {
          this.redHoldMs += dt;
        } else {
          this.redHoldMs = 0;
        }

        if (blackCard && blackCard.value === target) {
          this.blackHoldMs += dt;
        } else {
          this.blackHoldMs = 0;
        }

        const redWon = this.redHoldMs >= ANSWER_HOLD_MS;
        const blackWon = this.blackHoldMs >= ANSWER_HOLD_MS;

        if (redWon || blackWon) {
          const winner =
            redWon && blackWon
              ? this.redHoldMs >= this.blackHoldMs
                ? "red"
                : "black"
              : redWon
                ? "red"
                : "black";

          this._awardRound(winner);
        }
        break;
      }

      case GAME_STATES.FEEDBACK_WIN: {
        this.feedbackElapsedMs += dt;
        if (this.feedbackElapsedMs >= FEEDBACK_DURATION_MS) {
          if (
            this.mode === "turn" &&
            this.answeredCount >= TURN_TOTAL_QUESTIONS
          ) {
            this.state = GAME_STATES.FINISHED;
            this.callbacks.onGameComplete?.(this.getSnapshot());
          } else {
            this.questionIndex += 1;
            const prevText = this.currentQuestion
              ? this.currentQuestion.text
              : "";
            this.currentQuestion = generateQuestion(this.opMode, prevText);
            this.redHoldMs = 0;
            this.blackHoldMs = 0;
            this.lowerElapsedMs = 0;
            this.roundWinner = null;
            this.state = GAME_STATES.WAIT_LOWER;
          }
        }
        break;
      }

      default:
        break;
    }
  }

  _awardRound(winner) {
    this.roundWinner = winner;
    this.answeredCount += 1;
    this.feedbackElapsedMs = 0;

    if (winner === "red") {
      this.redScore += 10;
      this.redWins += 1;
    } else {
      this.blackScore += 10;
      this.blackWins += 1;
    }

    this.state = GAME_STATES.FEEDBACK_WIN;
    this.callbacks.onRoundWin?.(this.getSnapshot());
  }

  getSnapshot() {
    return {
      state: this.state,
      mode: this.mode,
      opMode: this.opMode,
      questionIndex: this.questionIndex,
      totalQuestions: TURN_TOTAL_QUESTIONS,
      answeredCount: this.answeredCount,
      redScore: this.redScore,
      blackScore: this.blackScore,
      redWins: this.redWins,
      blackWins: this.blackWins,
      redConfirmed: this.redConfirmed,
      blackConfirmed: this.blackConfirmed,
      redHoldProgress: Math.min(1, this.redHoldMs / ANSWER_HOLD_MS),
      blackHoldProgress: Math.min(1, this.blackHoldMs / ANSWER_HOLD_MS),
      roundWinner: this.roundWinner,
      currentQuestion: this.currentQuestion,
      elapsedMs: this.elapsedMs,
    };
  }
}
