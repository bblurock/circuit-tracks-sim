// In-page guide: explains the current view, explains whatever control the pointer is on, and runs
// step-by-step lessons that advance when the user actually does the step (checked against the live state).
import { TRACKS, RATES, DIRS, stepHasData, REVERBS, DELAYS } from '../core/model.js';
import { SCALES } from '../core/scales.js';

const TR = ['Synth 1', 'Synth 2', 'MIDI 1', 'MIDI 2', 'Drum 1', 'Drum 2', 'Drum 3', 'Drum 4'];
// id -> [what a press does, what Shift + press does]
export const BUTTON_HELP = {
  scales: ['打開 Scales 畫面：上兩列選根音（鋼琴排列），下兩列選 16 種音階。音階套用在兩個 synth 上，隨時可改、不會破壞已錄的音。', ''],
  down: ['Synth 的 Note 畫面：鍵盤降一個八度。鼓的 Note 畫面、Preset、Patterns、Projects：下一頁。Mixer：旋鈕切到 pan。', 'Shift + ▼：把這個 pattern 裡所有音降一個八度。'],
  up: ['Synth 的 Note 畫面：鍵盤升一個八度。有分頁的畫面：上一頁。Mixer：旋鈕切回音量。按住 ▼ 再按 ▲ 可回到 patch 預設的八度。', 'Shift + ▲：把這個 pattern 裡所有音升一個八度。'],
  page: ['把 pattern 從 16 步延長到 32 步；延長後再按可在第 1–16 步與第 17–32 步之間切換。', '按住 Duplicate 再按：延長並把前 16 步複製到後 16 步。按住 Clear 再按：縮回 16 步。'],
  tempo: ['打開 Tempo 畫面：pad 顯示 BPM 數字。旋鈕 1 調速度（40–240），旋鈕 2 調 swing（20–80，50 是不搖擺）。', 'Shift + 連按三下以上：用敲的方式設定速度（Tap tempo）。'],
  clear: ['按住它，再點要清除的東西：一步、一個 pattern、一個 scene。按住它再轉旋鈕：清除那顆旋鈕的 automation。（用滑鼠時點一下是按住，再點一下放開）', 'Shift + Clear：開關節拍器。'],
  duplicate: ['按住它，先點來源、再點目的地：複製一步、一個 pattern 或一個 scene。', 'Shift + Duplicate：Mutate，把這個 pattern 的音隨機換到別的步上（不能復原）。'],
  save: ['按兩下：存到目前的專案格（實機的存檔方式）。想保留成有名字的專案，用左側的 Save as new。', ''],
  projects: ['打開 Projects 畫面：64 個專案格（兩頁）。白色是目前的，亮藍是有存東西的。點一格載入。', ''],
  shift: ['修飾鍵：和其他按鈕一起用，叫出按鈕下方小字寫的第二功能。用滑鼠時點一下是按住，再點一下放開；也可以按住鍵盤的 Shift。', ''],
  preset: ['打開 Preset 畫面：synth 軌選 patch（4 頁各 32 個），鼓軌選取樣。點 pad 會試聽並選用。也可以用面板下方的 Sound 選單依名稱選。', ''],
  patterns: ['打開 Patterns 畫面：每一直行是一軌，每一橫列是一個 pattern。點一格讓那軌改播那個 pattern（等目前的播完才切）。按住第一格再點最後一格可以把連續的 pattern 串成 chain。', 'Shift + Patterns：View Lock，畫面固定顯示你選的 pattern，不跟著播放跳。'],
  note: ['回到 Note 畫面：上兩列是 16 個步，下兩列是鍵盤（synth）或 16 個取樣（鼓）。', '再按一次或 Shift + Note：Expand。Synth 變成四個八度的大鍵盤；鼓變成最下面四格各打一軌鼓。'],
  velocity: ['Velocity 畫面：選一步，下兩列的長條是它的力度（每格 8，最大 127）。播放時長條會跟著目前的步。', 'Shift + Velocity：固定力度（之後輸入的音一律 96）。'],
  gate: ['Gate 畫面：選一步，下兩列亮幾格就是音長幾步（最多 16）。再按最亮那格可以每次縮短 1/6 步。鼓軌在這裡是微步：一步之內打幾下。', '再按一次或 Shift + Gate（synth）：Micro Step，把音在一步之內往後挪，或設定 tie（連到下一個同音高的音不重新起音）。'],
  settings: ['Pattern Settings 畫面：上兩列點一格設定 pattern 的終點（按住 Shift 設起點）。第三列選速率（1/4 到 1/32T），最下面右邊四格選方向：順向、反向、來回、隨機。', '再按一次或 Shift：Probability，設定每一步出現的機率（8 格 = 100%，1 格 = 12.5%）。'],
  mixer: ['Mixer 畫面：第一列 8 格是各軌的靜音開關。下兩列是 16 個 scene。8 顆旋鈕是各軌音量（按 ▼ 切到 pan）。', '按住 Shift 再點 scene 格：把目前各軌播的 pattern 存成那個 scene。'],
  fx: ['FX 畫面：上兩列 16 個 delay preset，第三列 8 個 reverb preset，左下角那格是效果總開關。8 顆旋鈕是各軌送到「你最後點的那種效果」的量。', '再按一次或 Shift + FX：Side Chain，讓某個鼓每打一下就把 synth 壓小聲（抽吸感）。'],
  rec: ['錄音模式：播放中按鍵盤或取樣 pad，音會被錄進目前那一步；轉旋鈕會錄成 automation。再按一次離開。', 'Shift + Rec：切換錄音量化（綠 = 對齊到步，紅 = 保留你按的時間點）。'],
  play: ['開始／停止。開始時一律從頭播。空白鍵也可以。', 'Shift + Play：從上次停下的地方繼續。'],
};
TRACKS.forEach((t, i) => { BUTTON_HELP[t.id] = [`選擇 ${t.name} 這一軌，並回到 Note 畫面。${t.kind === 'synth' ? '下兩列是鍵盤。' + (t.midi ? '在這個模擬器裡，MIDI 軌是額外的 synth 軌，會發聲（實機上只把音符送給外部樂器）。' : '') : t.kind === 'drum' ? '下兩列是 16 個取樣。' : 'MIDI 軌是送給外部樂器用的，在這個 simulator 裡不發聲。'}`, '']; });

