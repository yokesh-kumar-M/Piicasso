// Executed from the gateway container against the real HTTPS edge.
import {readFileSync,writeFileSync} from "node:fs";
import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {TOTP} from "otpauth";
const origin="https://studio.test";
function browser(){
 let cookie="",workspace="";
 return async(path,body,status=200)=>{
 const response=await fetch(origin+"/v1/"+path,{
 method:body?"POST":"GET",redirect:"error",signal:AbortSignal.timeout(15000),
 headers:{origin,"content-type":"application/json","x-piicasso":"1","x-workspace":workspace,cookie},
 body:body?JSON.stringify(body):undefined
 });
 assert.equal(response.status,status,path+" returned "+response.status);
 const c=response.headers.get("set-cookie");
 if(c){assert.match(c,/; Secure/);cookie=c.split(";")[0]}
 const data=await response.json();
 if(data.active)workspace=data.active.id;
 return data;
 };
}
async function enroll(name){
 const call=browser();
 const password=randomBytes(24).toString("hex");
 const setup=await call("auth/signup",{username:name,password});
 if(name==="ci-owner")writeFileSync("/tmp/drill.json",JSON.stringify({username:name,password,secret:setup.secret}),{mode:0o600});
 const code=new TOTP({secret:setup.secret}).generate();
 const session=await call("auth/verify",{challenge:setup.challenge,code});
 assert.equal(session.recoveryCodes.length,8);
 return call;
}
if(process.env.RESTORE_DRILL==="verify"){
 const {username,password,secret}=JSON.parse(readFileSync("/tmp/drill.json","utf8"));
 const call=browser();
 const {challenge}=await call("auth/login",{username,password});
 const session=await call("auth/verify",{challenge,code:new TOTP({secret}).generate()});
 assert.equal(session.active.name,"Restore check");
 assert.equal(session.active.role,"owner");
 assert.equal((await call("policies")).revisions[0].version,2);
 assert.equal((await call("policy/evaluate",{password:"short"})).version,2);
 assert.ok((await call("auth/audit",{scope:"workspace"})).items.some(row=>row.event==="policy approved"));
 console.log("Restored application accepted MFA, loaded the owner membership, evaluated policy v2 and returned the approval event");
}else{
const owner=await enroll("ci-owner"), reviewer=await enroll("ci-reviewer");
await owner("auth/create",{name:"Restore check"});
const {code}=await owner("auth/invite",{role:"reviewer"});
await reviewer("auth/join",{code});
const {id}=await owner("changes",{expected:1,config:{policy:{minimum:19,organization:false,common:true},terms:[]},reason:"Restore qualification"});
await owner("changes/"+id+"/approve",{comment:"Self review"},403);
await reviewer("changes/"+id+"/approve",{comment:"Approved for drill"});
assert.equal((await owner("policies")).revisions[0].version,2);
assert.equal((await owner("policy/evaluate",{password:"short"})).code,"MIN_LENGTH");
assert.ok((await owner("auth/audit",{scope:"workspace"})).items.some(row=>row.event==="policy approved"));
console.log("HTTPS enrollment, MFA, tenant invitation, separation of duties, approval, evaluation and audit passed");

}
