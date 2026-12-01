#!/usr/bin/env node
// MCP server (stdio, JSON-RPC 2.0, newline-delimited). A thin client of the daemon: it starts the daemon
// if needed and forwards each tool call to it. No dependencies.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import readline from 'node:readline';

const ROOT = path.dirname(fileURLToPath(import.meta.url)), PORT = Number(process.env.CIRCUIT_SIM_PORT) || 4180, BASE = `http://127.0.0.1:${PORT}`;
async function ping() { try { const r = await fetch(BASE + '/api/ping', { signal: AbortSignal.timeout(800) }); return (await r.json()).app === 'circuit-sim'; } catch { return false; } }
async function ensureDaemon() {
  if (await ping()) return;
  spawn(process.execPath, [path.join(ROOT, 'daemon.mjs')], { detached: true, stdio: 'ignore', cwd: ROOT }).unref();
  for (let i = 0; i < 40; i++) { await new Promise(r => setTimeout(r, 150)); if (await ping()) return; }
  throw new Error(`Could not start the simulator daemon on port ${PORT}`);
}
async function call(name, args) {
  await ensureDaemon();
  const r = await fetch(BASE + '/api/cmd', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, args }) }), j = await r.json();
  if (!j.ok) throw new Error(j.error);
  return typeof j.result === 'string' ? j.result : JSON.stringify(j.result, null, 1);
}
const track = { type: 'string', description: 'synth1, synth2, midi1, midi2, drum1, drum2, drum3 or drum4' };
const pattern = { type: 'integer', minimum: 1, maximum: 8, description: 'Pattern 1-8. Default: the first pattern of the track\'s current chain.' };
const stepProps = {
  step: { type: 'integer', minimum: 1, maximum: 32 },
  notes: { type: 'array', description: 'Synth/MIDI: up to 6 notes, each a name ("A2", "C#3") or MIDI number, or {note, vel, gate, micro}. [] removes the notes.', items: {} },
  vel: { type: 'number', description: 'Velocity 1-127 (default 96)' }, gate: { type: 'number', description: 'Synth note length in steps, 1/6 to 16 (default 1)' },
  micro: { description: 'Synth: delay 0-5 sixths of a step. Drum: array of positions 1-6 that fire within the step, e.g. [1,3,5].' },
  prob: { type: 'number', description: 'Chance the step plays: percent (12.5-100)' }, tie: { type: 'boolean', description: 'Tie into the next step (no retrigger of the same pitch)' },
  hit: { type: 'boolean', description: 'Drum: true adds a hit, false removes it' }, sample: { type: ['integer', 'null'], description: 'Drum: use this sample (0-63) on this step only' },
  clear: { type: 'boolean' },
};
const TOOLS = [
  ['get_state', 'Read the whole project as compact text: tempo, scale, each track\'s sound, mix and patterns, loop length. Call this first.', {}],
  ['list_sounds', 'List synth patches, drum samples, macro meanings, scales, FX presets.', {}],
  ['new_project', 'Start an empty project (discards the current one unless saved).', { name: { type: 'string' }, tempo: { type: 'number' }, swing: { type: 'number' }, scale: { type: 'string' }, root: { type: 'string' } }],
  ['set_project', 'Set tempo (40-240), swing (20-80, 50 = none), scale (name) and root (C..B). Scale/root apply to both synths and are non-destructive.', { name: { type: 'string' }, tempo: { type: 'number' }, swing: { type: 'number' }, scale: { type: 'string' }, root: { type: 'string' }, seed: { type: 'integer', description: 'Seed for probability/random order, for reproducible renders' } }],
  ['set_pattern', 'Write a whole pattern in one call (replaces its notes). Drums: drum:"x---x---x---x---" (x hit, X accent, o ghost, - rest; 16 or 32 chars). Any track: steps:[{step, notes, vel, gate, ...}]. Also sets length/start/end, rate and dir.',
    { track, pattern, drum: { type: 'string' }, steps: { type: 'array', items: { type: 'object', properties: stepProps, required: ['step'] } }, replace: { type: 'boolean', description: 'false = keep existing notes and only apply the given steps/settings' }, length: { type: 'integer', minimum: 1, maximum: 32 }, start: { type: 'integer' }, end: { type: 'integer' }, rate: { type: 'string', description: '1/4, 1/4T, 1/8, 1/8T, 1/16 (default), 1/16T, 1/32, 1/32T' }, dir: { type: 'string', description: 'forwards, reverse, ping-pong, random' }, clear: { type: 'boolean' } }, ['track']],
  ['set_step', 'Edit one step without touching the rest of the pattern.', { track, pattern, ...stepProps }, ['track', 'step']],
  ['set_automation', 'Per-step macro automation for a pattern: values[i] is the macro position (0..1) from step i+1 on, null = no change at that step.', { track, pattern, macro: { type: 'integer', minimum: 1, maximum: 8 }, values: { type: 'array', items: { type: ['number', 'null'] } }, clear: { type: 'boolean' } }, ['track', 'macro']],
  ['set_track', 'Set a track\'s sound and mix: patch (synth 0-127), sample (drum 0-63), octave, level (0-127, 100 = unity), pan (-1..1), mute, reverb/delay send (0-127), macros {"5":0.4} (0..1, null = patch default). sampler {sample:64-127, root:"F1"} turns a synth or MIDI track into a sample instrument (the imported sample is played at the pitch of each note; root = the note it sounds at, detected on import if left out); sampler:null goes back to the patch.',
    { track, patch: { type: 'integer' }, sample: { type: 'integer' }, octave: { type: 'integer' }, level: { type: 'number' }, pan: { type: 'number' }, mute: { type: 'boolean' }, reverb: { type: 'number' }, delay: { type: 'number' }, macros: { type: 'object' }, sampler: { type: ['object', 'null'] } }, ['track']],
  ['set_fx', 'Choose the shared reverb preset (1-8) and delay preset (1-16).', { reverb: { type: 'integer' }, delay: { type: 'integer' } }],
  ['set_sidechain', 'Duck a synth on each hit of a drum track. preset 0 = off, 1-7 = deeper.', { target: { type: 'string', description: 'synth1 or synth2' }, source: { type: 'string', description: 'drum1-drum4' }, preset: { type: 'integer', minimum: 0, maximum: 7 } }, ['target']],
  ['set_master', 'Master filter (-1 = full low-pass, 0 = off, 1 = full high-pass), volume (0..1), compressor on/off.', { filter: { type: 'number' }, volume: { type: 'number' }, compressor: { type: 'boolean' } }],
  ['set_chain', 'Make a track play patterns from..to in order (contiguous). to omitted = just that pattern.', { track, from: { type: 'integer' }, to: { type: 'integer' } }, ['track', 'from']],
  ['copy_pattern', 'Copy a pattern to another slot (and optionally another track of the same kind).', { track, from: { type: 'integer' }, to: { type: 'integer' }, toTrack: { type: 'string' } }, ['track', 'from', 'to']],
  ['scene', 'Scenes store every track\'s current chain. store:N saves the current chains as scene N; select:N recalls it; from/to plays scenes in sequence (a song arrangement); clear:N.', { store: { type: 'integer' }, select: { type: 'integer' }, from: { type: 'integer' }, to: { type: 'integer' }, clear: { type: 'integer' } }],
  ['press', 'Operate the front panel exactly like the hardware. events: button names (scales, down, up, page, tempo, clear, duplicate, save, projects, shift, preset, synth1..drum4, patterns, note, velocity, gate, settings, mixer, fx, rec, play), "pad:N" (1-32), "hold:<x>" / "release:<x>", "knob:N=0..1", "master:filter=0..1". Returns the resulting grid as text.', { events: { type: 'array', items: {} } }, ['events']],
  ['get_grid', 'Text picture of the 4x8 pad grid in the current view.', {}],
  ['focus_bar', 'Simulator addition: show and edit one bar (pattern 1-8) on all tracks at once, and optionally loop only that bar in the page for audition. The loop does not change the project or exports. bar:null follows playback again.', { bar: { type: ['integer', 'null'], description: '1-8, or null to follow playback' }, loop: { type: 'boolean', description: 'Loop the chosen bar in the page' } }],
  ['transport', 'Start or stop playback in the open browser page (http://localhost:4180).', { action: { type: 'string', enum: ['play', 'stop'] } }, ['action']],
  ['render', 'Render the project to exports/<name>.flac (or wav) at 44.1 kHz and return measurements (peak, integrated loudness, band balance, per-track share, loop seam). loop:true (default) renders one full cycle that loops seamlessly; loop:false renders once from the start with a tail.',
    { name: { type: 'string' }, format: { type: 'string', enum: ['flac', 'wav'] }, bits: { type: 'integer', enum: [16, 24] }, loop: { type: 'boolean' }, beats: { type: 'number', description: 'Override the length in beats' }, tail: { type: 'number', description: 'Seconds of tail when loop is false' }, lufs: { type: 'number', description: 'Normalise to this integrated loudness with one constant gain. For example -20.' } }],
  ['import_pack', 'Import a Circuit Tracks pack file (.circuittrackspack) from disk: its 128 patches are decoded and its 64 samples replace the built-in kit. Stored locally only.', { file: { type: 'string', description: 'Absolute path of the pack file' } }, ['file']],
  ['import_sample', 'Put one audio file (wav, flac, mp3, ...) on a drum sample number 64-127 so drum tracks can play it. Without a pack a local bank "My samples" is started. Stored locally only.', { file: { type: 'string', description: 'Absolute path of the audio file' }, slot: { type: 'integer', description: '64-127; default: the first free slot' }, name: { type: 'string' }, replace: { type: 'boolean', description: 'Allow replacing a slot that is in use' } }, ['file']],
  ['remove_pack', 'Go back to the built-in sounds (the imported pack is kept aside).', {}],
  ['describe_patch', 'Show a synth patch in detail: oscillators, filter, envelopes, modulation, and what each of the 8 macros moves.', { patch: { type: 'integer', description: '0-127; default: the patch of `track`' }, track }],
  ['check_project', 'Check the current project for things that will sound wrong or not as written: timing of every event against its stored step, notes cut off by the 6-voice limit, chords on a monophonic patch, notes moved by the scale, silent or muted tracks with data, missing pack sounds, limiter overload. Run it after composing.', { render: { type: 'boolean', description: 'Also render one cycle and inspect the audio (default true)' } }],
  ['list_projects', 'List the read-only library projects and the locally saved ones.', {}],
  ['save_project', 'Save the current project as a NEW project. Existing projects are never overwritten: the name must not be in use (library or saved).', { name: { type: 'string' }, note: { type: 'string', description: 'Optional one-line description shown in the sidebar' } }, ['name']],
  ['load_project', 'Load a project by name (saved or library).', { name: { type: 'string' } }, ['name']],
  ['batch', 'Run several commands in order in one call: commands:[{name, args}]. Use it to write a whole arrangement at once.', { commands: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, args: { type: 'object' } }, required: ['name'] } } }, ['commands']],
].map(([name, description, properties, required = []]) => ({ name, description, inputSchema: { type: 'object', properties, required } }));

