const { page } = require('./performance');
const { createOrder, proposalTotal } = require('./orders');
const live = require('./live');
const categories = ['Design', 'Development', 'Writing', 'Marketing', 'Business', 'Other'];
const now = () => new Date().toISOString();
const validText = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max;
const staff = user => user && (user.role === 'admin' || user.moderator);
const participant = (request, user) => [request.clientId, request.freelancerId].includes(user?.id);

// The new API always enforces a default page and hard maximum; existing API
// response shapes and pagination are unchanged.
function list(req, res, sendJson, rows) {
  const params = new URL(req.url, 'http://localhost').searchParams;
  if (!params.has('limit') && !params.has('cursor')) {
    const result = page(rows, new URLSearchParams('limit=25'));
    if (result.next) res.setHeader('X-Next-Cursor', result.next);
    return sendJson(res, 200, result.items);
  }
  return sendJson(res, 200, rows);
}

async function handleServices(pathname, req, res, h) {
  const match = /^\/api\/(services|service-requests|staff\/services)(?:\/([^/]+)(?:\/([^/]+))?)?$/.exec(pathname);
  if (!match) return false;
  const { authenticate, readDb, writeDb, sendJson, getBody, generateId, containsBannedWords } = h;
  const [, area, id, action] = match;
  const method = req.method;
  const user = await authenticate(req);
  const db = await readDb();
  const error = (status, message) => sendJson(res, status, { error: message });
  const usersById = new Map(db.users.map(person => [person.id, person]));
  const seller = service => usersById.get(service.freelancerId);
  const available = service => service.status === 'active' && !service.flagged && seller(service)?.role === 'freelancer' && !seller(service)?.banned;
  const publicService = service => ({ id: service.id, title: service.title, description: service.description, category: service.category, amount: service.amount, currency: service.currency, freelancerId: service.freelancerId, freelancerName: seller(service)?.name, createdAt: service.createdAt, status: service.status, ...(user?.id === service.freelancerId || staff(user) ? { flagged: !!service.flagged } : {}) });
  const notify = (senderId, recipientId, text, jobId) => db.dms.push({ id: generateId(), senderId, recipientId, text, seen: false, reactions: {}, type: 'notification', ...(jobId ? {linkType:'job',linkId:jobId} : {}), createdAt: now() });
  if (area === 'staff/services') {
    if (!staff(user)) return error(403, 'Staff access required');
    if (!id && method === 'GET') return list(req, res, sendJson, db.services.slice().reverse().map(publicService));
    if (id && action === 'moderation' && method === 'PUT') {
      const service = db.services.find(entry => entry.id === id);
      if (!service) return error(404, 'Service not found');
      const { flagged } = await getBody();
      if (typeof flagged !== 'boolean') return error(400, 'Choose a moderation status');
      service.flagged = flagged;
      await writeDb(db);
      return sendJson(res, 200, publicService(service));
    }
    return error(405, 'Method not allowed');
  }
  if (area === 'services') {
    if (!id && method === 'GET') {
      const params = new URL(req.url, 'http://localhost').searchParams;
      const own = params.get('mine') === '1';
      if (own && !user) return error(401, 'Sign in first');
      const query = (params.get('q') || '').trim().slice(0, 160).toLowerCase();
      const category = params.get('category');
      return list(req, res, sendJson, db.services.filter(s => (own ? s.freelancerId === user.id : available(s)) && (!category || s.category === category) && (!query || [s.title,s.description,s.category].some(v => v.toLowerCase().includes(query)))).slice().reverse().map(publicService));
    }
    if (!id && method === 'POST') {
      if (user?.role !== 'freelancer') return error(403, 'Only freelancers can publish service gigs');
      const {title,description,category,amount,currency} = await getBody();
      if (!validText(title,160) || !validText(description,4000) || !categories.includes(category) || !['BDT','USD','EUR','Discuss'].includes(currency) || (currency !== 'Discuss' && !proposalTotal(amount,currency))) return error(400, 'Enter a title, description, category and valid price or choose Upon discussion');
      if (db.services.filter(s => s.freelancerId === user.id).length >= 25) return error(409, 'Service listing limit reached');
      const service = { id:generateId(), freelancerId:user.id, title:title.trim(),description:description.trim(),category,amount:currency === 'Discuss' ? null : String(amount),currency,status:'active',flagged:containsBannedWords(title)||containsBannedWords(description),createdAt:now() };
      db.services.push(service); await writeDb(db);
      return sendJson(res,201,publicService(service));
    }
    const service = db.services.find(s => s.id === id);
    if (!service) return error(404,'Service not found');
    if (method === 'GET' && !action) return available(service) || user?.id === service.freelancerId || staff(user) ? sendJson(res,200,publicService(service)) : error(404,'Service not available');
    if (action === 'status' && method === 'PUT') {
      if (user?.id !== service.freelancerId || user.role !== 'freelancer') return error(403,'You do not own this service');
      const {status} = await getBody();
      if (!['active','paused'].includes(status)) return error(400,'Choose active or paused');
      if (status === 'active' && service.flagged) return error(409,'This service is under moderation');
      service.status=status; await writeDb(db); return sendJson(res,200,publicService(service));
    }
    if (action === 'requests' && method === 'POST') {
      if (user?.role !== 'client') return error(403,'Only clients can request services');
      if (!available(service) || user.id === service.freelancerId) return error(409,'Service is unavailable');
      const {message} = await getBody();
      if (!validText(message,2000) || containsBannedWords(message)) return error(400,'Enter a suitable request message of up to 2,000 characters');
      if (db.serviceRequests.some(r => r.serviceId === id && r.clientId === user.id && r.status === 'pending')) return error(409,'You already have a pending request for this service');
      if (db.serviceRequests.filter(r=>r.clientId===user.id && r.status==='pending').length >= 20) return error(409,'Pending request limit reached');
      const request = {id:generateId(),serviceId:id,clientId:user.id,freelancerId:service.freelancerId,title:service.title,description:service.description,amount:service.amount,currency:service.currency,message:message.trim(),status:'pending',createdAt:now()};
      db.serviceRequests.push(request); notify(user.id,request.freelancerId,'You received a new service request. Open Service requests to review it.'); await writeDb(db); live.publish([user.id,request.freelancerId]);
      return sendJson(res,201,request);
    }
    return error(405,'Method not allowed');
  }
  if (!user) return error(401,'Sign in to view service requests');
  if (!id && method === 'GET') return list(req,res,sendJson,db.serviceRequests.filter(r => participant(r,user)).slice().reverse());
  const request = db.serviceRequests.find(r=>r.id===id && participant(r,user));
  if (!request) return error(404,'Service request not found');
  if (!action && method==='GET') return sendJson(res,200,request);
  if (method !== 'PUT' || !['accept','decline','cancel'].includes(action)) return error(405,'Method not allowed');
  if (request.status !== 'pending') return error(409,'Request is no longer pending');
  if (action === 'cancel' ? user.id !== request.clientId : user.id !== request.freelancerId || user.role !== 'freelancer') return error(403,'You cannot perform this action');
  if (action === 'accept') {
    const service = db.services.find(s=>s.id===request.serviceId);
    const client = db.users.find(u=>u.id===request.clientId);
    if (!service || !available(service) || !client || client.banned || client.role !== 'client') return error(409,'Service or participant is no longer available');
    // Reuse existing order, delivery, messaging, receipts and completion workflows.
    // Request instructions stay private, never copied to the public job listing.
    const job={id:generateId(),title:request.title,description:request.description,budget:request.amount,currency:request.currency,deadline:null,image:null,clientId:request.clientId,assignedFreelancerId:user.id,status:'assigned',flagged:false,privateServiceOrder:true,sourceServiceId:request.serviceId,createdAt:now()};
    const proposal={id:generateId(),jobId:job.id,freelancerId:user.id,coverLetter:'Accepted service request',amount:request.amount,currency:request.currency,status:'accepted',flagged:false,createdAt:now(),notified:true};
    db.jobs.push(job);db.proposals.push(proposal);db.orders.push(createOrder(job,proposal));request.orderId=job.id;request.status='accepted';
  } else request.status=action==='decline'?'declined':'cancelled';
  request.updatedAt=now(); notify(user.id,user.id===request.clientId?request.freelancerId:request.clientId,`A service request was ${request.status}.`,request.orderId);
  await writeDb(db);live.publish([request.clientId,request.freelancerId]);return sendJson(res,200,request);
}
module.exports={handleServices};
