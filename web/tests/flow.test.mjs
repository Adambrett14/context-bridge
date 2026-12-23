import test from 'node:test';
import assert from 'node:assert/strict';
import {checkFile, partsOf, plan, processChat, deliver, fileFor} from '../public/flow.mjs';
import {formatBridge, sampleBridge, sampleSource} from '../public/formats.mjs';

test('no characters disappear, including split points next to a surrogate pair',()=>{
  for(const source of ['a'.repeat(23000), 'a'.repeat(22999)+'🌱'+'x'.repeat(4001), 'Chat line\n'.repeat(9000), 'abc '.repeat(24000)]) {
    const parts=partsOf(source);
    assert.equal(parts.join(''),source);
    assert.ok(parts.every(t=>t.length<=23000 && t.isWellFormed()));
  }
  assert.equal(partsOf('a'.repeat(23000)).length,1);
});
test('a dropped file preserves UTF-8 content and normalizes line breaks',()=>{
  const bytes = new TextEncoder().encode('\uFEFFFirst 🌱\r\nSecond');
  assert.equal(checkFile('notes.MD',bytes),'First 🌱\nSecond');
  assert.throws(()=>checkFile('other.html',bytes));
  assert.throws(()=>checkFile('bad.txt',new Uint8Array([0,88])));
  assert.throws(()=>checkFile('empty.txt',new Uint8Array([])));
});
test('prepared example makes zero network calls and supports all exports',async()=>{
  const fail=()=>assert.fail('unexpected call');
  assert.equal(plan(sampleSource).length,0);
  const result=await processChat(sampleSource,[],fail,fail,new AbortController().signal);
  for (const type of ['txt','md','yaml']) {
    const {blob,name}=fileFor(result,sampleSource,type);
    assert.equal(name,'Trailhead-Tracker-handoff.'+type);
    assert.match(await blob.text(),/SQLite/);
    if(type==='txt')assert.equal(await blob.text(),formatBridge(sampleBridge,sampleSource));
  }
});
test('multi-part recovery avoids duplicate spend and cites repeated quotes at correct lines',async()=>{
  const text='User: Repeat\n'+'a'.repeat(20400)+'\nUser: Repeat '+'b'.repeat(8000);
  const parts=plan(text);
  assert.equal(parts.length,2);
  assert.ok(parts.every(part=>part.text.includes('Repeat')));
  let calls=0;
  const request=async()=>{
    ++calls;
    if(calls===2)throw Error('rate limit');
    return {title:'Project',model:'demo',items:[{text:'Step '+calls,quote:'Repeat',kind:'progress'}]};
  };
  const args=[text,[],request,()=>{},new AbortController().signal];
  await assert.rejects(processChat(...args),/rate limit/);
  const result=await processChat(...args);
  const output=formatBridge(result,text);
  assert.match(output,/Step 3 \(Part 2, L3\)[\s\S]+Step 1 \(Part 1, L1\)/);
  assert.equal(calls,3);
});
test('bad results do not enter the cache and cancellation stops subsequent requests',async()=>{
  const cache=[], ctl=new AbortController();
  const start = request=>processChat('chat '.repeat(9000),cache,request,()=>{},ctl.signal);
  await assert.rejects(start(async()=>sampleBridge),/no longer matches/);
  assert.equal(cache.length,0);
  let calls=0;
  await assert.rejects(start(async()=>{calls++;ctl.abort();return sampleBridge}),/abort/i);
  assert.equal(calls,1);
  assert.equal(cache.length,0);
});
test('clipboard receives only a complete prompt, or fails cleanly for manual copy',async()=>{
  const sink=[];
  class Item {constructor(data){this.data=data}}
  const board={write:async([item])=>sink.push(await (await item.data['text/plain']).text())};
  assert.equal(await deliver(Promise.resolve('ready'),board,Item),true);
  assert.equal(await deliver(Promise.reject(Error('cancel')),board,Item),false);
  assert.deepEqual(sink,['ready']);
  assert.equal(await deliver(Promise.resolve('next'),{writeText:t=>sink.push(t)},null),true);
  assert.equal(await deliver(Promise.resolve('blocked'),{writeText(){throw Error('blocked')}}),false);
  assert.equal(await deliver(Promise.resolve('none'),undefined),false);
  assert.deepEqual(sink,['ready','next']);
});