const stepWord = (snap, si) => { const t = snap.state.tracks[snap.panel.track], p = t.patterns[t.chain[0]], st = p.steps[si]; return stepHasData(st) ? '（這一步有音）' : '（這一步是空的）'; };
// What the 32 pads mean in the current view: [short title, lines]
export function viewHelp(snap) {
  const p = snap.panel, kind = TRACKS[p.track].kind, name = TR[p.track];
  const steps = '上兩列：這個 pattern 的 16 個步。亮藍 = 有音，暗藍 = 空的，白色 = 目前播到的位置（錄音中是紅色）。';
  switch (p.view) {
    case 'note':
      if (p.expand) return [`${name} · Note（Expand）`, kind === 'drum' ? ['最下面右邊四格分別打 Drum 1–4，可以一次用手打四種鼓。再按 Note 回到一般畫面。'] : ['整個 4×8 都是鍵盤，由下到上共四個八度。沒有步的顯示。再按 Note 回到一般畫面。']];
      return [`${name} · Note`, kind === 'drum'
        ? [steps, '點一下某一步：放上／拿掉一下鼓（用目前選的取樣）。', '下兩列：16 個取樣。點一下 = 試聽並設為這軌目前的取樣（最亮的那格）。▼▲ 換頁，共四頁。', '想讓某一步用不同的取樣：右鍵按住那一步，再點取樣；那一步會變粉紅色。']
        : [steps, '下兩列：鍵盤。最下面一列是低八度，從根音開始；上面一列高一個八度。偏白的格是根音。▼▲ 換八度。', '把音放到某一步：右鍵按住那一步（變紅），再點鍵盤上的音；再點一次同一個音可拿掉。一步最多 6 個音。', '或者按 Rec 再按 ▶，直接彈，音會錄進當下那一步。']];
    case 'velocity': return [`${name} · Velocity（力度）`, [steps, '先點上面的一步選它，再點下兩列的長條設定力度：越右越大力，共 16 級。', '播放中沒有按住任何步時，長條會跟著目前播到的步跳動。']];
    case 'gate': return kind === 'drum'
      ? [`${name} · Micro Step（微步）`, [steps, '先選一步。第三列前 6 格是這一步之內的 6 個時間點，點亮幾格就打幾下（例如 1、3、5 = 一步之內三連打）。']]
      : [`${name} · Gate（音長）`, [steps, '先選一步。下兩列亮幾格，這一步的音就持續幾步。', '再點一次最亮的那格：每次縮短 1/6 步。']];
    case 'micro': return [`${name} · Micro Step`, [steps, '先選一步。第三列前 6 格：把音往後挪 0–5 個 1/6 步。', '第三列最右邊那格：tie，這一步的音會連到下一個同音高的音。', '第四列：這一步上的每個音各一格，點它可以只挪那個音。']];
    case 'prob': return [`${name} · Probability（機率）`, [steps, '先選一步。第三列 8 格：亮幾格就是八分之幾的機率會響（8 格 = 每次都響）。', '適合放在裝飾音、ghost note 上，讓每次循環都有點不一樣。']];
    case 'settings': return [`${name} · Pattern Settings`, ['上兩列：點一格設定 pattern 在哪一步結束（沙色那格）。按住 Shift 再點是設定起點。可以做出 11 步、7 步這種不等長的 loop。', `第三列：速率，目前是 ${RATES[snap.state.tracks[p.track].patterns[snap.state.tracks[p.track].chain[0]].rate].name}。由左到右 1/4、1/4T、1/8、1/8T、1/16、1/16T、1/32、1/32T。`, '最下面右邊四格：播放方向。順向、反向、來回、隨機。']];
    case 'patterns': return ['Patterns', ['每一直行是一軌（Synth 1 … Drum 4），每一橫列是一個 pattern（▼ 看第 5–8 個）。', '最亮 = 正在播的；稍暗 = 在 chain 裡；很暗 = 有內容但沒在播。', '點一格：那軌改播那個 pattern。按住一格再點同一直行的另一格：把中間連續的 pattern 串起來輪流播。', '按住 Clear 點一格清空；按住 Duplicate 點來源再點目的地複製。']];
    case 'mixer': return [`Mixer（${p.mixerMode === 'level' ? '音量' : 'Pan'}）`, ['第一列 8 格：各軌的靜音開關，暗的是已靜音。', '下兩列：16 個 scene。Scene 記住「每一軌正在播哪些 pattern」，用來排整首歌的段落。', '存 scene：按住 Shift 點一格。叫出 scene：直接點。按住第一格再點最後一格：依序播完這幾個 scene。', `8 顆旋鈕現在是各軌的${p.mixerMode === 'level' ? '音量（按 ▼ 切到 pan）' : ' pan（按 ▲ 切回音量）'}。`]];
    case 'fx': return ['FX', [`上兩列：16 個 delay preset，目前是第 ${snap.state.fx.delay + 1} 個（${DELAYS[snap.state.fx.delay]}）。`, `第三列：8 個 reverb preset，由小空間到大空間，目前是第 ${snap.state.fx.reverb + 1} 個（${REVERBS[snap.state.fx.reverb]}）。`, `8 顆旋鈕：各軌送到 ${p.fxMode} 的量。點一下 delay 或 reverb 的 preset 就會切換旋鈕控制的是哪一種。`, '左下角那格：效果總開關。']];
    case 'sidechain': return ['Side Chain', ['第一列右邊四格：選由哪個鼓觸發（Drum 1–4）。', '第三列：Synth 1 的設定。最左邊紅色 = 關閉，往右 7 格越來越深。', '第四列：Synth 2 的設定，同樣排列。', '效果：選定的鼓每打一下，synth 就瞬間變小聲再回來。']];
    case 'scales': return ['Scales', [`上兩列：根音，排成鋼琴鍵盤的樣子（上排是黑鍵）。目前根音 ${['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][snap.state.root]}。`, `下兩列：16 種音階，目前是 ${SCALES[snap.state.scale].name}。最右下角是 Chromatic（半音階，鍵盤變成鋼琴排列）。`, '改音階不會破壞已錄的音：不在新音階裡的音會暫時改成最近的音，改回來就恢復。']];
    case 'preset': return [`${name} · Preset`, [kind === 'synth' ? '32 格 = 這一頁的 32 個 patch，白色是目前選的。點一格試聽並選用。▼▲ 換頁。' : kind === 'drum' ? '32 格 = 這一頁的 32 個取樣，白色是目前選的。點一格試聽並選用。' : 'MIDI 軌：上面 8 格是 8 個 CC 模板。', '也可以用面板下方的 Sound 選單，依名稱選。']];
    case 'projects': return ['Projects', ['64 個專案格，兩頁各 32 個。白色 = 目前的，亮藍 = 有存東西，暗藍 = 空的。', '點一格載入那一格。先按一下 Save 再點一格 = 存到那一格。', '這是實機的存檔方式。左側的 Library／Saved 是另一套有名稱、不會被覆寫的存檔。']];
    case 'tempo': return ['Tempo / Swing', [`pad 用點陣顯示目前的 BPM：${snap.state.tempo}。`, `旋鈕 1（1 Oscillator 的位置）：速度，40–240。旋鈕 2：swing，目前 ${snap.state.swing}，50 = 不搖擺，越大越往後拖。`, 'Swing 只會移動每一拍裡第二個和第四個 16 分音符。']];
  }
  return [p.view, []];
}
// What one pad does right now.
export function padHelp(n, snap) {
  const p = snap.panel, kind = TRACKS[p.track].kind, i = n - 1, lo = i - 16, stepView = ['note', 'velocity', 'gate', 'micro', 'prob', 'settings'].includes(p.view) && !(p.view === 'note' && p.expand);
  if (stepView && i < 16) { const si = p.page * 16 + i; return p.view === 'settings' ? `第 ${si + 1} 步：點這裡把 pattern 的終點設在這一步（按住 Shift 是設起點）。` : `第 ${si + 1} 步 ${stepWord(snap, si)}。${p.view === 'note' ? (kind === 'drum' ? '點一下放上或拿掉一下鼓；右鍵按住後可以改它用的取樣。' : '右鍵按住它，再點下面鍵盤的音，就把音放在這一步。') : '點它選這一步，再用下兩列調整。'}`; }
  switch (p.view) {
    case 'note': return kind === 'drum' ? (p.expand ? (i >= 28 ? `打 Drum ${i - 27}。` : '這格在 Expand 畫面沒有作用。') : `取樣 ${p.samplePage[p.track - 4] * 16 + lo + 1}：點一下試聽並設為這軌的取樣。`) : '鍵盤上的一個音：點它發聲。先右鍵按住上面某一步再點，就把這個音放進那一步。';
    case 'velocity': return `力度 ${[8, 16, 24, 32, 40, 48, 56, 64, 72, 80, 88, 96, 104, 112, 120, 127][lo]}：把選中那一步設成這個力度。`;
    case 'gate': return kind === 'drum' ? (lo < 6 ? `這一步之內的第 ${lo + 1} 個時間點：點亮就在這裡多打一下。` : '沒有作用。') : `音長 ${lo + 1} 步。`;
    case 'micro': return lo < 6 ? `往後挪 ${lo} 個 1/6 步。` : lo === 7 ? 'Tie：連到下一個同音高的音。' : lo >= 8 && lo < 14 ? `這一步上的第 ${lo - 7} 個音：點它單獨選取。` : '沒有作用。';
    case 'prob': return lo < 8 ? `機率 ${(lo + 1) * 12.5}%。` : '沒有作用。';
    case 'settings': return lo < 8 ? `速率 ${RATES[lo].name}：每一步的長度。` : lo >= 12 ? `方向：${['順向', '反向', '來回', '隨機'][lo - 12]}（${DIRS[lo - 12]}）。` : '沒有作用。';
    case 'patterns': return `${TR[i & 7]} 的第 ${(i >> 3) + p.patPage * 4 + 1} 個 pattern：點它讓這軌改播它。`;
    case 'mixer': return i < 8 ? `${TR[i]} 的靜音開關。` : lo >= 0 ? `Scene ${lo + 1}：點一下叫出；按住 Shift 點一下 = 把現在的狀態存進去。` : '沒有作用。';
    case 'fx': return i < 16 ? `Delay preset ${i + 1}：${DELAYS[i]}。` : i < 24 ? `Reverb preset ${i - 15}：${REVERBS[i - 16]}。` : i === 24 ? '效果總開關。' : '沒有作用。';
    case 'sidechain': return i >= 4 && i < 8 ? `用 Drum ${i - 3} 當觸發來源。` : i >= 16 ? `${i >= 24 ? 'Synth 2' : 'Synth 1'}：${(i & 7) === 0 ? '關閉 side chain' : `深度 ${i & 7}（1 最淺，7 最深）`}。` : '沒有作用。';
    case 'scales': return i < 16 ? '根音：點它把整首歌移到這個調。' : `音階：${SCALES[lo].name}。`;
    case 'preset': return `第 ${p.presetPage * 32 + i + 1} 個${kind === 'drum' ? '取樣' : ' patch'}：點它試聽並選用。`;
    case 'projects': return `專案格 ${p.projPage * 32 + i + 1}：點它載入。`;
    case 'tempo': return '這裡的 pad 只是顯示 BPM 的數字，用旋鈕 1 和 2 調整。';
  }
  return '';
}
const MACRO = ['Oscillator：振盪器的音色特性', 'Oscillator Mod：振盪器的變化、顫動', 'Amp Envelope：音量包絡（音頭快慢、尾音長短）', 'Filter Envelope：濾波器包絡（音頭的亮度變化）', 'Filter Frequency：濾波器截止頻率（越大越亮）', 'Resonance：共振（越大越尖、越「哇」）', 'Modulation：調變深度', 'FX：這個 patch 自帶的效果（chorus、失真）'];
/* A warning shown while a modifier is held, because a latched modifier changes what the next press does. */
export function modNote(snap) {
  const p = snap.panel, out = [];
  if (p.shift) out.push('Shift 按住中：按鈕現在執行的是第二功能（例如 ▼▲ 會把整個 pattern 已有的音移八度，不是移鍵盤）。用完再點一下 Shift 放開。');
  if (p.clear) out.push('Clear 按住中：現在點到的步、pattern、scene 會被清除。');
  if (p.dup) out.push('Duplicate 按住中：先點來源，再點目的地，內容會被複製過去。');
  return out.join(' ');
}

