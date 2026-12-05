// Who Was Driving? — plain JavaScript, no frameworks.

// ---------- Timings (seconds) ----------
const DRIVE_SECONDS = 25;
const NOTIF_TIMES = [6, 12, 18];
const ALERT_SECONDS = 1.2;      // warning the driver gets in the crash
const AEB_SECONDS = 1.2;        // the system sees a collision coming this long before impact
// What the car's display shows before impact (seconds before impact), as in the real 2018 crash
const DETECTIONS = [
  { before: 5.6, label: 'Unknown object' },
  { before: 4.0, label: 'Vehicle' },
  { before: 2.6, label: 'Bicycle' },
];
const SPEED_MPH = 40;
const STOP_THRESHOLD = 0.2;     // reaction needed to stop in time
const T2_CALM = 2;              // second test: calm driving before the alert
const T2_WARNING = 6;           // second test: warning time before impact
const ROAD_SPEED = 320;         // lane-marking speed in px/second

// ---------- Story content ----------
const PARTIES = [
  { key: 'driver',    name: 'The safety driver', desc: 'Sits behind the wheel to watch the road' },
  { key: 'engineers', name: 'The engineers',     desc: 'Built the self-driving software' },
  { key: 'managers',  name: 'The managers',      desc: 'Decided how the test cars were set up and run' },
];

const MESSAGES = [
  { from: 'Group chat: Weekend plans', text: 'Who\'s in for Saturday? Vote in the poll!' },
  { from: 'Homework reminder',         text: 'Your essay draft is due tomorrow at 9 a.m.' },
  { from: 'RideNow',                   text: 'Remember to log your shift notes.' },
];

// ---------- Global state ----------
const state = {
  firstVerdict: null,    // { driver, engineers, managers }
  messagesOpened: 0,
  reactionTime: null,    // seconds, or null if BRAKE was not pressed
  managerChoice: null,   // 'yes' (turn it off) | 'no' (keep it on)
  secondVerdict: null,
};

// ---------- Motion preference ----------
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- Sound (Web Audio, no files) ----------
// Sound stays OFF until the reader taps Start (or the speaker button).
const Sound = {
  ctx: null, master: null, hum: null, enabled: false,

  init() {
    if (this.ctx) return true;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0;
    this.master.connect(this.ctx.destination);
    return true;
  },
  setEnabled(on) {
    this.enabled = on;
    if (on && !this.init()) return;
    if (this.ctx) {
      if (on && this.ctx.state === 'suspended') this.ctx.resume();
      this.master.gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, 0.05);
    }
    const btn = document.getElementById('sound-toggle');
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.setAttribute('aria-label', on ? 'Sound on. Tap to turn sound off.' : 'Sound off. Tap to turn sound on.');
    try { localStorage.setItem('wwd-sound', on ? 'on' : 'off'); } catch (e) { /* ignore */ }
  },
  ready() { return this.ctx && this.enabled; },

  // Very quiet engine hum: two low oscillators through a low-pass filter
  startHum() {
    if (!this.ctx || this.hum) return;
    const t = this.ctx.currentTime;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(0.05, t + 1.5);
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass'; filter.frequency.value = 220;
    const o1 = this.ctx.createOscillator(); o1.type = 'sawtooth'; o1.frequency.value = 48;
    const o2 = this.ctx.createOscillator(); o2.type = 'sine'; o2.frequency.value = 96;
    const lfo = this.ctx.createOscillator(); lfo.frequency.value = 0.3;
    const lfoGain = this.ctx.createGain(); lfoGain.gain.value = 2;
    lfo.connect(lfoGain); lfoGain.connect(o1.frequency);
    o1.connect(filter); o2.connect(filter); filter.connect(gain); gain.connect(this.master);
    [o1, o2, lfo].forEach(o => o.start());
    this.hum = { gain, oscs: [o1, o2, lfo] };
  },
  // fade: seconds to fade out (0 = cut to silence)
  stopHum(fade = 0.4) {
    if (!this.hum) return;
    const { gain, oscs } = this.hum;
    const t = this.ctx.currentTime;
    gain.gain.cancelScheduledValues(t);
    gain.gain.setValueAtTime(gain.gain.value, t);
    gain.gain.linearRampToValueAtTime(0, t + Math.max(fade, 0.01));
    oscs.forEach(o => o.stop(t + Math.max(fade, 0.01) + 0.05));
    this.hum = null;
  },
  tone(freq, dur, type = 'sine', vol = 0.1, when = 0) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + when;
    const o = this.ctx.createOscillator(); o.type = type; o.frequency.value = freq;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.005);
    g.gain.setValueAtTime(vol, t + dur - 0.02);
    g.gain.linearRampToValueAtTime(0, t + dur);
    o.connect(g); g.connect(this.master);
    o.start(t); o.stop(t + dur + 0.02);
  },
  beep() { this.tone(1180, 0.14, 'square', 0.09); },
  ping() { this.tone(988, 0.09, 'sine', 0.05); this.tone(1319, 0.14, 'sine', 0.05, 0.09); },
  // Takeover request: a two-tone chime repeated through the alert
  takeover(seconds) {
    for (let s = 0; s + 0.24 <= seconds + 0.01; s += 0.3) {
      this.tone(1046, 0.11, 'sine', 0.13, s);
      this.tone(1397, 0.12, 'sine', 0.13, s + 0.12);
    }
  },
  chime() { this.tone(660, 0.16, 'triangle', 0.08); this.tone(880, 0.22, 'triangle', 0.08, 0.16); },
  rewind() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const len = Math.floor(this.ctx.sampleRate * 1.4);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const src = this.ctx.createBufferSource(); src.buffer = buf;
    const bp = this.ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 4;
    bp.frequency.setValueAtTime(600, t); bp.frequency.exponentialRampToValueAtTime(3200, t + 1.3);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.06, t + 0.1); g.gain.linearRampToValueAtTime(0, t + 1.4);
    src.connect(bp); bp.connect(g); g.connect(this.master);
    src.start(t);
  },
};

