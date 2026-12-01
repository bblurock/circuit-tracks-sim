// The project checker: it must catch the kinds of faults that were once found by ear.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as M from '../core/model.js';
import { checkProject, expectedEvents, report } from '../check.mjs';
import { schedule, cycleBeats } from '../core/sequencer.js';

const LIB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'library');
const texts = (s, opt) => checkProject(s, opt).map(f => `${f.level} ${f.track} ${f.text}`);

test('every library project: nothing plays anywhere other than where its steps put it', () => {
  for (const f of fs.readdirSync(LIB).filter(x => x.endsWith('.json'))) {
    const s = JSON.parse(fs.readFileSync(path.join(LIB, f), 'utf8')), errs = checkProject(s, { render: true }).filter(x => x.level === 'error');
    assert.deepEqual(errs, [], `${f}: ${report(errs)}`);
  }
});

test('expected timing is worked out from the stored steps, not from the sequencer', () => {
  // the case found by ear: a quarter-note track in a swung project must land on the beat
  const s = M.newProject(); M.setProject(s, { swing: 60 }); M.setPattern(s, { track: 'drum4', drum: '---x-------x', rate: '1/4', length: 12 });
  M.setPattern(s, { track: 'drum1', drum: 'xxxx', length: 4 }); M.setPattern(s, { track: 'synth1', steps: [{ step: 2, notes: ['C3'], gate: 2, micro: 3 }] });
  const e = expectedEvents(s, 12).events, t = tr => e.filter(x => x.track === tr).map(x => +x.t.toFixed(4));
  assert.deepEqual(t(7), [3, 11]); assert.deepEqual(t(4).slice(0, 4), [0, 0.3, 0.5, 0.8]); assert.deepEqual(t(0).slice(0, 1), [0.3 + 0.125]);
  assert.deepEqual(checkProject(s).filter(f => f.level === 'error'), []);
  // a sequencer that swings by each track's own step count, as the old one did, is reported
  const wrong = schedule(s, 12).map(ev => ev.track === 7 && Math.abs(ev.t - 3) < 1e-6 ? { ...ev, t: 3.2 } : ev), want = expectedEvents(s, 12).events;
  const off = wrong.filter(ev => ev.type === 'drum' && ev.track === 7).map(ev => Math.min(...want.filter(w => w.track === 7).map(w => Math.abs(w.t - ev.t))));
  assert.ok(Math.max(...off) > 0.19, 'the 150 ms error is visible against the expected times');
});

test('findings: what will not sound as written', () => {
  const s = M.newProject(); M.setProject(s, { root: 'C', scale: 'Natural Minor' });
  M.setPattern(s, { track: 'synth1', steps: [{ step: 1, notes: ['C2', 'G2'] }, { step: 3, notes: ['E2'] }] });                 // chord on the mono default patch; E is not in C minor
  M.setTrack(s, { track: 'synth2', patch: 32 }); M.setPattern(s, { track: 'synth2', steps: [{ step: 1, notes: ['C3', 'D#3', 'G3', 'A#3', 'C4', 'D4'], gate: 16 }, { step: 5, notes: ['F3', 'G#3'], gate: 4 }] }); // 8 held at once
  M.setPattern(s, { track: 'drum1', drum: 'x---x---x---x---' }); M.setTrack(s, { track: 'drum1', mute: true });
  M.setPattern(s, { track: 'drum2', drum: 'x---------------' }); s.tracks[5].patterns[0].end = 7; M.setStep(s, { track: 'drum2', step: 12, hit: true });      // data beyond the end point
  M.setPattern(s, { track: 'drum3', pattern: 3, drum: 'x-x-' });                                                                 // never in a chain
  M.setPattern(s, { track: 'midi1', steps: [{ step: 1, notes: ['C3'] }] }); M.setSidechain(s, { target: 'synth2', source: 'drum4', preset: 3 });
  M.setStep(s, { track: 'drum2', step: 1, prob: 50 }); M.setTrack(s, { track: 'drum2', sample: 70 });
  const t = texts(s).join('\n');
  assert.match(t, /warn synth1 pattern 1 step 1 has 2 notes but patch "Saw Bass" is monophonic: only one sounds/);
  assert.match(t, /warn synth1 pattern 1 step 3: stored E2 is not in the scale and sounds as F2/);
  assert.match(t, /warn synth2 8 notes are held at once at beat 1; the synth has 6 voices/);
  assert.match(t, /warn drum1 has data but is muted/); assert.match(t, /info drum2 pattern 1 step 12 holds data outside the pattern range 1-8/);
  assert.match(t, /info drum3 pattern 3 has data but is not in any chain that plays/); assert.doesNotMatch(t, /MIDI tracks make no sound/, 'MIDI tracks sound in the simulator');
  assert.match(t, /warn synth2 side chain is triggered by drum4, which never plays/); assert.match(t, /info drum2 pattern 1 step 1 plays only 50% of the time/);
  assert.match(t, /warn drum2 pattern 1 step 1 uses pack sample 70; without the pack a built-in sound plays/);
  assert.equal(checkProject(s).filter(f => f.level === 'error').length, 0);
  const r = texts(s, { render: true }).join('\n'); assert.match(r, /warn synth2 \d+ time\(s\) a note that was still held was cut off/);
  const clean = M.newProject(); M.setPattern(clean, { track: 'drum1', drum: 'x---x---x---x---' }); assert.equal(report(checkProject(clean, { render: true })), 'No findings.');
});

test('chains, scene chains and odd lengths: expected and played events agree', () => {
  const s = M.newProject(); M.setProject(s, { swing: 62 });
  M.setPattern(s, { track: 'drum4', drum: 'x-xx-x-x--x', length: 11 }); M.setPattern(s, { track: 'drum1', drum: 'x---x---x---x---' }); M.setPattern(s, { track: 'drum1', pattern: 2, drum: 'x-x-', rate: '1/8', length: 4 });
  M.setPattern(s, { track: 'synth1', dir: 'ping-pong', length: 5, steps: [{ step: 1, notes: ['C2'] }, { step: 4, notes: ['G2'], micro: 2 }] }); M.setPattern(s, { track: 'drum2', dir: 'reverse', rate: '1/16T', drum: 'x--x-' });
  M.setChain(s, { track: 'drum1', from: 1, to: 2 }); M.storeScene(s, 1); M.setChain(s, { track: 'drum1', from: 2 }); M.storeScene(s, 2); M.storeScene(s, 3); M.selectScene(s, { from: 1, to: 3 });
  const f = checkProject(s).filter(x => x.level === 'error'); assert.deepEqual(f, [], report(f)); assert.ok(cycleBeats(s) > 8);
});
