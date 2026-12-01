// The hardware front panel: button / pad / knob events -> edits, and the LED picture for the current view.
// Shared by the web UI (mouse) and the MCP `press` tool, so both behave like the device (User Guide v3, p15-96).
// Not modelled: long-press = momentary view, Rec punch-in, pulsing LEDs, Packs, Setup, MIDI templates' CCs,
// automation of Mixer levels/pans and FX sends, recording from Preset View.
import * as M from './model.js';
import { SAMPLER } from '../dsp/patches.js';
import { TRACKS, VEL_TABLE, FIXED_VEL, TICKS, RATES, kindOf, stepHasData, patchOctave, patchBase, sampleBase } from './model.js';
import { SCALES, CHROMATIC, keyOffset, KEY_BASE } from './scales.js';

export const BUTTONS = ['scales', 'down', 'up', 'page', 'tempo', 'clear', 'duplicate', 'save', 'projects', 'shift', 'preset',
  'synth1', 'synth2', 'midi1', 'midi2', 'drum1', 'drum2', 'drum3', 'drum4', 'patterns', 'note', 'velocity', 'gate', 'settings', 'mixer', 'fx', 'rec', 'play'];
const STEP_VIEWS = ['note', 'velocity', 'gate', 'micro', 'prob', 'settings'];
const VALUE_VIEWS = ['velocity', 'gate', 'prob', 'micro'];

export function newPanel() {
  return { track: 0, view: 'note', expand: false, shift: false, clear: false, dup: false, dupSrc: null, held: null, heldUsed: false, sel: null, selNotes: null,
    heldSample: null, heldSampleUsed: false, arrow: null, octRed: null, page: 0, samplePage: [0, 0, 0, 0], presetPage: 0, patPage: 0, projPage: 0,
    rec: false, playing: false, recQuant: true, fixedVel: false, viewLock: false, viewPat: null, click: false, taps: [], recHeld: {},
    mixerMode: 'level', fxMode: 'reverb', scTarget: 0, heldPattern: null, heldScene: null, saveArmed: false, slot: 0,
    focusLoop: null }; // simulator addition: pattern index that the page loops for audition (all tracks), or null. Never changes the project.
}

// ---------- colours ----------
const C = {
  track: [[156, 108, 252], [168, 228, 156], [60, 120, 252], [252, 108, 180], [240, 168, 60], [240, 224, 70], [176, 84, 224], [70, 220, 220]],
  blue: [60, 120, 252], dimBlue: [36, 48, 96], deepBlue: [24, 48, 170], viewBlue: [41, 180, 232], white: [244, 244, 240], red: [240, 60, 48], sand: [232, 212, 160], pink: [252, 108, 180], green: [48, 204, 108],
  gold: [240, 190, 40], warm: [250, 205, 110], lilac: [190, 150, 255], orange: [250, 140, 30], peach: [250, 180, 140], cream: [245, 235, 200], grey: [150, 150, 150],
};
const hex = (c, b = 1) => '#' + c.map(v => Math.round(v * b).toString(16).padStart(2, '0')).join('');
const mix = (a, b, t) => a.map((v, k) => v + (b[k] - v) * t);
const DIM = 0.28;

// ---------- which pattern / page is shown and edited ----------
// While playing, the step display follows the pattern that is playing and the page the cursor is on (UG p74, p80),
// and edits go to what is shown. View Lock freezes both on the pattern and page chosen by the user.
// `where` is {pattern, step} of the selected track: from the audio engine for LEDs, from the event's `pos` for edits.
function shownIdx(s, p, where) {
  if (p.viewLock && p.viewPat) return p.viewPat[p.track];
  return p.playing && where?.pattern != null ? where.pattern : s.tracks[p.track].chain[0];
}
function shownPageOf(s, p, where, pt) {
  if (pt.end <= 15) return 0;
  return p.playing && !p.viewLock && where?.step != null ? where.step >> 4 : p.page;
}
export function shownPattern(s, p, live) { return shownIdx(s, p, live?.playing === false ? null : live?.positions?.[p.track]); }
function keyNote(s, p, padIdx) { // padIdx 0-31 -> root-relative note, or null for a dead pad
  const t = s.tracks[p.track], base = KEY_BASE + 12 * t.octave; let n;
  if (!p.expand) { if (padIdx < 16) return null; const o = keyOffset(padIdx - 16, s.scale); if (o == null) return null; n = base + o; }
  else {
    const row = padIdx >> 3, i = padIdx & 7;
    if (s.scale === CHROMATIC) { const o = keyOffset((row % 2) * 8 + i, s.scale); if (o == null) return null; n = base + o + (row < 2 ? 12 : 0); }
    else { const iv = SCALES[s.scale].iv, d = (3 - row) * 7 + i; n = base + 12 * Math.floor(d / iv.length) + iv[d % iv.length]; }
  }
  const midi = M.toMidi(s, n); return midi < 0 || midi > 127 ? null : n; // the keyboard is cut short at the ends of the range (UG p28)
}
const velFor = (p, ev) => p.fixedVel ? FIXED_VEL : Math.max(1, Math.min(127, Math.round(ev.vel ?? FIXED_VEL)));
const sceneChains = (s, i) => s.scenes[i] || s.tracks.map(() => [0, 0]);
const sceneMatches = (s, i) => sceneChains(s, i).every((c, k) => c[0] === s.tracks[k].chain[0] && c[1] === s.tracks[k].chain[1]);