document.getElementById('sound-toggle').addEventListener('click', () => Sound.setEnabled(!Sound.enabled));

// Tapping Start turns sound on (unless the reader muted it before)
document.querySelector('#s0 [data-next]').addEventListener('click', () => {
  let pref = null;
  try { pref = localStorage.getItem('wwd-sound'); } catch (e) { /* ignore */ }
  if (pref !== 'off') Sound.setEnabled(true);
});

// ---------- Navigation ----------
const SCREENS = ['s0','s1','s2','s3','s5','s6','s7','s8','s9','s10','s10b','s11','s12','s13'];
let current = 0;
let timers = [];
let activeBrake = null;   // function to call when BRAKE / spacebar is pressed

function later(fn, ms) { const id = setTimeout(fn, ms); timers.push(id); return id; }
function every(fn, ms) { const id = setInterval(fn, ms); timers.push(id); return id; }
function clearTimers() { timers.forEach(id => { clearTimeout(id); clearInterval(id); }); timers = []; }

function show(id) {
  clearTimers();
  activeBrake = null;
  roads.forEach(r => r.stop());
  Sound.stopHum();
  if (document.activeElement) document.activeElement.blur();
  current = SCREENS.indexOf(id);
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  document.getElementById(id).classList.add('active');
  document.getElementById('progress-fill').style.width = (current / (SCREENS.length - 1) * 100) + '%';
  window.scrollTo(0, 0);
  if (onEnter[id]) onEnter[id]();
}
function next() { show(SCREENS[current + 1]); }
document.querySelectorAll('[data-next]').forEach(b => b.addEventListener('click', next));

// Reveal elements with class "r" one at a time
function revealInOrder(section, startMs, stepMs) {
  const items = [...section.querySelectorAll('.r')];
  items.forEach(el => el.classList.add('wait'));
  items.forEach((el, i) => later(() => el.classList.remove('wait'), startMs + i * stepMs));
}

// Spacebar = BRAKE whenever a BRAKE button is live
document.addEventListener('keydown', e => {
  if (e.code === 'Space' && activeBrake) {
    e.preventDefault();
    if (!e.repeat) activeBrake();
  }
});

// ---------- Road animation ----------
function makeRoad(el) {
  const lane = el.querySelector('.lane');
  let offset = 0, speed = 0, raf = null, last = 0;
  function frame(t) {
    if (last) offset = (offset + speed * (t - last) / 1000) % 80;
    last = t;
    lane.style.backgroundPosition = `0 ${offset}px`;
    raf = requestAnimationFrame(frame);
  }
  return {
    get speed() { return speed; },
    set speed(v) { speed = v; },
    start(v) { speed = v; last = 0; if (!raf) raf = requestAnimationFrame(frame); },
    stop() { if (raf) cancelAnimationFrame(raf); raf = null; },
  };
}
const road1 = makeRoad(document.getElementById('road1'));
const road2 = makeRoad(document.getElementById('road2'));
const roads = [road1, road2];

