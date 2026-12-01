// In-page guide: explains the current view, explains whatever control the pointer is on, and runs
// step-by-step lessons that advance when the user actually does the step (checked against the live state).
import { TRACKS, RATES, DIRS, stepHasData, REVERBS, DELAYS } from '../core/model.js';
import { SCALES } from '../core/scales.js';

// Language of the guide: 'en' or 'zh' (Traditional Chinese). Every text is written as a pair, so both languages
// share one copy of the logic that decides what to say.
let lang = 'en';
export const setLang = l => { lang = l === 'zh' ? 'zh' : 'en'; };
export const getLang = () => lang;
const t = (zh, en) => lang === 'zh' ? zh : en;

const TR = ['Synth 1', 'Synth 2', 'MIDI 1', 'MIDI 2', 'Drum 1', 'Drum 2', 'Drum 3', 'Drum 4'];
// id -> [[zh, en] what a press does, [zh, en] what Shift + press does]
const BUTTONS_TEXT = {
  scales: [['打開 Scales 畫面：上兩列選根音（鋼琴排列），下兩列選 16 種音階。音階套用在兩個 synth 上，隨時可改、不會破壞已錄的音。', 'Opens the Scales view: the top two rows pick the root note (laid out like a piano), the bottom two rows pick one of 16 scales. The scale applies to the synths; change it any time, recorded notes are not lost.'], ''],
  down: [['Synth 的 Note 畫面：鍵盤降一個八度。鼓的 Note 畫面、Preset、Patterns、Projects：下一頁。Mixer：旋鈕切到 pan。', 'Synth Note view: keyboard down one octave. Drum Note view, Preset, Patterns, Projects: next page. Mixer: knobs switch to pan.'], ['Shift + ▼：把這個 pattern 裡所有音降一個八度。', 'Shift + ▼: moves every note in this pattern down one octave.']],
  up: [['Synth 的 Note 畫面：鍵盤升一個八度。有分頁的畫面：上一頁。Mixer：旋鈕切回音量。按住 ▼ 再按 ▲ 可回到 patch 預設的八度。', 'Synth Note view: keyboard up one octave. Views with pages: previous page. Mixer: knobs back to level. Hold ▼ and press ▲ to return to the patch\'s default octave.'], ['Shift + ▲：把這個 pattern 裡所有音升一個八度。', 'Shift + ▲: moves every note in this pattern up one octave.']],
  page: [['把 pattern 從 16 步延長到 32 步；延長後再按可在第 1–16 步與第 17–32 步之間切換。', 'Extends the pattern from 16 to 32 steps; after that, switches between steps 1–16 and 17–32.'], ['按住 Duplicate 再按：延長並把前 16 步複製到後 16 步。按住 Clear 再按：縮回 16 步。', 'With Duplicate held: extend and copy steps 1–16 into 17–32. With Clear held: back to 16 steps.']],
  tempo: [['打開 Tempo 畫面：pad 顯示 BPM 數字。旋鈕 1 調速度（40–240），旋鈕 2 調 swing（20–80，50 是不搖擺）。', 'Opens the Tempo view: the pads show the BPM. Knob 1 sets the tempo (40–240), knob 2 the swing (20–80; 50 = straight).'], ['Shift + 連按三下以上：用敲的方式設定速度（Tap tempo）。', 'Shift + three or more taps: tap tempo.']],
  clear: [['按住它，再點要清除的東西：一步、一個 pattern、一個 scene。按住它再轉旋鈕：清除那顆旋鈕的 automation。（用滑鼠時點一下是按住，再點一下放開）', 'Hold it and click what to clear: a step, a pattern or a scene. Hold it and turn a knob: clears that knob\'s automation. (With the mouse, one click holds it, the next click releases it.)'], ['Shift + Clear：開關節拍器。', 'Shift + Clear: metronome on / off.']],
  duplicate: [['按住它，先點來源、再點目的地：複製一步、一個 pattern 或一個 scene。', 'Hold it, click the source, then the destination: copies a step, a pattern or a scene.'], ['Shift + Duplicate：Mutate，把這個 pattern 的音隨機換到別的步上（不能復原）。', 'Shift + Duplicate: Mutate, moves this pattern\'s notes to random other steps (cannot be undone).']],
  save: [['按兩下：存到目前的專案格（實機的存檔方式）。想保留成有名字的專案，用左側的 Save as new。', 'Press twice: saves into the current project slot (the device\'s way of saving). To keep a named project, use Save as new on the left.'], ''],
  projects: [['打開 Projects 畫面：64 個專案格（兩頁）。白色是目前的，亮藍是有存東西的。點一格載入。', 'Opens the Projects view: 64 project slots on two pages. White = current, bright blue = holds a project. Click one to load it.'], ''],
  shift: [['修飾鍵：和其他按鈕一起用，叫出按鈕下方小字寫的第二功能。用滑鼠時點一下是按住，再點一下放開；也可以按住鍵盤的 Shift。', 'Modifier: with another button it gives the second function printed under that button. With the mouse, one click holds it and the next releases it; or hold the keyboard Shift key.'], ''],
  preset: [['打開 Preset 畫面：synth 軌選 patch（4 頁各 32 個），鼓軌選取樣。點 pad 會試聽並選用。也可以用面板下方的 Sound 選單依名稱選。', 'Opens the Preset view: patches for a synth track (4 pages of 32), samples for a drum track. Clicking a pad auditions and selects it. You can also choose by name in the Sound menu below the panel.'], ''],
  patterns: [['打開 Patterns 畫面：每一直行是一軌，每一橫列是一個 pattern。點一格讓那軌改播那個 pattern（等目前的播完才切）。按住第一格再點最後一格可以把連續的 pattern 串成 chain。', 'Opens the Patterns view: each column is a track, each row a pattern. Click a pad to make that track play that pattern (it switches when the current one ends). Hold the first pad and click the last to chain the patterns in between.'], ['Shift + Patterns：View Lock，畫面固定顯示你選的 pattern，不跟著播放跳。', 'Shift + Patterns: View Lock, the display stays on the pattern you chose instead of following playback.']],
  note: [['回到 Note 畫面：上兩列是 16 個步，下兩列是鍵盤（synth）或 16 個取樣（鼓）。', 'Back to the Note view: the top two rows are the 16 steps, the bottom two rows a keyboard (synth) or 16 samples (drum).'], ['再按一次或 Shift + Note：Expand。Synth 變成四個八度的大鍵盤；鼓變成最下面四格各打一軌鼓。', 'Press again or Shift + Note: Expand. A synth becomes a four-octave keyboard; for drums, the bottom four pads play one drum track each.']],
  velocity: [['Velocity 畫面：選一步，下兩列的長條是它的力度（每格 8，最大 127）。播放時長條會跟著目前的步。', 'Velocity view: select a step; the bar in the bottom two rows is its velocity (8 per pad, up to 127). During playback the bar follows the current step.'], ['Shift + Velocity：固定力度（之後輸入的音一律 96）。', 'Shift + Velocity: fixed velocity (notes entered from now on are 96).']],
  gate: [['Gate 畫面：選一步，下兩列亮幾格就是音長幾步（最多 16）。再按最亮那格可以每次縮短 1/6 步。鼓軌在這裡是微步：一步之內打幾下。', 'Gate view: select a step; the number of lit pads in the bottom rows is the note length in steps (up to 16). Click the brightest pad again to shorten by 1/6 step each time. On a drum track this is micro steps: how many hits within one step.'], ['再按一次或 Shift + Gate（synth）：Micro Step，把音在一步之內往後挪，或設定 tie（連到下一個同音高的音不重新起音）。', 'Press again or Shift + Gate (synth): Micro Step, delays a note within its step, or sets a tie (joins the next note of the same pitch without a new attack).']],
  settings: [['Pattern Settings 畫面：上兩列點一格設定 pattern 的終點（按住 Shift 設起點）。第三列選速率（1/4 到 1/32T），最下面右邊四格選方向：順向、反向、來回、隨機。', 'Pattern Settings view: click a pad in the top two rows to set where the pattern ends (with Shift: where it starts). Row 3 picks the rate (1/4 to 1/32T); the four pads at the bottom right pick the direction: forward, reverse, ping-pong, random.'], ['再按一次或 Shift：Probability，設定每一步出現的機率（8 格 = 100%，1 格 = 12.5%）。', 'Press again or with Shift: Probability, the chance each step plays (8 pads = 100%, 1 pad = 12.5%).']],
  mixer: [['Mixer 畫面：第一列 8 格是各軌的靜音開關。下兩列是 16 個 scene。8 顆旋鈕是各軌音量（按 ▼ 切到 pan）。', 'Mixer view: the 8 pads of row 1 mute the tracks. The bottom two rows are 16 scenes. The 8 knobs are the track levels (▼ switches them to pan).'], ['按住 Shift 再點 scene 格：把目前各軌播的 pattern 存成那個 scene。', 'Hold Shift and click a scene pad: stores the patterns each track is playing as that scene.']],
  fx: [['FX 畫面：上兩列 16 個 delay preset，第三列 8 個 reverb preset，左下角那格是效果總開關。8 顆旋鈕是各軌送到「你最後點的那種效果」的量。', 'FX view: 16 delay presets in the top two rows, 8 reverb presets in row 3, and the effects on / off switch at the bottom left. The 8 knobs set how much of each track goes to the effect you clicked last.'], ['再按一次或 Shift + FX：Side Chain，讓某個鼓每打一下就把 synth 壓小聲（抽吸感）。', 'Press again or Shift + FX: Side Chain, each hit of a chosen drum ducks the synths (the pumping effect).']],
  rec: [['錄音模式：播放中按鍵盤或取樣 pad，音會被錄進目前那一步；轉旋鈕會錄成 automation。再按一次離開。', 'Record mode: while playing, keys and sample pads you press are recorded into the current step; turning a knob records automation. Press again to leave.'], ['Shift + Rec：切換錄音量化（綠 = 對齊到步，紅 = 保留你按的時間點）。', 'Shift + Rec: record quantise (green = snap to the step, red = keep your exact timing).']],
  play: [['開始／停止。開始時一律從頭播。空白鍵也可以。', 'Start / stop. Always starts from the top. The space bar works too.'], ['Shift + Play：從上次停下的地方繼續。', 'Shift + Play: continue from where it stopped.']],
};
TRACKS.forEach(tr => { BUTTONS_TEXT[tr.id] = [tr.kind === 'synth'
  ? [`選擇 ${tr.name} 這一軌，並回到 Note 畫面。下兩列是鍵盤。` + (tr.midi ? '在這個模擬器裡，MIDI 軌是額外的 synth 軌，會發聲（實機上只把音符送給外部樂器）。' : ''), `Selects the ${tr.name} track and returns to the Note view. The bottom two rows are a keyboard.` + (tr.midi ? ' In this simulator a MIDI track is an extra synth track that makes sound (on the device it only sends notes to external instruments).' : '')]
  : [`選擇 ${tr.name} 這一軌，並回到 Note 畫面。下兩列是 16 個取樣。`, `Selects the ${tr.name} track and returns to the Note view. The bottom two rows are 16 samples.`], '']; });
