import {test} from "node:test";
import assert from "node:assert/strict";
import cfConfig from "../cloudflare.config.ts";
import worker from "../src/index.js";

test("the official Capacitor app can redeem a pairing code before it owns an openGym Bearer",async()=>{
  const account={fetch:async request=>{
    assert.equal(new URL(request.url).pathname,"/api/pair/redeem");
    return Response.json({error:"invalid or expired code",code:"pair-invalid"},{status:400});
  }};
  const env={ACCOUNTS:{getByName:()=>account}};
  const original="https://gym.example/api/pair/redeem";
  const request=new Request(original,{
    method:"POST",
    headers:{"Content-Type":"application/json","Origin":"capacitor://localhost",
      "Sec-Fetch-Site":"cross-site"},
    body:JSON.stringify({code:"expired"})
  });
  const response=await worker.fetch(request,env,{});
  assert.equal(response.status,400);
  assert.equal((await response.json()).code,"pair-invalid");
  assert.equal(response.headers.get("Access-Control-Allow-Origin"),"capacitor://localhost");
});

test("cross-origin browser attempts to redeem a pairing code are denied",async()=>{
  const env={};
  const response=await worker.fetch(new Request("https://gym.example/api/pair/redeem",{
    method:"POST",
    headers:{"Content-Type":"application/json","Origin":"https://attacker.example","Sec-Fetch-Site":"cross-site"},
    body:'{"code":"ABCD"}'
  }),env,{});
  assert.equal(response.status,403);
  assert.equal((await response.json()).code,"origin-mismatch");
});

test("one Worker owns the storage and serves the app and MCP without default URLs",()=>{
  const {name,workersDev,previewUrls,assets,exports,triggers,env}=cfConfig.worker;
  assert.equal(name,"opengym");
  assert.equal(workersDev,false);
  assert.equal(previewUrls,false);
  assert.equal(assets.runWorkerFirst,true);
  assert.equal(triggers.length,1);
  assert.equal(env.APP_ORIGIN.value,"https://opengym.janwerner.de");
  assert.equal(env.RP_ID.value,"opengym.janwerner.de");
  assert.equal(env.MCP_HOSTNAME.value,"opengym-mcp.janw.eu");
  assert.equal(env.MEDIA.name,"opengym");
  assert.equal(env.BACKUPS.name,"opengym-backups");
  for(const [key,exportName] of [["ACCOUNTS","AccountDO"],["PROFILES","ProfileDO"]]){
    assert.equal(env[key].worker,name);
    assert.equal(env[key].exportName,exportName);
    assert.deepEqual(exports[exportName],{type:"durable-object",storage:"sqlite"});
  }
});
