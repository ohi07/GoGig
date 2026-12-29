const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const http=require('node:http');
const crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
let server,origin,dir,policy,client,seller,admin,mail=[];
const realFetch=global.fetch;
const password='fixture-password-123';
const env={GOGIG_EMAIL_VERIFICATION:'1',RESEND_API_KEY:'fixture-not-a-real-key',GOGIG_EMAIL_FROM:'GoGig <verify@example.invalid>',GOGIG_VERIFICATION_SECRET:crypto.randomBytes(32).toString('hex'),GOGIG_PRIVACY_EMAIL:'privacy@example.invalid',GOGIG_SUPPORT_EMAIL:'support@example.invalid',GOGIG_PUBLIC_TEST:'1',GOGIG_REQUIRE_POLICY_ACK:'1',DATABASE_URL:'',VERCEL:'',REDIS_URL:'',PAYMENT_MODE:'demo'};
before(async()=>{
  dir=await fs.mkdtemp(path.join(os.tmpdir(),'gogig-verify-'));
  Object.assign(process.env,env,{GOGIG_DB_FILE:path.join(dir,'db.json')});
  execFileSync(process.execPath,[path.join(__dirname,'../admin.js')],{env:{...process.env,ADMIN_EMAIL:'admin@example.test',ADMIN_PASSWORD:password},stdio:'ignore'});
  global.fetch=async(url,options)=>{
    if(url==='https://api.resend.com/emails'){
      const body=JSON.parse(options.body);
      mail.push({to:body.to[0],code:body.text.match(/\b\d{6}\b/)[0]});
      return new Response(JSON.stringify({id:'fixture'}),{status:200});
    }
    return realFetch(url,options);
  };
  server=http.createServer(require('../server'));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  origin='http://127.0.0.1:'+server.address().port;
  policy=(await api('/api/site-policy')).data;
});
after(async()=>{
  global.fetch=realFetch;
  if(server)await new Promise(resolve=>server.close(resolve));
  if(dir)await fs.rm(dir,{recursive:true,force:true});
});
async function api(route,method='GET',body,token){
  const response=await realFetch(origin+route,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  return {status:response.status,data:await response.json(),next:response.headers.get('x-next-cursor')};
}
const details=(email,role)=>({name:'Fictional member',email,password,role,policyAcknowledgment:{version:policy.version,terms:true,privacyNotice:true}});
async function start(email,role){
  const r=await api('/api/auth/register','POST',details(email,role));
  assert.equal(r.status,202);assert.equal(r.data.verificationRequired,true);assert.equal(r.data.token,undefined);
  assert.equal(r.data.code,undefined);assert.equal(mail.at(-1).to,email);
  return {id:r.data.challengeId, code:mail.at(-1).code};
}
async function finish(challenge){
  const r=await api('/api/auth/verify-email','POST',{challengeId:challenge.id,code:challenge.code});
  assert.equal(r.status,200);assert.equal(r.data.user.emailVerified,true);return r.data;
}
test('verification is opt-in, sends no secrets to client, denies login before proof, and consumes code',async()=>{
  assert.equal(policy.emailVerificationAvailable,true);
  assert.equal((await api('/api/auth/register','POST',details('fake@example.test','client'))).status,400);
  const challenge=await start('client@example.invalid','client');
  assert.equal((await api('/api/auth/login','POST',{email:'client@example.invalid',password})).status,401);
  const db=JSON.parse(await fs.readFile(process.env.GOGIG_DB_FILE,'utf8'));
  assert.equal(db.users.some(u=>u.email==='client@example.invalid'),false);
  assert.notEqual(db.pendingRegistrations[0].hash,challenge.code);
  assert.notEqual(db.pendingRegistrations[0].user.password,password);
  assert.equal((await api('/api/auth/resend-code','POST',{challengeId:challenge.id})).status,429);
  assert.equal((await api('/api/auth/verify-email','POST',{challengeId:challenge.id,code:challenge.code==='000000'?'111111':'000000'})).status,400);
  client=await finish(challenge);
  assert.equal((await api('/api/auth/verify-email','POST',{challengeId:challenge.id,code:challenge.code})).status,400);
  assert.equal((await api('/api/auth/me','GET',undefined,client.token)).data.emailVerified,true);
  const publicProfile=await api('/api/users/'+client.user.id);
  assert.equal(publicProfile.data.email,undefined);assert.equal(publicProfile.data.emailVerified,undefined);
  seller=await finish(await start('seller@example.invalid','freelancer'));
  admin=(await api('/api/auth/login','POST',{email:'admin@example.test',password})).data;
});
test('expired, over-attempted and replaced verification codes cannot create accounts',()=>{
  const v=require('../verification');const db={pendingRegistrations:[],verificationSends:[]};
  const now=Date.now();const user={email:'unit@example.invalid',password:'hash',role:'client'};
  let first=v.issue(db,user,'fixture',now);assert.equal(first.expiresInSeconds,600);
  assert.ok(v.verify(db,first.id,first.code,now+600001).error);
  first=v.issue(db,user,'fixture',now+600001);
  const second=v.issue(db,user,'fixture',now+660002);
  assert.ok(v.verify(db,first.id,first.code,now+660003).error);
  for(let i=0;i<5;i++)assert.ok(v.verify(db,second.id,second.code==='000000'?'111111':'000000',now+660003).error);
  assert.ok(v.verify(db,second.id,second.code,now+660004).error);
  assert.equal(db.pendingRegistrations.length,0);
});
test('role changes require password and ordinary role, protect active work, permit closing/withdrawal',async()=>{
  const change=(user,role,pass=password)=>api('/api/auth/account-type','PUT',{role,password:pass},user.token);
  assert.equal((await change(client,'admin')).status,400);
  assert.equal((await change(client,'freelancer','wrong')).status,403);
  assert.equal((await change(admin,'freelancer')).status,403);
  assert.equal((await change(client,'freelancer')).status,200);
  assert.equal((await api('/api/auth/me','GET',undefined,client.token)).data.role,'freelancer');
  assert.equal((await change(client,'client')).status,200);
  const job=(await api('/api/jobs','POST',{title:'QA project',description:'Fictional',budget:20,currency:'USD'},client.token)).data;
  const bid=(await api('/api/jobs/'+job.id+'/proposals','POST',{coverLetter:'Fictional proposal',amount:20,currency:'USD'},seller.token)).data;
  assert.equal((await change(client,'freelancer')).status,409);
  assert.equal((await change(seller,'client')).status,409);
  assert.equal((await api('/api/jobs/'+job.id+'/close','PUT',undefined,seller.token)).status,403);
  assert.equal((await api('/api/proposals/'+bid.id+'/withdraw','PUT',undefined,client.token)).status,403);
  assert.equal((await api('/api/proposals/'+bid.id+'/withdraw','PUT',undefined,seller.token)).status,200);
  assert.equal((await api('/api/jobs/'+job.id+'/proposals/'+bid.id+'/accept','PUT',undefined,client.token)).status,409);
  assert.equal((await api('/api/jobs/'+job.id+'/close','PUT',undefined,client.token)).status,200);
  assert.equal((await api('/api/jobs?q=QA%20project')).data.length,0);
  assert.equal((await change(client,'freelancer')).status,200);
  assert.equal((await change(seller,'client')).status,200);
});
test('forum categories, title search, pagination and visibility respect moderation',async()=>{
  const p=await api('/api/posts','POST',{title:'Portfolio feedback',category:'Feedback',content:'Fictional portfolio question'},client.token);
  assert.equal(p.status,201);
  assert.equal((await api('/api/posts','POST',{title:'Bad category',category:'Unknown',content:'Test'},client.token)).status,400);
  await api('/api/posts','POST',{title:'badword',category:'Feedback',content:'Hidden test title'},client.token);
  const reply=await api('/api/posts/'+p.data.id+'/comments','POST',{content:'A helpful reply'},seller.token);
  await api('/api/posts/'+p.data.id+'/comments','POST',{content:'badword'},seller.token);
  const publicFeed=await api('/api/posts?category=Feedback&q=portfolio&sort=replies&limit=1');
  assert.equal(publicFeed.data.length,1);
  assert.equal(publicFeed.data[0].title,'Portfolio feedback');assert.equal(publicFeed.data[0].replyCount,1);
  assert.equal((await api('/api/posts?category=Feedback')).data.length,1);
  const staff=await api('/api/posts?category=Feedback&sort=replies','GET',undefined,admin.token);
  assert.equal(staff.data.length,2);assert.equal(staff.data[0].replyCount,2);
  assert.equal((await api('/api/staff/forum','GET',undefined,client.token)).status,403);
  assert.equal((await api('/api/staff/forum','GET',undefined,admin.token)).data.length,2);
  assert.equal((await api('/api/posts/'+p.data.id+'/comments/'+reply.data.id+'/report','POST',undefined,client.token)).status,200);
  assert.equal((await api('/api/posts?category=Feedback&q=portfolio')).data[0].replyCount,0);
  assert.equal((await api('/api/staff/forum/reply/'+reply.data.id+'/moderation','PUT',{flagged:false},client.token)).status,403);
  assert.equal((await api('/api/staff/forum/reply/'+reply.data.id+'/moderation','PUT',{flagged:false},admin.token)).status,200);
  assert.equal((await api('/api/posts?category=Feedback&q=portfolio')).data[0].replyCount,1);
});
test('explicitly disabled or incomplete provider cannot accept real email',async()=>{
  process.env.RESEND_API_KEY='';
  assert.equal((await api('/api/site-policy')).data.emailVerificationAvailable,false);
  assert.equal((await api('/api/auth/register','POST',details('other@example.invalid','client'))).status,503);
  process.env.GOGIG_EMAIL_VERIFICATION='0';
  assert.equal((await api('/api/auth/register','POST',details('other@example.invalid','client'))).status,400);
  assert.equal((await api('/api/auth/register','POST',details('fictional@example.test','client'))).status,200);
});