// ---------- Sliders (always add up to 100) ----------
function buildSliders(container) {
  container.innerHTML = '';
  PARTIES.forEach((p, i) => {
    const row = document.createElement('div');
    row.className = `slider-row c-${p.key}`;
    const start = i === 0 ? 34 : 33;
    row.innerHTML =
      `<div class="head"><span class="name">${p.name}</span><span class="val-wrap"><span class="val">${start}</span>%</span></div>
       <div class="desc">${p.desc}</div>
       <input type="range" min="0" max="100" step="1" value="${start}" data-key="${p.key}" aria-label="${p.name}">`;
    container.appendChild(row);
  });
  const total = document.createElement('p');
  total.className = 'total';
  container.appendChild(total);
  const inputs = [...container.querySelectorAll('input')];

  function render() {
    inputs.forEach(inp => {
      inp.closest('.slider-row').querySelector('.val').textContent = inp.value;
      inp.style.setProperty('--pct', inp.value + '%');
    });
    total.textContent = 'Total: ' + inputs.reduce((a, i) => a + +i.value, 0) + '%';
  }

  inputs.forEach((inp, i) => inp.addEventListener('input', () => {
    const others = inputs.filter((_, j) => j !== i);
    const remaining = 100 - +inp.value;
    const otherSum = others.reduce((a, o) => a + +o.value, 0);
    let given = 0;
    others.forEach((o, k) => {
      let v;
      if (k === others.length - 1) v = remaining - given;
      else if (otherSum === 0) v = Math.round(remaining / others.length);
      else v = Math.round(+o.value / otherSum * remaining);
      o.value = v;
      given += v;
    });
    render();
  }));
  render();
}
document.querySelectorAll('.sliders').forEach(buildSliders);

document.querySelectorAll('[data-save]').forEach(btn => btn.addEventListener('click', () => {
  const key = btn.dataset.save;
  const result = {};
  document.querySelectorAll(`.sliders[data-set="${key}"] input`).forEach(inp => { result[inp.dataset.key] = +inp.value; });
  state[key] = result;
  next();
}));

// ---------- Screen 3: the drive ----------
const openedSet = new Set();

function startDrive() {
  openedSet.clear();
  state.messagesOpened = 0;
  state.reactionTime = null;

  const notifs = document.getElementById('notifs');
  const ped = document.querySelector('#road1 .ped');
  notifs.innerHTML = '';
  document.getElementById('takeover').classList.add('hidden');
  document.getElementById('msg-modal').classList.add('hidden');
  ped.classList.add('hidden');
  ped.style.transition = 'none';
  ped.style.top = '5%';

  road1.start(ROAD_SPEED);
  Sound.startHum();

  // Driver-assist display: the car sees something ahead and keeps relabeling it.
  // No sound while this happens; the only warning is the takeover alert.
  const cluster = document.getElementById('cluster1');
  const obj = document.querySelector('#viz1 .viz-obj');
  cluster.classList.remove('stopped');
  document.getElementById('speed1').textContent = SPEED_MPH;
  resetVizObject(obj);
  const impact = DRIVE_SECONDS + ALERT_SECONDS;
  DETECTIONS.forEach((d, i) => later(() => {
    if (i === 0) moveVizObject(obj, d.before, { left: '40%', top: '8%' }, { left: '62%', top: '64%' });
    setVizLabel(obj, d.label);
  }, (impact - d.before) * 1000));

  NOTIF_TIMES.forEach((t, i) => later(() => addNotification(i), t * 1000));
  later(startAlert, DRIVE_SECONDS * 1000);
}

const APP_ICONS = [
  { letter: 'G', color: '#3fbf7f', app: 'Messages' },
  { letter: 'H', color: '#e0794a', app: 'Reminders' },
  { letter: 'R', color: '#a985f0', app: 'RideNow' },
];

function notifHTML(i, line) {
  const m = MESSAGES[i], ic = APP_ICONS[i];
  return `<span class="app-icon" style="background:${ic.color}">${ic.letter}</span>
    <span class="n-top"><span>${ic.app}</span><span>now</span></span>
    <span class="n-body"><b>${m.from}</b>${line}</span>`;
}

