// Shared fixture: the pattern from the tutorial video plus a Synth 2 chord part.
import * as M from '../core/model.js';
export function demoProject() {
  const s = M.newProject('demo'); M.setProject(s, { tempo: 108, root: 'A' });
  M.setPattern(s, { track: 'drum1', drum: 'x---x---x---x---' }); M.setPattern(s, { track: 'drum2', drum: '----x-------x---' }); M.setPattern(s, { track: 'drum3', drum: '--x---x---x---x-' });
  M.setPattern(s, { track: 'synth1', steps: [[1, 'A2'], [4, 'A2'], [7, 'C3'], [9, 'A2'], [11, 'E3'], [12, 'D3'], [15, 'C3']].map(([step, n]) => ({ step, notes: [n] })) });
  M.setPattern(s, { track: 'synth2', steps: [{ step: 1, notes: ['A3', 'C4', 'E4'], gate: 8 }, { step: 9, notes: ['G3', 'B3', 'D4'], gate: 8 }] });
  M.setTrack(s, { track: 'synth2', reverb: 60, delay: 30 });
  return s;
}
