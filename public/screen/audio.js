// 音效：用程式合成，不需要音檔。滾動聲＋球碰撞聲＋出球的「叮」。
let ctx, out, rumbleGain, noise, enabled = true;

export function unlockAudio() {
  if (ctx) return ctx.resume();
  ctx = new AudioContext();
  // 總音量後面接壓縮器，聲音開大也不會破音
  const comp = ctx.createDynamicsCompressor();
  out = ctx.createGain(); out.gain.value = 0.9;
  out.connect(comp).connect(ctx.destination);
  const len = ctx.sampleRate * 2; noise = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = noise.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  const src = ctx.createBufferSource(); src.buffer = noise; src.loop = true;
  const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 700; bp.Q.value = 0.6;
  rumbleGain = ctx.createGain(); rumbleGain.gain.value = 0;
  src.connect(bp).connect(rumbleGain).connect(out); src.start();
  ctx.resume();
}

export const setSound = on => { enabled = on; if (!on && rumbleGain) rumbleGain.gain.value = 0; };

// level：0 安靜待機、1 開球前加速翻滾。每一格畫面呼叫一次
export function rumble(level) {
  if (!ctx || !enabled) return;
  rumbleGain.gain.setTargetAtTime(0.1 + level * 0.5, ctx.currentTime, 0.25);
  if (Math.random() < (level > 0 ? 0.3 : 0.04)) clack(level > 0 ? 0.3 : 0.1);
}
export const hush = () => { if (ctx) rumbleGain.gain.setTargetAtTime(0, ctx.currentTime, 0.1); };

// 球互撞的「喀」：一小段雜訊過高頻濾波
function clack(vol) {
  const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(), t = ctx.currentTime;
  s.buffer = noise; f.type = 'bandpass'; f.frequency.value = 1600 + Math.random() * 2600; f.Q.value = 4;
  g.gain.setValueAtTime(vol * (0.5 + Math.random() * 0.5), t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
  s.connect(f).connect(g).connect(out); s.start(t, Math.random() * 1.5, 0.06);
}

function tone(freq, dur, vol, type = 'sine', at = 0) {
  const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + at;
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(out); o.start(t); o.stop(t + dur);
}

export function ding() {
  if (!ctx || !enabled) return;
  tone(659.3, 1.6, 0.35); tone(1318.5, 1.8, 0.5); tone(1976, 1.3, 0.3); tone(2637, 0.9, 0.15, 'sine', 0.02);
}
