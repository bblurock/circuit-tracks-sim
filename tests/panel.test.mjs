// Front-panel behaviour: the same gestures the tutorial video shows, driven through press(), and the LED picture.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../core/model.js';
import { newPanel, press, leds, gridText } from '../core/panel.js';
import { schedule } from '../core/sequencer.js';
import { noteName } from '../core/scales.js';

const tap = (s, p, ...xs) => { const fx = []; for (const x of xs) { const m = /^(hold|release):(.*)$/.exec(x), id = m ? m[2] : x, ev = /^pad:/.test(id) ? { t: 'pad', n: +id.slice(4) } : { t: 'button', id }; if (!m || m[1] === 'hold') fx.push(...press(s, p, { ...ev, down: true })); if (!m || m[1] === 'release') fx.push(...press(s, p, { ...ev, down: false, ...(m ? { long: true } : {}) })); } return fx; };
const fresh = () => { const s = M.newProject(); M.setProject(s, { tempo: 108, root: 'A' }); return [s, newPanel()]; };
const BLUE = '#3c78fc', DIM_BLUE = '#243060', WHITE = '#f4f4f0', RED = '#f03c30', PINK = '#fc6cb4', VIOLET = '#9c6cfc', ORANGE = '#f0a83c', SAND = '#e8d4a0';

test('first pattern, as in the tutorial: kick, snare, synth notes by hold-step + key', () => {
  const [s, p] = fresh();
  tap(s, p, 'drum1', 'pad:17', 'pad:1', 'pad:5', 'pad:9', 'pad:13');
  tap(s, p, 'drum2', 'pad:19', 'pad:5', 'pad:13');
  assert.equal(s.tracks[5].sample, 2);
  tap(s, p, 'synth1'); // the default bass patch puts the keyboard one octave down: pad 25 = A2, as in the video
  for (const [step, key] of [[1, 25], [4, 25], [7, 27], [9, 25], [11, 29], [12, 28], [15, 27]]) tap(s, p, `hold:pad:${step}`, `pad:${key}`, `release:pad:${step}`);
  const ev = schedule(s, 4), at = (t, type) => ev.filter(e => e.track === t && e.type === type);
  assert.deepEqual(at(4, 'drum').map(e => e.t * 4 + 1), [1, 5, 9, 13]); assert.deepEqual(at(5, 'drum').map(e => e.t * 4 + 1), [5, 13]);
  assert.deepEqual(at(0, 'note').map(e => noteName(e.midi)), ['A2', 'A2', 'C3', 'A2', 'E3', 'D3', 'C3']);
  tap(s, p, 'drum2', 'pad:5'); // tapping a lit step removes the hit
  assert.deepEqual(schedule(s, 4).filter(e => e.track === 5).map(e => e.t * 4 + 1), [13]);
});

test('LED colours follow the manual', () => {
  const [s, p] = fresh();
  tap(s, p, 'drum3', 'pad:21', 'pad:3', 'pad:7');
  let L = leds(s, p);
  assert.equal(L.pads[2], BLUE); assert.equal(L.pads[0], DIM_BLUE); // step with hit / empty step
  assert.equal(L.pads[20], '#b054e0'); assert.equal(L.buttons.drum3, '#b054e0'); // active sample and track button in the track colour
  tap(s, p, 'hold:pad:7', 'pad:23', 'release:pad:7'); // sample flip
  L = leds(s, p); assert.equal(L.pads[6], PINK);
  assert.equal(leds(s, p, { playing: true, positions: Array(8).fill({ pattern: 0, step: 4 }) }).pads[4], WHITE); // play cursor
  p.rec = true; assert.equal(leds(s, p, { playing: true, positions: Array(8).fill({ pattern: 0, step: 4 }) }).pads[4], RED); p.rec = false;
  tap(s, p, 'synth1'); L = leds(s, p);
  const lum = c => parseInt(c.slice(1, 3), 16) + parseInt(c.slice(3, 5), 16) + parseInt(c.slice(5, 7), 16);
  for (const r of [24, 31, 16, 23]) assert.ok(lum(L.pads[r]) > lum(L.pads[25]) + 60, 'root pads are a paler shade (UG p26)');
  assert.equal(L.pads[25], '#8c61e3'); assert.equal(L.pads[26], L.pads[25]); assert.equal(L.buttons.synth1, VIOLET); assert.equal(L.buttons.note, VIOLET);
  tap(s, p, 'hold:pad:2'); assert.equal(leds(s, p).pads[1], RED); tap(s, p, 'release:pad:2'); // held step
});

