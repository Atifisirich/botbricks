/**
 * Decides when a person on the phone has started and stopped speaking.
 *
 * It listens to the energy of small audio frames (about 20 ms each). It is not
 * a speech recogniser, so it cannot tell speech from a loud noise; the settings
 * below are the knobs for noisy lines. Three things keep it from cutting people
 * off or reacting to clicks:
 *  - a short run of loud frames is needed before speech "starts";
 *  - the half second before that run is kept (pre-roll), so the first syllable
 *    is not lost;
 *  - the threshold follows the line's background noise, so a hissy line does
 *    not read as constant speech.
 */

import { durationMs, concatPcm, rms, type Pcm } from './audio';

export interface VadOptions {
  rate: number;
  /** Frames quieter than this are never speech. RMS of 16-bit samples, so 0 to 32767. */
  threshold?: number;
  /** Speech must be this many times louder than the measured background noise. */
  noiseFactor?: number;
  /** How long a run of loud frames must last before it counts as speech starting. */
  startMs?: number;
  /** How much quiet ends an utterance. */
  endSilenceMs?: number;
  /** Speech shorter than this is treated as noise and dropped. */
  minSpeechMs?: number;
  /** Audio kept from before speech was recognised. */
  preRollMs?: number;
  /** An utterance is cut at this length, so one long monologue cannot grow without limit. */
  maxUtteranceMs?: number;
  /**
   * Once the person's own voice level is known (learnVoice), speech quieter than this share of it is someone else in the
   * room (a TV, family talking) and is ignored. 0 turns it off.
   */
  nearFactor?: number;
  /** Watch only: the voice and closeness checks are counted (stats) but never stop a sound from counting as speech. */
  shadow?: boolean;
}

/** What the line sounded like over a call, for finding out why a person was not heard. */
export interface VadStats { frames: number; sound: number; speechStarts: number; noises: number; utterances: number; blockedNear: number; blockedAi: number }

export type VadEvent =
  | { type: 'speech_start' }
  | { type: 'speech_end'; pcm: Pcm; speechMs: number; /** Typical loudness of the speech in it. */ level: number }
  | { type: 'noise' };

const BACKGROUND_WINDOW_MS = 2000;

export class TurnDetector {
  private readonly o: Required<VadOptions>;
  private noiseFloor: number;
  private state: 'idle' | 'speaking' = 'idle';
  private preRoll: Pcm[] = [];
  private preRollMs = 0;
  private candidate: Pcm[] = [];
  private candidateMs = 0;
  private gapMs = 0;
  private utterance: Pcm[] = [];
  private speechMs = 0;
  private silenceMs = 0;
  private utteranceMs = 0;
  /** Set by the session while the AI is talking, so echo and small sounds do not interrupt it. */
  startMsOverride: number | null = null;
  /** Levels of the last couple of seconds: their quietest point is the line's steady background. */
  private recentLevels: number[] = [];
  /** Set by an AI speech detector: false means the sound now is not a human voice (a horn, a fan). null: not known. */
  voiceNow: boolean | null = null;
  /** How loud the person on the phone speaks, learned from what they have said. */
  private voiceLevel: number | null = null;
  private loudLevels: number[] = [];
  readonly stats: VadStats = { frames: 0, sound: 0, speechStarts: 0, noises: 0, utterances: 0, blockedNear: 0, blockedAi: 0 };

  constructor(options: VadOptions) {
    this.o = {
      threshold: 350,
      noiseFactor: 3,
      startMs: 100,
      endSilenceMs: 700,
      minSpeechMs: 250,
      preRollMs: 400,
      maxUtteranceMs: 20_000,
      nearFactor: 0,
      shadow: false,
      ...options,
    };
    this.noiseFloor = this.o.threshold / this.o.noiseFactor;
  }

  /** Current estimate of the line's background noise (RMS). Useful in logs. */
  get noise(): number { return this.noiseFloor; }
  get speaking(): boolean { return this.state === 'speaking'; }
  /** The person's voice level, once learned. */
  get voice(): number | null { return this.voiceLevel; }

  /** The speech just heard was the person (it had real words): remember how loud they are. */
  learnVoice(level: number): void {
    if (!(level > 0)) return;
    this.voiceLevel = this.voiceLevel === null ? level : this.voiceLevel * 0.6 + level * 0.4;
  }

