const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const http = require('node:http');
const sharp = require('sharp');
const { page, encoding } = require('../performance');
let directory, server, origin, port, buyer, seller, outsider, job, post, ticket;
const headers = (user) => user ? { Authorization: 'Bearer ' + user.token } : {};
async function api(route, user, method = 'GET', body) {
  const response = await fetch(origin + route, { method, headers: { ...headers(user), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { response, data: await response.json() };
}
async function register(name, role) {
  const { response, data } = await api('/api/auth/register', null, 'POST', { name, email: name + '@example.test', password: 'test-password-123', role });
  assert.equal(response.status, 200);
  return data;
}
before(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'gogig-test-'));
  const probe = net.createServer();
  await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
  port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  origin = 'http://127.0.0.1:' + port;
  const jobs = Array.from({ length: 125 }, (_, i) => ({ id: 'seed-' + i, title: 'Design ' + i, description: 'A sample project '.repeat(10), status: 'open', flagged: false, clientId: 'seed-owner' }));
  jobs.push({ id: 'hidden', title: 'Private', status: 'flagged', flagged: true });
  await fs.writeFile(path.join(directory, 'db.json'), JSON.stringify({ jobs }));
  execFileSync(process.execPath,[path.join(__dirname,'../admin.js')],{env:{...process.env,DATABASE_URL:'',GOGIG_DB_FILE:path.join(directory,'db.json'),ADMIN_EMAIL:'qa-admin@example.test',ADMIN_PASSWORD:'fixture-password-123'},stdio:'ignore'});
  server = spawn(process.execPath, [path.join(__dirname, '../server.js')], { env: { ...process.env, DATABASE_URL: '', VERCEL: '', VERCEL_ENV: '', GOGIG_REQUIRE_POLICY_ACK: '0', PORT: String(port), HOST: '127.0.0.1', GOGIG_DB_FILE: path.join(directory, 'db.json'), GOGIG_UPLOAD_DIR: path.join(directory, 'uploads'), PAYMENT_MODE: 'demo', REDIS_URL: 'redis://127.0.0.1:1' }, stdio: 'ignore' });
  for (let i=0; i<100; i++) {
    try { if ((await fetch(origin + '/api/jobs?limit=1')).ok) break; } catch {}
    if (i===99) throw new Error('Server did not start');
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  buyer = await register('buyer', 'client');
  seller = await register('seller', 'freelancer');
  outsider = await register('outsider', 'client');
});
after(async () => {
  if (server && server.exitCode === null) { server.kill(); await new Promise(resolve => server.once('exit', resolve)); }
  if (directory) await fs.rm(directory, { recursive: true, force: true });
});
test('pagination: compatibility, maximum, cursor traversal, filters, permission and invalid cursor', async () => {
  assert.equal((await api('/api/jobs')).data.length, 125);
  const first = await api('/api/jobs?limit=1000');
  assert.equal(first.data.length, 100);
  const cursor = first.response.headers.get('x-next-cursor');
  const second = await api('/api/jobs?limit=100&cursor=' + cursor);
  assert.equal(second.data.length, 25);
  assert.equal(new Set([...first.data, ...second.data].map(x=>x.id)).size, 125);
  assert.equal((await api('/api/jobs?q=Design%2012&limit=20')).data.length, 6);
  assert.equal((await api('/api/jobs?limit=0')).response.status, 400);
  assert.equal((await api('/api/jobs?cursor=unknown')).response.status, 400);
  assert.equal((await api('/api/jobs?limit=100', buyer)).data.length, 0);
  assert.equal(page([{ id: 'a' }, { id: 'b' }], new URLSearchParams('limit=1')).next, 'a');
});
test('compression negotiates Brotli/gzip, leaves auth and identity uncompressed', async () => {
  assert.equal(encoding('br;q=0, gzip;q=1'), 'gzip');
  assert.equal(encoding('br;q=0,gzip;q=0,*;q=1'), null);
  for (const requested of ['br', 'gzip', 'identity']) {
    const result = await new Promise((resolve, reject) => http.get(origin + '/api/jobs', { headers: { 'accept-encoding': requested } }, res => { res.resume(); res.on('end', () => resolve(res.headers)); }).on('error', reject));
    assert.equal(result['content-encoding'], requested === 'identity' ? undefined : requested);
    assert.equal(result.vary, 'Accept-Encoding');
  }
  assert.equal((await api('/api/auth/me', buyer)).response.headers.get('content-encoding'), null);
});
test('image upload, cache fallback and visibility after mutation, batch profiles', async () => {
  const png = await sharp({ create: { width: 1000, height: 600, channels: 3, background: '#123456' } }).png().toBuffer();
  const created = await api('/api/jobs', buyer, 'POST', { title:'Build a website', description:'A project', budget:100, currency:'USD', imageBase64:'data:image/png;base64,' + png.toString('base64') });
  assert.equal(created.response.status, 201);
  job = created.data;
  assert.match(job.image, /-lg\.webp$/);
  for (const size of ['sm','md','lg']) {
    const response = await fetch(origin + job.image.replace('-lg', '-' + size));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'image/webp');
    const meta = await sharp(Buffer.from(await response.arrayBuffer())).metadata();
    assert.equal(meta.format, 'webp');
    assert.ok(meta.width <= {sm:320,md:640,lg:1280}[size]);
  }
  assert.equal((await api('/api/jobs?q=Build%20a%20website')).data.length, 1);
  const list = await api('/api/user-profiles?id=' + buyer.user.id + '&id=' + seller.user.id);
  assert.equal(list.data.length, 2);
  assert.ok(list.data.every(u => !('email' in u) && !('password' in u)));
  assert.equal((await api('/api/jobs', seller, 'POST', {title:'No',description:'No'})).response.status, 401);
});
test('proposal, order, demo payment, delivery, completion and private access', async () => {
  const proposal = await api('/api/jobs/' + job.id + '/proposals', seller, 'POST', { coverLetter:'I can build this', amount:100, currency:'USD' });
  assert.equal(proposal.response.status, 201);
  assert.equal((await api('/api/proposals?limit=1', buyer)).data[0].freelancer.name, 'seller');
  assert.equal((await api('/api/jobs/' + job.id + '/proposals/' + proposal.data.id + '/accept', buyer, 'PUT')).response.status, 200);
  assert.equal((await api('/api/jobs?q=Build%20a%20website')).data.length, 0);
  assert.equal((await api('/api/orders?limit=1', buyer)).data[0].clientName, 'buyer');
  assert.equal((await api('/api/orders?limit=1', outsider)).data.length, 0);
  assert.equal((await api('/api/orders/' + job.id, outsider)).response.status, 404);
  assert.equal((await api('/api/orders/' + job.id + '/checkout', buyer, 'POST', {})).data.paymentStatus, 'paid');
  assert.equal((await api('/api/orders/' + job.id + '/deliver', seller, 'POST', { note:'Delivered' })).data.status, 'delivered');
  assert.equal((await api('/api/jobs/' + job.id + '/complete', buyer, 'PUT')).response.status, 200);
});
test('community reactions and private ticket access', async () => {
  const created = await api('/api/posts', buyer, 'POST', { content:'Hello community' });
  assert.equal(created.response.status, 201); post = created.data;
  const reacted = await api('/api/posts/' + post.id + '/react', seller, 'POST');
  assert.equal(reacted.data.reactions[seller.user.id], true);
  assert.equal((await api('/api/posts/' + post.id + '/react', seller, 'POST')).data.reactions[seller.user.id], undefined);
  assert.equal((await api('/api/posts/' + post.id, outsider, 'DELETE')).response.status, 403);
  assert.equal((await api('/api/posts/' + post.id + '?reason=cleanup', buyer, 'DELETE')).response.status, 200);
  const support = await api('/api/tickets', buyer, 'POST', {subject:'Help',message:'Help with an order'});
  assert.equal(support.response.status, 201); ticket = support.data;
  assert.equal((await api('/api/tickets?limit=1', buyer)).data.length, 1);
  assert.equal((await api('/api/tickets?limit=1', outsider)).data.length, 0);
  assert.equal((await api('/api/tickets/' + ticket.id + '/messages?limit=1', outsider)).response.status, 403);
  assert.equal((await api('/api/auth/logout', seller, 'POST')).response.status, 200);
  assert.equal((await api('/api/auth/me', seller)).response.status, 401);
});