// ---------- events ----------
// ev: {t:'button', id, down, ts?} | {t:'pad', n:1-32, down, vel?, long?, pos?} | {t:'knob', n:1-8, v:0..1, pos?} | {t:'master', id:'volume'|'filter', v}
//   pos = where the selected track is playing: {pattern, step, tick (0-5), beat}. long = the press lasted over half a second.
//   ts = time of the press in ms (only used by tap tempo).
// Returns side effects: {fx:'noteOn'|'noteOff'|'drum'|'audition'|'play'|'stop'|'switchNow'|'save'|'load'|'deleteSlot', ...}
export function press(s, p, ev) {
  const fx = [];
  if (ev.t === 'button') button(s, p, ev, fx);
  else if (ev.t === 'pad') { if (!(ev.n >= 1 && ev.n <= 32)) throw new Error('Pad 1-32'); pad(s, p, ev.n - 1, ev, fx); }
  else if (ev.t === 'knob') knob(s, p, ev, fx);
  else if (ev.t === 'master') M.setMaster(s, { [ev.id]: ev.id === 'filter' ? ev.v * 2 - 1 : ev.v });
  else throw new Error(`Unknown event type "${ev.t}"`);
  return fx;
}

function button(s, p, ev, fx) {
  const id = ev.id, ti = TRACKS.findIndex(t => t.id === id), t = s.tracks[p.track], kind = kindOf(p.track);
  if (!BUTTONS.includes(id)) throw new Error(`Unknown button "${id}". One of: ${BUTTONS.join(', ')}`);
  if (id === 'shift') { p.shift = !!ev.down; return; }
  if (id === 'clear') { if (ev.down && p.shift) { p.click = !p.click; return; } p.clear = !!ev.down; return; } // Shift + Clear = Click (UG p87)
  if (id === 'duplicate') {
    if (ev.down && p.shift) { M.mutate(s, p.track, shownIdx(s, p, ev.pos)); return; } // Shift + Duplicate = Mutate (UG p56)
    p.dup = !!ev.down; if (!ev.down) p.dupSrc = null; return;
  }
  if (id === 'up' || id === 'down') {
    if (!ev.down) { if (p.arrow === id) p.arrow = null; return; }
    const both = p.arrow && p.arrow !== id; p.arrow = id; p.octRed = null; p.saveArmed = false;
    const d = id === 'up' ? 1 : -1, next = d < 0 ? 1 : -1; // on paged views ▼ goes to the next page, ▲ back (UG p76)
    if (p.view === 'mixer') p.mixerMode = id === 'down' ? 'pan' : 'level'; // ▼ = pan, ▲ = level (UG p89)
    else if (p.view === 'preset') p.presetPage = Math.max(0, Math.min(kind === 'synth' ? 3 : kind === 'drum' ? 1 : 0, p.presetPage + next));
    else if (p.view === 'patterns') p.patPage = Math.max(0, Math.min(1, p.patPage + next));
    else if (p.view === 'projects') p.projPage = Math.max(0, Math.min(1, p.projPage + next));
    else if (p.view === 'sidechain') { /* page 2 (the audio inputs) is not simulated */ }
    else if (kind === 'drum') { const k = p.track - 4; p.samplePage[k] = Math.max(0, Math.min(3, p.samplePage[k] + next)); }
    else if (p.shift) { if (!M.patternOctave(s, p.track, shownIdx(s, p, ev.pos), d)) p.octRed = id; } // Pattern Octave; the arrow lights red if it cannot be done (UG p79)
    else if (both) t.octave = kind === 'synth' ? patchOctave(t.patch) : 0; // both arrows together = the patch's default octave (UG p26)
    else t.octave = Math.max(-6, Math.min(5, t.octave + d));
    return;
  }
  if (!ev.down) return;
  if (id !== 'save') p.saveArmed = false;
  p.octRed = null;
  const go = v => { p.view = v; p.expand = false; p.held = null; p.heldSample = null; p.selNotes = null; };
  if (ti >= 0) { p.track = ti; go('note'); p.sel = null; p.page = Math.min(p.page, s.tracks[ti].patterns[shownIdx(s, p, null)].end > 15 ? 1 : 0); return; } // a Track button always opens Note View (UG p14)
  switch (id) {
    case 'note': if (p.view === 'note') p.expand = p.shift ? true : !p.expand; else { go('note'); p.expand = p.shift; } break;
    case 'velocity': if (p.shift) p.fixedVel = !p.fixedVel; else go('velocity'); break;
    case 'gate': go((p.shift || p.view === 'gate') && kind !== 'drum' ? 'micro' : 'gate'); break;
    case 'settings': go(p.shift || p.view === 'settings' ? 'prob' : 'settings'); break;
    case 'scales': go('scales'); break;
    case 'preset': go('preset'); p.presetPage = kind === 'synth' ? ((t.patch & 127) >> 5) : kind === 'drum' ? ((t.sample & 63) >> 5) : 0; break;
    case 'patterns':
      if (p.shift) { p.viewLock = !p.viewLock; p.viewPat = p.viewLock ? s.tracks.map((tt, k) => (k === p.track && p.playing && ev.pos?.pattern != null) ? ev.pos.pattern : tt.chain[0]) : null; }
      else go('patterns');
      break;
    case 'mixer': go('mixer'); break;
    case 'fx': go(p.shift || p.view === 'fx' ? 'sidechain' : 'fx'); break;
    case 'projects': if (!p.shift) go('projects'); break; // Shift + Projects = Packs: not simulated
    case 'tempo':
      if (p.shift) { // Tap tempo: at least three taps, averaged over the last five (UG p86)
        if (ev.ts == null) break;
        if (p.taps.length && ev.ts - p.taps[p.taps.length - 1] > 2000) p.taps = [];
        p.taps.push(ev.ts); if (p.taps.length > 5) p.taps.shift();
        if (p.taps.length >= 3) s.tempo = Math.max(40, Math.min(240, Math.round(60000 / ((p.taps[p.taps.length - 1] - p.taps[0]) / (p.taps.length - 1)))));
      } else go('tempo');
      break;
    case 'rec': if (p.shift) p.recQuant = !p.recQuant; else p.rec = !p.rec; break;
    case 'play': p.playing = !p.playing; p.recHeld = {}; fx.push(p.playing ? { fx: 'play', restart: !p.shift } : { fx: 'stop' }); break; // Shift + Play = continue (UG p74)
    case 'save': if (p.shift) break; // Shift + Save = Setup View: not simulated
      if (p.saveArmed) { p.saveArmed = false; fx.push({ fx: 'save', slot: p.slot }); } else p.saveArmed = true; break;
    case 'page': {
      const pt = s.tracks[p.track].patterns[shownIdx(s, p, ev.pos)];
      if (p.clear) { if (pt.end > 15) pt.end = 15; if (pt.start > 15) pt.start = 0; p.page = 0; }       // Clear + Step Page: back to 16 steps, data kept (UG p76)
      else if (p.dup) { M.extendPattern(s, p.track, shownIdx(s, p, ev.pos), true); p.page = 0; }        // Duplicate + Step Page: extend and copy 1-16 onto 17-32
      else if (pt.end <= 15) { pt.end = 31; p.page = 0; }                                               // extend; the button then shows bright blue for page 1 (UG p75)
      else p.page ^= 1;
      break;
    }
  }
}

