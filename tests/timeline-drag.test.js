const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function harness() {
  const source = fs.readFileSync('web/app.js', 'utf8');
  const section = source.slice(source.indexOf("board.addEventListener('pointerdown'"), source.indexOf("$('exitTrackFocus').onclick"));
  const handlers = {}, frames = new Map(); let next = 1, renders = [], selected = [], liveUpdates = 0;
  const row = { dataset: { trackKey: 'channel:1' } };
  const lane = { clientWidth: 100, dataset: { channel: '1' }, getBoundingClientRect: () => ({ left: 0, right: 100 }), closest: () => row };
  const board = { addEventListener: (type, fn) => handlers[type] = fn, setPointerCapture() {}, classList: { add() {}, remove() {} } };
  const ctx = { board, timelineLanes: '.lane,.track-group-bar', tapTime: e => e.timeStamp > 0 ? e.timeStamp : 0, trackClickAction: 'select', drag: undefined, reorderDrag: undefined, trackResize: undefined, lastTrackTap: null, trackTapTimer: 0, start: 1000, span: 100, liveTrack: false, followLive: false,
    getComputedStyle: () => ({ getPropertyValue: () => '0' }), timeline: () => renders.push(ctx.start),
    requestAnimationFrame: fn => { const id = next++; frames.set(id, fn); return id; }, cancelAnimationFrame: id => frames.delete(id),
    performance: { now: () => 0 }, selectTrack: id => selected.push(id), handleTimelineBackgroundClick() {}, setFollow() {}, updateLiveFrame: () => liveUpdates++,
    Math, Number, JSON, setTimeout, clearTimeout };
  vm.createContext(ctx); vm.runInContext(section, ctx);
  const event = (x, type = 'pointermove') => ({ type, pointerId: 1, button: 0, clientX: x, clientY: 0, target: { closest: selector => selector.split(',').includes('.lane') ? lane : null }, preventDefault() {} });
  return { ctx, handlers, frames, renders, selected, get liveUpdates() { return liveUpdates; }, event, frame() { const work = [...frames.values()]; frames.clear(); work.forEach(fn => fn()); } };
}

test('horizontal movement coalesces redraws and flushes the final position', () => {
  const h = harness();
  h.handlers.pointerdown(h.event(10, 'pointerdown'));
  h.handlers.pointermove(h.event(20)); h.handlers.pointermove(h.event(30));
  assert.deepEqual(h.renders, []);
  h.frame(); assert.deepEqual(h.renders, [980]);
  h.handlers.pointermove(h.event(40)); h.handlers.pointermove(h.event(50));
  h.handlers.pointerup(h.event(50, 'pointerup'));
  assert.deepEqual(h.renders, [980, 960]);
  h.frame(); assert.deepEqual(h.renders, [980, 960]);
});

for (const ending of ['pointercancel', 'lostpointercapture']) {
  test(`${ending} flushes pending movement without a later redraw`, () => {
    const h = harness(); h.handlers.pointerdown(h.event(10, 'pointerdown'));
    h.handlers.pointermove(h.event(30)); h.handlers[ending](h.event(30, ending));
    assert.deepEqual(h.renders, [980]); h.frame(); assert.deepEqual(h.renders, [980]);
    assert.deepEqual(h.selected, []);
  });
}

test('a tap selects the track without scheduling a redraw', () => {
  const h = harness(); h.handlers.pointerdown(h.event(10, 'pointerdown'));
  h.handlers.pointerup(h.event(10, 'pointerup'));
  assert.deepEqual(h.selected, [1]); assert.equal(h.frames.size, 0);
});

test('live marker movement remains immediate', () => {
  const h = harness(); h.ctx.liveTrack = true;
  h.handlers.pointerdown(h.event(99, 'pointerdown')); h.handlers.pointermove(h.event(80));
  assert.equal(h.liveUpdates, 1); assert.equal(h.frames.size, 0);
});
