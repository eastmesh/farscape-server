const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(__dirname+'/app.js','utf8'),html=fs.readFileSync(__dirname+'/index.html','utf8');
const slice=(from,to)=>source.slice(source.indexOf(from),source.indexOf(to));
const ctx={URLSearchParams,TextEncoder,TextDecoder};vm.createContext(ctx);
vm.runInContext(slice('function parseContactCard(','// Message text with its links made live'),ctx);
const key='AB'.repeat(32);
test('public keys are accepted as bare hex, ignoring spacing and case',()=>{
 assert.deepEqual({...ctx.parseContactKeyInput(` ${key} `)},{key:key.toLowerCase()});
 assert.deepEqual({...ctx.parseContactKeyInput(key.match(/.{8}/g).join(' '))},{key:key.toLowerCase()});
 assert.match(ctx.parseContactKeyInput(key.slice(2)).error,/64 hexadecimal/);
 assert.match(ctx.parseContactKeyInput('zz'+key.slice(2)).error,/64 hexadecimal/);
 assert.match(ctx.parseContactKeyInput('0'.repeat(64)).error,/not valid/);
});
test('meshcore contact links fill in the name and type',()=>{
 assert.deepEqual({...ctx.parseContactKeyInput(`meshcore://contact/add?name=Base%20Camp&public_key=${key}&type=3`)},{link:true,key:key.toLowerCase(),name:'Base Camp',type:'room'});
 assert.equal(ctx.parseContactKeyInput(`meshcore://contact/add?name=Sam&public_key=${key}&type=1`).type,'dm');
 assert.equal(ctx.parseContactKeyInput(`meshcore://contact/add?name=Rpt&public_key=${key}&type=2`).type,'repeater');
 assert.equal(ctx.parseContactKeyInput(`meshcore://contact/add?name=Th&public_key=${key}&type=4`).type,'sensor');
 assert.match(ctx.parseContactKeyInput(`meshcore://channel/add?name=Ops&secret=${'a'.repeat(32)}`).error,/not a valid/);
 assert.match(ctx.parseContactKeyInput('meshcore://contact/add?name=Sam').error,/not a valid/);
});
test('contact names follow the companion limits',()=>{
 assert.equal(ctx.contactNameError(''),'');
 assert.equal(ctx.contactNameError('a'.repeat(31)),'');
 assert.match(ctx.contactNameError('a'.repeat(32)),/too long for the radio/);
 assert.match(ctx.contactNameError('é'.repeat(16)),/too long for the radio/);
 assert.match(ctx.contactNameError('a\tb'),/control/);
});
test('the add-contact form lives in the new chat dialog as its own form',()=>{
 const dialog=html.slice(html.indexOf('<dialog id="timelineChatDialog"'),html.indexOf('</dialog>',html.indexOf('<dialog id="timelineChatDialog"')));
 assert.match(dialog,/<\/form><form id="addContactForm"/);
 for(const id of ['addContactKey','addContactName','addContactType','addContactSubmit','addContactStatus'])assert.ok(dialog.includes(`id="${id}"`),id);
 assert.match(source,/action\('add-contact',card\?\{card\}:\{key:parsed\.key,name,type:/);
});
test('a <public key:type:name> share code fills in the key, name and type',()=>{
 const k='cbba1f78b16ebd33f85796aaadc533e7519582df7c77bdbc178a0ae5d323d4e1';
 assert.deepEqual({...ctx.parseContactKeyInput(`<${k}:2:3156_RPTR_NRW>`)},{link:true,key:k,name:'3156_RPTR_NRW',type:'repeater'});
 assert.deepEqual({...ctx.parseContactKeyInput(` <${k.toUpperCase()}:1:Ann Smith> `)},{link:true,key:k,name:'Ann Smith',type:'dm'});
 assert.equal(ctx.parseContactKeyInput(`<${k}:3:Base>`).type,'room');
 assert.equal(ctx.shareCodeInvite(`<${k}:5:Odd>`),null,'unknown type');
 assert.equal(ctx.shareCodeInvite(`<${k}:2: >`),null,'no name');
 assert.equal(ctx.shareCodeInvite(`<${k.slice(2)}:2:Short>`),null,'short key');
 assert.match(ctx.parseContactKeyInput(`<${k}:2:${'x'.repeat(40)}>`).error,/not a valid/,'a name too long for the radio');
 assert.match(html,/<option value="repeater">Repeater<\/option><option value="sensor">Sensor<\/option>/);
});