function pad(s, p, idx, ev, fx) {
  const down = !!ev.down, ti = p.track, t = s.tracks[ti], kind = kindOf(ti), pi = shownIdx(s, p, ev.pos), pt = t.patterns[pi];
  const stepView = STEP_VIEWS.includes(p.view) && !(p.view === 'note' && p.expand);
  // ----- top two rows of the step views: the pattern steps -----
  if (stepView && idx < 16) {
    const si = shownPageOf(s, p, ev.pos, pt) * 16 + idx;
    if (!down) {
      if (p.held === si) {
        // a short tap on a drum step toggles a hit with the active sample (UG p61); a long press only shows the step (UG p65)
        if (p.view === 'note' && kind === 'drum' && !p.heldUsed && !ev.long) {
          const st = pt.steps[si];
          if (st?.hits) pt.steps[si] = st.auto ? Object.assign(st, { hits: 0, sample: null }) : null;
          else { M.setStep(s, { track: ti, pattern: pi + 1, step: si + 1, hit: true, vel: FIXED_VEL, sample: null }); fx.push({ fx: 'drum', track: ti, sample: t.sample, vel: FIXED_VEL }); }
        }
        p.held = null;
      }
      return;
    }
    if (p.view === 'settings') { if (p.shift) pt.start = Math.min(si, pt.end); else { pt.end = si; if (pt.start > si) pt.start = si; } return; }
    if (p.clear) { pt.steps[si] = null; return; }
    if (p.dup) { if (p.dupSrc == null) p.dupSrc = si; else M.copyStep(s, ti, pi, p.dupSrc, si); return; }
    if (p.view === 'note' && kind === 'drum' && p.heldSample != null) { // hold a sample pad + press steps = that sample on those steps (UG p63)
      M.setStep(s, { track: ti, pattern: pi + 1, step: si + 1, hit: true, sample: p.heldSample === t.sample ? null : p.heldSample }); p.heldSampleUsed = true; return;
    }
    p.held = si; p.heldUsed = false; p.sel = si; p.selNotes = null;
    const st = pt.steps[si];
    // Stopped: a pressed step is auditioned, except in drum Note View (UG p64). Playing: only on a muted track (UG p38, p89).
    if (st && stepHasData(st) && (p.playing ? t.mute : (kind !== 'drum' || p.view !== 'note'))) audition(s, p, st, fx);
    return;
  }
  const lo = idx - 16; // 0-15 within the bottom two rows
  const selStep = p.held ?? p.sel, st = selStep != null ? pt.steps[selStep] : null;
  if (!down && !['note', 'patterns', 'mixer'].includes(p.view)) return;
  switch (p.view) {
    case 'note': {
      if (kind === 'drum') {
        if (p.expand) { if (down && idx >= 28) { const d = idx - 28 + 4; liveDrum(s, p, d, s.tracks[d].sample, ev, fx); } return; }
        if (lo < 0) return;
        const smp = sampleBase() + p.samplePage[ti - 4] * 16 + lo;
        if (!down) { // a short tap makes the pad the active sample; a long press only plays it (UG p61)
          if (p.heldSample === smp) { if (!ev.long && !p.heldSampleUsed) t.sample = smp; p.heldSample = null; }
          return;
        }
        if (p.held != null) { M.setStep(s, { track: ti, pattern: pi + 1, step: p.held + 1, hit: true, sample: smp === t.sample ? null : smp }); p.heldUsed = true; fx.push({ fx: 'drum', track: ti, sample: smp, vel: FIXED_VEL }); return; }
        p.heldSample = smp; p.heldSampleUsed = false; liveDrum(s, p, ti, smp, ev, fx);
        return;
      }
      const n = keyNote(s, p, idx); if (n == null) return;
      const midi = M.toMidi(s, n);
      if (!down) {
        const r = p.recHeld[idx];
        if (r) { // live recording: the gate is how long the pad was held (UG p45)
          delete p.recHeld[idx];
          const nt = t.patterns[r.pat].steps[r.step]?.notes.find(x => x.n === r.n);
          if (nt && ev.pos?.beat != null) nt.g = Math.max(1, Math.min(16 * TICKS, Math.round((ev.pos.beat - r.beat) / (RATES[t.patterns[r.pat].rate].units / 24) * TICKS)));
        }
        fx.push({ fx: 'noteOff', track: ti, midi }); return;
      }
      const vel = velFor(p, ev);
      if (p.held != null && !p.expand) { // hold a step + key = add / remove that note on the step, no Record needed (UG p39)
        const step = pt.steps[p.held] || (pt.steps[p.held] = M.newStep()), k = step.notes.findIndex(x => x.n === n);
        if (k >= 0) step.notes.splice(k, 1); else if (step.notes.length < M.MAX_NOTES) step.notes.push({ n, v: vel, g: TICKS, m: 0 }); // DESIGN DECISION: default gate 1 step
        if (!stepHasData(step) && !step.auto) pt.steps[p.held] = null;
        p.heldUsed = true;
      } else if (p.rec && p.playing && ev.pos?.step != null) { // live record onto the step under the cursor
        const step = pt.steps[ev.pos.step] || (pt.steps[ev.pos.step] = M.newStep());
        if (!step.notes.some(x => x.n === n) && step.notes.length < M.MAX_NOTES) step.notes.push({ n, v: vel, g: TICKS, m: p.recQuant ? 0 : Math.max(0, Math.min(5, ev.pos.tick | 0)) });
        step.prob = 8; // recording a note resets the step's probability (UG p47)
        if (ev.pos.beat != null) p.recHeld[idx] = { pat: pi, step: ev.pos.step, n, beat: ev.pos.beat };
      }
      fx.push({ fx: 'noteOn', track: ti, midi, vel });
      return;
    }
    case 'velocity': {
      if (lo < 0 || selStep == null) return; const v = VEL_TABLE[lo];
      if (kind === 'drum') { M.setStep(s, { track: ti, pattern: pi + 1, step: selStep + 1, hit: true, vel: v }); fx.push({ fx: 'drum', track: ti, sample: pt.steps[selStep].sample ?? t.sample, vel: v }); }
      else if (st?.notes.length) { for (const nt of st.notes) nt.v = v; audition(s, p, st, fx); }
      return;
    }
    case 'gate': {
      if (lo < 0 || selStep == null) return;
      if (kind === 'drum') { // six micro-step toggles; an empty step gets a hit with the active sample (UG p66-68)
        if (lo > 5) return; const cur = st?.hits || 0, nx = cur ^ (1 << lo);
        if (nx) { const o = pt.steps[selStep] || (pt.steps[selStep] = M.newStep()); o.hits = nx; } else if (st) M.setStep(s, { track: ti, pattern: pi + 1, step: selStep + 1, hit: false });
        return;
      }
      if (!st?.notes.length) return;
      // pad N = N steps; pressing the highest lit pad again shortens by 1/6 step, wrapping after five presses (UG p45)
      const cur = st.notes[0].g, top = Math.ceil(cur / TICKS), g = top === lo + 1 ? (cur - 1 <= lo * TICKS ? (lo + 1) * TICKS : cur - 1) : (lo + 1) * TICKS;
      for (const nt of st.notes) nt.g = g;
      return;
    }
    case 'micro': { // pads 17-22 = micro step, pad 24 = tie, pads 25-30 = the step's notes (UG p48-52)
      if (lo < 0 || !st?.notes.length) return;
      if (lo < 6) st.notes.forEach((nt, i) => { if (!p.selNotes?.length || p.selNotes.includes(i)) nt.m = lo; });
      else if (lo === 7) st.tie = !st.tie;
      else if (lo >= 8 && lo - 8 < st.notes.length) {
        const i = lo - 8, set = p.selNotes || []; p.selNotes = set.includes(i) ? set.filter(x => x !== i) : [...set, i];
        fx.push({ fx: 'audition', track: ti, notes: [M.toMidi(s, st.notes[i].n)], vel: st.notes[i].v, beats: 0.25 });
      }
      return;
    }
    case 'prob': if (lo >= 0 && lo < 8 && st && stepHasData(st)) st.prob = lo + 1; return;
    case 'settings': if (lo >= 0 && lo < 8) pt.rate = lo; else if (lo >= 12) pt.dir = lo - 12; return;
    case 'patterns': {
      const col = idx & 7, row = (idx >> 3) + p.patPage * 4, tt = s.tracks[col], h = p.heldPattern;
      if (!down) {
        if (h && h[0] === col && h[2] === (idx >> 3)) { // same pad on the other page: hold, change page, release (UG p76)
          if (h[3] !== p.patPage) tt.chain = [Math.min(h[1], row), Math.max(h[1], row)];
          p.heldPattern = null;
        }
        return;
      }
      if (p.clear) { tt.patterns[row] = M.newPattern(); return; }
      if (p.dup) { // not allowed between drum and synth/MIDI tracks (UG p75): ignored
        if (!p.dupSrc) p.dupSrc = [col, row]; else if ((kindOf(p.dupSrc[0]) === 'drum') === (kindOf(col) === 'drum')) M.copyPattern(s, { track: p.dupSrc[0], from: p.dupSrc[1] + 1, toTrack: col, to: row + 1 });
        return;
      }
      if (p.shift) { // Shift + pad: start it immediately; with View Lock on, choose the viewed pattern instead (UG p74, p80)
        if (p.viewLock && p.viewPat) p.viewPat[col] = row; else { tt.chain = [row, row]; s.sceneChain = null; fx.push({ fx: 'switchNow', track: col }); }
        return;
      }
      if (h && h[0] === col && h[1] !== row) tt.chain = [Math.min(h[1], row), Math.max(h[1], row)]; // hold first + press last = chain
      else { tt.chain = [row, row]; p.heldPattern = [col, row, idx >> 3, p.patPage]; }
      s.sceneChain = null;
      return;
    }
    case 'mixer': {
      if (idx < 8) { if (down) s.tracks[idx].mute = !s.tracks[idx].mute; return; }
      if (lo < 0) return;
      if (!down) { if (p.heldScene === lo) p.heldScene = null; return; }
      if (p.shift) M.storeScene(s, lo + 1);
      else if (p.clear) M.clearScene(s, lo + 1);
      else if (p.dup) { if (p.dupSrc == null) p.dupSrc = lo; else s.scenes[lo] = structuredClone(sceneChains(s, p.dupSrc)); } // Duplicate copies a Scene (UG p84)
      else if (p.heldScene != null && p.heldScene !== lo) M.selectScene(s, { from: Math.min(p.heldScene, lo) + 1, to: Math.max(p.heldScene, lo) + 1 });
      else { M.selectScene(s, { scene: lo + 1 }); p.heldScene = lo; }
      return;
    }
    case 'fx':
      if (idx < 16) { s.fx.delay = idx; p.fxMode = 'delay'; } else if (idx < 24) { s.fx.reverb = idx - 16; p.fxMode = 'reverb'; }
      else if (idx === 24) s.fx.bypass = !s.fx.bypass; // "FX on/off" (UG p90 figure; Programmer's Reference "FX Bypass")
      return;
    case 'sidechain': {
      if (idx >= 4 && idx < 8) { s.sidechain[p.scTarget ? 'synth2' : 'synth1'].source = idx - 4; return; }
      if (idx >= 16) { p.scTarget = idx >= 24 ? 1 : 0; s.sidechain[p.scTarget ? 'synth2' : 'synth1'].preset = idx & 7; }
      return;
    }
    case 'scales': {
      const black = { 1: 1, 2: 3, 4: 6, 5: 8, 6: 10 }, white = [0, 2, 4, 5, 7, 9, 11];
      if (idx < 8) { if (idx in black) s.root = black[idx]; } else if (idx < 15) s.root = white[idx - 8]; else if (idx >= 16) s.scale = idx - 16;
      return;
    }
    case 'preset': {
      const k = (kind === 'synth' ? patchBase() : kind === 'drum' ? sampleBase() : 0) + p.presetPage * 32 + idx;
      if (kind === 'synth') { // pressing a pad selects and previews the patch; not previewed with Shift or while recording (UG p34)
        M.setTrack(s, { track: ti, patch: k });
        if (!p.shift && !(p.rec && p.playing)) fx.push({ fx: 'audition', track: ti, notes: [M.toMidi(s, KEY_BASE + 12 * t.octave)], vel: FIXED_VEL, beats: 1 });
      } else if (kind === 'drum') { if (p.presetPage < 2) { t.sample = k; p.samplePage[ti - 4] = (k & 63) >> 4; fx.push({ fx: 'drum', track: ti, sample: k, vel: FIXED_VEL }); } } // Note View follows to the sample's page (UG p62)
      else if (idx < 8) t.patch = idx; // MIDI template (UG p57)
      return;
    }
    case 'projects': {
      const slot = p.projPage * 32 + idx;
      if (p.clear) { if (slot === p.slot) fx.push({ fx: 'deleteSlot', slot }); return; } // only the current project can be deleted (UG p95)
      if (p.saveArmed) { p.saveArmed = false; p.slot = slot; fx.push({ fx: 'save', slot }); } else { p.slot = slot; fx.push({ fx: 'load', slot }); }
      return;
    }
  }
}
// A sample pad played live; in Record Mode while playing it is written to the step under the cursor with that sample (UG p62).
function liveDrum(s, p, ti, smp, ev, fx) {
  const t = s.tracks[ti], vel = velFor(p, ev);
  if (p.rec && p.playing && ev.pos?.step != null) {
    const pi = ti === p.track ? shownIdx(s, p, ev.pos) : t.chain[0], tick = p.recQuant ? 0 : Math.max(0, Math.min(5, ev.pos.tick | 0)); // unquantised hits land on the micro step (UG p64)
    const old = t.patterns[pi].steps[ev.pos.step]?.hits || 0;
    M.setStep(s, { track: ti, pattern: pi + 1, step: ev.pos.step + 1, hit: true, vel, sample: smp === t.sample ? null : smp, prob: 100 });
    t.patterns[pi].steps[ev.pos.step].hits = old | (1 << tick);
  }
  fx.push({ fx: 'drum', track: ti, sample: smp, vel });
}
function audition(s, p, st, fx) {
  const ti = p.track;
  if (kindOf(ti) === 'drum') fx.push({ fx: 'drum', track: ti, sample: st.sample ?? s.tracks[ti].sample, vel: st.v });
  else if (st.notes.length) fx.push({ fx: 'audition', track: ti, notes: st.notes.map(n => M.toMidi(s, n.n)), vel: st.notes[0].v, beats: st.notes[0].g / TICKS / 4 });
}