function addNotification(i) {
  const m = MESSAGES[i];
  const btn = document.createElement('button');
  btn.className = 'notif';
  btn.innerHTML = notifHTML(i, 'New message · tap to open');
  if (Sound.ready()) Sound.ping();
  btn.addEventListener('click', () => {
    if (!openedSet.has(i)) { openedSet.add(i); state.messagesOpened = openedSet.size; }
    btn.classList.add('read');
    btn.innerHTML = notifHTML(i, 'Opened');
    document.getElementById('msg-from').textContent = m.from;
    document.getElementById('msg-text').textContent = m.text;
    document.getElementById('msg-modal').classList.remove('hidden');
  });
  const list = document.getElementById('notifs');
  list.insertBefore(btn, list.firstChild);
}
document.getElementById('msg-close').addEventListener('click', () => {
  document.getElementById('msg-modal').classList.add('hidden');
});

// Small top-down display helpers
function resetVizObject(obj) {
  obj.classList.add('hidden');
  obj.classList.remove('relabel');
  obj.style.transition = 'none';
  obj.style.left = ''; obj.style.top = '';
}
function moveVizObject(obj, seconds, from, to) {
  obj.style.transition = 'none';
  obj.style.left = from.left; obj.style.top = from.top;
  obj.classList.remove('hidden');
  void obj.offsetWidth;
  obj.style.transition = `left ${seconds}s linear, top ${seconds}s linear`;
  obj.style.left = to.left; obj.style.top = to.top;
}
function setVizLabel(obj, label) {
  obj.querySelector('span').textContent = label;
  obj.classList.remove('relabel');
  void obj.offsetWidth;
  obj.classList.add('relabel');
}
function freezeVizObject(obj) {
  const cs = getComputedStyle(obj);
  const left = cs.left, top = cs.top;
  obj.style.transition = 'none';
  obj.style.left = left; obj.style.top = top;
}

// ---------- Screen 4: the alert ----------
function startAlert() {
  document.getElementById('msg-modal').classList.add('hidden');
  const takeover = document.getElementById('takeover');
  const fill = document.getElementById('takeover-fill');
  const brake = document.getElementById('brake1');
  const ped = document.querySelector('#road1 .ped');

  // Pedestrian only becomes visible at the far edge of the headlights
  ped.classList.remove('hidden');
  ped.style.transition = 'none';
  ped.style.left = '70%';
  ped.style.top = '34%';
  void ped.offsetWidth;
  ped.style.transition = `top ${ALERT_SECONDS}s linear`;
  ped.style.top = '64%';

  // Repeated takeover chime through the whole alert
  if (Sound.ready()) Sound.takeover(ALERT_SECONDS);

  takeover.classList.remove('hidden');
  fill.style.transition = 'none';
  fill.style.width = '100%';
  void fill.offsetWidth;
  fill.style.transition = `width ${ALERT_SECONDS}s linear`;
  fill.style.width = '0%';

  const startedAt = performance.now();
  brake.disabled = false;
  activeBrake = () => {
    if (state.reactionTime !== null) return;
    state.reactionTime = (performance.now() - startedAt) / 1000;
    brake.disabled = true;
    brake.textContent = 'BRAKING…';
  };
  brake.onclick = activeBrake;

  later(endAlert, ALERT_SECONDS * 1000);
}

function endAlert() {
  activeBrake = null;
  const brake = document.getElementById('brake1');
  brake.onclick = null;
  brake.textContent = 'BRAKE';
  road1.stop();
  const stopped = state.reactionTime !== null && state.reactionTime < STOP_THRESHOLD;
  const screen = document.getElementById('s3');
  document.getElementById('takeover').classList.add('hidden');
  document.querySelector('#road1 .ped').classList.add('hidden');   // never show the impact itself
  document.getElementById('cluster1').classList.add('stopped');
  document.querySelector('#viz1 .viz-obj').classList.add('hidden');
  Sound.stopHum(0);                     // cut to silence
  if (!stopped) {
    if (!reducedMotion()) screen.classList.add('shake');
    const flash = document.getElementById('flash');
    flash.classList.add('on');
    later(() => flash.classList.remove('on'), 90);
  }
  const fade = document.getElementById('fade');
  later(() => fade.classList.add('on'), 450);
  later(() => {
    screen.classList.remove('shake');
    show('s5');
    fade.classList.remove('on');
  }, 2200);
}

