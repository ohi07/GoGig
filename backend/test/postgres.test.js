const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const net = require('node:net');
const fs = require('node:fs/promises');
const path = require('node:path');
const { Pool } = require('pg');
const sharp = require('sharp');

// Deliberately isolated integration database. Never supply a real app URL.
const url = process.env.GOGIG_TEST_DATABASE_URL;
test('PostgreSQL API: multi-instance concurrency, persistence, upload, auth and receipts', { skip: !url, timeout: 120000 }, async () => {
  const pool = new Pool({ connectionString: url });
  const schema = 'test_' + randomUUID().replaceAll('-', '');
  const children = [];
  const databaseUrl = new URL(url);
  databaseUrl.searchParams.set('options', '-c search_path=' + schema);
  async function start() {
    const listener = net.createServer();
    await new Promise(r => listener.listen(0, '127.0.0.1', r));
    const port = listener.address().port;
    await new Promise(r => listener.close(r));
    const child = spawn(process.execPath, [path.join(__dirname, '../server.js')], { env: {...process.env, DATABASE_URL:databaseUrl.href, HOST:'127.0.0.1', PORT:String(port), REDIS_URL:'', PAYMENT_MODE:'demo', VERCEL:'', VERCEL_ENV:'', GOGIG_REQUIRE_POLICY_ACK:'0'}, stdio:'ignore' });
    children.push(child);
    const origin='http://127.0.0.1:'+port;
    for (let i=0;i<100;i++) {
      try { if ((await fetch(origin+'/api/health')).ok) return { child, origin }; } catch {}
      await new Promise(r=>setTimeout(r,100));
    }
    throw new Error('Postgres backend did not start');
  }
  async function request(origin, route, method='GET', body, user) {
    const response=await fetch(origin+route,{method,headers:{...(body?{'Content-Type':'application/json'}:{}),...(user?{Authorization:'Bearer '+user.token}:{})},body:body?JSON.stringify(body):undefined});
    return {status:response.status, data:await response.json()};
  }
  const register=(origin,name,role)=>request(origin,'/api/auth/register','POST',{name,email:name+'@example.test',password:'integration-password-123',role});
  try {
    await pool.query('CREATE SCHEMA '+schema);
    const isolated=new Pool({connectionString:databaseUrl.href});
    try { await isolated.query(await fs.readFile(path.join(__dirname,'../schema.sql'),'utf8')); } finally { await isolated.end(); }
    const [a,b]=await Promise.all([start(),start()]);
    const [first,second]=await Promise.all([register(a.origin,'buyer','client'),register(b.origin,'seller','freelancer')]);
    assert.equal(first.status,200);assert.equal(second.status,200);
    const buyer=first.data,seller=second.data;
    const dup=await Promise.all([register(a.origin,'duplicate','client'),register(b.origin,'duplicate','client')]);
    assert.equal(dup.filter(r=>r.status===200).length,1);
    const png=await sharp({create:{width:600,height:400,channels:3,background:'#334455'}}).png().toBuffer();
    const imageBase64='data:image/png;base64,'+png.toString('base64');
    const newJob=()=>({title:'Persistent project',description:'Test project',budget:100,currency:'USD',imageBase64});
    const jobs=await Promise.all([request(a.origin,'/api/jobs','POST',newJob(),buyer),request(b.origin,'/api/jobs','POST',newJob(),buyer)]);
    assert.ok(jobs.every(r=>r.status===201),JSON.stringify(jobs.map(r=>r.status)));
    const all=await request(b.origin,'/api/jobs');
    assert.equal(all.data.length,2);
    const media=await fetch(b.origin+jobs[0].data.image);
    assert.equal(media.status,200);
    assert.equal((await sharp(Buffer.from(await media.arrayBuffer())).metadata()).format,'webp');
    const job=jobs[0].data;
    const proposal=await request(b.origin,'/api/jobs/'+job.id+'/proposals','POST',{coverLetter:'I can help',amount:100,currency:'USD'},seller);
    assert.equal(proposal.status,201);
    assert.equal((await request(a.origin,'/api/jobs/'+job.id+'/proposals/'+proposal.data.id+'/accept','PUT',undefined,buyer)).status,200);
    assert.equal((await request(b.origin,'/api/orders/'+job.id+'/checkout','POST',{},buyer)).data.paymentStatus,'paid');
    assert.equal((await request(a.origin,'/api/orders/'+job.id+'/deliver','POST',{note:'Delivered'},seller)).status,200);
    assert.equal((await request(b.origin,'/api/jobs/'+job.id+'/complete','PUT',undefined,buyer)).status,200);
    assert.equal((await request(a.origin,'/api/dm/'+seller.user.id+'/messages','POST',{text:'Hello'},buyer)).status,201);
    const dm=await request(b.origin,'/api/dm/'+buyer.user.id+'/messages','GET',undefined,seller);
    assert.equal(dm.status,200);assert.ok(dm.data.some(m=>m.text==='Hello'));
    const events=await fetch(a.origin+'/api/events',{headers:{Authorization:'Bearer '+buyer.token}});
    assert.equal(events.status,200);assert.equal(events.headers.get('X-GoGig-Refresh-Mode'),'polling');
    const rev=events.headers.get('X-GoGig-Revision');assert.ok(rev);await events.text();
    const unchanged=await fetch(b.origin+'/api/events?since='+rev,{headers:{Authorization:'Bearer '+buyer.token}});
    assert.equal(await unchanged.text(),': unchanged\n\n');
    assert.equal((await fetch(a.origin+'/api/events')).status,401);
    a.child.kill();await new Promise(r=>a.child.once('exit',r));
    const restarted=await start();
    assert.equal((await request(restarted.origin,'/api/auth/me','GET',undefined,buyer)).status,200);
    assert.equal((await fetch(restarted.origin+job.image)).status,200);
    assert.equal((await request(restarted.origin,'/api/jobs?q=Persistent')).data.length,1);
    assert.equal((await request(restarted.origin,'/api/auth/logout','POST',{},buyer)).status,200);
    assert.equal((await request(b.origin,'/api/auth/me','GET',undefined,buyer)).status,401);
    assert.equal((await fetch(b.origin+'/api/events',{headers:{Authorization:'Bearer '+buyer.token}})).status,401);
    const row=(await pool.query('SELECT revision, data FROM '+schema+'.gogig_state')).rows[0];
    assert.equal(row.data.users.length,3);
    assert.ok(Number(row.revision)>10);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM '+schema+'.gogig_uploads')).rows[0].n,6);
  } finally {
    for (const child of children) if (child.exitCode===null && child.signalCode===null) { child.kill();await new Promise(r=>child.once('exit',r)); }
    await pool.query('DROP SCHEMA '+schema+' CASCADE');
    await pool.end();
  }
});