// BUTTON_HELP[id] -> [what a press does, what Shift + press does], in the current language
export const BUTTON_HELP = new Proxy(BUTTONS_TEXT, { get: (o, k) => o[k] && o[k].map(p => Array.isArray(p) ? t(...p) : p) });

const stepWord = (snap, si) => { const tk = snap.state.tracks[snap.panel.track], p = tk.patterns[tk.chain[0]]; return stepHasData(p.steps[si]) ? t('（這一步有音）', '(has notes)') : t('（這一步是空的）', '(empty)'); };
const DIR_NAMES = () => t(['順向', '反向', '來回', '隨機'], ['forward', 'reverse', 'ping-pong', 'random']);
// What the 32 pads mean in the current view: [short title, lines]
export function viewHelp(snap) {
  const p = snap.panel, kind = TRACKS[p.track].kind, name = TR[p.track];
  const steps = t('上兩列：這個 pattern 的 16 個步。亮藍 = 有音，暗藍 = 空的，白色 = 目前播到的位置（錄音中是紅色）。', 'Top two rows: the 16 steps of this pattern. Bright blue = has notes, dark blue = empty, white = the step playing now (red while recording).');
  switch (p.view) {
    case 'note':
      if (p.expand) return [`${name} · Note (Expand)`, kind === 'drum' ? [t('最下面右邊四格分別打 Drum 1–4，可以一次用手打四種鼓。再按 Note 回到一般畫面。', 'The four pads at the bottom right play Drum 1–4, so you can finger-drum all four. Press Note to go back.')] : [t('整個 4×8 都是鍵盤，由下到上共四個八度。沒有步的顯示。再按 Note 回到一般畫面。', 'All 4×8 pads are a keyboard, four octaves from bottom to top. No steps are shown. Press Note to go back.')]];
      return [`${name} · Note`, kind === 'drum'
        ? [steps, t('點一下某一步：放上／拿掉一下鼓（用目前選的取樣）。', 'Click a step: adds or removes a hit (with the selected sample).'), t('下兩列：16 個取樣。點一下 = 試聽並設為這軌目前的取樣（最亮的那格）。▼▲ 換頁，共四頁。', 'Bottom two rows: 16 samples. Click = audition and make it this track\'s sample (the brightest pad). ▼▲ change page; there are four.'), t('想讓某一步用不同的取樣：右鍵按住那一步，再點取樣；那一步會變粉紅色。', 'To give one step a different sample: right-click to hold the step, then click a sample; the step turns pink.')]
        : [steps, t('下兩列：鍵盤。最下面一列是低八度，從根音開始；上面一列高一個八度。偏白的格是根音。▼▲ 換八度。', 'Bottom two rows: a keyboard. The bottom row is the lower octave starting on the root; the row above is one octave higher. Whitish pads are the root. ▼▲ change octave.'), t('把音放到某一步：右鍵按住那一步（變紅），再點鍵盤上的音；再點一次同一個音可拿掉。一步最多 6 個音。', 'To put a note on a step: right-click to hold the step (it turns red), then click a key; click the same key again to remove it. Up to 6 notes per step.'), t('或者按 Rec 再按 ▶，直接彈，音會錄進當下那一步。', 'Or press Rec, then ▶, and play: notes are recorded into the step that is playing.')]];
    case 'velocity': return [`${name} · Velocity`, [steps, t('先點上面的一步選它，再點下兩列的長條設定力度：越右越大力，共 16 級。', 'Click a step above to select it, then click the bar below to set its velocity: further right is louder, 16 levels.'), t('播放中沒有按住任何步時，長條會跟著目前播到的步跳動。', 'During playback, with no step held, the bar follows the step that is playing.')]];
    case 'gate': return kind === 'drum'
      ? [`${name} · Micro Step`, [steps, t('先選一步。第三列前 6 格是這一步之內的 6 個時間點，點亮幾格就打幾下（例如 1、3、5 = 一步之內三連打）。', 'Select a step. The first 6 pads of row 3 are 6 moments within the step; each lit pad is a hit (for example 1, 3, 5 = a triplet roll inside one step).')]]
      : [`${name} · Gate`, [steps, t('先選一步。下兩列亮幾格，這一步的音就持續幾步。', 'Select a step. The number of lit pads below is how many steps its note lasts.'), t('再點一次最亮的那格：每次縮短 1/6 步。', 'Click the brightest pad again to shorten it by 1/6 step each time.')]];
    case 'micro': return [`${name} · Micro Step`, [steps, t('先選一步。第三列前 6 格：把音往後挪 0–5 個 1/6 步。', 'Select a step. First 6 pads of row 3: delay the note by 0–5 sixths of a step.'), t('第三列最右邊那格：tie，這一步的音會連到下一個同音高的音。', 'Rightmost pad of row 3: tie, the note joins the next note of the same pitch.'), t('第四列：這一步上的每個音各一格，點它可以只挪那個音。', 'Row 4: one pad per note on this step; click one to move only that note.')]];
    case 'prob': return [`${name} · Probability`, [steps, t('先選一步。第三列 8 格：亮幾格就是八分之幾的機率會響（8 格 = 每次都響）。', 'Select a step. Row 3 has 8 pads: the number lit is the chance in eighths that it plays (8 = always).'), t('適合放在裝飾音、ghost note 上，讓每次循環都有點不一樣。', 'Good on ornaments and ghost notes, so every pass of the loop is a little different.')]];
    case 'settings': {
      const rate = RATES[snap.state.tracks[p.track].patterns[snap.state.tracks[p.track].chain[0]].rate].name;
      return [`${name} · Pattern Settings`, [t('上兩列：點一格設定 pattern 在哪一步結束（沙色那格）。按住 Shift 再點是設定起點。可以做出 11 步、7 步這種不等長的 loop。', 'Top two rows: click a pad to set the step where the pattern ends (the sand-coloured pad). With Shift held it sets the start. This makes odd-length loops such as 11 or 7 steps.'), t(`第三列：速率，目前是 ${rate}。由左到右 1/4、1/4T、1/8、1/8T、1/16、1/16T、1/32、1/32T。`, `Row 3: the rate, now ${rate}. Left to right 1/4, 1/4T, 1/8, 1/8T, 1/16, 1/16T, 1/32, 1/32T.`), t('最下面右邊四格：播放方向。順向、反向、來回、隨機。', 'Bottom right four pads: playback direction. Forward, reverse, ping-pong, random.')]];
    }
    case 'patterns': return ['Patterns', [t('每一直行是一軌（Synth 1 … Drum 4），每一橫列是一個 pattern（▼ 看第 5–8 個）。', 'Each column is a track (Synth 1 … Drum 4), each row a pattern (▼ shows patterns 5–8).'), t('最亮 = 正在播的；稍暗 = 在 chain 裡；很暗 = 有內容但沒在播。', 'Brightest = playing; dimmer = in the chain; very dim = has content but is not playing.'), t('點一格：那軌改播那個 pattern。按住一格再點同一直行的另一格：把中間連續的 pattern 串起來輪流播。', 'Click a pad: that track plays that pattern. Hold one pad and click another in the same column: the patterns in between are chained and play in turn.'), t('按住 Clear 點一格清空；按住 Duplicate 點來源再點目的地複製。', 'With Clear held, click a pad to empty it; with Duplicate held, click the source then the destination to copy.')]];
    case 'mixer': { const lvl = p.mixerMode === 'level'; return [`Mixer (${lvl ? t('音量', 'level') : 'Pan'})`, [t('第一列 8 格：各軌的靜音開關，暗的是已靜音。', 'Row 1, 8 pads: mute each track; dark = muted.'), t('下兩列：16 個 scene。Scene 記住「每一軌正在播哪些 pattern」，用來排整首歌的段落。', 'Bottom two rows: 16 scenes. A scene remembers which patterns every track plays, for arranging the sections of a song.'), t('存 scene：按住 Shift 點一格。叫出 scene：直接點。按住第一格再點最後一格：依序播完這幾個 scene。', 'Store a scene: hold Shift and click a pad. Recall: just click. Hold the first and click the last: plays those scenes in order.'), lvl ? t('8 顆旋鈕現在是各軌的音量（按 ▼ 切到 pan）。', 'The 8 knobs are now the track levels (▼ switches to pan).') : t('8 顆旋鈕現在是各軌的 pan（按 ▲ 切回音量）。', 'The 8 knobs are now the track pans (▲ switches back to level).')]]; }
    case 'fx': return ['FX', [t(`上兩列：16 個 delay preset，目前是第 ${snap.state.fx.delay + 1} 個（${DELAYS[snap.state.fx.delay]}）。`, `Top two rows: 16 delay presets; now number ${snap.state.fx.delay + 1} (${DELAYS[snap.state.fx.delay]}).`), t(`第三列：8 個 reverb preset，由小空間到大空間，目前是第 ${snap.state.fx.reverb + 1} 個（${REVERBS[snap.state.fx.reverb]}）。`, `Row 3: 8 reverb presets from small to large rooms; now number ${snap.state.fx.reverb + 1} (${REVERBS[snap.state.fx.reverb]}).`), t(`8 顆旋鈕：各軌送到 ${p.fxMode} 的量。點一下 delay 或 reverb 的 preset 就會切換旋鈕控制的是哪一種。`, `8 knobs: how much of each track goes to the ${p.fxMode}. Clicking a delay or reverb preset switches which effect the knobs send to.`), t('左下角那格：效果總開關。', 'Bottom left pad: effects on / off.')]];
    case 'sidechain': return ['Side Chain', [t('第一列右邊四格：選由哪個鼓觸發（Drum 1–4）。', 'Row 1, right four pads: the drum that triggers it (Drum 1–4).'), t('第三列：Synth 1 的設定。最左邊紅色 = 關閉，往右 7 格越來越深。', 'Row 3: Synth 1. Leftmost red = off, the 7 pads to the right get deeper.'), t('第四列：Synth 2 的設定，同樣排列。', 'Row 4: Synth 2, laid out the same way.'), t('效果：選定的鼓每打一下，synth 就瞬間變小聲再回來。', 'Effect: each hit of the chosen drum makes the synth dip in volume and come back.')]];
    case 'scales': { const root = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][snap.state.root], sc = SCALES[snap.state.scale].name; return ['Scales', [t(`上兩列：根音，排成鋼琴鍵盤的樣子（上排是黑鍵）。目前根音 ${root}。`, `Top two rows: the root note, laid out like a piano (the upper row holds the black keys). Root now: ${root}.`), t(`下兩列：16 種音階，目前是 ${sc}。最右下角是 Chromatic（半音階，鍵盤變成鋼琴排列）。`, `Bottom two rows: 16 scales; now ${sc}. Bottom right is Chromatic (the keyboard becomes a piano layout).`), t('改音階不會破壞已錄的音：不在新音階裡的音會暫時改成最近的音，改回來就恢復。', 'Changing the scale does not destroy recorded notes: notes outside the new scale play as the nearest note, and come back when you change it back.')]]; }
    case 'preset': return [`${name} · Preset`, [kind === 'synth' ? t('32 格 = 這一頁的 32 個 patch，白色是目前選的。點一格試聽並選用。▼▲ 換頁。', '32 pads = the 32 patches of this page; white is the selected one. Click to audition and select. ▼▲ change page.') : kind === 'drum' ? t('32 格 = 這一頁的 32 個取樣，白色是目前選的。點一格試聽並選用。', '32 pads = the 32 samples of this page; white is the selected one. Click to audition and select.') : t('MIDI 軌：上面 8 格是 8 個 CC 模板。', 'MIDI track: the top 8 pads are 8 CC templates.'), t('也可以用面板下方的 Sound 選單，依名稱選。', 'You can also choose by name in the Sound menu below the panel.')]];
    case 'projects': return ['Projects', [t('64 個專案格，兩頁各 32 個。白色 = 目前的，亮藍 = 有存東西，暗藍 = 空的。', '64 project slots, two pages of 32. White = current, bright blue = holds a project, dark blue = empty.'), t('點一格載入那一格。先按一下 Save 再點一格 = 存到那一格。', 'Click a slot to load it. Press Save once, then click a slot = save into it.'), t('這是實機的存檔方式。左側的 Library／Saved 是另一套有名稱、不會被覆寫的存檔。', 'This is how the device saves. Library / Saved on the left is a separate set of named projects that are never overwritten.')]];
    case 'tempo': return ['Tempo / Swing', [t(`pad 用點陣顯示目前的 BPM：${snap.state.tempo}。`, `The pads spell out the current BPM: ${snap.state.tempo}.`), t(`旋鈕 1（1 Oscillator 的位置）：速度，40–240。旋鈕 2：swing，目前 ${snap.state.swing}，50 = 不搖擺，越大越往後拖。`, `Knob 1 (where 1 Oscillator is): tempo, 40–240. Knob 2: swing, now ${snap.state.swing}; 50 = straight, higher drags further behind.`), t('Swing 只會移動每一拍裡第二個和第四個 16 分音符。', 'Swing moves only the second and fourth 16th note of each beat.')]];
  }
  return [p.view, []];
}
// What one pad does right now.
export function padHelp(n, snap) {
  const p = snap.panel, kind = TRACKS[p.track].kind, i = n - 1, lo = i - 16, stepView = ['note', 'velocity', 'gate', 'micro', 'prob', 'settings'].includes(p.view) && !(p.view === 'note' && p.expand);
  const none = t('沒有作用。', 'No function here.');
  if (stepView && i < 16) {
    const si = p.page * 16 + i;
    if (p.view === 'settings') return t(`第 ${si + 1} 步：點這裡把 pattern 的終點設在這一步（按住 Shift 是設起點）。`, `Step ${si + 1}: click to end the pattern on this step (with Shift: start it here).`);
    const what = p.view === 'note' ? (kind === 'drum' ? t('點一下放上或拿掉一下鼓；右鍵按住後可以改它用的取樣。', 'Click to add or remove a hit; right-click to hold it and choose another sample for it.') : t('右鍵按住它，再點下面鍵盤的音，就把音放在這一步。', 'Right-click to hold it, then click a key below to put that note on this step.')) : t('點它選這一步，再用下兩列調整。', 'Click to select this step, then adjust it with the bottom two rows.');
    return t(`第 ${si + 1} 步 ${stepWord(snap, si)}。${what}`, `Step ${si + 1} ${stepWord(snap, si)}. ${what}`);
  }
  switch (p.view) {
    case 'note': return kind === 'drum' ? (p.expand ? (i >= 28 ? t(`打 Drum ${i - 27}。`, `Plays Drum ${i - 27}.`) : t('這格在 Expand 畫面沒有作用。', 'No function in the Expand view.')) : t(`取樣 ${p.samplePage[p.track - 4] * 16 + lo + 1}：點一下試聽並設為這軌的取樣。`, `Sample ${p.samplePage[p.track - 4] * 16 + lo + 1}: click to audition it and make it this track's sample.`)) : t('鍵盤上的一個音：點它發聲。先右鍵按住上面某一步再點，就把這個音放進那一步。', 'A key: click to play it. Right-click to hold a step above first, and the click puts this note on that step.');
    case 'velocity': { const v = [8, 16, 24, 32, 40, 48, 56, 64, 72, 80, 88, 96, 104, 112, 120, 127][lo]; return t(`力度 ${v}：把選中那一步設成這個力度。`, `Velocity ${v}: sets the selected step to this velocity.`); }
    case 'gate': return kind === 'drum' ? (lo < 6 ? t(`這一步之內的第 ${lo + 1} 個時間點：點亮就在這裡多打一下。`, `Moment ${lo + 1} within the step: light it for an extra hit here.`) : none) : t(`音長 ${lo + 1} 步。`, `Note length ${lo + 1} step${lo ? 's' : ''}.`);
    case 'micro': return lo < 6 ? t(`往後挪 ${lo} 個 1/6 步。`, `Delay by ${lo} sixth${lo === 1 ? '' : 's'} of a step.`) : lo === 7 ? t('Tie：連到下一個同音高的音。', 'Tie: join the next note of the same pitch.') : lo >= 8 && lo < 14 ? t(`這一步上的第 ${lo - 7} 個音：點它單獨選取。`, `Note ${lo - 7} on this step: click to select only it.`) : none;
    case 'prob': return lo < 8 ? t(`機率 ${(lo + 1) * 12.5}%。`, `Probability ${(lo + 1) * 12.5}%.`) : none;
    case 'settings': return lo < 8 ? t(`速率 ${RATES[lo].name}：每一步的長度。`, `Rate ${RATES[lo].name}: the length of each step.`) : lo >= 12 ? t(`方向：${DIR_NAMES()[lo - 12]}（${DIRS[lo - 12]}）。`, `Direction: ${DIR_NAMES()[lo - 12]} (${DIRS[lo - 12]}).`) : none;
    case 'patterns': { const k = (i >> 3) + p.patPage * 4 + 1; return t(`${TR[i & 7]} 的第 ${k} 個 pattern：點它讓這軌改播它。`, `${TR[i & 7]} pattern ${k}: click to make the track play it.`); }
    case 'mixer': return i < 8 ? t(`${TR[i]} 的靜音開關。`, `Mute ${TR[i]}.`) : lo >= 0 ? t(`Scene ${lo + 1}：點一下叫出；按住 Shift 點一下 = 把現在的狀態存進去。`, `Scene ${lo + 1}: click to recall; Shift + click stores the current state in it.`) : none;
    case 'fx': return i < 16 ? `Delay preset ${i + 1}: ${DELAYS[i]}.` : i < 24 ? `Reverb preset ${i - 15}: ${REVERBS[i - 16]}.` : i === 24 ? t('效果總開關。', 'Effects on / off.') : none;
    case 'sidechain': return i >= 4 && i < 8 ? t(`用 Drum ${i - 3} 當觸發來源。`, `Use Drum ${i - 3} as the trigger.`) : i >= 16 ? `${i >= 24 ? 'Synth 2' : 'Synth 1'}: ${(i & 7) === 0 ? t('關閉 side chain', 'side chain off') : t(`深度 ${i & 7}（1 最淺，7 最深）`, `depth ${i & 7} (1 lightest, 7 deepest)`)}.` : none;
    case 'scales': return i < 16 ? t('根音：點它把整首歌移到這個調。', 'Root note: click to move the whole song to this key.') : t(`音階：${SCALES[lo].name}。`, `Scale: ${SCALES[lo].name}.`);
    case 'preset': { const k = p.presetPage * 32 + i + 1; return kind === 'drum' ? t(`第 ${k} 個取樣：點它試聽並選用。`, `Sample ${k}: click to audition and select it.`) : t(`第 ${k} 個 patch：點它試聽並選用。`, `Patch ${k}: click to audition and select it.`); }
    case 'projects': return t(`專案格 ${p.projPage * 32 + i + 1}：點它載入。`, `Project slot ${p.projPage * 32 + i + 1}: click to load it.`);
    case 'tempo': return t('這裡的 pad 只是顯示 BPM 的數字，用旋鈕 1 和 2 調整。', 'Here the pads only display the BPM; use knobs 1 and 2 to change it.');
  }
  return '';
}
const MACRO = [['Oscillator：振盪器的音色特性', 'Oscillator: the character of the oscillator'], ['Oscillator Mod：振盪器的變化、顫動', 'Oscillator Mod: movement and wobble in the oscillator'], ['Amp Envelope：音量包絡（音頭快慢、尾音長短）', 'Amp Envelope: the volume envelope (how fast it starts, how long it rings)'], ['Filter Envelope：濾波器包絡（音頭的亮度變化）', 'Filter Envelope: the filter envelope (how the brightness moves at the start)'], ['Filter Frequency：濾波器截止頻率（越大越亮）', 'Filter Frequency: the filter cutoff (higher = brighter)'], ['Resonance：共振（越大越尖、越「哇」）', 'Resonance: higher = sharper, more "wah"'], ['Modulation：調變深度', 'Modulation: modulation depth'], ['FX：這個 patch 自帶的效果（chorus、失真）', 'FX: the patch\'s own effect (chorus, distortion)']];
const DRUM_KNOBS = [['Pitch：音高（中間是原音）', 'Pitch (centre = original)'], ['Decay：尾音長度（轉到底是完整長度）', 'Decay: how long it rings (fully right = full length)'], ['Distortion：失真', 'Distortion'], ['EQ：中間是原音，往左變悶，往右變薄', 'EQ: centre = original, left = duller, right = thinner']];
/* A warning shown while a modifier is held, because a latched modifier changes what the next press does. */
export function modNote(snap) {
  const p = snap.panel, out = [];
  if (p.shift) out.push(t('Shift 按住中：按鈕現在執行的是第二功能（例如 ▼▲ 會把整個 pattern 已有的音移八度，不是移鍵盤）。用完再點一下 Shift 放開。', 'Shift is held: buttons now do their second function (for example ▼▲ move the notes already in the pattern by an octave, not the keyboard). Click Shift again to release it.'));
  if (p.clear) out.push(t('Clear 按住中：現在點到的步、pattern、scene 會被清除。', 'Clear is held: the step, pattern or scene you click now is cleared.'));
  if (p.dup) out.push(t('Duplicate 按住中：先點來源，再點目的地，內容會被複製過去。', 'Duplicate is held: click the source, then the destination, to copy it.'));
  return out.join(' ');
}

