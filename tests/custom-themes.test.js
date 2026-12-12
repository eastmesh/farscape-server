const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync(require('node:path').join(__dirname, '../web/app.js'), 'utf8');
const start = source.indexOf("fetch('custom-themes.json'");
const end = source.indexOf('\nlet vividTimeline=', start);
assert.ok(start >= 0 && end > start);

async function run(response) {
  const saved = {themeStyle: 'x-missing', colorScheme: 'x-night-dark'};
  const state = {themeStyle: saved.themeStyle, colorScheme: saved.colorScheme};
  const select = values => ({ options: values.map(value => ({value})), _value: '',
    set value(value) { this._value = this.options.some(o => o.value === value) ? value : ''; },
    get value() { return this._value; }, append(group) { this.options.push(...group.options); } });
  const selects = {themeStyle: select(['modern', 'leaf']), colorScheme: select(['standard', 'field'])};
  const ctx = { ...state, customAppearance: id => /^x-[a-z0-9-]{1,38}$/.test(id || ''),
    $: id => selects[id], fetch: () => response(),
    document: {createElement: tag => tag === 'optgroup' ? {options: [], append(option) { this.options.push(option); }} : {}},
    localStorage: {setItem(key, value) { saved[key] = value; }},
    applyAppearance() { ctx.applied = [ctx.themeStyle, ctx.colorScheme]; }};
  // The colour scheme helpers from app.js: Settings lists each scheme once and the header button picks its version.
  ctx.knownSchemes = new Set(['standard-dark', 'standard-light', 'field-dark', 'field-light']);
  ctx.schemeFamily = id => String(id || '').replace(/-(?:dark|light)$/, '');
  ctx.syncColorSchemeControls = () => { selects.colorScheme.value = ctx.schemeFamily(ctx.colorScheme); };
  ctx.setColorScheme = id => { ctx.colorScheme = id; ctx.applyAppearance(); ctx.syncColorSchemeControls(); ctx.localStorage.setItem('colorScheme', id); };
  vm.runInNewContext(source.slice(start, end), ctx);
  await new Promise(resolve => setImmediate(resolve));
  return {ctx, saved, selects};
}

test('missing custom selections fall back and persist after a valid manifest', async () => {
  const {ctx, saved, selects} = await run(() => Promise.resolve({ok: true, json: async () => ({styles: [], schemes: []})}));
  assert.deepEqual(ctx.applied, ['modern', 'standard-dark']);
  assert.equal(selects.themeStyle.value, 'modern');
  assert.equal(selects.colorScheme.value, 'standard');
  assert.deepEqual(saved, {themeStyle: 'modern', colorScheme: 'standard-dark'});
});

for (const [name, response] of [
  ['network failure', () => Promise.reject(new Error('offline'))],
  ['HTTP failure', () => Promise.resolve({ok: false})],
  ['malformed JSON', () => Promise.resolve({ok: true, json: async () => { throw new Error('bad JSON'); }})],
  ['invalid manifest', () => Promise.resolve({ok: true, json: async () => null})],
]) {
  test(`${name} uses temporary defaults without erasing saved selections`, async () => {
    const {ctx, saved, selects} = await run(response);
    assert.deepEqual(ctx.applied, ['modern', 'standard-dark']);
    assert.equal(selects.themeStyle.value, 'modern');
    assert.equal(selects.colorScheme.value, 'standard');
    assert.deepEqual(saved, {themeStyle: 'x-missing', colorScheme: 'x-night-dark'});
  });
}

test('available custom selections remain active and saved', async () => {
  const {ctx, saved, selects} = await run(() => Promise.resolve({ok: true, json: async () => ({styles: [{id: 'x-missing', label: 'Mine'}], schemes: [{id: 'x-night-dark', label: 'Night · Dark'}, {id: 'x-night-light', label: 'Night · Light'}]})}));
  assert.equal(selects.themeStyle.value, 'x-missing');
  assert.equal(selects.colorScheme.value, 'x-night');
  assert.deepEqual(selects.colorScheme.options.filter(o => o.value.startsWith('x-')).map(o => [o.value, o.textContent]), [['x-night', 'Night']]);
  assert.ok(ctx.knownSchemes.has('x-night-light'), 'the light version is known to the header switch');
  assert.equal(ctx.themeStyle, 'x-missing');
  assert.equal(ctx.colorScheme, 'x-night-dark');
  assert.deepEqual(saved, {themeStyle: 'x-missing', colorScheme: 'x-night-dark'});
});