export function knobHelp(id, snap) {
  const p = snap.panel, kind = TRACKS[p.track].kind;
  if (id === 'volume') return 'Master Volume：整體輸出音量。';
  if (id === 'filter') return 'Master Filter：整個混音的濾波器。正中間 = 沒作用；往左 = 切掉高頻（變悶）；往右 = 切掉低頻（變薄）。雙擊回到中間。';
  if (p.view === 'mixer') return `${TR[id - 1]} 的${p.mixerMode === 'level' ? '音量' : ' pan（左右位置）'}。`;
  if (p.view === 'fx') return `${TR[id - 1]} 送到 ${p.fxMode} 的量。`;
  if (p.view === 'tempo') return id === 1 ? '速度（BPM），40–240。' : id === 2 ? 'Swing，20–80，50 = 不搖擺。' : '這個畫面只用旋鈕 1 和 2。';
  if (kind === 'drum') return id % 2 ? '鼓軌只用偶數旋鈕（2、4、6、8）。' : ['Pitch：音高（中間是原音）', 'Decay：尾音長度（轉到底是完整長度）', 'Distortion：失真', 'EQ：中間是原音，往左變悶，往右變薄'][id / 2 - 1] + '。';
  if (kind === 'midi') return 'MIDI 軌在這裡不發聲，旋鈕沒有作用。';
  return `Macro ${id}：${MACRO[id - 1]}。每個 patch 的旋鈕實際控制什麼不一定相同，轉轉看、聽聽看。錄音模式下轉動會錄成 automation。`;
}

