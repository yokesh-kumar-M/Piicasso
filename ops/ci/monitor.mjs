import assert from "node:assert/strict";
async function read(url){
 const res=await fetch(url,{signal:AbortSignal.timeout(5000)});
 assert.equal(res.status,200,url);return res.json();
}
async function query(expr){
 const result=await read("http://prometheus:9090/api/v1/query?query="+encodeURIComponent(expr));
 assert.equal(result.status,"success");
 return result.data.result;
}
const health=await read("http://grafana:3000/api/health");
assert.equal(health.database,"ok");
const jobs=await query("up");
assert.equal(jobs.length,8);
for(const item of jobs)assert.equal(item.value[1],"1",item.metric.instance);
const probes=await query("probe_success == 1");
assert.equal(probes.length,3);
assert.equal((await query("piicasso_backup_success == 1")).length,1);
assert.equal((await query("piicasso_policy_requests_total > 0")).length,1);
assert.equal((await query("piicasso_gateway_duration_seconds_count > 0")).length,1);
assert.equal((await query("caddy_http_requests_total > 0")).length>0,true);
console.log("Grafana healthy, 8 targets up, 3 HTTPS probes healthy and verified backup metrics present");