function knob(s, p, ev, fx) {
  const k = ev.n - 1, v = Math.max(0, Math.min(1, ev.v)), ti = p.track, kind = kindOf(ti);
  if (!(k >= 0 && k < 8)) throw new Error('Knob 1-8');
  if (p.view === 'mixer') { if (p.mixerMode === 'level') s.tracks[k].level = Math.round(v * 127); else s.tracks[k].pan = p.clear ? 0 : +(v * 2 - 1).toFixed(3); return; }
  if (p.view === 'fx') { s.tracks[k][p.fxMode] = Math.round(v * 127); return; }
  if (p.view === 'tempo') { if (k === 0) s.tempo = Math.round(40 + v * 200); else if (k === 1) s.swing = Math.round(20 + v * 60); return; }
  if (kind === 'midi') return;
  if (kind === 'drum' && k % 2 === 0) return; // only macros 2/4/6/8 are active on drums (UG p63)
  const pi = shownIdx(s, p, ev.pos);
  if (p.clear) { M.setAutomation(s, { track: ti, pattern: pi + 1, macro: k + 1, clear: true }); return; }
  M.setTrack(s, { track: ti, macros: { [k + 1]: v } });
  // Record Mode: the movement is stored per step. A held step takes it, playing or stopped; otherwise the step under the cursor (UG p36-37).
  const si = p.held ?? (p.playing ? ev.pos?.step : null);
  if (p.rec && si != null) { const pt = s.tracks[ti].patterns[pi], st = pt.steps[si] || (pt.steps[si] = M.newStep()); (st.auto ||= {})[k] = v; }
}

