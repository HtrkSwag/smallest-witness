// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, copyFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { solve, card } from './lab.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'witness-'));
const build = process.argv.includes('--build');
const bin = name => join(root, 'node_modules', '@knolo', name, 'bin', name === 'cli' ? 'knolo.mjs' : 'knolo-'+name+'.mjs');
const publicFile = name => join(root, name);
const scratch = name => join(dir, name);
const json = path => JSON.parse(readFileSync(path, 'utf8'));
const fmt = obj => JSON.stringify(obj,null,2)+'\n';
const digest = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const env = { HOME:dir, USERPROFILE:dir, TMP:dir, TEMP:dir, TMPDIR:dir, PATH:process.env.PATH };
if (process.platform === 'win32') env.SystemRoot = process.env.SystemRoot;
function run(tool, ...args) {
  return execFileSync(process.execPath, [bin(tool), ...args], {
    cwd:dir, env, encoding:'utf8', timeout:30000, windowsHide:true
  }).trim();
}

function publish(cases) {
  const config = scratch('box.json');
  for (const name of ['skills','managed','out']) mkdirSync(scratch(name));
  for (const c of cases) {
    const folder = join(dir,'skills',c.id);
    mkdirSync(folder);
    writeFileSync(join(folder,'SKILL.md'),card(c));
  }
  run('box','init','--config',config,'--skills',scratch('skills'),
      '--managed-skills',scratch('managed'),'--agent','lab');
  run('box','build','--config',config);
  run('box','export','--config',config,'--out',scratch('out'),'--license','Apache-2.0');
  const scope = json(scratch('.knolo/box/pins.json')).scopes.skills;
  copyFileSync(scratch('out/skills.v5'),scratch('skills.v5'));
  copyFileSync(scratch('.knolo/box/policy.json'),scratch('policy.json'));
  writeFileSync(scratch('pin.json'),fmt({sha256:scope.sha256,stateRoot:scope.stateRoot}));
}

// Make requests sequentially, and ignore notifications instead of counting them as replies.
async function withMCP(config, fn) {
  const child = spawn(process.execPath,[bin('mcp'),'--config',config],{
    cwd:dir, env, stdio:['pipe','pipe','inherit'], windowsHide:true
  });
  const watch = setTimeout(()=>child.kill(),30000);
  const lines = createInterface({input:child.stdout})[Symbol.asyncIterator]();
  let seq = 0;
  async function rpc(method,params={},notify=false) {
    const id = notify ? undefined : ++seq;
    child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n');
    if (notify) return;
    for (;;) {
      const line = await lines.next();
      assert(!line.done,'MCP closed during '+method);
      const message = JSON.parse(line.value);
      if (message.id !== id) continue;
      assert(!message.error,JSON.stringify(message.error));
      assert(!message.result.isError,JSON.stringify(message.result.content));
      return message.result;
    }
  }
  try {
    await rpc('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'witness',version:'1.0.0'}});
    await rpc('notifications/initialized',{},true);
    return await fn(async(name,args)=>(await rpc('tools/call',{name,arguments:args})).structuredContent);
  } finally {
    clearTimeout(watch);
    child.stdin.end();
    child.kill();
  }
}

async function main() {
  const cases = await solve();
  const js = 'window.REPORT = '+JSON.stringify(cases)+';\n';
  const assets = ['skills.v5','policy.json','pin.json'];
  if (build) publish(cases);
  else {
    for (const f of assets) copyFileSync(publicFile(f),scratch(f));
    assert.equal(readFileSync(publicFile('report.js'),'utf8').replaceAll('\r\n','\n'),js,'Report drift');
  }
  const pin = json(scratch('pin.json'));
  assert.equal(digest(scratch('skills.v5')),pin.sha256);
  const config = scratch('receiver.json');
  mkdirSync(scratch('audit'));
  run('cli','verify','skills.v5');
  run('cli','mount','add','sha256:'+pin.sha256,'--path',scratch('skills.v5'),'--policy',scratch('policy.json'),
      '--config',config,'--id','skills','--agent','lab','--audit-dir',scratch('audit'));
  const cue = {
    antijoin:'unlisted blocklist', streak:'consecutive alarm reset', unknowns:'unknown category',
    fraction:'fractional average', multiplicity:'repeated readings', recency:'measurements fall',
    transitions:'transition lag'
  };
  const live = [];
  const expected = 'streak';
  await withMCP(config, async call => {
    for (const c of cases) {
      const query = cue[c.id];
      const result = await call('knolo_search',{query,imageIds:['skills']});
      const hit = result.hits[0];
      assert(hit,'Nothing found for '+query);
      assert.equal(hit.stateRoot,pin.stateRoot);
      const answer = await call('knolo_get',{imageId:hit.imageId,objectId:hit.objectId,stateRoot:hit.stateRoot});
      const text = answer.content.trim();
      assert(text.includes(card(c).trim()),c.id+' mismatch: '+text.slice(0,160));
      const id = result.receipts[0].receiptId;
      live.push({id, query, target: hit.objectId, key: c.id});
      console.log('PASS', c.id, JSON.stringify(c.witness.rows), query);
    }
  });
  function check(file, item) {
    const verify = JSON.parse(run('cli','receipt','verify',file,'--pack','skills.v5'));
    const cite = JSON.parse(run('cli','receipt','cite',file,'--pack','skills.v5'));
    assert.equal(verify.ok,true);
    assert.equal(verify.integrity,'record-and-replay');
    assert.equal(verify.decision,'allow');
    assert.equal(verify.byteSha256,pin.sha256);
    assert.equal(verify.stateRoot,pin.stateRoot);
    assert.equal(cite.bundleSha256,'sha256-'+digest(scratch(file)));
    assert.equal(cite.pack.stateRoot,pin.stateRoot);
    assert.equal(cite.pack.byteSha256,pin.sha256);
    const {receipt} = json(scratch(file));
    assert.equal(verify.redactedCaller,true);
    assert.equal(receipt.query,item.query);
    assert.equal(receipt.queryResult.hits[0].objectId,item.target);
    return {verify,cite};
  }
  const chosen = live.find(item=>item.key===expected);
  for (const item of live) {
    const file = item.key+'.json';
    run('cli','receipt','export',item.id,'--config',config,'--out',file,'--redact');
    check(file,item);
  }
  if (build) {
    copyFileSync(scratch(expected+'.json'),scratch('receipt.json'));
    writeFileSync(scratch('report.js'),js);
  } else copyFileSync(publicFile('receipt.json'),scratch('receipt.json'));
  const shared = check('receipt.json',chosen);
  // A second valid receipt is still the wrong answer to this question.
  assert.throws(()=>check('fraction.json',chosen), {code:'ERR_ASSERTION',expected:chosen.query});
  if (!build) assert.deepEqual(shared,json(publicFile('verification.json')));
  console.log(live.length,'fresh queries replayed and cited. Wrong-question control rejected.');
  console.log('Shared receipt',fmt(shared));
  if (build) {
    writeFileSync(scratch('verification.json'),fmt(shared));
    for (const name of [...assets,'receipt.json','verification.json','report.js']) {
      const body = readFileSync(scratch(name));
      for (const item of [dir,root,process.env.USERPROFILE,process.env.HOME].filter(Boolean))
        assert(!body.includes(item),'Local path in '+name);
      copyFileSync(scratch(name),publicFile(name));
    }
  }
}
try { await main(); }
finally { rmSync(dir,{recursive:true,force:true,maxRetries:3}); }
