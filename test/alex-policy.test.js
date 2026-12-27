import test from 'node:test';
import assert from 'node:assert/strict';
import { checkAlexPolicy } from '../src/core/alex-policy.js';
const A='d3e21990-de09-4785-aca6-67fe124c5324';
const B='6070622e-c6ef-4478-ace0-8659276abce1';
const t=id=>({id,iflores_store_id:id,demo:false});
const options=request=>({url:'https://policy.example.test/functions/v1/alex-permissoes-motor',key:'test-key',request});
const answer=allowed=>({ok:true,json:async()=>({allowed})});
test('checks the real store and includes access permission',async()=>{
 const requests=[];
 const req=async(url,opts)=>{requests.push(JSON.parse(opts.body));assert.equal(opts.headers['x-platform-key'],'test-key');assert.equal(opts.redirect,'error');return answer(JSON.parse(opts.body).store_id===A);};
 assert.equal(await checkAlexPolicy(t(A),['chat'],options(req)),true);
 assert.equal(await checkAlexPolicy(t(B),['chat'],options(req)),false);
 assert.deepEqual(requests,[{store_id:A,acoes:['acesso','chat']},{store_id:B,acoes:['acesso','chat']}]);
});
test('unknown actions and unmapped real stores never call remote policy',async()=>{
 const req=()=>assert.fail('must not fetch');
 assert.equal(await checkAlexPolicy(t(A),['alterar_preco'],options(req)),false);
 assert.equal(await checkAlexPolicy({demo:false},['chat'],options(req)),false);
});
test('only standalone demos bypass remote policy',async()=>{
 const req=()=>assert.fail('must not fetch');
 assert.equal(await checkAlexPolicy({demo:true},['chat'],options(req)),true);
 assert.equal(await checkAlexPolicy({demo:true,iflores:{connected:true}},['chat'],options(req)),false);
 assert.equal(await checkAlexPolicy({...t(A),demo:true},['chat'],options(async()=>answer(false))),false);
});
test('missing config, insecure destination, failed or invalid response fail closed',async()=>{
 const reject503=p=>assert.rejects(p,{status:503});
 await reject503(checkAlexPolicy(t(A),['chat'],{url:'',key:''}));
 await reject503(checkAlexPolicy(t(A),['chat'],{...options(()=>assert.fail('must not fetch')),url:'http://policy.example.test/'}));
 await reject503(checkAlexPolicy(t(A),['chat'],options(async()=>({ok:false,status:500}))));
 await reject503(checkAlexPolicy(t(A),['chat'],options(async()=>({ok:true,json:async()=>({allowed:'true'})}))));
 await reject503(checkAlexPolicy(t(A),['chat'],options(async()=>{throw new Error('network');})));
});
