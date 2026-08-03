import { LatencyCompensationController } from './LatencyCompensationController';

const LAB_BPM = 120;
const BEAT_SECONDS = 60 / LAB_BPM;
const START_LEAD_SECONDS = 0.35;
const SCHEDULE_AHEAD_SECONDS = 0.3;
const SCHEDULER_INTERVAL_MS = 25;

type AudioContextWithOutputLatency = AudioContext & {
  outputLatency?: number;
  getOutputTimestamp?: () => AudioTimestamp;
};

export interface RhythmLabExternalClock {
  songTimeSeconds: number | null;
  bpm: number;
  beatOffsetSeconds: number;
  baseLatencySeconds: number;
  outputLatencySeconds: number | null;
  pipelineLatencySeconds: number;
}

/**
 * Small, self-contained A/V sync experiment for validating rhythm gameplay.
 * The metronome is scheduled ahead on the audio clock while the presentation
 * follows the sample position currently reaching the output device.
 */
export class RhythmLatencyLab {
  private readonly root: HTMLElement;
  private readonly beatBall: HTMLElement;
  private readonly statusValue: HTMLElement;
  private readonly clockValue: HTMLElement;
  private readonly outputValue: HTMLElement;
  private readonly baseValue: HTMLElement;
  private readonly totalValue: HTMLElement;
  private readonly appliedValue: HTMLElement;
  private readonly songValue: HTMLElement;
  private readonly beatValue: HTMLElement;

  private audioContext: AudioContextWithOutputLatency | null = null;
  private masterGain: GainNode | null = null;
  private schedulerId: number | null = null;
  private enabled = false;
  private songStartContextTime = 0;
  private nextBeatToSchedule = 0;
  private externalClockActive = false;
  private readonly latencyCompensation: LatencyCompensationController;

  constructor(
    latencyCompensation: LatencyCompensationController,
    parent: HTMLElement = document.body
  ) {
    this.latencyCompensation = latencyCompensation;
    this.root = document.createElement('section');
    this.root.id = 'rhythm-latency-lab';
    this.root.hidden = true;
    this.root.setAttribute('aria-label', 'Rhythm latency validation experiment');
    this.root.innerHTML = `
      <div class="rhythm-lab-header">
        <span>RHYTHM SYNC LAB</span>
        <span class="rhythm-lab-hotkeys">B close</span>
      </div>
      <div class="rhythm-lab-stage">
        <div class="rhythm-lab-track" aria-hidden="true">
          <div class="rhythm-lab-beat-line"></div>
          <div class="rhythm-lab-ball"></div>
        </div>
        <div class="rhythm-lab-stage-label">The ball crosses the center line on every beat</div>
      </div>
      <div class="rhythm-lab-grid">
        <span>Status</span><strong data-lab="status">OFF</strong>
        <span>Clock</span><strong data-lab="clock">—</strong>
        <span>Output latency</span><strong data-lab="output">—</strong>
        <span>Base latency</span><strong data-lab="base">—</strong>
        <span>Pipeline estimate</span><strong data-lab="total">—</strong>
        <span>Applied visual shift</span><strong data-lab="applied">—</strong>
        <span>Audible song time</span><strong data-lab="song">—</strong>
        <span>Beat</span><strong data-lab="beat">—</strong>
      </div>
    `;
    parent.appendChild(this.root);

    this.beatBall = this.requireElement('.rhythm-lab-ball');
    this.statusValue = this.requireDataElement('status');
    this.clockValue = this.requireDataElement('clock');
    this.outputValue = this.requireDataElement('output');
    this.baseValue = this.requireDataElement('base');
    this.totalValue = this.requireDataElement('total');
    this.appliedValue = this.requireDataElement('applied');
    this.songValue = this.requireDataElement('song');
    this.beatValue = this.requireDataElement('beat');

    window.addEventListener('keydown', this.handleKeyDown);
  }