// ---------- Screen 5: what just happened ----------
function enterWhatHappened() {
  const t = state.reactionTime;
  let line;
  if (t === null) line = "You didn't brake in time.";
  else if (t < STOP_THRESHOLD) line = `You reacted in ${t.toFixed(2)} seconds. Almost no human can react that fast. In the real crash, the car did not stop.`;
  else line = `You reacted in ${t.toFixed(2)} seconds.`;
  document.getElementById('react-line').textContent = line;
  revealInOrder(document.getElementById('s5'), 1000, 1400);
}

// ---------- Screen 6: rewind + the car's log ----------
function enterLog() {
  const rw = document.getElementById('rewind');
  rw.classList.remove('hidden');
  if (Sound.ready()) Sound.rewind();
  const s6 = document.getElementById('s6');
  s6.querySelectorAll('.r').forEach(el => el.classList.add('wait'));
  later(() => { rw.classList.add('hidden'); revealInOrder(s6, 0, 700); }, reducedMotion() ? 800 : 1500);
}

// ---------- Screen 7: manager choice ----------
document.querySelectorAll('[data-choice]').forEach(b => b.addEventListener('click', () => {
  state.managerChoice = b.dataset.choice;
  document.getElementById('choice-text').textContent = state.managerChoice === 'yes'
    ? 'In 2018, Uber made the same choice for its test cars.'
    : 'You kept it on. In 2018, Uber turned it off.';
  document.getElementById('choice-row').classList.add('hidden');
  document.getElementById('choice-result').classList.remove('hidden');
}));
function enterChoice() {
  document.getElementById('choice-row').classList.remove('hidden');
  document.getElementById('choice-result').classList.add('hidden');
}

// ---------- Screen 10: second test ----------
function enterTest2() {
  document.getElementById('t2-start').classList.remove('hidden');
  document.getElementById('t2-intro').classList.remove('hidden');
  document.getElementById('t2-drive').classList.add('hidden');
  document.getElementById('t2-result').classList.add('hidden');
  document.getElementById('alert2').classList.add('hidden');
  const ped = document.querySelector('#road2 .ped');
  ped.classList.add('hidden');
  ped.classList.remove('detected');
  ped.style.transition = 'none';
  ped.style.top = '5%';
  ped.style.left = '70%';
  ped.style.opacity = '';
  document.getElementById('cluster2').classList.remove('stopped');
  document.getElementById('speed2').textContent = SPEED_MPH;
  resetVizObject(document.querySelector('#viz2 .viz-obj'));
}

document.getElementById('t2-start').addEventListener('click', () => {
  document.getElementById('t2-start').classList.add('hidden');
  document.getElementById('t2-drive').classList.remove('hidden');
  road2.start(ROAD_SPEED);
  Sound.startHum();
  later(startAlert2, T2_CALM * 1000);
});