// ---------- lessons ----------
const drum = (snap, ti, steps) => { const t = snap.state.tracks[ti], p = t.patterns[t.chain[0]]; return steps.every(s => p.steps[s - 1]?.hits); };
const notes = (snap, ti) => { const t = snap.state.tracks[ti]; return t.patterns[t.chain[0]].steps.filter(s => s?.notes.length).length; };
const empty = snap => snap.state.tracks.every(t => t.patterns.every(p => !p.steps.some(stepHasData)));
// Signatures of what a step asks the user to change, so a step is only complete once the change is really made
// (entering the view is not enough: the rest of the instruction would be replaced before it could be read).
const sigSteps = s => JSON.stringify(s.state.tracks.map(t => t.patterns.map(p => p.steps.map(x => x && [x.v, x.notes.map(n => [n.v, n.g])]))));
const sigRange = s => JSON.stringify(s.state.tracks.map(t => t.patterns.map(p => [p.start, p.end])));
const sigChain = s => JSON.stringify(s.state.tracks.map(t => t.chain));
const sigMix = s => JSON.stringify(s.state.tracks.map(t => [t.level, t.mute]));
const sigPatch = s => JSON.stringify(s.state.tracks.slice(0, 2).map(t => t.patch));
export const LESSONS = [
  { title: '1 · 從零做出第一個節奏', steps: [
    { text: '先開一個空白專案。按左側的 New project。', target: '#newProject', done: s => empty(s) },
    { text: '按 Drum 1 選第一軌鼓。上兩列是 16 個步，下兩列是 16 個取樣。', target: 'btn:drum1', done: s => s.panel.track === 4 && s.panel.view === 'note' },
    { text: '做四拍 kick：點上兩列的第 1、5、9、13 格（第一列第 1 和第 5 格，第二列第 1 和第 5 格）。', target: 'pads:1,5,9,13', done: s => drum(s, 4, [1, 5, 9, 13]) },
    { text: '按 ▶ 播放（或按空白鍵）。白色的格子是目前播到的位置。', target: 'btn:play', done: s => s.panel.playing },
    { text: '按 Drum 2。下兩列第 3 格是 snare，點它選用；然後在第 5 和第 13 步各放一下。', target: 'btn:drum2', done: s => drum(s, 5, [5, 13]) },
    { text: '按 Drum 3，點下兩列第 5 格選 closed hat，放在第 3、7、11、15 步。這樣就是一個基本的節奏。', target: 'btn:drum3', done: s => drum(s, 6, [3, 7, 11, 15]) },
  ] },
  { title: '2 · 加上 bass 旋律', steps: [
    { text: '按 Synth 1。下兩列變成鍵盤，偏白的格是根音。先點幾個鍵聽聽看。', target: 'btn:synth1', done: s => s.panel.track === 0 && s.panel.view === 'note' },
    { text: '把音放進某一步：在上兩列的第 1 步按右鍵（它會變紅，表示按住），再點下兩列的任何一個鍵。', target: 'pads:1', done: s => notes(s, 0) >= 1 },
    { text: '在第 1 步上再按一次右鍵放開。用同樣方式再放兩個音在別的步上（例如第 4、第 7 步）。', target: 'pads:4,7', done: s => notes(s, 0) >= 3 && s.panel.held == null },
    { text: '另一種方式是即時錄音：按 Rec（變紅），播放中直接彈鍵盤，音會錄進當下那一步。試著錄一兩個音，再按一次 Rec 離開。', target: 'btn:rec', done: s => notes(s, 0) >= 4 && !s.panel.rec },
    { text: '按 ▼ 或 ▲ 可以把鍵盤移一個八度；已經放進步裡的音不會變。Bass 通常在低八度。注意 Shift 不能亮著：Shift + ▼▲ 是另一個功能，會把整個 pattern 已有的音一起移八度。', target: 'btn:down', manual: true },
  ] },
  { title: '3 · 換音色、轉旋鈕', steps: [
    { text: '用面板下方的 Sound 選單，替 Synth 1 換一個 patch（要先選 Synth 1 這一軌）。', target: '#soundSel', done: (s, m) => s.panel.track < 2 && s.state.tracks[s.panel.track].patch !== m.patch, mark: s => ({ patch: s.state.tracks[s.panel.track < 2 ? s.panel.track : 0].patch }) },
    { text: '也可以按 Preset，用 pad 選：32 格是這一頁的 32 個 patch，點一格就試聽並選用。選完按 Note 回來。', target: 'btn:preset', done: (s, m) => s.panel.view === 'preset' && sigPatch(s) !== m.p, mark: s => ({ p: sigPatch(s) }) },
    { text: '按 Note 回到鍵盤。播放中拖動旋鈕 5（Filter Frequency）往上，聲音會變亮；往下變悶。', target: 'knob:5', done: (s, m) => s.panel.view === 'note' && (s.state.tracks[0].macros?.[4] ?? null) !== m.v, mark: s => ({ v: s.state.tracks[0].macros?.[4] ?? null }) },
    { text: '選 Drum 1，試試旋鈕 2（音高）和旋鈕 4（尾音長度）。鼓軌只有偶數旋鈕有作用。要聽出差別：旋鈕 2 往右轉（往左會低到一般喇叭播不出來），旋鈕 4 往左轉（預設已經是最長，往右沒有變化）。', target: 'knob:2', manual: true },
  ] },
  { title: '4 · 每一步的細節：力度、音長、機率', steps: [
    { text: '選一個有音的軌（例如 Drum 3），按 Velocity。點上面有音的一步，再點下兩列的長條改力度：左邊小力，右邊大力。', target: 'btn:velocity', done: (s, m) => s.panel.view === 'velocity' && sigSteps(s) !== m.x, mark: s => ({ x: sigSteps(s) }) },
    { text: '選 Synth 1，按 Gate。點一個有音的步，再點下兩列第 4 格：這個音會持續 4 步。', target: 'btn:gate', done: (s, m) => s.panel.view === 'gate' && sigSteps(s) !== m.x, mark: s => ({ x: sigSteps(s) }) },
    { text: '點一下 Shift（變亮表示按住），再按 Pattern Settings，進入 Probability。選一步，點第三列第 4 格：這一步變成只有一半的機率會響。記得再點一下 Shift 放開。', target: 'btn:settings', done: s => s.panel.view === 'prob' && !s.panel.shift },
    { text: '選 Drum 2，按 Gate：鼓軌在這裡是微步。選有 snare 的那一步，點亮第三列的第 1、3、5 格，就是一步之內的三連打。', target: 'btn:gate', manual: true },
  ] },
  { title: '5 · Pattern、chain 與不等長的 loop', steps: [
    { text: '按 Pattern Settings。點上兩列的第 12 格：這一軌的 pattern 變成 12 步就回頭，和其他 16 步的軌錯開，節奏會一直變化。', target: 'btn:settings', done: (s, m) => s.panel.view === 'settings' && sigRange(s) !== m.x, mark: s => ({ x: sigRange(s) }) },
    { text: '按 Patterns。每一直行是一軌，每一橫列是一個 pattern。點目前這軌直行的第二格：它會改播第 2 個 pattern（現在是空的）。', target: 'btn:patterns', done: (s, m) => s.panel.view === 'patterns' && sigChain(s) !== m.x, mark: s => ({ x: sigChain(s) }) },
    { text: '把兩個 pattern 串起來：按右鍵按住某一軌的第一格，再點同一直行的第二格，然後右鍵放開。那一軌就會 1、2、1、2 輪流播。', target: 'pads:1,9', done: s => s.state.tracks.some(t => t.chain[1] > t.chain[0]) },
    { text: '想把第 1 個 pattern 複製到第 2 個再改：點一下 Duplicate（按住），點來源格，再點目的格，最後再點一下 Duplicate 放開。', target: 'btn:duplicate', manual: true },
  ] },
  { title: '6 · 混音、效果、整首歌的段落', steps: [
    { text: '按 Mixer。第一列是各軌的靜音開關；8 顆旋鈕是各軌音量。轉一顆旋鈕改某一軌的音量，或點第一列的一格把那一軌靜音。', target: 'btn:mixer', done: (s, m) => s.panel.view === 'mixer' && sigMix(s) !== m.x, mark: s => ({ x: sigMix(s) }) },
    { text: '按 FX。點第三列的某一格選 reverb，然後轉某一軌對應的旋鈕，把它送進 reverb。', target: 'btn:fx', done: s => s.panel.view === 'fx' && s.state.tracks.some(t => t.reverb > 0 || t.delay > 0) },
    { text: '回到 Mixer。點一下 Shift（按住），再點下兩列的第一格：目前「每軌播哪些 pattern」被存成 scene 1。放開 Shift。', target: 'btn:mixer', done: s => s.panel.view === 'mixer' && !!s.state.scenes[0] && !s.panel.shift },
    { text: '到 Patterns 換一下某些軌的 pattern（或靜音幾軌的 pattern），回 Mixer 用同樣方式存成 scene 2。之後點 scene 格就能切換段落；右鍵按住 scene 1 再點 scene 2 會依序播放。', target: 'btn:patterns', manual: true },
  ] },
  { title: '7 · 速度、音階', steps: [
    { text: '按 Tempo / Swing。pad 顯示 BPM。拖動旋鈕 1 改速度，旋鈕 2 加一點 swing（例如 58）。', target: 'btn:tempo', done: (s, m) => s.panel.view === 'tempo' && (s.state.tempo !== m.t || s.state.swing !== m.w), mark: s => ({ t: s.state.tempo, w: s.state.swing }) },
    { text: '按 Scales。上兩列選根音，下兩列選音階。選一個不同的音階，已錄的旋律會自動跟著變。', target: 'btn:scales', done: (s, m) => s.panel.view === 'scales' && (s.state.scale !== m.sc || s.state.root !== m.r), mark: s => ({ sc: s.state.scale, r: s.state.root }) },
  ] },
  { title: '8 · 存檔、匯出、檢查', steps: [
    { text: '在左側 Save as new 輸入一個名字，按 Save。存檔永遠是新增一份，不會覆寫任何東西。', target: '#saveForm', done: s => s.projects.saved.some(p => p.name === s.state.name) && !s.dirty },
    { text: '按面板下方的 Export loop (FLAC)。它會算出一段頭尾接得起來的 loop，並列出量測結果與體檢結果。', target: '#exportFlac', manual: true },
    { text: '完成。之後你也可以直接叫我作曲：我用同一套指令改這個專案，你會在畫面上即時看到變化。', manual: true },
  ] },
];
