export interface CountdownCallbacks {
  onTick(seconds: number, progress: number): void;
  onWarning(): void;
  onEnd(): void;
}

export class CountdownTimer {
  private remainingSeconds = 60;
  private durationSeconds = 60;
  private warningThreshold = 10;
  private warningTriggered = false;
  private intervalId: number | null = null;

  constructor(private readonly callbacks: CountdownCallbacks) {}

  public setDuration(seconds: number): void {
    const duration = this.normalizeSeconds(seconds);
    this.durationSeconds = duration;
    this.remainingSeconds = duration;
    this.warningTriggered = false;
    this.clearInterval();
    this.emitTick();
  }

  public addSeconds(seconds: number): void {
    const addition = this.normalizeSeconds(seconds);
    this.durationSeconds += addition;
    this.remainingSeconds += addition;
    this.warningTriggered = false;
    this.emitTick();
  }

  public setWarningThreshold(seconds: number): void {
    this.warningThreshold = this.normalizeSeconds(seconds);
    this.warningTriggered =
      this.remainingSeconds > 0 &&
      this.remainingSeconds <= this.warningThreshold;
  }

  public start(): void {
    if (this.intervalId !== null) {
      return;
    }

    if (this.remainingSeconds <= 0) {
      this.remainingSeconds = this.durationSeconds;
    }

    this.warningTriggered = false;
    this.emitTick();
    this.checkWarning();
    this.intervalId = window.setInterval(() => this.tick(), 1000);
  }

  public restart(): void {
    this.clearInterval();
    this.remainingSeconds = this.durationSeconds;
    this.warningTriggered = false;
    this.emitTick();
    this.checkWarning();
    this.intervalId = window.setInterval(() => this.tick(), 1000);
  }

  public pause(): void {
    this.clearInterval();
  }

  public reset(): void {
    this.clearInterval();
    this.remainingSeconds = this.durationSeconds;
    this.warningTriggered = false;
    this.emitTick();
  }

  public isRunning(): boolean {
    return this.intervalId !== null;
  }

  public getDuration(): number {
    return this.durationSeconds;
  }

  public getRemaining(): number {
    return this.remainingSeconds;
  }

  private tick(): void {
    this.remainingSeconds = Math.max(0, this.remainingSeconds - 1);
    this.emitTick();
    this.checkWarning();

    if (this.remainingSeconds === 0) {
      this.clearInterval();
      this.callbacks.onEnd();
    }
  }

  private checkWarning(): void {
    if (
      this.remainingSeconds > 0 &&
      this.remainingSeconds <= this.warningThreshold &&
      !this.warningTriggered
    ) {
      this.warningTriggered = true;
      this.callbacks.onWarning();
    }
  }

  private emitTick(): void {
    const progress =
      this.durationSeconds === 0
        ? 0
        : Math.min(
            1,
            Math.max(
              0,
              (this.durationSeconds - this.remainingSeconds) /
                this.durationSeconds,
            ),
          );
    this.callbacks.onTick(this.remainingSeconds, progress);
  }

  private clearInterval(): void {
    if (this.intervalId !== null) {
      window.clearInterval(this.intervalId);
      this.intervalId = null;
    }
  }

  private normalizeSeconds(seconds: number): number {
    if (!Number.isFinite(seconds) || seconds < 1) {
      return 1;
    }
    return Math.floor(seconds);
  }
}
