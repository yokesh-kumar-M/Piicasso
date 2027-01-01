// Standalone drill against a disposable database pair on a loopback test cluster.
import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {mkdtemp,writeFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {testDatabase} from "./test-db.mjs";

const temp=await mkdtemp(join(tmpdir(),"piicasso-restore-"));
const passwordFile=join(temp,"password");
const source=await testDatabase();
let target;
try{
 target=await testDatabase(undefined,{empty:true});
 const url=new URL(source.env.PIICASSO_DATABASE_URL);
 const env={...process.env,PGHOST:url.hostname,PGPORT:url.port||"5432",PGUSER:decodeURIComponent(url.username),PGPASSWORD:decodeURIComponent(url.password),PGDATABASE:url.pathname.slice(1),PGSSLMODE:url.searchParams.get("sslmode"),RESTIC_CACHE_DIR:join(temp,"cache"),RESTIC_REPOSITORY:join(temp,"repo"),RESTIC_PASSWORD_FILE:passwordFile};
 for(const key of ["RESTIC_PASSWORD","RESTIC_PASSWORD_COMMAND","RESTIC_REPOSITORY_FILE","PGSERVICE","PIICASSO_TEST_DATABASE_URL"])delete env[key];
 await writeFile(passwordFile,randomBytes(32).toString("hex"),{mode:0o600});
 const restic=process.env.RESTIC_BIN||"restic";
 const run=(bin,args,input,opts={})=>{
 const result=spawnSync(bin,args,{windowsHide:true,env,input,maxBuffer:16*1024*1024,...opts});
 if(result.error)throw result.error;
 if(result.status!==0)throw Error(bin+" exited "+result.status+": "+result.stderr.toString().slice(-600));
 return result.stdout;
 };
 await source.client.query(`
 INSERT INTO accounts(id,login,name) VALUES (repeat('a',32),'oidc:test','Fixture');
 INSERT INTO workspaces VALUES (repeat('b',32),'Recovery drill'),(repeat('c',32),'Independent tenant');
 INSERT INTO members(wid,uid,role) VALUES (repeat('b',32),repeat('a',32),'owner');
 INSERT INTO policies(wid,state) VALUES (repeat('b',32),'{"history":[{"version":1,"created":1,"config":{"policy":{"minimum":15,"organization":false,"common":true},"terms":[]}}],"changes":[]}');
 INSERT INTO audit(wid,uid,event,detail,at) SELECT repeat('b',32),repeat('a',32),'fixture',i::text,i FROM generate_series(1,2048) i;
 `);
 run(restic,["init"]);
 run(restic,["backup","--host","piicasso","--tag","studio","--stdin-filename","studio.dump","--stdin-from-command","--","pg_dump","--no-password","--format=custom","--no-owner","--no-acl"]);
 run(restic,["check","--read-data"]);
 const dumpArgs=["dump","--host","piicasso","--tag","studio","latest","/studio.dump"];
 const wrong=join(temp,"wrong");
 await writeFile(wrong,randomBytes(32).toString("hex"),{mode:0o600});
 const denied=spawnSync(restic,dumpArgs,{windowsHide:true,env:{...env,RESTIC_PASSWORD_FILE:wrong}});
 assert.equal(denied.status,12,"Restic must reject an incorrect repository password");
 assert.equal(denied.stdout.length,0);
 const data=run(restic,dumpArgs);
 assert.equal(data.subarray(0,5).toString(),"PGDMP");
 env.PGDATABASE=new URL(target.env.PIICASSO_DATABASE_URL).pathname.slice(1);
 assert.notEqual(env.PGDATABASE,url.pathname.slice(1));
 run("pg_restore",["--no-password","--dbname",env.PGDATABASE,"--no-owner","--no-acl","--exit-on-error","--single-transaction"],data);
 const tables=await source.client.query("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY 1");
 for(const {tablename} of tables.rows){
 assert.match(tablename,/^[a-z_]+$/);
 const query="SELECT to_jsonb(t) AS row FROM "+tablename+" t ORDER BY 1";
 assert.deepEqual((await target.client.query(query)).rows,(await source.client.query(query)).rows,tablename);
 }
 await assert.rejects(target.client.query("DELETE FROM audit"),/Append-only/);
 const {rows}=await target.client.query("INSERT INTO audit(event,at) VALUES ('post-restore',3000) RETURNING id");
 assert.equal(rows[0].id,"2049");
 console.log("Verified encrypted Restic snapshot, wrong-key refusal, full repository check, "+tables.rowCount+" tables, 2048 events, audit trigger and sequence.");
}finally{
 await Promise.all([source.close(),target?.close()]);
 await rm(temp,{recursive:true,force:true});
}
