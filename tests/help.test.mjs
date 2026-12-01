// The in-page guide: every control has an explanation, and the lessons really advance when the step is done.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../core/model.js';
import { newPanel, press, BUTTONS } from '../core/panel.js';
import { BUTTON_HELP, viewHelp, padHelp, knobHelp, LESSONS } from '../ui/help.js';

const tap = (s, p, ...xs) => { for (const x of xs) { if (typeof x !== 'string') { press(s, p, x); continue; } const m = /^(hold|release):(.*)$/.exec(x), id = m ? m[2] : x, e = /^pad:/.test(id) ? { t: 'pad', n: +id.slice(4) } : { t: 'button', id }; if (!m || m[1] === 'hold') press(s, p, { ...e, down: true }); if (!m || m[1] === 'release') press(s, p, { ...e, down: false, ...(m ? { long: true } : {}) }); } };
const snap = (state, panel, extra = {}) => ({ rev: 1, state, panel, dirty: false, projects: { library: [], saved: [] }, ...extra });

test('every button, every view, every pad and every knob has an explanation', () => {
  for (const id of BUTTONS) assert.ok(BUTTON_HELP[id]?.[0].length > 10, `button ${id}`);
  const s = M.newProject(), p = newPanel(); M.setPattern(s, { track: 'drum1', drum: 'x---x---' });
  const views = [['synth1'], ['synth1', 'note'], ['drum1'], ['drum1', 'note'], ['synth1', 'velocity'], ['synth1', 'gate'], ['drum1', 'gate'], ['synth1', 'gate', 'gate'], ['synth1', 'settings'], ['synth1', 'settings', 'settings'],
    ['patterns'], ['mixer'], ['mixer', 'down'], ['fx'], ['fx', 'fx'], ['scales'], ['synth1', 'preset'], ['drum1', 'preset'], ['midi1', 'preset'], ['projects'], ['tempo']];
  const seen = new Set();
  for (const seq of views) { tap(s, p, 'synth1', ...seq); const [title, lines] = viewHelp(snap(s, p)); seen.add(p.view + (p.expand ? '+' : '')); assert.ok(title.length >= 2 && lines.length >= 1 && lines.every(l => l.length > 8), `view ${seq.join(' > ')}`);
    for (let n = 1; n <= 32; n++) assert.ok(padHelp(n, snap(s, p)).length > 3, `pad ${n} in ${seq.join(' > ')}`);
    for (const k of [1, 2, 3, 4, 5, 6, 7, 8, 'volume', 'filter']) assert.ok(knobHelp(k, snap(s, p)).length > 5, `knob ${k} in ${seq.join(' > ')}`); }
  for (const v of ['note', 'note+', 'velocity', 'gate', 'micro', 'prob', 'settings', 'patterns', 'mixer', 'fx', 'sidechain', 'scales', 'preset', 'projects', 'tempo']) assert.ok(seen.has(v), `view ${v} was covered`);
});