export function knobHelp(id, snap) {
  const p = snap.panel, kind = TRACKS[p.track].kind;
  if (id === 'volume') return t('Master Volume：整體輸出音量。', 'Master Volume: the overall output level.');
  if (id === 'filter') return t('Master Filter：整個混音的濾波器。正中間 = 沒作用；往左 = 切掉高頻（變悶）；往右 = 切掉低頻（變薄）。雙擊回到中間。', 'Master Filter: a filter on the whole mix. Centre = off; left = cuts the highs (duller); right = cuts the lows (thinner). Double-click to centre it.');
  if (p.view === 'mixer') return p.mixerMode === 'level' ? t(`${TR[id - 1]} 的音量。`, `${TR[id - 1]} level.`) : t(`${TR[id - 1]} 的 pan（左右位置）。`, `${TR[id - 1]} pan (left / right position).`);
  if (p.view === 'fx') return t(`${TR[id - 1]} 送到 ${p.fxMode} 的量。`, `How much of ${TR[id - 1]} goes to the ${p.fxMode}.`);
  if (p.view === 'tempo') return id === 1 ? t('速度（BPM），40–240。', 'Tempo (BPM), 40–240.') : id === 2 ? t('Swing，20–80，50 = 不搖擺。', 'Swing, 20–80; 50 = straight.') : t('這個畫面只用旋鈕 1 和 2。', 'This view uses only knobs 1 and 2.');
  if (kind === 'drum') return id % 2 ? t('鼓軌只用偶數旋鈕（2、4、6、8）。', 'Drum tracks use only the even knobs (2, 4, 6, 8).') : t(...DRUM_KNOBS[id / 2 - 1]) + t('。', '.');
  return t(`Macro ${id}：${MACRO[id - 1][0]}。每個 patch 的旋鈕實際控制什麼不一定相同，轉轉看、聽聽看。錄音模式下轉動會錄成 automation。`, `Macro ${id}: ${MACRO[id - 1][1]}. What a knob really controls differs from patch to patch: turn it and listen. In record mode, turning it records automation.`);
}

