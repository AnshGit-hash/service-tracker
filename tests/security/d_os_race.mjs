import { api, connect, seed, login, lastOtpTo, waClear } from "./lib.mjs";
import { ObjectId } from "mongodb";
const { client, db } = await connect(); const ids = await seed(db); await waClear();
const t = {}; for (const k of ["adminA","engA"]) t[k]=(await login(`${k}@qa.test`)).json.token;
const c = await api("POST","/api/on-site/requests",{token:t.adminA,body:{customerDetails:{name:"OS",phone:"9000000100",address:"a"},productDetails:{name:"AC",problemDescription:"x"}}});
await api("POST",`/api/on-site/requests/${c.json.id}/assign`,{token:t.adminA,body:{engineerId:String(ids.engA)}});
await db.collection("onSiteRequests").updateOne({_id:new ObjectId(c.json.id)},{$set:{status:"work_in_progress"}});
await api("POST",`/api/on-site/requests/${c.json.id}/otp`,{token:t.engA});
const real = await lastOtpTo("9000000100");
const body=(o)=>({otp:o,resolutionSummary:"d",damagedItems:[{name:"Fan"}],serviceCharge:0,payment:{mode:"cash",amountCollected:0}});
// sequential
const seq=[]; for(let i=0;i<6;i++){const r=await api("POST",`/api/on-site/requests/${c.json.id}/close`,{token:t.engA,body:body("11111"+i===real?"222222":"11111"+i)}); seq.push(r.status+":"+r.json?.error);} 
console.log("sequential:",seq);
const doc = await db.collection("onSiteRequests").findOne({_id:new ObjectId(c.json.id)}); console.log("pendingOtp after burn:", doc.pendingOtp);
// re-issue and parallel 400
await db.collection("onSiteRequests").updateOne({_id:new ObjectId(c.json.id)},{$set:{pendingOtp:null}});
await waClear(); await api("POST",`/api/on-site/requests/${c.json.id}/otp`,{token:t.engA});
const real2 = await lastOtpTo("9000000100"); console.log("reissued", !!real2);
const t0=Date.now(); const m={}; let n=0;
for (let b=0;b<4;b++){ const rs = await Promise.all(Array.from({length:60},(_, i)=>api("POST",`/api/on-site/requests/${c.json.id}/close`,{token:t.engA,body:body(String(500000+b*60+i)===real2?"999999":String(500000+b*60+i))}))); rs.forEach(r=>{const k=r.status+":"+r.json?.error; m[k]=(m[k]||0)+1; n++}); }
console.log("sent",n,"in",(Date.now()-t0)/1000,"s",m);
await client.close();