const out = o => process.stdout.write(JSON.stringify(o) + '\n');
let queue = Promise.resolve(); // handle messages strictly in order
readline.createInterface({ input: process.stdin }).on('line', line => { queue = queue.then(() => handle(line)); });
async function handle(line) {
  let msg; try { msg = JSON.parse(line); } catch { return; }
  const { id, method, params } = msg, reply = result => id !== undefined && out({ jsonrpc: '2.0', id, result });
  try {
    if (method === 'initialize') reply({ protocolVersion: params?.protocolVersion || '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'circuit-sim', version: '0.1.0' }, instructions: `Circuit Tracks simulator. The user can watch and play it at http://localhost:${PORT}. Compose with set_project / set_pattern / set_track / batch, check with get_state, export with render.` });
    else if (method === 'ping') reply({});
    else if (method === 'tools/list') reply({ tools: TOOLS });
    else if (method === 'tools/call') {
      try { reply({ content: [{ type: 'text', text: await call(params.name, params.arguments || {}) }] }); }
      catch (e) { reply({ content: [{ type: 'text', text: `Error: ${e.message}` }], isError: true }); }
    } else if (id !== undefined) out({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
  } catch (e) { if (id !== undefined) out({ jsonrpc: '2.0', id, error: { code: -32603, message: e.message } }); }
}