  update(performanceTimeMs: number, externalClock: RhythmLabExternalClock | null = null): void {
    this.setExternalClockActive(externalClock !== null);
    if (!this.enabled) return;

    if (externalClock) {
      this.updateFromExternalClock(externalClock);
      return;
    }

    if (!this.audioContext || this.audioContext.state !== 'running') return;
    const presentationContextTime = this.getPresentationContextTime(performanceTimeMs);
    const songTime = presentationContextTime - this.songStartContextTime;
    this.renderBeat(songTime, songTime / BEAT_SECONDS);
    this.updateLatencyReadout();
  }

  private updateFromExternalClock(clock: RhythmLabExternalClock): void {
    const songTime = clock.songTimeSeconds;
    this.updateLatencyReadout(clock);
    if (songTime === null) {
      this.statusValue.textContent = 'WAITING FOR START LINE';
      this.songValue.textContent = '—';
      this.beatValue.textContent = '—';
      this.beatBall.style.left = '50%';
      return;
    }

    this.statusValue.textContent = 'KARMA CHART';
    const beatSeconds = 60 / clock.bpm;
    const beatPosition = (songTime - clock.beatOffsetSeconds) / beatSeconds;
    this.renderBeat(songTime, beatPosition);
  }

  private renderBeat(songTime: number, beatPosition: number): void {
    const completedBeat = Math.floor(beatPosition);
    const measureBeat = ((completedBeat % 4) + 4) % 4;
    const ballPosition = Math.sin(Math.PI * beatPosition);

    this.beatBall.style.left = `${50 + ballPosition * 45}%`;
    this.songValue.textContent = `${Math.max(0, songTime).toFixed(3)} s`;
    this.beatValue.textContent = beatPosition < 0
      ? 'count-in'
      : `${completedBeat + 1}  ·  ${measureBeat + 1}/4`;
  }

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    if (event.repeat) return;