test('policy inventory, separate explicit acknowledgment, minimization and private profile fields', async () => {
  const { POLICY_VERSION, validateAcknowledgment } = require('../legal');
  const site = await api('/api/site-policy');
  assert.equal(site.response.status, 200);
  assert.equal(site.data.status, 'draft');
  assert.equal(site.data.version, POLICY_VERSION);
  assert.equal(validateAcknowledgment({}).value, null);
  assert.ok(validateAcknowledgment({ policyAcknowledgment: { version: POLICY_VERSION, terms: true, privacyNotice: false } }).error);
  assert.ok(validateAcknowledgment({ policyAcknowledgment: { version: 'wrong', terms: true, privacyNotice: true } }).error);
  const reject = await api('/api/auth/register', null, 'POST', {
    name:'Partial Ack', email:'partial@example.test', password:'test-password-123', role:'freelancer',
    policyAcknowledgment:{ version:POLICY_VERSION,terms:true,privacyNotice:false }
  });
  assert.equal(reject.response.status, 400);
  const created = await api('/api/auth/register', null, 'POST', {
    name:'Policy Tester', email:'policy@example.test', password:'test-password-123', role:'freelancer',
    age:27, skills:'Testing', policyAcknowledgment:{ version:POLICY_VERSION,terms:true,privacyNotice:true }
  });
  assert.equal(created.response.status, 200);
  const data = JSON.parse(await fs.readFile(path.join(directory,'db.json'),'utf8'));
  const stored = data.users.find(person => person.id === created.data.user.id);
  assert.equal(stored.age, null);
  assert.equal(stored.policyAcknowledgment.version, POLICY_VERSION);
  assert.equal(stored.policyAcknowledgment.terms, true);
  assert.equal(stored.policyAcknowledgment.privacyNotice, true);
  assert.ok(stored.policyAcknowledgment.acknowledgedAt);
  const publicProfile = await api('/api/users/' + stored.id);
  assert.equal(publicProfile.data.age,null);
  assert.equal(publicProfile.data.email,undefined);
  assert.equal(publicProfile.data.policyAcknowledgment,undefined);
  const update = await api('/api/users/me', created.data, 'PUT', { age:30, skills:null, removeAvatar:true });
  assert.equal(update.response.status,200);
  assert.equal(update.data.age,null);
  assert.deepEqual(update.data.skills,[]);
  const page = await fetch(origin + '/privacy-policy');
  assert.equal(page.status,200);
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(page.headers.get('referrer-policy'),'no-referrer');
  assert.equal(page.headers.get('x-content-type-options'),'nosniff');
});

