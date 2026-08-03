import { LatencyCompensationController } from './LatencyCompensationController';

type AudioContextWithOutputLatency = AudioContext & {
  outputLatency?: number;
};

export interface RhythmTrackLatencyInfo {
  baseLatencySeconds: number;
  outputLatencySeconds: number | null;
  pipelineLatencySeconds: number;
}

/** Plays a decoded local track and exposes its raw/latency-adjusted timeline. */
export class LocalRhythmTrack {
  private readonly url: string;
  private readonly latencyCompensation: LatencyCompensationController;
  private encodedAudioPromise: Promise<ArrayBuffer> | null = null;
  private decodedAudioPromise: Promise<AudioBuffer> | null = null;
  private audioContext: AudioContextWithOutputLatency | null = null;
  private source: AudioBufferSourceNode | null = null;
  private gain: GainNode | null = null;
  private scheduledStartContextTime = 0;
  private playGeneration = 0;

  constructor(url: string, latencyCompensation: LatencyCompensationController) {
    this.url = url;
    this.latencyCompensation = latencyCompensation;
    window.addEventListener('keydown', this.unlockAudio, { once: true });
    window.addEventListener('pointerdown', this.unlockAudio, { once: true });
  }

  preload(): Promise<ArrayBuffer> {
    if (!this.encodedAudioPromise) {
      this.encodedAudioPromise = fetch(this.url).then((response) => {
        if (!response.ok) {
          throw new Error(`Unable to load local rhythm track (${response.status}): ${this.url}`);
        }
        return response.arrayBuffer();
      });
    }
    return this.encodedAudioPromise;
  }

  async start(): Promise<void> {
    const generation = ++this.playGeneration;
    const context = this.ensureAudioContext();
    await context.resume();
    const buffer = await this.decodeAudio();
    if (generation !== this.playGeneration) return;

    this.stopSource();
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.gain!);
    // A short scheduled lead keeps Web Audio stable without materially moving
    // the player down the runway before the song timeline begins.
    this.scheduledStartContextTime = context.currentTime + 0.05;
    source.start(this.scheduledStartContextTime);
    source.onended = () => {
      if (this.source === source) this.source = null;
    };
    this.source = source;
  }

  stop(): void {
    this.playGeneration++;
    this.stopSource();
    this.scheduledStartContextTime = 0;
  }

  /** Null until playback has been scheduled. Negative during the short lead-in. */
  getPresentationTime(performanceTimeMs: number): number | null {
    const context = this.audioContext;
    if (!context || this.scheduledStartContextTime <= 0) return null;

    const rawContextTime = context.currentTime + (performanceTimeMs - performance.now()) / 1000;
    const outputLatency = typeof context.outputLatency === 'number' && Number.isFinite(context.outputLatency)
      ? context.outputLatency
      : 0;
    const baseLatency = Number.isFinite(context.baseLatency) ? context.baseLatency : 0;
    const presentationContextTime = this.latencyCompensation.apply(
      rawContextTime,
      baseLatency + outputLatency
    );
    return presentationContextTime - this.scheduledStartContextTime;
  }

  getLatencyInfo(): RhythmTrackLatencyInfo | null {
    const context = this.audioContext;
    if (!context) return null;
    const outputLatency = typeof context.outputLatency === 'number' && Number.isFinite(context.outputLatency)
      ? context.outputLatency
      : null;
    const baseLatency = Number.isFinite(context.baseLatency) ? context.baseLatency : 0;
    return {
      baseLatencySeconds: baseLatency,
      outputLatencySeconds: outputLatency,
      pipelineLatencySeconds: baseLatency + (outputLatency ?? 0),
    };
  }

  private readonly unlockAudio = (): void => {
    const context = this.ensureAudioContext();
    void context.resume();
    // Decode during ordinary hub movement so crossing the rhythm start line can
    // schedule playback immediately instead of waiting on MP3 decoding.
    void this.decodeAudio().catch((error) => {
      console.error('Unable to prepare local rhythm track', error);
    });
  };

  private ensureAudioContext(): AudioContextWithOutputLatency {
    if (this.audioContext) return this.audioContext;

    const AudioContextConstructor = window.AudioContext
      ?? (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextConstructor) throw new Error('Web Audio API is unavailable');

    this.audioContext = new AudioContextConstructor({ latencyHint: 'interactive' });
    this.gain = this.audioContext.createGain();
    this.gain.gain.value = 0.78;
    this.gain.connect(this.audioContext.destination);
    return this.audioContext;
  }

  private decodeAudio(): Promise<AudioBuffer> {
    if (!this.decodedAudioPromise) {
      this.decodedAudioPromise = this.preload().then((encodedAudio) =>
        this.ensureAudioContext().decodeAudioData(encodedAudio.slice(0))
      );
    }
    return this.decodedAudioPromise;
  }

  private stopSource(): void {
    if (!this.source) return;
    try {
      this.source.stop();
    } catch {
      // The source may already have ended naturally.
    }
    this.source.disconnect();
    this.source = null;
  }
}
