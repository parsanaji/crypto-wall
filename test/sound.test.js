import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SOUNDS, createSound, soundLength } from '../src/sound.js';

const frequencies = (name) => SOUNDS[name].map((note) => note.frequency);

test('the pack has its four sounds', () => {
  assert.deepEqual(Object.keys(SOUNDS).sort(), ['chime', 'down', 'tick', 'up']);
});

test('up is two rising tones, down two falling tones, each under half a second', () => {
  assert.equal(SOUNDS.up.length, 2);
  assert.equal(SOUNDS.down.length, 2);
  const [upFirst, upSecond] = frequencies('up');
  const [downFirst, downSecond] = frequencies('down');
  assert.ok(upSecond > upFirst);
  assert.ok(downSecond < downFirst);
  assert.ok(SOUNDS.up[1].start > SOUNDS.up[0].start);
  assert.ok(SOUNDS.down[1].start > SOUNDS.down[0].start);
  assert.ok(soundLength('up') < 0.5);
  assert.ok(soundLength('down') < 0.5);
});

test('tick is one very soft short tone; chime is three tones', () => {
  assert.equal(SOUNDS.tick.length, 1);
  assert.ok(SOUNDS.tick[0].length <= 0.08);
  assert.ok(SOUNDS.tick[0].gain <= 0.04);
  assert.equal(SOUNDS.chime.length, 3);
});

test('every note is quiet, smooth and well formed', () => {
  for (const [name, notes] of Object.entries(SOUNDS)) {
    for (const note of notes) {
      assert.ok(['sine', 'triangle'].includes(note.wave), `${name} wave`);
      assert.ok(note.frequency > 100 && note.frequency < 4000, `${name} frequency`);
      assert.ok(note.start >= 0, `${name} start`);
      assert.ok(note.length > 0, `${name} length`);
      assert.ok(note.gain > 0 && note.gain <= 0.08, `${name} gain`);
      // The rise is short and fits well inside the note, so it neither clicks nor gets cut.
      assert.ok(note.attack >= 0.005 && note.attack < note.length / 2, `${name} attack`);
    }
  }
});

test('a sound is as long as its last note; an unknown name is no sound', () => {
  const last = Math.max(...SOUNDS.chime.map((note) => note.start + note.length));
  assert.equal(soundLength('chime'), last);
  assert.equal(soundLength('honk'), 0);
  assert.equal(soundLength('toString'), 0);
});

// Just enough of the Web Audio API to see what was scheduled.
function fakeAudio({ state = 'running', resume = 'works', breaks = null } = {}) {
  const made = [];
  const log = { contexts: made, resumes: 0 };
  function param() {
    const calls = [];
    return {
      calls,
      setValueAtTime: (value, at) => calls.push(['set', value, at]),
      linearRampToValueAtTime: (value, at) => calls.push(['linear', value, at]),
      exponentialRampToValueAtTime: (value, at) => calls.push(['exponential', value, at]),
    };
  }
  class FakeAudioContext {
    constructor() {
      if (breaks === 'constructor') throw new Error('no audio here');
      this.state = state;
      this.currentTime = 10;
      this.destination = { name: 'speakers' };
      this.oscillators = [];
      this.gains = [];
      made.push(this);
    }

    resume() {
      log.resumes += 1;
      if (resume === 'rejects') return Promise.reject(new Error('not allowed'));
      if (resume === 'throws') throw new Error('not allowed');
      this.state = 'running';
      return Promise.resolve();
    }

    createOscillator() {
      if (breaks === 'oscillator') throw new Error('no oscillators');
      const oscillator = {
        type: 'sine',
        frequency: param(),
        connected: [],
        connect(node) {
          this.connected.push(node);
          return node;
        },
        start(at) {
          this.startAt = at;
        },
        stop(at) {
          this.stopAt = at;
        },
      };
      this.oscillators.push(oscillator);
      return oscillator;
    }

    createGain() {
      const gain = {
        gain: param(),
        connected: [],
        connect(node) {
          this.connected.push(node);
          return node;
        },
      };
      this.gains.push(gain);
      return gain;
    }
  }
  return { FakeAudioContext, log };
}

const quiet = { error() {}, info() {} };