    if (event.code === 'KeyB') {
      event.preventDefault();
      void this.toggle();
      return;
    }

  };

  private async toggle(): Promise<void> {
    if (this.enabled) {
      this.disable();
      return;
    }

    this.enabled = true;
    this.root.hidden = false;
    this.statusValue.textContent = 'STARTING…';

    try {
      this.ensureAudioGraph();
      await this.audioContext!.resume();
      const now = this.audioContext!.currentTime;
      this.masterGain!.gain.cancelScheduledValues(now);
      this.masterGain!.gain.setValueAtTime(this.externalClockActive ? 0 : 1, now);
      if (this.externalClockActive) {
        this.statusValue.textContent = 'WAITING FOR START LINE';
      } else {
        this.restartStandaloneClock(now);
      }
      this.updateLatencyReadout();
    } catch (error) {
      this.statusValue.textContent = 'AUDIO BLOCKED';
      console.error('Unable to start rhythm latency lab audio', error);
    }
  }

  private disable(): void {
    this.enabled = false;
    this.root.hidden = true;
    if (this.schedulerId !== null) {
      window.clearInterval(this.schedulerId);
      this.schedulerId = null;
    }
    if (this.audioContext && this.masterGain) {
      const now = this.audioContext.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setValueAtTime(0, now);
    }
  }

  private ensureAudioGraph(): void {
    if (this.audioContext && this.masterGain) return;

    const AudioContextConstructor = window.AudioContext
      ?? (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextConstructor) throw new Error('Web Audio API is unavailable');

    this.audioContext = new AudioContextConstructor({ latencyHint: 'interactive' });
    this.masterGain = this.audioContext.createGain();
    this.masterGain.gain.value = 0;
    this.masterGain.connect(this.audioContext.destination);
  }

  private setExternalClockActive(active: boolean): void {
    if (this.externalClockActive === active) return;
    this.externalClockActive = active;
    if (!this.enabled || !this.audioContext || !this.masterGain) return;

    const now = this.audioContext.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    if (active) {
      this.masterGain.gain.setValueAtTime(0, now);
      if (this.schedulerId !== null) {
        window.clearInterval(this.schedulerId);
        this.schedulerId = null;
      }
      return;
    }

    this.masterGain.gain.setValueAtTime(1, now);
    this.restartStandaloneClock(now);
  }

  private restartStandaloneClock(now: number): void {
    this.songStartContextTime = now + START_LEAD_SECONDS;
    this.nextBeatToSchedule = 0;
    this.startScheduler();
    this.statusValue.textContent = 'RUNNING';
  }

  private startScheduler(): void {
    if (this.schedulerId !== null) window.clearInterval(this.schedulerId);
    this.scheduleUpcomingBeats();
    this.schedulerId = window.setInterval(
      () => this.scheduleUpcomingBeats(),
      SCHEDULER_INTERVAL_MS
    );
  }

  private scheduleUpcomingBeats(): void {
    const context = this.audioContext;
    const destination = this.masterGain;
    if (!this.enabled || !context || !destination || context.state !== 'running') return;

    const scheduleThrough = context.currentTime + SCHEDULE_AHEAD_SECONDS;
    while (this.songStartContextTime + this.nextBeatToSchedule * BEAT_SECONDS <= scheduleThrough) {
      const beatNumber = this.nextBeatToSchedule;
      const when = this.songStartContextTime + beatNumber * BEAT_SECONDS;
      if (when >= context.currentTime) this.scheduleClick(when, beatNumber % 4 === 0);
      this.nextBeatToSchedule++;
    }
  }

  private scheduleClick(when: number, accented: boolean): void {
    const context = this.audioContext!;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(accented ? 1320 : 880, when);
    envelope.gain.setValueAtTime(0.0001, when);
    envelope.gain.exponentialRampToValueAtTime(accented ? 0.22 : 0.13, when + 0.0008);
    envelope.gain.exponentialRampToValueAtTime(0.0001, when + 0.012);
    oscillator.connect(envelope);
    envelope.connect(this.masterGain!);
    oscillator.start(when);
    oscillator.stop(when + 0.013);
  }

  private updateLatencyReadout(externalClock: RhythmLabExternalClock | null = null): void {
    const context = this.audioContext;
    if (!externalClock && !context) return;
    const outputLatency = externalClock
      ? externalClock.outputLatencySeconds
      : context?.outputLatency;
    const hasOutputLatency = typeof outputLatency === 'number' && Number.isFinite(outputLatency);
    const baseLatency = externalClock?.baseLatencySeconds
      ?? (context && Number.isFinite(context.baseLatency) ? context.baseLatency : 0);
    const pipelineLatency = externalClock?.pipelineLatencySeconds ?? this.getReportedPipelineLatency();
    const compensationMs = pipelineLatency * 1000;

    if (this.latencyCompensation.isEnabled()) {
      this.clockValue.textContent = 'COMPENSATED · EXPLICIT OFFSET';
      this.appliedValue.textContent = `−${compensationMs.toFixed(1)} ms`;
    } else {
      this.clockValue.textContent = 'RAW · NO OUTPUT COMP';
      this.appliedValue.textContent = '0.0 ms';
    }
    this.outputValue.textContent = hasOutputLatency ? `${(outputLatency * 1000).toFixed(1)} ms` : 'unreported';
    this.baseValue.textContent = `${(baseLatency * 1000).toFixed(1)} ms`;
    this.totalValue.textContent = hasOutputLatency
      ? `${((baseLatency + outputLatency) * 1000).toFixed(1)} ms`
      : `${(baseLatency * 1000).toFixed(1)}+ ms`;
  }

  private getPresentationContextTime(performanceTimeMs: number): number {
    const context = this.audioContext!;
    const rawContextTime = context.currentTime + (performanceTimeMs - performance.now()) / 1000;
    return this.latencyCompensation.apply(rawContextTime, this.getReportedPipelineLatency());
  }

  private getReportedPipelineLatency(): number {
    const context = this.audioContext!;
    const baseLatency = Number.isFinite(context.baseLatency) ? context.baseLatency : 0;
    const outputLatency = typeof context.outputLatency === 'number' && Number.isFinite(context.outputLatency)
      ? context.outputLatency
      : 0;
    return baseLatency + outputLatency;
  }

  private requireElement(selector: string): HTMLElement {
    const element = this.root.querySelector<HTMLElement>(selector);
    if (!element) throw new Error(`Missing rhythm lab element: ${selector}`);
    return element;
  }

  private requireDataElement(name: string): HTMLElement {
    return this.requireElement(`[data-lab="${name}"]`);
  }
}