test('lesson steps are not complete before the user acts, and complete after doing what the text says', () => {
  const s = M.newProject(), p = newPanel(), L1 = LESSONS[0].steps, L2 = LESSONS[1].steps, ok = (st, extra) => st.done(snap(s, p, extra), st.mark ? st.mark(snap(s, p)) : {});
  assert.equal(ok(L1[0]), true, 'a new project is empty');
  assert.equal(ok(L1[1]), false); tap(s, p, 'drum1'); assert.equal(ok(L1[1]), true);
  assert.equal(ok(L1[2]), false); tap(s, p, 'pad:1', 'pad:5', 'pad:9'); assert.equal(ok(L1[2]), false, 'three of four kicks is not done'); tap(s, p, 'pad:13'); assert.equal(ok(L1[2]), true);
  assert.equal(ok(L1[0]), false, 'and the project is no longer empty');
  assert.equal(ok(L1[3]), false); tap(s, p, 'play'); assert.equal(ok(L1[3]), true); tap(s, p, 'play');
  assert.equal(ok(L1[4]), false); tap(s, p, 'drum2', 'pad:19', 'pad:5', 'pad:13'); assert.equal(ok(L1[4]), true); assert.equal(s.tracks[5].sample, 2, 'pad 19 is the first snare');
  assert.equal(ok(L1[5]), false); tap(s, p, 'drum3', 'pad:21', 'pad:3', 'pad:7', 'pad:11', 'pad:15'); assert.equal(ok(L1[5]), true);
  tap(s, p, 'drum1'); assert.equal(ok(L2[0]), false); tap(s, p, 'synth1'); assert.equal(ok(L2[0]), true);
  assert.equal(ok(L2[1]), false); tap(s, p, 'hold:pad:1', 'pad:25'); assert.equal(ok(L2[1]), true); assert.equal(ok(L2[2]), false, 'still holding the step');
  tap(s, p, 'release:pad:1', 'hold:pad:4', 'pad:27', 'release:pad:4', 'hold:pad:7', 'pad:29', 'release:pad:7'); assert.equal(ok(L2[2]), true);
  // lesson 3: a step that compares with where the user started
  const st = LESSONS[2].steps[0], mark = st.mark(snap(s, p)); assert.equal(st.done(snap(s, p), mark), false); M.setTrack(s, { track: 'synth1', patch: 4 }); assert.equal(st.done(snap(s, p), mark), true);
  // lesson 8: saved under a name
  const sv = LESSONS[7].steps[0]; assert.equal(sv.done(snap(s, p), {}), false); s.name = 'mine'; assert.equal(sv.done(snap(s, p, { projects: { library: [], saved: [{ name: 'mine' }] } }), {}), true);
  for (const l of LESSONS) for (const step of l.steps) { assert.ok(step.text.length > 15); assert.ok(step.manual || typeof step.done === 'function', `"${step.text.slice(0, 20)}" can finish`); if (step.target) assert.match(step.target, /^(#\w+|btn:\w+|knob:\d|pads:[\d,]+)$/); if (step.target?.startsWith('btn:')) assert.ok(BUTTONS.includes(step.target.slice(4))); }
});

test('a held modifier is announced, and Shift + octave moves the stored notes while plain octave does not', async () => {
  const { modNote } = await import('../ui/help.js');
  const { newProject, setStep } = await import('../core/model.js');
  const { newPanel, press } = await import('../core/panel.js');
  const s = newProject(), p = newPanel();
  setStep(s, { track: 'synth1', step: 4, notes: ['C3'] });
  const stored = () => s.tracks[0].patterns[0].steps[3].notes[0].n;
  const before = stored(), oct = s.tracks[0].octave;
  assert.equal(modNote({ state: s, panel: p }), '');
  press(s, p, { t: 'button', id: 'down', down: true }); press(s, p, { t: 'button', id: 'down', down: false });
  assert.equal(stored(), before); assert.equal(s.tracks[0].octave, oct - 1);
  press(s, p, { t: 'button', id: 'shift', down: true });
  assert.match(modNote({ state: s, panel: p }), /Shift/);
  press(s, p, { t: 'button', id: 'down', down: true }); press(s, p, { t: 'button', id: 'down', down: false });
  assert.equal(stored(), before - 12); assert.equal(s.tracks[0].octave, oct - 1);
});

test('a step that asks for a change is not complete on entering the view, only once the change is made', () => {
  const s = M.newProject(), p = newPanel();
  tap(s, p, 'drum3', 'pad:21', 'pad:3', 'synth1', 'hold:pad:1', 'pad:25', 'release:pad:1');
  const run = (li, si, enter, act) => {
    const st = LESSONS[li].steps[si], mark = st.mark(snap(s, p));
    tap(s, p, ...enter); assert.equal(st.done(snap(s, p), mark), false, `lesson ${li + 1} step ${si + 1} must wait for the change`);
    tap(s, p, ...act); assert.equal(st.done(snap(s, p), mark), true, `lesson ${li + 1} step ${si + 1} completes after the change`);
  };
  run(2, 1, ['synth1', 'preset'], ['pad:3']);
  run(3, 0, ['drum3', 'velocity'], ['pad:3', 'pad:20']);
  run(3, 1, ['synth1', 'gate'], ['pad:1', 'pad:20']);
  run(4, 0, ['settings'], ['pad:12']);
  run(4, 1, ['patterns'], ['pad:9']);
  run(5, 0, ['mixer'], ['pad:2']);
});

test('the guide is complete in both languages: English has no Chinese left, and Chinese is still Chinese', async () => {
  const H = await import('../ui/help.js');
  const s = M.newProject(), p = newPanel(); M.setPattern(s, { track: 'drum1', drum: 'x---x---' });
  const views = [['synth1'], ['drum1'], ['synth1', 'velocity'], ['synth1', 'gate'], ['drum1', 'gate'], ['synth1', 'gate', 'gate'], ['synth1', 'settings'], ['synth1', 'settings', 'settings'], ['patterns'], ['mixer'], ['mixer', 'down'], ['fx'], ['fx', 'fx'], ['scales'], ['synth1', 'preset'], ['drum1', 'preset'], ['projects'], ['tempo'], ['synth1', 'note', 'note'], ['drum1', 'note', 'note']];
  const collect = () => {
    const out = [...BUTTONS.flatMap(id => H.BUTTON_HELP[id]), ...H.LESSONS.flatMap(l => [l.title, ...l.steps.map(st => st.text)])];
    for (const seq of views) { tap(s, p, 'synth1', ...seq); const sn = snap(s, p), [title, lines] = H.viewHelp(sn); out.push(title, ...lines); for (let n = 1; n <= 32; n++) out.push(H.padHelp(n, sn)); for (const k of [1, 2, 3, 4, 5, 6, 7, 8, 'volume', 'filter']) out.push(H.knobHelp(k, sn)); }
    tap(s, p, 'shift'); out.push(H.modNote(snap(s, p))); tap(s, p, 'shift');
    return out.filter(Boolean);
  };
  try {
    H.setLang('en'); const en = collect(), han = en.filter(x => /\p{Script=Han}/u.test(x));
    assert.deepEqual(han, [], 'English texts with Chinese characters');
    H.setLang('zh'); const zh = collect();
    assert.equal(zh.length, en.length); assert.ok(zh.filter(x => /\p{Script=Han}/u.test(x)).length > zh.length * 0.6, 'most Chinese texts are Chinese');
  } finally { H.setLang('en'); }
});