test('nothing plays before unlock, and no audio context is made for it', () => {
  const { FakeAudioContext, log } = fakeAudio();
  const sound = createSound({ AudioContextImpl: FakeAudioContext, logger: quiet });
  assert.equal(sound.play('up'), false);
  assert.equal(log.contexts.length, 0);
});

test('unlock makes one context; a later unlock reuses it', () => {
  const { FakeAudioContext, log } = fakeAudio();
  const sound = createSound({ AudioContextImpl: FakeAudioContext, logger: quiet });
  sound.unlock();
  sound.unlock();
  assert.equal(log.contexts.length, 1);
});

test('a suspended context is resumed by unlock, and plays once it runs', async () => {
  const { FakeAudioContext, log } = fakeAudio({ state: 'suspended' });
  const sound = createSound({ AudioContextImpl: FakeAudioContext, logger: quiet });
  sound.unlock();
  assert.equal(log.resumes, 1);
  await Promise.resolve();
  assert.equal(sound.play('up'), true);
});

test('a context that stays suspended is silence, not an error', async () => {
  const { FakeAudioContext } = fakeAudio({ state: 'suspended', resume: 'rejects' });
  const sound = createSound({ AudioContextImpl: FakeAudioContext, logger: quiet });
  sound.unlock();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(sound.play('up'), false);

  const throwing = fakeAudio({ state: 'suspended', resume: 'throws' });
  const other = createSound({ AudioContextImpl: throwing.FakeAudioContext, logger: quiet });
  assert.doesNotThrow(() => other.unlock());
  assert.equal(other.play('down'), false);
});

test('no Web Audio at all is silence', () => {
  const sound = createSound({ AudioContextImpl: undefined, logger: quiet });
  assert.doesNotThrow(() => sound.unlock());
  assert.equal(sound.play('up'), false);
  const broken = fakeAudio({ breaks: 'constructor' });
  const other = createSound({ AudioContextImpl: broken.FakeAudioContext, logger: quiet });
  assert.doesNotThrow(() => other.unlock());
  assert.equal(other.play('up'), false);
});

test('play schedules one tone per note, each through its own soft envelope to the speakers', () => {
  const { FakeAudioContext, log } = fakeAudio();
  const sound = createSound({ AudioContextImpl: FakeAudioContext, logger: quiet });
  sound.unlock();
  assert.equal(sound.play('up'), true);
  const [context] = log.contexts;
  assert.equal(context.oscillators.length, 2);
  assert.equal(context.gains.length, 2);
  context.oscillators.forEach((oscillator, index) => {
    const note = SOUNDS.up[index];
    const gain = context.gains[index];
    assert.equal(oscillator.type, note.wave);
    assert.deepEqual(oscillator.connected, [gain]);
    assert.deepEqual(gain.connected, [context.destination]);
    assert.equal(oscillator.frequency.calls[0][1], note.frequency);
    // It starts at its own time after now, and stops only after its envelope has closed.
    assert.ok(oscillator.startAt >= context.currentTime + note.start);
    const [first, rise, fall] = gain.gain.calls;
    assert.deepEqual(first.slice(0, 2), ['set', 0]);
    assert.deepEqual(rise.slice(0, 2), ['linear', note.gain]);
    assert.equal(fall[0], 'exponential');
    assert.ok(fall[1] > 0 && fall[1] < 0.001);
    assert.ok(oscillator.stopAt > fall[2]);
    assert.ok(rise[2] < fall[2]);
  });
  // The second tone starts after the first.
  assert.ok(context.oscillators[1].startAt > context.oscillators[0].startAt);
});

test('an unknown sound plays nothing', () => {
  const { FakeAudioContext, log } = fakeAudio();
  const sound = createSound({ AudioContextImpl: FakeAudioContext, logger: quiet });
  sound.unlock();
  assert.equal(sound.play('honk'), false);
  assert.equal(log.contexts[0].oscillators.length, 0);
});

test('a Web Audio failure while playing is silence, not an error', () => {
  const { FakeAudioContext } = fakeAudio({ breaks: 'oscillator' });
  const sound = createSound({ AudioContextImpl: FakeAudioContext, logger: quiet });
  sound.unlock();
  assert.doesNotThrow(() => assert.equal(sound.play('chime'), false));
});
