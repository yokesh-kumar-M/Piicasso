// Exercises the real frontend proxy and backend. Only browser time is accelerated.
import assert from "node:assert/strict";
import {chromium} from "playwright-core";

const browser=await chromium.launch({channel:"chrome",headless:true});
try{
 for(const path of ["/","/console.html"]){
 const p=await browser.newPage();
 await p.clock.install();
 await p.clock.pauseAt(new Date(Date.now()+2000));
 const urls=[];
 const health=r=>new URL(r.url()).pathname==="/healthz";
 p.on("response",r=>{if(health(r)) urls.push(r)});
 const check=async(action)=>{
 const ready=p.waitForResponse(health,{timeout:15000});
 await action();
 const response=await ready;
 assert.equal(response.status(),200);
 assert.equal((await response.json()).service,"piicasso");
 assert.equal(await response.request().headerValue("cookie"),null);
 await p.evaluate(()=>new Promise(resolve=>{const channel=new MessageChannel();channel.port1.onmessage=()=>resolve(true);channel.port2.postMessage(1)}));
 };
 await p.context().addCookies([{name:"health_probe_test",value:"omit",url:"http://127.0.0.1:3000/"}]);
 await check(()=>p.goto("http://127.0.0.1:3000"+path));
 if(path==="/")await p.getByText("Gateway · Available").waitFor({state:"attached"});
 await p.clock.fastForward(899999);
 assert.equal(urls.length,1);
 await check(()=>p.clock.fastForward(1));
 await check(()=>p.clock.fastForward(900000));
 assert.equal(urls.length,3);
 await p.close();
 console.log(path,"real gateway responded at 0, 15 and 30 minutes without browser cookies");
 }
}finally{await browser.close()}