function startAlert2() {
  const alertBox = document.getElementById('alert2');
  const status = document.getElementById('alert2-status');
  const brake = document.getElementById('brake2');
  const ped = document.querySelector('#road2 .ped');
  alertBox.classList.remove('hidden');
  brake.disabled = false;
  brake.textContent = 'BRAKE';

  if (Sound.ready()) Sound.chime();
  const obj = document.querySelector('#viz2 .viz-obj');
  const speedEl = document.getElementById('speed2');
  moveVizObject(obj, T2_WARNING, { left: '40%', top: '8%' }, { left: '62%', top: '64%' });
  setVizLabel(obj, 'Pedestrian');

  // The car shows what it sees far ahead; she gets closer while the car slows itself
  ped.classList.remove('hidden');
  ped.classList.add('detected');
  ped.style.top = '5%';
  void ped.offsetWidth;
  ped.style.transition = `top ${T2_WARNING}s linear`;
  ped.style.top = '30%';

  const t0 = performance.now();
  let done = false;
  const tick = every(() => {
    const elapsed = (performance.now() - t0) / 1000;
    road2.speed = ROAD_SPEED * Math.max(0.35, 1 - elapsed / T2_WARNING); // car slows by itself
    speedEl.textContent = Math.round(SPEED_MPH * road2.speed / ROAD_SPEED);
    const left = Math.max(0, T2_WARNING - elapsed);
    status.textContent = `Car is slowing down · Impact in ${left.toFixed(1)} s`;
  }, 100);

  function stopCar(byDriver) {
    if (done) return;
    done = true;
    activeBrake = null;
    clearInterval(tick);
    brake.disabled = true;
    brake.textContent = byDriver ? 'STOPPED' : 'STOPPED BY EMERGENCY BRAKING';
    status.textContent = 'Car stopped. The pedestrian crosses safely.';
    // freeze pedestrian where it is, then let her walk off the road
    const top = getComputedStyle(ped).top;
    ped.style.transition = 'none';
    ped.style.top = top;
    Sound.stopHum(1.2);
    freezeVizObject(obj);
    const slow = every(() => {
      road2.speed *= 0.6;
      if (road2.speed < 5) { road2.speed = 0; clearInterval(slow); document.getElementById('cluster2').classList.add('stopped'); }
      speedEl.textContent = Math.round(SPEED_MPH * road2.speed / ROAD_SPEED);
    }, 100);
    later(() => {
      ped.classList.remove('detected');
      ped.style.transition = 'left 1.6s ease-in-out, opacity .6s 1.2s';
      ped.style.left = '104%';
      ped.style.opacity = '0';
      obj.style.transition = 'left 1.6s ease-in-out, opacity .6s 1s';
      obj.style.left = '104%';
    }, 500);
    later(() => {
      ped.style.opacity = '';
      document.getElementById('t2-stopped').textContent =
        byDriver ? 'You stopped in time.' : 'The car stopped itself in time.';
      document.getElementById('t2-intro').classList.add('hidden');
      document.getElementById('t2-drive').classList.add('hidden');
      document.getElementById('t2-result').classList.remove('hidden');
    }, 2200);
  }

  activeBrake = () => stopCar(true);
  brake.onclick = activeBrake;
  // Emergency braking is ON: if the driver never brakes, the car stops itself.
  later(() => stopCar(false), (T2_WARNING - AEB_SECONDS) * 1000);
}

// ---------- Screen 10b: two different questions ----------
// Left column first, a pause, then the right column one check at a time.
function enterTwoQuestions() {
  revealInOrder(document.getElementById('s10b'), 300, 1000);
}

// ---------- Screen 11: three questions (interactive) ----------
const QUESTIONS = [
  'Did they know about the risk?',
  'Could they have changed it?',
  'Did they do what they should have?',
];

// What the evidence says for each party. score feeds the meter:
// knew the risk + could change it + didn't act (1 = fully, 0.5 = partly).
function evidenceFor(key) {
  const n = state.messagesOpened;
  if (key === 'driver') return [
    { text: '<b>Yes</b> – her job was to watch the road.', score: 1 },
    { text: '<b>Only partly</b> – she had about 1.2 seconds.', src: "Evidence 1: The car's log", score: 0.5 },
    n > 0
      ? { text: `<b>No</b> – she looked at her phone. So did you, ${n === 1 ? 'once' : n + ' times'}.`, score: 1 }
      : { text: '<b>Police say no.</b> You never looked away, and you still crashed.', score: 0.5 },
  ];
  if (key === 'engineers') return [
    { text: '<b>Yes</b> – the message about night detection.', src: "Evidence 3: The engineers' message", score: 1 },
    { text: '<b>Yes</b> – fix it or warn drivers.', score: 1 },
    { text: '<b>No</b> – they left it out of the manual.', score: 1 },
  ];
  return [
    { text: '<b>Yes</b> – they turned off emergency braking.', src: 'Evidence 2: The meeting note', score: 1 },
    { text: '<b>Yes</b> – keep it on, check on drivers, shorter shifts.', score: 1 },
    { text: '<b>No</b> – they built a plan that depended on a tired person reacting in about 1.2 seconds.', score: 1 },
  ];
}

let pqParty = 0, pqQuestion = 0, pqAnswers = [];
state.questionAnswers = {};   // reader's Yes/No answers per party

function enterQuestions() {
  pqParty = 0;
  startParty();
}

function startParty() {
  pqQuestion = 0;
  pqAnswers = [];
  const p = PARTIES[pqParty];
  document.getElementById('pq').className = `pq c-${p.key}`;
  document.getElementById('pq-name').textContent = p.name;
  document.getElementById('pq-step').textContent = `Party ${pqParty + 1} of 3`;
  document.getElementById('pq-ask').classList.remove('hidden');
  document.getElementById('pq-result').classList.add('hidden');
  showQuestion();
}