// ---------- knob positions (0..1) for the current view ----------
export function knobs(s, p, patches) {
  const t = s.tracks[p.track], kind = kindOf(p.track);
  if (p.view === 'mixer') return s.tracks.map(x => p.mixerMode === 'level' ? x.level / 127 : (x.pan + 1) / 2);
  if (p.view === 'fx') return s.tracks.map(x => x[p.fxMode] / 127);
  if (p.view === 'tempo') return [(s.tempo - 40) / 200, (s.swing - 20) / 60, 0, 0, 0, 0, 0, 0];
  const init = kind === 'synth' ? (t.sampler ? SAMPLER : patches?.[t.patch])?.macroInit : null;
  return Array.from({ length: 8 }, (_, k) => t.macros?.[k] ?? init?.[k] ?? 0);
}

// ---------- LEDs ----------
// live: {playing, positions:[{pattern, step}], notes:[[midi...],[...]], fired:[sample|null x4], slots:[bool x64]} from the audio engine (optional).
export function leds(s, p, live) {
  const pads = Array(32).fill(null), ti = p.track, t = s.tracks[ti], kind = kindOf(ti), tc = C.track[ti];
  const where = live?.playing ? live.positions?.[ti] : null, pi = shownIdx(s, p, where), pt = t.patterns[pi], pos = where;
  const page = shownPageOf(s, p, where, pt);
  const stepView = STEP_VIEWS.includes(p.view) && !(p.view === 'note' && p.expand);
  const lo = (i, c) => { pads[16 + i] = c; };
  if (stepView) for (let i = 0; i < 16; i++) {
    const si = page * 16 + i, st = pt.steps[si], has = stepHasData(st), inRange = si >= pt.start && si <= pt.end;
    let c = has ? (kind === 'drum' && st.sample != null && st.sample !== t.sample ? hex(C.pink) : hex(C.blue)) : hex(C.dimBlue);
    if (p.view === 'settings') c = si === (p.shift ? pt.start : pt.end) ? hex(C.sand) : inRange ? c : has ? hex(C.red, DIM) : null;
    else if (!inRange) c = has ? hex(C.red, DIM) : null;
    if (p.held === si) c = hex(C.red);
    else if (p.sel === si && p.view !== 'note' && p.view !== 'settings') c = hex(C.white, 0.8);
    if (pos && pos.pattern === pi && pos.step === si) c = hex(p.rec ? C.red : C.white);
    pads[i] = c;
  }
  // While playing with no step held, the value bars follow the step under the play cursor; holding a step freezes
  // them on that step (UG p43, p46, p70; seen on hardware in Probability view).
  const selStep = p.held ?? (pos && pos.pattern === pi && VALUE_VIEWS.includes(p.view) ? pos.step : p.sel), st = selStep != null ? pt.steps[selStep] : null;
  let title = `${TRACKS[ti].name.toUpperCase()} · ${p.view.toUpperCase()}`;
  switch (p.view) {
    case 'note':
      if (kind === 'drum') {
        const fired = live?.playing ? live.fired : null; // sample just triggered by the sequencer, per drum track
        if (p.expand) { for (let d = 0; d < 4; d++) pads[28 + d] = fired?.[d] != null ? hex(C.white) : hex(C.track[4 + d], 0.6); title += ' · EXPAND'; break; }
        const pg = p.samplePage[ti - 4], shown = p.held != null ? (pt.steps[p.held]?.hits ? pt.steps[p.held].sample ?? t.sample : -1) : p.heldSample ?? -1;
        for (let i = 0; i < 16; i++) { const smp = sampleBase() + pg * 16 + i; lo(i, smp === shown ? hex(C.red) : fired?.[ti - 4] === smp ? hex(C.white) : hex(tc, smp === t.sample ? 1 : DIM)); }
        title += ` · SAMPLE PAGE ${pg + 1}`;
      } else {
        const heldNotes = p.held != null ? (pt.steps[p.held]?.notes || []).map(n => n.n) : null, tie = p.held != null && pt.steps[p.held]?.tie;
        const sounding = live?.playing && kind === 'synth' ? live.notes?.[ti] : null; // UG p38: the pad lights white while the note sounds
        const pale = mix(tc, C.white, 0.85); // root-note pads are a paler shade of the track colour (UG p26); on hardware they read almost white
        for (let i = p.expand ? 0 : 16; i < 32; i++) {
          const n = keyNote(s, p, i); if (n == null) continue;
          pads[i] = heldNotes?.includes(n) ? hex(tie ? C.orange : C.red) : sounding?.includes(M.toMidi(s, n)) ? hex(C.white) : hex(((n % 12) + 12) % 12 === 0 ? pale : tc, 0.9);
        }
        if (p.expand) title += ' · EXPAND';
        title += ` · OCTAVE ${t.octave >= 0 ? '+' : ''}${t.octave}`;
      }
      break;
    case 'velocity': { // notes on one step may differ: bright up to the lowest velocity, dim on up to the highest (UG p44)
      const vs = kind === 'drum' ? (st?.hits ? [st.v] : []) : (st?.notes || []).map(n => n.v), vmin = vs.length ? Math.min(...vs) : 0, vmax = vs.length ? Math.max(...vs) : 0;
      for (let i = 0; i < 16; i++) { const top = VEL_TABLE[i], below = VEL_TABLE[i - 1] || 0; lo(i, vmin >= top ? hex(C.sand) : (vmax > below) ? hex(C.sand, DIM) : null); }
      title += selStep != null ? ` · STEP ${selStep + 1} · ${vmin || '-'}${vmax !== vmin ? '-' + vmax : ''}${p.fixedVel ? ' · FIXED' : ''}` : ' · PICK A STEP';
      break;
    }
    case 'gate':
      if (kind === 'drum') { for (let i = 0; i < 6; i++) lo(i, hex(tc, st?.hits >> i & 1 ? 1 : DIM)); title = `${TRACKS[ti].name.toUpperCase()} · MICRO STEP`; }
      else { const g = st?.notes[0]?.g || 0, full = Math.floor(g / TICKS), rem = g % TICKS; for (let i = 0; i < 16; i++) lo(i, i < full ? hex(C.sand) : i === full && rem ? hex(C.sand, 0.2 + 0.13 * rem) : null); title += selStep != null ? ` · STEP ${selStep + 1} · ${+(g / TICKS).toFixed(2)} STEPS` : ' · PICK A STEP'; }
      break;
    case 'micro': {
      const notes = st?.notes || [], on = i => !p.selNotes?.length || p.selNotes.includes(i), ms = new Set(notes.filter((_, i) => on(i)).map(n => n.m));
      for (let i = 0; i < 6; i++) lo(i, hex(tc, ms.has(i) ? 1 : DIM));
      lo(7, hex(C.orange, st?.tie ? 1 : DIM)); notes.forEach((_, i) => lo(8 + i, hex(tc, on(i) ? 1 : DIM)));
      break;
    }
    case 'prob': { // near-white at pad 17 deepening to the track colour at pad 24 (UG p47; measured on hardware)
      const pr = st && stepHasData(st) ? st.prob : 0; for (let i = 0; i < 8; i++) lo(i, i < pr ? hex(mix(C.white, tc, i / 7)) : null);
      title += selStep != null ? ` · STEP ${selStep + 1} · ${pr * 12.5}%` : ' · PICK A STEP'; break;
    }
    case 'settings':
      // sync-rate row warm yellow, direction pads lilac; the selected one bright (measured on hardware; UG p53 figure)
      for (let i = 0; i < 8; i++) lo(i, hex(C.warm, i === pt.rate ? 1 : DIM)); for (let i = 0; i < 4; i++) lo(12 + i, hex(C.lilac, i === pt.dir ? 1 : DIM));
      title += ` · ${pt.start + 1}-${pt.end + 1} · ${RATES[pt.rate].name} · ${M.DIRS[pt.dir].toUpperCase()}`;
      break;
    case 'patterns':
      for (let col = 0; col < 8; col++) for (let r = 0; r < 4; r++) {
        const row = r + p.patPage * 4, tt = s.tracks[col], inChain = row >= tt.chain[0] && row <= tt.chain[1], lp = live?.playing ? live.positions?.[col] : null;
        const playing = lp ? lp.pattern === row : row === tt.chain[0];
        pads[r * 8 + col] = p.viewLock && p.viewPat?.[col] === row ? hex(C.white) // the viewed pattern is white under View Lock (UG p80)
          : hex(C.track[col], playing && inChain ? 1 : inChain ? 0.65 : tt.patterns[row].steps.some(stepHasData) ? 0.3 : 0.1);
      }
      title = `PATTERNS ${p.patPage * 4 + 1}-${p.patPage * 4 + 4}${p.viewLock ? ' · VIEW LOCK' : ''}`;
      break;
    case 'mixer':
      for (let i = 0; i < 8; i++) pads[i] = hex(C.track[i], s.tracks[i].mute ? DIM : 1);
      // Scenes (UG p81-84): green while it is the selected scene and the patterns still match it, white = stored,
      // gold while Shift is held. An unstored scene is Pattern 1 on every track.
      for (let i = 0; i < 16; i++) {
        const stored = !!s.scenes[i], inChain = s.sceneChain && i >= s.sceneChain[0] && i <= s.sceneChain[1], cur = i === s.scene;
        lo(i, p.shift ? hex(C.gold, stored ? 1 : DIM) : inChain || (cur && sceneMatches(s, i)) ? hex(C.green) : stored ? hex(C.white) : cur ? hex(C.white, 0.45) : hex(C.dimBlue)); // empty scenes read dim blue on hardware
      }
      title = `MIXER · ${p.mixerMode.toUpperCase()}`;
      break;
    case 'fx':
      for (let i = 0; i < 16; i++) pads[i] = hex(C.peach, i === s.fx.delay ? 1 : DIM); for (let i = 0; i < 8; i++) lo(i, hex(C.cream, i === s.fx.reverb ? 1 : DIM));
      lo(8, hex(C.white, s.fx.bypass ? DIM : 1));
      title = `FX${s.fx.bypass ? ' OFF' : ''} · DELAY ${s.fx.delay + 1} ${M.DELAYS[s.fx.delay].toUpperCase()} · REVERB ${s.fx.reverb + 1} ${M.REVERBS[s.fx.reverb].toUpperCase()} · KNOBS = ${p.fxMode.toUpperCase()} SEND`;
      break;
    case 'sidechain': {
      const cur = s.sidechain[p.scTarget ? 'synth2' : 'synth1'];
      for (let d = 0; d < 4; d++) pads[4 + d] = hex(C.track[4 + d], d === cur.source ? 1 : DIM);
      ['synth1', 'synth2'].forEach((k, r) => { const sc = s.sidechain[k]; lo(r * 8, hex(C.red, sc.preset === 0 ? 1 : DIM)); for (let i = 1; i < 8; i++) lo(r * 8 + i, hex(C.track[r], sc.preset === i ? 1 : DIM)); });
      title = `SIDE CHAIN · ${p.scTarget ? 'SYNTH 2' : 'SYNTH 1'} · SOURCE DRUM ${cur.source + 1} · PRESET ${cur.preset || 'OFF'}`;
      break;
    }
    case 'scales': { // notes of the scale bright, others dim, the root a darker blue (UG p32)
      const key = (i, pc) => { pads[i] = pc === s.root ? hex(C.deepBlue) : hex(C.blue, SCALES[s.scale].iv.includes(((pc - s.root) % 12 + 12) % 12) ? 1 : DIM); };
      [[1, 1], [2, 3], [4, 6], [5, 8], [6, 10]].forEach(([i, pc]) => key(i, pc)); [0, 2, 4, 5, 7, 9, 11].forEach((pc, i) => key(8 + i, pc));
      for (let i = 0; i < 16; i++) lo(i, hex(C.track[0], i === s.scale ? 1 : DIM));
      title = `SCALES · ${['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][s.root]} ${SCALES[s.scale].name.toUpperCase()}`;
      break;
    }
    case 'preset': {
      const cur = kind === 'synth' ? t.patch : kind === 'drum' ? t.sample : t.patch, n = kind === 'midi' ? 8 : 32;
      const base = kind === 'synth' ? patchBase() : kind === 'drum' ? sampleBase() : 0;
      for (let i = 0; i < n; i++) { const k = base + p.presetPage * 32 + i; pads[i] = k === cur ? hex(C.white) : hex(kind === 'midi' ? C.blue : tc, 0.45); }
      title = `${TRACKS[ti].name.toUpperCase()} · PRESET · PAGE ${p.presetPage + 1}`;
      break;
    }
    case 'projects': for (let i = 0; i < 32; i++) { const k = p.projPage * 32 + i; pads[i] = k === p.slot ? hex(C.white) : hex(C.blue, live?.slots?.[k] ? 1 : DIM); } title = `PROJECTS · PAGE ${p.projPage + 1}${p.saveArmed ? ' · PICK A SLOT TO SAVE' : ''}`; break;
    case 'tempo': tempoDigits(pads, s.tempo); title = `TEMPO ${s.tempo} BPM · SWING ${s.swing}`; break;
  }
  // buttons
  const b = {}, on = (id, c) => { b[id] = c; };
  TRACKS.forEach((x, i) => on(x.id, hex(C.track[i], i === ti ? 1 : 0.18)));
  on('note', p.view === 'note' ? hex(p.expand ? C.gold : tc) : null); on('velocity', p.shift ? hex(p.fixedVel ? C.green : C.red) : p.view === 'velocity' ? hex(tc) : null);
  on('gate', p.view === 'gate' || p.view === 'micro' ? hex(p.view === 'micro' ? C.gold : tc) : null); on('settings', p.view === 'settings' || p.view === 'prob' ? hex(p.view === 'prob' ? C.gold : tc) : null);
  for (const v of ['scales', 'preset', 'tempo']) on(v, p.view === v ? hex(C.white) : null);
  for (const v of ['mixer', 'projects']) on(v, p.view === v ? hex(C.viewBlue) : null); // Mixer, FX and Projects light blue on hardware
  on('patterns', p.shift ? hex(p.viewLock ? C.green : C.red) : p.view === 'patterns' ? hex(C.white) : null);
  on('fx', p.view === 'fx' ? hex(C.viewBlue) : p.view === 'sidechain' ? hex(C.gold) : null);
  on('page', pt.end > 15 ? hex(page ? C.orange : C.blue) : hex(C.blue, DIM)); on('shift', p.shift ? hex(C.white) : null);
  on('clear', p.shift ? hex(p.click ? C.green : C.red, p.click ? 1 : DIM) : p.clear ? hex(C.red) : null); // with Shift: Click on = bright green, off = dim red (UG p87)
  on('duplicate', p.dup ? hex(C.green) : null); on('save', p.saveArmed ? hex(C.white) : null);
  on('rec', p.shift ? hex(p.recQuant ? C.green : C.red, 0.8) : p.rec ? hex(C.red) : null); on('play', p.playing ? hex(C.green) : null);
  on('up', p.octRed === 'up' ? hex(C.red) : null); on('down', p.octRed === 'down' ? hex(C.red) : null);
  if (p.view === 'mixer') { on('down', p.mixerMode === 'level' ? hex(C.white) : null); on('up', p.mixerMode === 'pan' ? hex(C.white) : null); } // ▼ lit in Level mode, ▲ in Pan mode (UG p89)
  // knob LEDs
  const kn = Array.from({ length: 8 }, (_, k) => {
    if (p.view === 'mixer') { // pan: white at centre, blue to the left, pink to the right, brighter with distance (UG p89)
      if (p.mixerMode === 'level') return hex(C.track[k], 0.25 + 0.75 * s.tracks[k].level / 127);
      const pan = s.tracks[k].pan; return Math.abs(pan) < 0.02 ? hex(C.white) : hex(pan < 0 ? C.blue : C.pink, 0.3 + 0.7 * Math.abs(pan));
    }
    if (p.view === 'fx') return hex(p.fxMode === 'delay' ? C.peach : C.cream);
    if (p.view === 'tempo') return k === 0 ? hex(C.blue) : k === 1 ? hex(C.orange) : null;
    return kind === 'midi' || (kind === 'drum' && k % 2 === 0) ? null : hex(tc);
  });
  return { pads, buttons: b, knobLeds: kn, title };
}
// The digits of the Tempo View, 3 columns x 4 rows each, as drawn in the User Guide (p85).
const GLYPH = { 0: '111101101111', 1: '010010010010', 2: '011001010011', 3: '111011001111', 4: '100101111001', 5: '011010001011', 6: '010010011011', 7: '011001001001', 8: '111111101111', 9: '011011001001' };
function tempoDigits(pads, bpm) {
  const str = String(bpm).padStart(3, ' ');
  const put = (ch, x0, w, c) => { if (ch === ' ') return; const g = GLYPH[ch]; for (let r = 0; r < 4; r++) for (let x = 0; x < w; x++) if (g[r * 3 + (w === 2 ? x + 1 : x)] === '1') pads[r * 8 + x0 + x] = c; };
  put(str[0], 0, 2, hex(C.blue)); put(str[1], 2, 3, hex(C.white)); put(str[2], 5, 3, hex(C.blue)); // hundreds in columns 1-2, tens and units three columns each
}
// Text picture of the grid for MCP: one character per pad.
export function gridText(s, p, live) {
  const L = leds(s, p, live), ch = c => { if (!c) return '.'; const r = parseInt(c.slice(1, 3), 16), g = parseInt(c.slice(3, 5), 16), b = parseInt(c.slice(5, 7), 16), mx = Math.max(r, g, b); if (mx < 90) return 'o'; if (r > 200 && g > 200 && b > 200) return 'W'; if (r > 200 && g < 100 && b < 100) return 'R'; return '#'; };
  const rows = [0, 1, 2, 3].map(r => L.pads.slice(r * 8, r * 8 + 8).map(ch).join(' '));
  return `${L.title}\n${rows.join('\n')}\n(. off, o dim, # lit, W white, R red; pads numbered 1-32 left to right, top to bottom)`;
}
