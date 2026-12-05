// The wall's few sounds, played with Web Audio: no files to load. SOUNDS is the note table (pure and
// tested); createSound plays from it. Browsers refuse audio until the visitor presses something, so
// the audio context is made (or resumed) only by unlock(), which main.js calls on a key or pointer
// press. Before that, and whenever Web Audio is missing, refused or broken, play() is silence: it
// never throws, because a sound must never cost the wall anything.
//
// Names: 'up' and 'down' (a big move), 'tick' (a whale pop), 'chime' (an alert).

// Each note: a wave, its frequency in Hz, when it starts and how long it lasts (seconds from the
// sound's start), its peak gain, and how long it takes to reach that peak. The short rise and the
// exponential fall to silence keep the edges soft, so no note clicks.
const note = (frequency, start, length, { wave = 'sine', gain = 0.08, attack = 0.012 } = {}) =>
  Object.freeze({ wave, frequency, start, length, gain, attack });

export const SOUNDS = Object.freeze({
  // A rising fifth, E5 to B5, and the same falling.
  up: Object.freeze([note(659.25, 0, 0.16, { wave: 'triangle' }), note(987.77, 0.12, 0.24, { wave: 'triangle' })]),
  down: Object.freeze([note(987.77, 0, 0.16, { wave: 'triangle' }), note(659.25, 0.12, 0.24, { wave: 'triangle' })]),
  // A faint, very short high tick.
  tick: Object.freeze([note(1760, 0, 0.05, { gain: 0.03, attack: 0.005 })]),
  // C6, E6, G6: a small major arpeggio that rings a little longer.
  chime: Object.freeze([note(1046.5, 0, 0.32), note(1318.51, 0.14, 0.32), note(1567.98, 0.28, 0.45)]),
});

// Seconds from the start of the first note to the end of the last; 0 for an unknown name.
export function soundLength(name) {
  if (!Object.hasOwn(SOUNDS, name)) return 0;
  return Math.max(...SOUNDS[name].map((entry) => entry.start + entry.length));
}

// The exponential fall cannot reach 0; this is far below hearing.
const SILENT = 0.0001;
// Notes are scheduled a hair ahead of now, so the first one is never clipped.
const LEAD = 0.01;
// Each oscillator runs a moment past its envelope, so it stops in silence.
const TAIL = 0.03;

function defaultAudioContext() {
  return globalThis.AudioContext ?? globalThis.webkitAudioContext;
}

export function createSound({ AudioContextImpl = defaultAudioContext(), logger = console } = {}) {
  let context = null;
  let noted = false;

  function noteOnce(message, error) {
    if (noted) return;
    noted = true;
    logger.info(`[crypto-wall] ${message}: ${error?.message ?? error}`);
  }

  function playNote(entry) {
    const startAt = context.currentTime + LEAD + entry.start;
    const endAt = startAt + entry.length;
    const oscillator = context.createOscillator();
    oscillator.type = entry.wave;
    oscillator.frequency.setValueAtTime(entry.frequency, startAt);
    const gain = context.createGain();
    gain.gain.setValueAtTime(0, startAt);
    gain.gain.linearRampToValueAtTime(entry.gain, startAt + entry.attack);
    gain.gain.exponentialRampToValueAtTime(SILENT, endAt);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start(startAt);
    oscillator.stop(endAt + TAIL);
  }

  return {
    // Call from inside a key or pointer press. Makes the context the first time, and resumes it
    // whenever the browser has suspended it.
    unlock() {
      if (typeof AudioContextImpl !== 'function') return;
      try {
        if (context === null) context = new AudioContextImpl();
        if (context.state === 'suspended') {
          Promise.resolve(context.resume()).catch((error) => noteOnce('sound stays off', error));
        }
      } catch (error) {
        noteOnce('sound is unavailable', error);
      }
    },
    // Plays a sound by name. Returns whether it was scheduled; false means silence.
    play(name) {
      if (context === null || context.state !== 'running' || !Object.hasOwn(SOUNDS, name)) return false;
      try {
        for (const entry of SOUNDS[name]) playNote(entry);
        return true;
      } catch (error) {
        noteOnce('a sound could not play', error);
        return false;
      }
    },
  };
}