test('service gigs: seller ownership, private requests, accepted orders, and support categories', async () => {
  seller=(await api('/api/auth/login',null,'POST',{email:'seller@example.test',password:'test-password-123'})).data;
  const payload={title:'Test landing page service',description:'Fictional development project',category:'Development',amount:'50',currency:'USD'};
  assert.equal((await api('/api/services',buyer,'POST',payload)).response.status,403);
  const created=await api('/api/services',seller,'POST',payload);
  assert.equal(created.response.status,201);
  const id=created.data.id;
  assert.equal((await api('/api/services?q=landing')).data[0].id,id);
  assert.equal((await api('/api/services/'+id+'/status',buyer,'PUT',{status:'paused'})).response.status,403);
  assert.equal((await api('/api/services/'+id+'/status',seller,'PUT',{status:'paused'})).response.status,200);
  assert.equal((await api('/api/services')).data.length,0);
  assert.equal((await api('/api/services?mine=1',seller)).data.length,1);
  await api('/api/services/'+id+'/status',seller,'PUT',{status:'active'});
  const request=await api('/api/services/'+id+'/requests',buyer,'POST',{message:'Private fictional instructions'});
  assert.equal(request.response.status,201);
  assert.equal((await api('/api/services/'+id+'/requests',buyer,'POST',{message:'Duplicate'})).response.status,409);
  assert.equal((await api('/api/service-requests',outsider)).data.length,0);
  assert.equal((await api('/api/service-requests/'+request.data.id,outsider)).response.status,404);
  assert.equal((await api('/api/service-requests/'+request.data.id+'/accept',buyer,'PUT')).response.status,403);
  const accepted=await api('/api/service-requests/'+request.data.id+'/accept',seller,'PUT');
  assert.equal(accepted.response.status,200);
  assert.equal(accepted.data.status,'accepted');
  const orderId=accepted.data.orderId;
  assert.equal((await api('/api/service-requests/'+request.data.id+'/accept',seller,'PUT')).response.status,409);
  assert.equal((await api('/api/orders/'+orderId,buyer)).data.title,payload.title);
  assert.equal((await api('/api/orders/'+orderId,outsider)).response.status,404);
  assert.equal((await api('/api/jobs/'+orderId,outsider)).response.status,404);
  assert.ok(!(await api('/api/jobs/'+orderId,buyer)).data.description.includes('Private fictional instructions'));
  assert.equal((await api('/api/orders/'+orderId+'/checkout',buyer,'POST',{})).data.paymentStatus,'paid');
  assert.equal((await api('/api/staff/services',buyer)).response.status,403);
  assert.equal((await api('/api/tickets',buyer,'POST',{subject:'Service question',message:'Fictional support',category:'service'})).data.category,'service');
  assert.equal((await api('/api/tickets',buyer,'POST',{subject:'bad',message:'bad',category:'invalid'})).response.status,400);
});

test('staff separation: admin assignment, moderator queue and service moderation', async () => {
  const admin=(await api('/api/auth/login',null,'POST',{email:'qa-admin@example.test',password:'fixture-password-123'})).data;
  assert.equal(admin.user.role,'admin');
  assert.equal((await api('/api/admin/analytics',outsider)).response.status,403);
  assert.equal((await api('/api/staff/services',outsider)).response.status,403);
  assert.equal((await api('/api/admin/users/'+outsider.user.id+'/moderator',admin,'PUT')).response.status,200);
  assert.equal((await api('/api/admin/analytics',outsider)).response.status,403);
  const list=await api('/api/staff/services',outsider);
  assert.equal(list.response.status,200);
  const id=list.data[0].id;
  assert.equal((await api('/api/staff/services/'+id+'/moderation',buyer,'PUT',{flagged:true})).response.status,403);
  assert.equal((await api('/api/staff/services/'+id+'/moderation',outsider,'PUT',{flagged:true})).response.status,200);
  assert.equal((await api('/api/services')).data.length,0);
  assert.equal((await api('/api/tickets',outsider)).data.length,2);
  assert.equal((await api('/api/staff/services/'+id+'/moderation',admin,'PUT',{flagged:false})).response.status,200);
  assert.equal((await api('/api/services')).data.length,1);
  assert.equal((await api('/api/admin/users/'+outsider.user.id+'/moderator',admin,'PUT')).response.status,200);
  assert.equal((await api('/api/staff/services',outsider)).response.status,403);
});