// ---------- lessons ----------
const drum = (snap, ti, steps) => { const tk = snap.state.tracks[ti], p = tk.patterns[tk.chain[0]]; return steps.every(s => p.steps[s - 1]?.hits); };
const notes = (snap, ti) => { const tk = snap.state.tracks[ti]; return tk.patterns[tk.chain[0]].steps.filter(s => s?.notes.length).length; };
const empty = snap => snap.state.tracks.every(tk => tk.patterns.every(p => !p.steps.some(stepHasData)));
// Signatures of what a step asks the user to change, so a step is only complete once the change is really made
// (entering the view is not enough: the rest of the instruction would be replaced before it could be read).
const sigSteps = s => JSON.stringify(s.state.tracks.map(tk => tk.patterns.map(p => p.steps.map(x => x && [x.v, x.notes.map(n => [n.v, n.g])]))));
const sigRange = s => JSON.stringify(s.state.tracks.map(tk => tk.patterns.map(p => [p.start, p.end])));
const sigChain = s => JSON.stringify(s.state.tracks.map(tk => tk.chain));
const sigMix = s => JSON.stringify(s.state.tracks.map(tk => [tk.level, tk.mute]));
const sigPatch = s => JSON.stringify(s.state.tracks.slice(0, 2).map(tk => tk.patch));
// Lesson titles and step texts are [zh, en] pairs, read through getters in the current language.
const localize = lessons => lessons.map(l => {
  const steps = l.steps.map(st => { const pair = st.text, out = { ...st }; Object.defineProperty(out, 'text', { get: () => t(...pair), enumerable: true }); return out; });
  const out = { steps }; Object.defineProperty(out, 'title', { get: () => t(...l.title), enumerable: true }); return out;
});
export const LESSONS = localize([
  { title: ['1 · 從零做出第一個節奏', '1 · Your first beat from scratch'], steps: [
    { text: ['先開一個空白專案。按左側的 New project。', 'Start an empty project: press New project on the left.'], target: '#newProject', done: s => empty(s) },
    { text: ['按 Drum 1 選第一軌鼓。上兩列是 16 個步，下兩列是 16 個取樣。', 'Press Drum 1 to select the first drum track. The top two rows are 16 steps, the bottom two rows 16 samples.'], target: 'btn:drum1', done: s => s.panel.track === 4 && s.panel.view === 'note' },
    { text: ['做四拍 kick：點上兩列的第 1、5、9、13 格（第一列第 1 和第 5 格，第二列第 1 和第 5 格）。', 'Make a four-on-the-floor kick: click steps 1, 5, 9 and 13 in the top two rows (pads 1 and 5 of row 1, pads 1 and 5 of row 2).'], target: 'pads:1,5,9,13', done: s => drum(s, 4, [1, 5, 9, 13]) },
    { text: ['按 ▶ 播放（或按空白鍵）。白色的格子是目前播到的位置。', 'Press ▶ to play (or the space bar). The white pad is the step playing now.'], target: 'btn:play', done: s => s.panel.playing },
    { text: ['按 Drum 2。下兩列第 3 格是 snare，點它選用；然後在第 5 和第 13 步各放一下。', 'Press Drum 2. Pad 3 of the bottom rows is a snare: click it to select it, then put a hit on steps 5 and 13.'], target: 'btn:drum2', done: s => drum(s, 5, [5, 13]) },
    { text: ['按 Drum 3，點下兩列第 5 格選 closed hat，放在第 3、7、11、15 步。這樣就是一個基本的節奏。', 'Press Drum 3, click pad 5 of the bottom rows for a closed hat, and put it on steps 3, 7, 11 and 15. That is a basic beat.'], target: 'btn:drum3', done: s => drum(s, 6, [3, 7, 11, 15]) },
  ] },
  { title: ['2 · 加上 bass 旋律', '2 · Add a bass line'], steps: [
    { text: ['按 Synth 1。下兩列變成鍵盤，偏白的格是根音。先點幾個鍵聽聽看。', 'Press Synth 1. The bottom rows become a keyboard; whitish pads are the root. Click a few keys to hear them.'], target: 'btn:synth1', done: s => s.panel.track === 0 && s.panel.view === 'note' },
    { text: ['把音放進某一步：在上兩列的第 1 步按右鍵（它會變紅，表示按住），再點下兩列的任何一個鍵。', 'Put a note on a step: right-click step 1 in the top rows (it turns red: it is held), then click any key below.'], target: 'pads:1', done: s => notes(s, 0) >= 1 },
    { text: ['在第 1 步上再按一次右鍵放開。用同樣方式再放兩個音在別的步上（例如第 4、第 7 步）。', 'Right-click step 1 again to release it. The same way, put two more notes on other steps (for example steps 4 and 7).'], target: 'pads:4,7', done: s => notes(s, 0) >= 3 && s.panel.held == null },
    { text: ['另一種方式是即時錄音：按 Rec（變紅），播放中直接彈鍵盤，音會錄進當下那一步。試著錄一兩個音，再按一次 Rec 離開。', 'Or record live: press Rec (it turns red) and play the keyboard while it runs; notes land on the step that is playing. Record a note or two, then press Rec again to leave.'], target: 'btn:rec', done: s => notes(s, 0) >= 4 && !s.panel.rec },
    { text: ['按 ▼ 或 ▲ 可以把鍵盤移一個八度；已經放進步裡的音不會變。Bass 通常在低八度。注意 Shift 不能亮著：Shift + ▼▲ 是另一個功能，會把整個 pattern 已有的音一起移八度。', '▼ or ▲ move the keyboard by an octave; notes already on steps stay as they are. Bass usually sits in the lower octave. Make sure Shift is not lit: Shift + ▼▲ is another function that moves every note in the pattern.'], target: 'btn:down', manual: true },
  ] },
  { title: ['3 · 換音色、轉旋鈕', '3 · Change sounds, turn knobs'], steps: [
    { text: ['用面板下方的 Sound 選單，替 Synth 1 換一個 patch（要先選 Synth 1 這一軌）。', 'Use the Sound menu below the panel to give Synth 1 another patch (with Synth 1 selected).'], target: '#soundSel', done: (s, m) => s.panel.track < 2 && s.state.tracks[s.panel.track].patch !== m.patch, mark: s => ({ patch: s.state.tracks[s.panel.track < 2 ? s.panel.track : 0].patch }) },
    { text: ['也可以按 Preset，用 pad 選：32 格是這一頁的 32 個 patch，點一格就試聽並選用。選完按 Note 回來。', 'Or press Preset and pick with the pads: the 32 pads are the 32 patches of this page; click one to audition and select it. Press Note to come back.'], target: 'btn:preset', done: (s, m) => s.panel.view === 'preset' && sigPatch(s) !== m.p, mark: s => ({ p: sigPatch(s) }) },
    { text: ['按 Note 回到鍵盤。播放中拖動旋鈕 5（Filter Frequency）往上，聲音會變亮；往下變悶。', 'Press Note to get the keyboard back. While it plays, drag knob 5 (Filter Frequency) up: the sound gets brighter; down: duller.'], target: 'knob:5', done: (s, m) => s.panel.view === 'note' && (s.state.tracks[0].macros?.[4] ?? null) !== m.v, mark: s => ({ v: s.state.tracks[0].macros?.[4] ?? null }) },
    { text: ['選 Drum 1，試試旋鈕 2（音高）和旋鈕 4（尾音長度）。鼓軌只有偶數旋鈕有作用。要聽出差別：旋鈕 2 往右轉（往左會低到一般喇叭播不出來），旋鈕 4 往左轉（預設已經是最長，往右沒有變化）。', 'Select Drum 1 and try knob 2 (pitch) and knob 4 (decay). Only the even knobs work on drum tracks. To hear a difference, turn knob 2 to the right (to the left it gets too low for ordinary speakers) and knob 4 to the left (it starts at full length).'], target: 'knob:2', manual: true },
  ] },
  { title: ['4 · 每一步的細節：力度、音長、機率', '4 · Step details: velocity, length, probability'], steps: [
    { text: ['選一個有音的軌（例如 Drum 3），按 Velocity。點上面有音的一步，再點下兩列的長條改力度：左邊小力，右邊大力。', 'Select a track with notes (for example Drum 3) and press Velocity. Click a step that has notes, then click the bar below to change its velocity: left is soft, right is hard.'], target: 'btn:velocity', done: (s, m) => s.panel.view === 'velocity' && sigSteps(s) !== m.x, mark: s => ({ x: sigSteps(s) }) },
    { text: ['選 Synth 1，按 Gate。點一個有音的步，再點下兩列第 4 格：這個音會持續 4 步。', 'Select Synth 1 and press Gate. Click a step with a note, then pad 4 of the bottom rows: the note now lasts 4 steps.'], target: 'btn:gate', done: (s, m) => s.panel.view === 'gate' && sigSteps(s) !== m.x, mark: s => ({ x: sigSteps(s) }) },
    { text: ['點一下 Shift（變亮表示按住），再按 Pattern Settings，進入 Probability。選一步，點第三列第 4 格：這一步變成只有一半的機率會響。記得再點一下 Shift 放開。', 'Click Shift (lit = held), then Pattern Settings, to reach Probability. Select a step and click pad 4 of row 3: the step now plays half of the time. Click Shift again to release it.'], target: 'btn:settings', done: s => s.panel.view === 'prob' && !s.panel.shift },
    { text: ['選 Drum 2，按 Gate：鼓軌在這裡是微步。選有 snare 的那一步，點亮第三列的第 1、3、5 格，就是一步之內的三連打。', 'Select Drum 2 and press Gate: on drum tracks this is micro steps. Select the step with the snare and light pads 1, 3 and 5 of row 3: a triplet roll inside one step.'], target: 'btn:gate', manual: true },
  ] },
  { title: ['5 · Pattern、chain 與不等長的 loop', '5 · Patterns, chains and odd-length loops'], steps: [
    { text: ['按 Pattern Settings。點上兩列的第 12 格：這一軌的 pattern 變成 12 步就回頭，和其他 16 步的軌錯開，節奏會一直變化。', 'Press Pattern Settings. Click pad 12 of the top rows: this track\'s pattern now turns around after 12 steps, drifting against the 16-step tracks so the groove keeps changing.'], target: 'btn:settings', done: (s, m) => s.panel.view === 'settings' && sigRange(s) !== m.x, mark: s => ({ x: sigRange(s) }) },
    { text: ['按 Patterns。每一直行是一軌，每一橫列是一個 pattern。點目前這軌直行的第二格：它會改播第 2 個 pattern（現在是空的）。', 'Press Patterns. Each column is a track, each row a pattern. Click the second pad in this track\'s column: it switches to pattern 2 (empty for now).'], target: 'btn:patterns', done: (s, m) => s.panel.view === 'patterns' && sigChain(s) !== m.x, mark: s => ({ x: sigChain(s) }) },
    { text: ['把兩個 pattern 串起來：按右鍵按住某一軌的第一格，再點同一直行的第二格，然後右鍵放開。那一軌就會 1、2、1、2 輪流播。', 'Chain two patterns: right-click to hold a track\'s first pad, click the second pad in the same column, then right-click to release. That track now plays 1, 2, 1, 2.'], target: 'pads:1,9', done: s => s.state.tracks.some(tk => tk.chain[1] > tk.chain[0]) },
    { text: ['想把第 1 個 pattern 複製到第 2 個再改：點一下 Duplicate（按住），點來源格，再點目的格，最後再點一下 Duplicate 放開。', 'To copy pattern 1 into pattern 2 and then change it: click Duplicate (held), click the source pad, then the destination pad, and click Duplicate again to release.'], target: 'btn:duplicate', manual: true },
  ] },
  { title: ['6 · 混音、效果、整首歌的段落', '6 · Mix, effects and song sections'], steps: [
    { text: ['按 Mixer。第一列是各軌的靜音開關；8 顆旋鈕是各軌音量。轉一顆旋鈕改某一軌的音量，或點第一列的一格把那一軌靜音。', 'Press Mixer. Row 1 mutes the tracks; the 8 knobs are the track levels. Turn a knob to change a level, or click a pad in row 1 to mute a track.'], target: 'btn:mixer', done: (s, m) => s.panel.view === 'mixer' && sigMix(s) !== m.x, mark: s => ({ x: sigMix(s) }) },
    { text: ['按 FX。點第三列的某一格選 reverb，然後轉某一軌對應的旋鈕，把它送進 reverb。', 'Press FX. Click a pad in row 3 to choose a reverb, then turn a track\'s knob to send it into the reverb.'], target: 'btn:fx', done: s => s.panel.view === 'fx' && s.state.tracks.some(tk => tk.reverb > 0 || tk.delay > 0) },
    { text: ['回到 Mixer。點一下 Shift（按住），再點下兩列的第一格：目前「每軌播哪些 pattern」被存成 scene 1。放開 Shift。', 'Back to Mixer. Click Shift (held), then the first pad of the bottom rows: which patterns each track plays is stored as scene 1. Release Shift.'], target: 'btn:mixer', done: s => s.panel.view === 'mixer' && !!s.state.scenes[0] && !s.panel.shift },
    { text: ['到 Patterns 換一下某些軌的 pattern（或靜音幾軌的 pattern），回 Mixer 用同樣方式存成 scene 2。之後點 scene 格就能切換段落；右鍵按住 scene 1 再點 scene 2 會依序播放。', 'In Patterns, switch some tracks to other patterns (or mute a few), then store that as scene 2 in Mixer the same way. Clicking a scene pad now switches sections; hold scene 1 with a right-click and click scene 2 to play them in order.'], target: 'btn:patterns', manual: true },
  ] },
  { title: ['7 · 速度、音階', '7 · Tempo and scale'], steps: [
    { text: ['按 Tempo / Swing。pad 顯示 BPM。拖動旋鈕 1 改速度，旋鈕 2 加一點 swing（例如 58）。', 'Press Tempo / Swing. The pads show the BPM. Drag knob 1 to change the tempo and knob 2 to add some swing (58, say).'], target: 'btn:tempo', done: (s, m) => s.panel.view === 'tempo' && (s.state.tempo !== m.t || s.state.swing !== m.w), mark: s => ({ t: s.state.tempo, w: s.state.swing }) },
    { text: ['按 Scales。上兩列選根音，下兩列選音階。選一個不同的音階，已錄的旋律會自動跟著變。', 'Press Scales. The top rows pick the root, the bottom rows the scale. Choose another scale and the recorded melody follows it.'], target: 'btn:scales', done: (s, m) => s.panel.view === 'scales' && (s.state.scale !== m.sc || s.state.root !== m.r), mark: s => ({ sc: s.state.scale, r: s.state.root }) },
  ] },
  { title: ['8 · 存檔、匯出', '8 · Save and export'], steps: [
    { text: ['在左側 Save as new 輸入一個名字，按 Save。存檔永遠是新增一份，不會覆寫任何東西。', 'Type a name under Save as new on the left and press Save. Saving always adds a new project and never overwrites anything.'], target: '#saveForm', done: s => s.projects.saved.some(p => p.name === s.state.name) && !s.dirty },
    { text: ['按面板下方的 Export loop。它會算出一段頭尾接得起來的 loop，讓你下載。', 'Press Export loop below the panel. It renders a loop whose end joins its start seamlessly, ready to download.'], target: '#exportWav', manual: true },
    { text: ['完成。在本機版裡，AI（例如 Claude）可以透過 MCP 用同一套指令作曲；它改的每一個地方，你都會在畫面上即時看到。', 'Done. In the local version, an AI such as Claude can compose through the MCP server with the same commands, and you watch every change it makes on this panel.'], manual: true },
  ] },
]);