test('velocity, gate, probability, micro step views', () => {
  const [s, p] = fresh();
  tap(s, p, 'synth1', 'hold:pad:1', 'pad:25', 'release:pad:1');
  tap(s, p, 'velocity', 'pad:1'); let L = leds(s, p);
  assert.equal(L.pads.slice(16).filter(c => c === SAND).length, 12); // 96 = 12 pads
  tap(s, p, 'pad:22'); assert.equal(s.tracks[0].patterns[0].steps[0].notes[0].v, 48);
  tap(s, p, 'pad:32'); assert.equal(s.tracks[0].patterns[0].steps[0].notes[0].v, 127);
  tap(s, p, 'gate', 'pad:1', 'pad:24'); assert.equal(s.tracks[0].patterns[0].steps[0].notes[0].g, 48); // 8 steps
  tap(s, p, 'pad:24'); assert.equal(s.tracks[0].patterns[0].steps[0].notes[0].g, 47); // highest lit pad again = 1/6 shorter
  tap(s, p, 'hold:shift', 'settings', 'release:shift', 'pad:1', 'pad:20'); assert.equal(s.tracks[0].patterns[0].steps[0].prob, 4); // 50%
  tap(s, p, 'hold:shift', 'gate', 'release:shift', 'pad:1', 'pad:20', 'pad:24');
  assert.equal(s.tracks[0].patterns[0].steps[0].notes[0].m, 3); assert.equal(s.tracks[0].patterns[0].steps[0].tie, true);
  tap(s, p, 'drum2', 'pad:13', 'gate', 'pad:13', 'pad:19', 'pad:21'); // drum micro steps 1,3,5
  assert.equal(s.tracks[5].patterns[0].steps[12].hits, 0b10101);
});

test('pattern settings, patterns, mixer, fx, side chain, scales, tempo', () => {
  const [s, p] = fresh();
  tap(s, p, 'synth1', 'settings', 'pad:8', 'pad:19', 'pad:30');
  const pt = s.tracks[0].patterns[0]; assert.equal(pt.end, 7); assert.equal(M.RATES[pt.rate].name, '1/8'); assert.equal(M.DIRS[pt.dir], 'reverse');
  tap(s, p, 'page'); assert.equal(pt.end, 31); assert.equal(p.page, 0); tap(s, p, 'page'); assert.equal(p.page, 1);
  tap(s, p, 'patterns', 'hold:pad:1', 'pad:17', 'release:pad:1'); assert.deepEqual(s.tracks[0].chain, [0, 2]); // hold first + press last
  tap(s, p, 'pad:13'); assert.deepEqual(s.tracks[4].chain, [1, 1]);
  tap(s, p, 'mixer', 'pad:5'); assert.equal(s.tracks[4].mute, true);
  tap(s, p, 'hold:shift', 'pad:17', 'release:shift'); assert.ok(s.scenes[0]);
  press(s, p, { t: 'knob', n: 1, v: 0.5 }); assert.equal(s.tracks[0].level, 64);
  tap(s, p, 'down'); press(s, p, { t: 'knob', n: 1, v: 1 }); assert.equal(s.tracks[0].pan, 1); // ▼ = pan (UG p89)
  tap(s, p, 'fx', 'pad:7', 'pad:22'); assert.equal(s.fx.delay, 6); assert.equal(s.fx.reverb, 5);
  press(s, p, { t: 'knob', n: 6, v: 1 }); assert.equal(s.tracks[5].reverb, 127);
  tap(s, p, 'fx', 'pad:5', 'pad:21'); assert.deepEqual(s.sidechain.synth1, { source: 0, preset: 4 });
  tap(s, p, 'scales', 'pad:9', 'pad:18'); assert.equal(s.root, 0); assert.equal(s.scale, 1);
  tap(s, p, 'tempo'); press(s, p, { t: 'knob', n: 1, v: 0.5 }); assert.equal(s.tempo, 140);
  assert.match(gridText(s, p), /TEMPO 140 BPM/);
});

