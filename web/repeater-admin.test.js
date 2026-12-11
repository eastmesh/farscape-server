const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const admin = require('./repeater-admin.js');
const html = fs.readFileSync(__dirname + '/index.html', 'utf8');
const app = fs.readFileSync(__dirname + '/app.js', 'utf8');
const source = fs.readFileSync(__dirname + '/repeater-admin.js', 'utf8');
// The site build copies each script it serves.
const build = fs.readFileSync(__dirname + '/../scripts/build-hosted.sh', 'utf8');

test('the repeater admin panel is served, loaded after app.js and sits beside the conversation', () => {
  assert.match(html, /<script src="app\.js(\?v=[^"]*)?" defer><\/script><script src="repeater-admin\.js" defer><\/script>/);
  assert.match(build, /^cp [^\n]*web\/repeater-admin\.js[^\n]*"\$out\/"$/m);
  assert.match(html, /Nothing is transmitted\.<\/p><\/div><\/div><div id="repeaterAdmin" class="repeater-admin" role="region" aria-labelledby="repeaterTitle" hidden><\/div><\/section>/);
  assert.match(html, /<input type="checkbox" data-side-filter="repeaters" checked> Repeaters<\/label>/);
});

test('repeaters open the admin panel from the chat list, and opening a chat closes it', () => {
  assert.match(app, /if\(d\.type==='repeater' && d\.key\)return sideRow\(`device:\$\{d\.key\}`/);
  assert.match(app, /onclick:\(\)=>\{closeChatPicker\(\);window\.repeaterAdmin\?\.open\(d\);\}/);
  assert.match(app, /function openConversation\(id\) \{\n  window\.repeaterAdmin\?\.close\?\.\(\);/);
  assert.match(app, /pressed:entry\.id===activeChannel && !repeaterAdminKey\(\)/, 'the open chat is not marked while a repeater is shown');
  const ctx = {window: {}};
  vm.createContext(ctx);
  vm.runInContext(app.split('\n').find(line => line.startsWith('function sideDeviceSection(')) + '\n' + app.slice(app.indexOf('function repeaterAdminKey('), app.indexOf('function sideDeviceFreshness(')), ctx);
  assert.equal(ctx.sideDeviceSection({type: 'repeater'}), 'repeaters');
  assert.equal(ctx.repeaterAdminKey(), null);
  ctx.window.repeaterAdmin = {key: () => 'ab'};
  assert.equal(ctx.repeaterAdminKey(), 'ab');
  assert.deepEqual(['admin', 'guest', 'pending', 'out'].map(ctx.repeaterLoginText), ['logged in', 'logged in as guest', 'logging in…', '']);
});

test('battery, durations and clock differences read naturally', () => {
  assert.equal(admin.batteryPercent(4200), 100);
  assert.equal(admin.batteryPercent(3840), 50);
  assert.equal(admin.batteryPercent(3000), 0);
  assert.equal(admin.batteryPercent(0), null);
  assert.equal(admin.batteryText(4105), '4.11 V (about 89%)');
  assert.equal(admin.batteryText(undefined), 'Unknown');
  assert.equal(admin.duration(42), '42 s');
  assert.equal(admin.duration(3 * 60), '3 min');
  assert.equal(admin.duration(2 * 3600 + 5 * 60), '2 h 5 min');
  assert.equal(admin.duration(3 * 86400 + 4 * 3600), '3 d 4 h');
  assert.equal(admin.clockDifference(30), 'matches this computer');
  assert.equal(admin.clockDifference(-600), '10 min behind this computer');
  assert.equal(admin.clockDifference(7200), '2 h 0 min ahead of this computer');
});

test('radio settings are split, compared by value and written back as the repeater reads them', () => {
  assert.deepEqual({...admin.splitRadio('869.525,250.0,11,5')}, {freq: '869.525', bw: '250', sf: '11', cr: '5'});
  assert.equal(admin.splitRadio('869.525,250'), null);
  assert.equal(admin.splitRadio('a,b,c,d'), null);
  assert.equal(admin.radioValue({freq: ' 869.525', bw: '62.5', sf: '8', cr: '5'}), '869.525,62.5,8,5');
  assert.equal(admin.radioText('869.525,250,11,5'), '869.525 MHz · 250 kHz · SF 11 · CR 5');
  assert.ok(admin.sameSetting('radio', '869.525,250.0,11,5', '869.525,250,11,5'));
  assert.ok(!admin.sameSetting('radio', '869.525,250,11,5', '869.525,250,10,5'));
});

test('only the settings typed differently from what the repeater said are sent', () => {
  const settings = {name: {value: 'Hilltop'}, lat: {value: '51.500000'}, 'owner.info': {value: 'G7XYZ|Call me'}, 'guest.password': {value: 'Guest'}};
  const changes = admin.settingChanges({name: 'Hilltop', lat: '51.5', 'owner.info': 'G7XYZ|Call me', 'guest.password': 'guest', lon: '-0.1', password: 's3cret'}, settings);
  assert.deepEqual({...changes}, {'guest.password': 'guest', lon: '-0.1', password: 's3cret'}, 'numbers by value, text exactly, never-read settings and the password always');
  assert.equal(admin.ownerInfoText('G7XYZ|Call me'), 'G7XYZ\nCall me');
});

test('a setting is pending while its console command waits', () => {
  const pending = ['get name', 'set radio 869.525,250,11,5', 'password ••••••', 'set guest.password '];
  assert.ok(admin.settingPending(pending, 'name'));
  assert.ok(admin.settingPending(pending, 'radio'));
  assert.ok(admin.settingPending(pending, 'password'));
  assert.ok(admin.settingPending(pending, 'guest.password'));
  assert.ok(!admin.settingPending(pending, 'tx'));
  assert.ok(!admin.settingPending(pending, 'flood.advert.interval'));
});

test('console history steps back through what was typed, newest first', () => {
  const history = ['ver', 'get radio', 'clock'];
  let step = admin.historyStep(history, -1, 1);
  assert.deepEqual({...step}, {at: 0, text: 'clock'});
  step = admin.historyStep(history, step.at, 1);
  assert.equal(step.text, 'get radio');
  step = admin.historyStep(history, 2, 1);
  assert.deepEqual({...step}, {at: 2, text: 'ver'}, 'stops at the oldest');
  assert.deepEqual({...admin.historyStep(history, 0, -1)}, {at: -1, text: ''}, 'back down to an empty box');
});

test('the panel relies on nothing Safari 15.0 lacks', () => {
  const css = html.slice(html.indexOf('/* Repeater admin (repeater-admin.js)'), html.indexOf('/* Vivid mode uses'));
  assert.ok(css.length > 200);
  assert.doesNotMatch(css, /:has\(|color-mix\(|dvh|svh|:focus-visible|accent-color|overscroll-behavior|text-wrap|@container/);
  assert.doesNotMatch(source, /\.at\(|structuredClone|Object\.hasOwn|\.findLast|replaceAll|toSorted|\.showPopover|<dialog|new Dialog/);
  assert.doesNotMatch(source, /click\.detail|e\.detail/, 'taps are not counted from click.detail');
  assert.match(source, /h\('input',\{id,type:f\.type==='number'\?'text':f\.type,/, 'numbers are typed as text, so iOS offers a minus sign');
  assert.doesNotMatch(source, /h\('input',\{[^}]*type:'number'/);
});

test('passwords stay out of the page and the browser’s password manager for admin changes', () => {
  assert.match(source, /refs\.password=h\('input',\{type:'password',id:'repeaterPassword',maxlength:15,autocomplete:'off'/);
  assert.match(source, /autocomplete:f\.type==='password'\?'new-password':'off'/);
  assert.match(source, /if\(values\.password!==refs\.confirm\.value\)\{setStatus\('The two admin passwords don’t match\.',true\)/);
});

test('blocking is offered on others’ messages, the chat row menu and Settings → Contacts', () => {
  assert.match(html, /<button id="messageActionBlock" type="button" aria-label="Block sender" title="Block sender">/);
  assert.match(html, /<button id="chatRowMenuBlock" type="button">Block<\/button>/);
  assert.match(html, /<section id="contactsBlocked" class="contacts-histories" aria-labelledby="contactsBlockedTitle" hidden>/);
  const code = app.slice(app.indexOf('function messageBlockTarget('), app.indexOf('async function blockMessageSender('));
  const ctx = {live: true, contacts: new Map([[3, {name: 'Ann', kind: 'dm'}], [5, {name: 'Hut', kind: 'room'}]]), isOutgoingMessage: m => !!m[7], lastState: {radio: {name: 'Desk Node'}}};
  vm.createContext(ctx);
  vm.runInContext(code + ';this.target=messageBlockTarget;', ctx);
  const target = m => JSON.parse(JSON.stringify(ctx.target(m)));
  assert.deepEqual(target([3, 1, '', 'hi']), {destination: 3, name: 'Ann', companion: true}, 'a direct message blocks its companion');
  assert.deepEqual(target([0, 1, 'Sam', 'hello']), {name: 'Sam', companion: false}, 'a channel post blocks the name it was sent under');
  assert.deepEqual(target([5, 1, 'Bob', 'hi room']), {name: 'Bob', companion: false});
  assert.equal(ctx.target([0, 1, 'Me', 'mine', 0, 0, 0, true]), null, 'never our own');
  assert.equal(ctx.target([0, 1, 'Desk Node', 'echo']), null, 'nor our own name');
  assert.equal(ctx.target([0, 1, '', 'nameless']), null);
  ctx.live = false;
  assert.equal(ctx.target([0, 1, 'Sam', 'hello']), null, 'not in the demo');
});

test('the blocked list names each companion once, and names blocked on their own', () => {
  const code = app.slice(app.indexOf('function blockedRows('), app.indexOf('// Contacts the radio no longer has.'));
  const made = [];
  const el = () => ({children: [], className: '', textContent: '', append(...c) { this.children.push(...c); }});
  const ctx = {document: {createElement: el}, contactButton: (label, run) => ({label, run}), contactAction: (...args) => made.push(args)};
  vm.createContext(ctx);
  vm.runInContext(code + ';this.rows=blockedRows;', ctx);
  const rows = ctx.rows({keys: [{key: 'a1'.repeat(32), name: 'Ann'}], names: ['Ann', 'Sam']});
  assert.deepEqual(rows.map(r => r.children[0].children[0].textContent), ['Ann', 'Sam']);
  rows[1].children[1].children[0].run();
  assert.deepEqual(JSON.parse(JSON.stringify(made[0])), ['block', {name: 'Sam', blocked: false}, 'Unblocking Sam…']);
});