function showQuestion() {
  document.getElementById('pq-qnum').textContent = `Question ${pqQuestion + 1} of 3`;
  const q = document.getElementById('pq-question');
  q.textContent = QUESTIONS[pqQuestion];
  q.style.animation = 'none'; void q.offsetWidth; q.style.animation = '';
}

document.querySelectorAll('[data-yn]').forEach(b => b.addEventListener('click', () => {
  pqAnswers.push(b.dataset.yn);
  b.blur();
  pqQuestion++;
  if (pqQuestion < QUESTIONS.length) showQuestion();
  else showPartyResult();
}));

function showPartyResult() {
  const p = PARTIES[pqParty];
  state.questionAnswers[p.key] = pqAnswers.slice();
  const ev = evidenceFor(p.key);
  document.getElementById('pq-rows').innerHTML = ev.map((e, i) => `
    <div class="ev-row">
      <div class="q">${QUESTIONS[i]}</div>
      <div class="you">You said: ${pqAnswers[i]}</div>
      <div>The evidence says: ${e.text}</div>
      ${e.src ? `<span class="src">${e.src}</span>` : ''}
    </div>`).join('');

  const meter = document.getElementById('pq-meter');
  meter.style.transition = 'none';
  meter.style.width = '0';
  void meter.offsetWidth;
  meter.style.transition = '';
  const score = ev.reduce((a, e) => a + e.score, 0);
  later(() => { meter.style.width = (score / 3 * 100) + '%'; }, 200);

  const btn = document.getElementById('pq-next');
  btn.textContent = pqParty < PARTIES.length - 1 ? `Next: ${PARTIES[pqParty + 1].name.toLowerCase()}` : 'Judge again';
  document.getElementById('pq-ask').classList.add('hidden');
  document.getElementById('pq-result').classList.remove('hidden');
}

document.getElementById('pq-next').addEventListener('click', () => {
  if (pqParty < PARTIES.length - 1) { pqParty++; startParty(); window.scrollTo(0, 0); }
  else next();
});

// ---------- Screen 13: ending ----------
function enterEnding() {
  // Name the shift in the driver's share
  const A = state.firstVerdict ? state.firstVerdict.driver : 0;
  const B = state.secondVerdict ? state.secondVerdict.driver : 0;
  let shift;
  if (A - B >= 10) {
    shift = `At first, you gave the driver ${A}%. Now you give her ${B}%. You started by asking who acted last. You ended by asking who could have prevented it.`;
  } else if (B - A >= 10) {
    shift = `You gave the driver more responsibility than before: ${A}% to ${B}%. That's a real position too. Did the evidence about the engineers and managers change anything for you?`;
  } else {
    shift = `Your answer barely changed: ${A}% to ${B}%. That's fair. The driver did act last. But look at the other two: could they have prevented it?`;
  }
  document.getElementById('shift-line').textContent = shift;

  const bars = document.getElementById('bars');
  bars.innerHTML = PARTIES.map(p => {
    const a = state.firstVerdict ? state.firstVerdict[p.key] : 0;
    const b = state.secondVerdict ? state.secondVerdict[p.key] : 0;
    return `<div class="party-bars c-${p.key}"><b>${p.name}</b>
      <div class="bar-row"><span class="lbl">Before</span><div class="bar-track"><div class="bar before" data-w="${a}"></div></div><span class="num">${a}%</span></div>
      <div class="bar-row"><span class="lbl">After</span><div class="bar-track"><div class="bar after" data-w="${b}"></div></div><span class="num">${b}%</span></div>
    </div>`;
  }).join('');
  // Grow the bars in after the screen fades in
  later(() => bars.querySelectorAll('.bar').forEach(el => { el.style.width = el.dataset.w + '%'; }), 350);

  const n = state.messagesOpened;
  document.getElementById('messages-line').textContent = n > 0
    ? `You opened ${n} ${n === 1 ? 'message' : 'messages'}. That was your choice, and it still matters. But even if you hadn't, you couldn't have stopped the car.`
    : "You never looked at your phone. You still couldn't stop the car.";
}

// ---------- What runs when each screen opens ----------
const onEnter = {
  s3: startDrive,
  s5: enterWhatHappened,
  s6: enterLog,
  s7: enterChoice,
  s10: enterTest2,
  s10b: enterTwoQuestions,
  s11: enterQuestions,
  s13: enterEnding,
};

show('s0');