test('clear, duplicate, mutate, live record, macros', () => {
  const [s, p] = fresh();
  tap(s, p, 'drum1', 'pad:1', 'pad:5');
  tap(s, p, 'hold:duplicate', 'pad:1', 'pad:9', 'release:duplicate'); assert.ok(s.tracks[4].patterns[0].steps[8].hits);
  tap(s, p, 'hold:clear', 'pad:5', 'release:clear'); assert.equal(s.tracks[4].patterns[0].steps[4], null);
  tap(s, p, 'hold:shift', 'duplicate', 'release:shift'); assert.equal(s.tracks[4].patterns[0].steps.filter(x => x?.hits).length, 2);
  tap(s, p, 'synth1', 'rec', 'play');
  const fx = press(s, p, { t: 'pad', n: 29, down: true, pos: { step: 6 } });
  assert.equal(fx[0].fx, 'noteOn'); assert.equal(s.tracks[0].patterns[0].steps[6].notes.length, 1);
  press(s, p, { t: 'knob', n: 5, v: 0.9, pos: { step: 6 } });
  assert.equal(s.tracks[0].macros[4], 0.9); assert.equal(s.tracks[0].patterns[0].steps[6].auto[4], 0.9);
  assert.ok(schedule(s, 4).some(e => e.type === 'macro' && e.macro === 4 && e.value === 0.9));
  tap(s, p, 'drum1'); press(s, p, { t: 'knob', n: 1, v: 0.9 }); assert.equal(s.tracks[4].macros[0], 0); // odd macros are inactive on drums
});

test('moving LEDs: value bars follow the playing step, sample pads and keys flash when the sequencer triggers them', () => {
  const [s, p] = fresh();
  // Drum 4 with per-step probability, like an improvising drummer
  M.setPattern(s, { track: 'drum4', length: 11, steps: [{ step: 1, hit: true, prob: 62.5 }, { step: 2, hit: true, sample: 6, prob: 50 }, { step: 10, hit: true, prob: 100, vel: 48 }] });
  tap(s, p, 'drum4', 'hold:shift', 'settings', 'release:shift');
  const at = (step, extra = {}) => leds(s, p, { playing: true, positions: Array(8).fill({ pattern: 0, step }), ...extra }).pads;
  const bar = pads => pads.slice(16, 24).filter(Boolean).length;
  assert.equal(bar(leds(s, p).pads), 0, 'stopped, nothing selected: no bar');
  assert.deepEqual([0, 1, 9, 4].map(st => bar(at(st))), [5, 4, 8, 0], 'the bar shows the probability of the step under the cursor');
  assert.equal(at(9)[16], WHITE); assert.equal(at(9)[23], '#46dcdc'); // near-white at pad 17 deepening to the track colour at pad 24
  tap(s, p, 'hold:pad:1'); assert.equal(bar(at(9)), 5, 'holding a step freezes the bar on it'); tap(s, p, 'release:pad:1');
  tap(s, p, 'velocity'); p.sel = null; assert.equal(at(9).slice(16).filter(c => c === SAND).length, 6, 'velocity bar follows too (48 = 6 pads)');
  // Pattern Settings: rows 3-4 are static while playing; only the cursor moves
  tap(s, p, 'settings'); const a = at(2), b = at(7);
  assert.deepEqual(a.slice(16), b.slice(16)); assert.equal(a[2], WHITE); assert.equal(b[7], WHITE); assert.notEqual(a[7], WHITE);
  assert.equal(a[20], '#facd6e'); assert.equal(a[16], '#46391f'); assert.equal(a[28], '#be96ff'); assert.equal(a[24], null); // rate row warm, direction lilac, pads 25-28 off
  // drum Note view: the sample pad flashes white for a triggered hit, on the visible page only
  tap(s, p, 'note');
  assert.equal(at(0, { fired: [null, null, null, 8] })[24], WHITE); assert.equal(at(1, { fired: [null, null, null, 6] })[22], WHITE);
  assert.notEqual(at(0, { fired: [null, null, null, null] })[24], WHITE); assert.ok(!at(0, { fired: [null, null, null, 40] }).slice(16).includes(WHITE));
  tap(s, p, 'hold:shift', 'note', 'release:shift'); assert.equal(at(0, { fired: [0, null, null, null] })[28], WHITE); // expanded drum view: pads 29-32
  // synth Note view: a keyboard pad is white while its sequenced note sounds
  tap(s, p, 'synth1'); const k = at(0, { notes: [[45], []] }); assert.equal(k[24], WHITE); assert.notEqual(k[31], WHITE);
});