  /**
   * Steady background (traffic, a TV, a fan) louder than the threshold leaves no quiet frames to learn from, so it read as
   * someone talking without end. Speech always dips between syllables; a level that never dips for two seconds is the
   * background, and the floor rises to it.
   */
  private trackBackground(level: number, ms: number): void {
    this.recentLevels.push(level);
    const keep = Math.max(1, Math.round(BACKGROUND_WINDOW_MS / Math.max(1, ms)));
    if (this.recentLevels.length > keep) this.recentLevels.shift();
    if (this.recentLevels.length < keep) return;
    const quietest = Math.min(...this.recentLevels);
    if (quietest > this.noiseFloor) this.noiseFloor += (quietest - this.noiseFloor) * 0.1;
  }

  reset(): void {
    this.state = 'idle';
    this.preRoll = []; this.preRollMs = 0;
    this.candidate = []; this.candidateMs = 0; this.gapMs = 0;
    this.utterance = []; this.speechMs = 0; this.silenceMs = 0; this.utteranceMs = 0;
    this.loudLevels = [];
  }

  push(frame: Pcm): VadEvent[] {
    const events: VadEvent[] = [];
    if (frame.length === 0) return events;
    const ms = durationMs(frame.length, this.o.rate);
    const level = rms(frame);
    this.trackBackground(level, ms);
    // Above the background: something is making a sound. Only that is learned from as quiet when it is not.
    const sound = level >= Math.max(this.o.threshold, this.noiseFloor * this.o.noiseFactor);
    // ...and it is the person: a voice (when the AI detector is on), and about as close as they speak.
    const near = this.voiceLevel === null || !this.o.nearFactor || level >= this.voiceLevel * this.o.nearFactor;
    this.stats.frames++;
    if (sound) { this.stats.sound++; if (!near) this.stats.blockedNear++; if (this.voiceNow === false) this.stats.blockedAi++; }
    const loud = sound && (this.o.shadow || (near && this.voiceNow !== false));

    if (this.state === 'idle') {
      if (loud) {
        this.gapMs = 0;
        this.candidate.push(frame);
        this.candidateMs += ms;
        if (this.candidateMs >= (this.startMsOverride ?? this.o.startMs)) {
          this.state = 'speaking';
          this.utterance = [...this.preRoll, ...this.candidate];
          this.utteranceMs = this.preRollMs + this.candidateMs;
          this.speechMs = this.candidateMs;
          this.silenceMs = 0;
          this.preRoll = []; this.preRollMs = 0;
          this.candidate = []; this.candidateMs = 0;
          events.push({ type: 'speech_start' }); this.stats.speechStarts++;
        }
      } else if (this.candidate.length && this.gapMs + ms <= 60) {
        // Speech dips between syllables; a very short dip does not start the count again.
        this.gapMs += ms;
        this.candidate.push(frame);
      } else {
        this.gapMs = 0;
        // Quiet frame: a loud run that was too short was a click. Learn the noise level from quiet frames only
        // (not from a horn or a far voice, which are sounds, only not the person's).
        this.candidate = []; this.candidateMs = 0;
        if (!sound) this.noiseFloor = this.noiseFloor * 0.98 + level * 0.02;
        this.preRoll.push(frame);
        this.preRollMs += ms;
        while (this.preRollMs - durationMs(this.preRoll[0].length, this.o.rate) >= this.o.preRollMs) {
          this.preRollMs -= durationMs(this.preRoll[0].length, this.o.rate);
          this.preRoll.shift();
        }
      }
      return events;
    }

    // speaking
    this.utterance.push(frame);
    this.utteranceMs += ms;
    if (loud) { this.speechMs += ms; this.silenceMs = 0; this.loudLevels.push(level); } else { this.silenceMs += ms; }

    const tooLong = this.utteranceMs >= this.o.maxUtteranceMs;
    if (this.silenceMs >= this.o.endSilenceMs || tooLong) {
      const speechMs = this.speechMs;
      const pcm = concatPcm(this.utterance);
      const sorted = [...this.loudLevels].sort((a, b) => a - b);
      const level = sorted[Math.floor(sorted.length / 2)] ?? 0;
      this.reset();
      if (speechMs >= this.o.minSpeechMs) this.stats.utterances++; else this.stats.noises++;
      events.push(speechMs >= this.o.minSpeechMs ? { type: 'speech_end', pcm, speechMs, level } : { type: 'noise' });
    }
    return events;
  }
}
