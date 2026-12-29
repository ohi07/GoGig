const http = require('http');
const fs = require('fs').promises;
const path = require('path');
const { URL } = require('url');
const crypto = require('crypto');
const sharp = require('sharp');

const { readDb, writeDb, withRequestDb, persistUploads, postgres } = require('./db');
const { paginate, sendBuffer } = require('./performance');
const { publicJobs } = require('./public-cache');
const { hashPassword, verifyPassword, issueToken, tokenRecord } = require('./security');
const live = require('./live');
const orders = require('./orders');
const { handleServices } = require('./services');
const verification = require('./verification');
const { sitePolicy, validateAcknowledgment } = require('./legal');

// Generate a semi‑unique ID using the current time and random bytes
function generateId() {
  return (
    Date.now().toString(36) + '-' + crypto.randomBytes(4).toString('hex')
  );
}

// List of banned words used for simple content moderation.  If any of these
// words appear in a job title/description or a proposal cover letter then
// the content is automatically flagged.  In a real application you would
// likely use a more sophisticated profanity filter.  These are examples.
const FORUM_CATEGORIES = ['General', 'Introductions', 'Freelancing', 'Hiring & projects', 'Career & skills', 'Feedback'];
const BANNED_WORDS = ['slang', 'irrelevant', 'badword', 'inappropriate'];

// Check whether a given piece of text contains a banned word.  Returns
// true if a banned word is detected, false otherwise.  The check is
// case‑insensitive.  Empty or undefined strings return false.
function containsBannedWords(text) {
  if (!text) return false;
  const lower = text.toLowerCase();
  return BANNED_WORDS.some((w) => lower.includes(w));
}

// Retrieve user information from a token. Returns an object containing
// user details if the token is valid and not expired, otherwise null.
async function authenticate(req) {
  const db = await readDb();
  const record = tokenRecord(db, req.headers.authorization);
  if (!record) return null;
  const user = db.users.find((u) => u.id === record.userId);
  if (!user || user.banned) return null;
  return { ...user };
}

// Check that the user has the required role. Returns true or false.
function hasRole(user, role) {
  return user && user.role === role;
}

// Simplify writing JSON responses
function sendJson(res, status, data) {
  if (status === 200) {
    try { data = paginate(res.req, res, data); }
    catch (error) { status = 400; data = { error: error.message }; }
  }
  sendBuffer(res, status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, Buffer.from(JSON.stringify(data)));
}

// Serve a static file from the frontend directory. If the file is not found
// then return undefined so the caller can decide what to do next.
async function serveStatic(filePath) {
  try {
    const content = await fs.readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    const contentType = {
      '.html': 'text/html; charset=utf-8',
      '.js': 'text/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
      '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2',
      '.ico': 'image/x-icon',
    }[ext] || 'application/octet-stream';
    return { content, contentType };
  } catch (err) {
    return undefined;
  }
}

const frontendDir = path.resolve(__dirname, '../frontend/dist');
const uploadDir = path.resolve(process.env.GOGIG_UPLOAD_DIR || path.join(__dirname, 'uploads'));

async function saveImage(data) {
  if (!data) return null;
  const [, type, encoded] = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(data) || [];
  if (!type) return null;
  const bytes = Buffer.from(encoded, 'base64');
  const png = type === 'png' && bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
  const jpeg = type === 'jpeg' && bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'));
  const webp = type === 'webp' && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
  if ((!png && !jpeg && !webp) || bytes.length > 5 * 1024 * 1024) return null;
  const id = generateId();
  const variants = [['sm', 320], ['md', 640], ['lg', 1280]];
  if (!postgres.enabled) await fs.mkdir(uploadDir, { recursive: true });
  const created = [];
  const files = [];
  let storing = false;
  try {
    const input = sharp(bytes, { limitInputPixels: 40_000_000, failOn: 'error' });
    const metadata = await input.metadata();
    // Preserve animated uploads rather than silently dropping frames.
    if (metadata.pages > 1) {
      const filename = id + '.webp';
      const content = await sharp(bytes, { animated: true, limitInputPixels: 40_000_000, failOn: 'error' }).resize({ width: 1280, withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
      if (postgres.enabled) { storing = true; await persistUploads([{ name: filename, content }]); }
      else await fs.writeFile(path.join(uploadDir, filename), content);
      return '/uploads/' + filename;
    }
    for (const [name, size] of variants) {
      const filename = id + '-' + name + '.webp';
      const content = await input.clone().rotate().resize({ width: size, height: size, fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
      if (postgres.enabled) files.push({ name: filename, content });
      else { const target = path.join(uploadDir, filename); created.push(target); await fs.writeFile(target, content); }
    }
    if (postgres.enabled) { storing = true; await persistUploads(files); }
    return '/uploads/' + id + '-lg.webp';
  } catch (error) {
    await Promise.allSettled(created.map(file => fs.unlink(file)));
    if (error.code || storing) throw error;
    return null;
  }
}

function projectProfile(target, currentUser) {
    // Determine what fields to return
    const isSelf = currentUser && currentUser.id === target.id;
    const isAdminViewer = currentUser && currentUser.role === 'admin';
    const isModViewer = currentUser && currentUser.moderator;
    // Base profile always contains id, name, role and avatar
    const profile = {
      id: target.id,
      name: target.name,
      role: target.role,
      avatar: target.avatar || null,
      // include moderator status for all viewers so they can see mod badges
      moderator: !!target.moderator,
      // Preserve response fields, but moderation status is private to authorized viewers.
      banned: Boolean((isSelf || isAdminViewer || isModViewer) && target.banned),
      warned: Boolean((isSelf || isAdminViewer || isModViewer) && target.warned),
    };
    // Only include sensitive details (age, skills, education, company, about, createdAt) if
    // the user is not a private admin view.  Admins have private profiles
    // but should still show their name and avatar.  If the target is not an admin
    // or the viewer is the same user or an admin or moderator, include the extra info.
    const canViewDetails = target.role !== 'admin' || isSelf || isAdminViewer || isModViewer;
    if (canViewDetails) {
      // Exact age is private; keep existing field shape for compatible clients.
      profile.age = isSelf || isAdminViewer ? target.age || null : null;
      profile.skills = target.skills || [];
      profile.education = target.education || null;
      profile.company = target.company || null;
      profile.about = target.about || null;
      profile.createdAt = target.createdAt;
    }
    // Only include email if self or admin viewer
    if (isSelf || isAdminViewer) {
      profile.email = target.email;
    }
    return profile;
}

async function handleRequest(req, res, pathname) {
  // Serve uploaded images from the uploads directory.  These files are
  // created when jobs are posted with image data.  We serve them
  // directly without exposing the entire filesystem.  Only GET is
  // allowed.  If the file does not exist we fall through to other
  // handlers and eventually return 404.
  if (pathname.startsWith('/uploads/') && req.method === 'GET') {
    try {
      const relPath = pathname.replace(/^\/uploads\//, '');
      if (!/^[a-zA-Z0-9._-]+\.(png|jpe?g|webp)$/i.test(relPath)) throw new Error('Invalid upload name');
      const filePath = path.join(uploadDir, relPath);
      // Prevent directory traversal
      const resolved = path.resolve(filePath);
      if (!resolved.startsWith(uploadDir + path.sep)) {
        throw new Error('Invalid path');
      }
      const content = postgres.enabled ? await postgres.loadUpload(relPath) : await fs.readFile(resolved);
      if (!content) throw new Error('Upload not found');
      const contentType = {
        '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
      }[path.extname(resolved).toLowerCase()] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'public, max-age=300, must-revalidate' });
      res.end(content);
      return;
    } catch (err) {
      // ignore and fall through to 404
    }
  }

  function getBody() {
    return req.gogigBody || {};
  }
  if (await orders.handleOrderRequest(pathname, req, res, { authenticate, readDb, writeDb, sendJson, getBody }) !== false) return;
  if (await handleServices(pathname, req, res, { authenticate, readDb, writeDb, sendJson, getBody, generateId, containsBannedWords }) !== false) return;

  if (pathname === '/api/auth/logout' && req.method === 'POST') {
    const db = await readDb();
    const record = tokenRecord(db, req.headers.authorization);
    if (record) {
      db.tokens = db.tokens.filter((token) => token !== record);
      await writeDb(db);
      live.disconnect(record.userId);
    }
    return sendJson(res, 200, { ok: true });
  }
  if (pathname === '/api/admin/analytics' && req.method === 'GET') {
    const user = await authenticate(req);
    if (user?.role !== 'admin') return sendJson(res, 403, { error: 'Forbidden' });
    return sendJson(res, 200, orders.analytics(await readDb()));
  }

  if (pathname === '/api/site-policy' && req.method === 'GET') return sendJson(res, 200, sitePolicy());

  // API routes
  if (pathname === '/api/auth/register' && req.method === 'POST') {
    try {
      const {
        name,
        email,
        password,
        role,
        skills,
        education,
        company,
        about,
      } = await getBody();
      if (typeof name !== 'string' || !name.trim() || name.length > 100 ||
          typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ||
          typeof password !== 'string' || password.length < 10 || password.length > 128) {
        return sendJson(res, 400, { error: 'Enter a name, valid email and a password of 10–128 characters' });
      }
      if (!['client', 'freelancer'].includes(role)) {
        return sendJson(res, 400, { error: 'Choose client or freelancer' });
      }
      const acknowledgment = validateAcknowledgment(await getBody());
      if (acknowledgment.error) return sendJson(res, 400, { error: acknowledgment.error });
      const normalizedEmail = email.trim().toLowerCase();
      const db = await readDb();
      const verifiedRegistration = verification.requested();
      if (verifiedRegistration && !verification.available()) return sendJson(res, 503, {error:'Email verification is temporarily unavailable. Please try again later.'});
      if (verifiedRegistration && normalizedEmail.endsWith('@example.test')) return sendJson(res, 400, {error:'Use an email address you can receive messages at.'});
      if (process.env.GOGIG_PUBLIC_TEST === '1') {
        if (!verifiedRegistration && !normalizedEmail.endsWith('@example.test')) return sendJson(res, 400, { error: 'Use a fictional login address ending in @example.test.' });
        if (db.users.length >= 100) return sendJson(res, 409, { error: 'Public test account limit reached.' });
      }
      if (db.users.some((u) => u.email.toLowerCase() === normalizedEmail)) {
        return sendJson(res, 400, { error: 'Email already registered' });
      }
      // Normalize profile fields
      const normalizedSkills = Array.isArray(skills)
        ? skills
        : typeof skills === 'string'
        ? skills
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : [];
      const user = {
        id: generateId(),
        name: name.trim(),
        email: normalizedEmail,
        password: await hashPassword(password),
        role,
        banned: false,
        createdAt: new Date().toISOString(),
        // Optional profile fields
        // New accounts do not need age. Do not persist new age data.
        age: null,
        ...(acknowledgment.value ? { policyAcknowledgment: acknowledgment.value } : {}),
        skills: verifiedRegistration ? [] : normalizedSkills,
        education: verifiedRegistration ? null : education || null,
        company: verifiedRegistration ? null : company || null,
        about: verifiedRegistration ? null : about || null,
        // New fields: moderator flag and avatar
        moderator: false,
        avatar: null,
        // warning fields and sysop markers
        warned: false,
        warnReason: null,
        sysop: false,
        prevRole: null,
      };
      if (verifiedRegistration) {
        const challenge = verification.issue(db, user, verification.clientAddress(req));
        if (challenge.error) return sendJson(res, 429, {error:challenge.error});
        // Commit the bounded challenge before making a network request; never
        // hold the shared database lock while waiting for the email provider.
        await writeDb(db);
        try { await verification.send(user.email, challenge); }
        catch { return sendJson(res, 503, {error:'Could not deliver a verification code. Wait a minute and try again.'}); }
        return sendJson(res, 202, {verificationRequired:true, challengeId:challenge.id, expiresInSeconds:challenge.expiresInSeconds});
      }
      db.users.push(user);
      const token = issueToken(db, user.id);
      await writeDb(db);
      return sendJson(res, 200, {
        token,
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
          banned: user.banned,
          moderator: !!user.moderator,
          avatar: user.avatar || null,
          emailVerified: Boolean(user.emailVerifiedAt),
        },
      });
    } catch (err) {
      return sendJson(res, 500, { error: 'Failed to register user' });
    }
  }

  if (pathname === '/api/auth/verify-email' && req.method === 'POST') {
    if (!verification.available()) return sendJson(res, 503, {error:'Email verification is unavailable.'});
    const {challengeId, code} = getBody();
    if (typeof challengeId !== 'string' || !/^[a-f0-9]{64}$/.test(challengeId)) return sendJson(res, 400, {error:'Request a new code.'});
    const db = await readDb();
    const checked = verification.verify(db, challengeId, code);
    if (checked.error) { await writeDb(db); return sendJson(res, 400, {error:checked.error}); }
    const user = checked.user;
    if (db.users.some(u => u.email.toLowerCase() === user.email) ||
        (process.env.GOGIG_PUBLIC_TEST === '1' && db.users.length >= 100)) {
      await writeDb(db);
      return sendJson(res, 409, {error:'Unable to complete registration. Try logging in or contact support.'});
    }
    user.emailVerifiedAt = new Date().toISOString();
    db.users.push(user);
    const token = issueToken(db, user.id);
    await writeDb(db);
    return sendJson(res, 200, {token, user:{id:user.id,name:user.name,email:user.email,role:user.role, moderator:false, banned:false, avatar:null,emailVerified:true}});
  }

  if (pathname === '/api/auth/resend-code' && req.method === 'POST') {
    if (!verification.available()) return sendJson(res, 503, {error:'Email verification is unavailable.'});
    const {challengeId} = getBody();
    if (typeof challengeId !== 'string' || !/^[a-f0-9]{64}$/.test(challengeId)) return sendJson(res, 400, {error:'Request a new code.'});
    const db = await readDb();
    verification.clean(db, Date.now());
    const pending = db.pendingRegistrations.find(p => p.id === challengeId);
    if (!pending) return sendJson(res, 400, {error:'This request expired. Start registration again.'});
    const challenge = verification.issue(db, pending.user, verification.clientAddress(req));
    if (challenge.error) return sendJson(res, 429, {error:challenge.error});
    await writeDb(db);
    try { await verification.send(pending.user.email, challenge); }
    catch { return sendJson(res, 503, {error:'Could not deliver a new code. Start registration again after a minute.'}); }
    return sendJson(res, 202, {verificationRequired:true,challengeId:challenge.id,expiresInSeconds:challenge.expiresInSeconds});
  }

  // The authenticated actor can switch only ordinary marketplace roles. Keep
  // role-bound workflows usable by refusing a switch while work is outstanding.
  if (pathname === '/api/auth/account-type' && req.method === 'PUT') {
    const actor = await authenticate(req);
    if (!actor) return sendJson(res, 401, {error:'Sign in first.'});
    if (actor.role === 'admin' || actor.moderator || actor.sysop || actor.prevRole) return sendJson(res, 403, {error:'Staff account types are managed separately.'});
    const {role, password} = getBody();
    if (!['client','freelancer'].includes(role) || typeof password !== 'string' || !password || password.length > 128)
      return sendJson(res, 400, {error:'Choose a marketplace account type and confirm your password.'});
    if (!await verifyPassword(password, actor.password)) return sendJson(res, 403, {error:'Incorrect password.'});
    const db = await readDb();
    const user = db.users.find(u => u.id === actor.id);
    if (user.role !== role) {
      const unfinished = db.jobs.some(j => (j.clientId === user.id || j.assignedFreelancerId === user.id) && !['completed','cancelled','closed'].includes(j.status)) ||
        db.proposals.some(p => p.freelancerId === user.id && ['pending','flagged'].includes(p.status) && db.jobs.some(j=>j.id===p.jobId && !['completed','cancelled','closed'].includes(j.status))) ||
        db.services.some(s => s.freelancerId === user.id && s.status === 'active') ||
        db.serviceRequests.some(r => [r.clientId,r.freelancerId].includes(user.id) && r.status === 'pending') ||
        db.orders.some(o => [o.clientId,o.freelancerId].includes(user.id) && !['completed','cancelled','closed'].includes(o.status));
      if (unfinished) return sendJson(res, 409, {error:'Finish active jobs, orders and requests, withdraw outstanding proposals or pause service gigs before changing account type. Contact support if needed.'});
      user.role = role;
      await writeDb(db);
      live.publish([user.id]);
    }
    return sendJson(res, 200, {role:user.role});
  }

  if (pathname === '/api/auth/login' && req.method === 'POST') {
    try {
      const { email, password } = await getBody();
      if (typeof email !== 'string' || !email.trim() || email.length > 254 ||
          typeof password !== 'string' || !password || password.length > 128) {
        return sendJson(res, 400, { error: 'Email and password are required' });
      }
      const db = await readDb();
      const user = db.users.find((u) => u.email.toLowerCase() === email.trim().toLowerCase());
      if (!await verifyPassword(password, user?.password) || !user) {
        return sendJson(res, 401, { error: 'Invalid credentials' });
      }
      if (user.banned) {
        // Do not issue a token for banned users
        return sendJson(res, 403, { error: 'Your account has been banned' });
      }
      if (!user.password.startsWith('scrypt:')) user.password = await hashPassword(password);
      const token = issueToken(db, user.id);
      await writeDb(db);
      return sendJson(res, 200, {
        token,
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
          banned: user.banned,
          moderator: !!user.moderator,
          avatar: user.avatar || null,
          emailVerified: Boolean(user.emailVerifiedAt),
        },
      });
    } catch (err) {
      return sendJson(res, 500, { error: 'Failed to log in' });
    }
  }

  if (pathname === '/api/auth/me' && req.method === 'GET') {
    const user = await authenticate(req);
    if (!user) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    // Include profile fields (excluding password and banned) so clients can
    // display a profile without extra requests.  We intentionally omit
    // sensitive fields such as hashed password and tokens.  Email is
    // included for the logged in user only.
    return sendJson(res, 200, {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      age: user.age || null,
      skills: user.skills || [],
      education: user.education || null,
      company: user.company || null,
      about: user.about || null,
      banned: user.banned || false,
      moderator: !!user.moderator,
      avatar: user.avatar || null,
      emailVerified: Boolean(user.emailVerifiedAt),
    });
  }

  if (pathname === '/api/jobs' && req.method === 'GET') {
    let jobs;
    if (!req.headers.authorization) {
      jobs = await publicJobs(async () => (await readDb()).jobs.filter(j => j.status === 'open' && !j.flagged));
    } else {
      const user = await authenticate(req);
      const db = await readDb();
      if (user && user.role === 'client') jobs = db.jobs.filter(j => j.clientId === user.id);
      else if (user && user.role === 'admin') jobs = db.jobs;
      else jobs = db.jobs.filter(j => j.status === 'open' && !j.flagged);
    }
    const params = new URL(req.url, 'http://localhost').searchParams;
    const query = (params.get('q') || '').trim().toLowerCase();
    if (query) jobs = jobs.filter(job => [job.title, job.description].some(value => String(value || '').toLowerCase().includes(query)));
    if (params.get('sort') === 'newest') jobs = jobs.slice().reverse();
    return sendJson(res, 200, jobs);
  }

  if (pathname === '/api/jobs' && req.method === 'POST') {
    const user = await authenticate(req);
    // Allow clients and admins to create jobs.  Admins can post jobs
    if (!user || (user.role !== 'client' && user.role !== 'admin')) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    try {
      const {
        title,
        description,
        budget,
        currency,
        deadline,
        imageBase64,
        imageAlt,
      } = await getBody();
      if (typeof title !== 'string' || !title.trim() || title.length > 160 ||
          typeof description !== 'string' || !description.trim() || description.length > 10000) {
        return sendJson(res, 400, {
          error: 'Title and description are required',
        });
      }
      const db = await readDb();
      // Determine whether the job should be flagged
      const flagged = containsBannedWords(title) || containsBannedWords(description);

      const imagePath = await saveImage(imageBase64);
      if (imageBase64 && !imagePath) return sendJson(res, 400, { error: 'Choose a PNG, JPEG or WebP image up to 5 MB' });
      // Determine final budget and currency.  If no budget provided and
      // currency is 'Discuss', treat as upon discussion by storing
      // null budget and currency 'Discuss'.  If a budget is provided,
      // ensure it is trimmed and use the provided currency or default.
      let finalBudget = null;
      let finalCurrency = currency || '৳';
      if (budget !== undefined && budget !== null && budget !== '') {
        finalBudget = budget;
      }
      if (finalCurrency === 'Discuss') finalBudget = null;
      const job = {
        id: generateId(),
        title,
        description,
        budget: finalBudget,
        currency: finalCurrency,
        deadline: deadline || null,
        image: imagePath,
        ...(imagePath && typeof imageAlt === 'string' ? { imageAlt: imageAlt.trim().slice(0, 240) } : {}),
        clientId: user.id,
        status: flagged ? 'flagged' : 'open',
        flagged,
        assignedFreelancerId: null,
        createdAt: new Date().toISOString(),
      };
      db.jobs.push(job);
      await writeDb(db);
      return sendJson(res, 201, job);
    } catch (err) {
      return sendJson(res, 500, { error: 'Failed to create job' });
    }
  }

  // Close an unassigned job without deleting its history or proposals.
  const closeJob = pathname.match(/^\/api\/jobs\/([^/]+)\/close$/);
  if (closeJob && req.method === 'PUT') {
    const actor = await authenticate(req);
    if (!actor || actor.role !== 'client') return sendJson(res,403,{error:'Only the job owner can close a listing'});
    const db = await readDb();
    const job = db.jobs.find(j=>j.id===closeJob[1] && j.clientId===actor.id);
    if (!job) return sendJson(res,404,{error:'Job not found'});
    if (!['open','flagged'].includes(job.status) || job.assignedFreelancerId || db.orders.some(o=>o.jobId===job.id))
      return sendJson(res,409,{error:'Assigned jobs and orders cannot be closed here'});
    job.status='closed';
    const affected=[];
    for (const p of db.proposals) {
      if (p.jobId===job.id && ['pending','flagged'].includes(p.status)) {p.status='rejected';p.notified=false;affected.push(p.freelancerId);}
    }
    await writeDb(db);live.publish([actor.id,...affected]);
    return sendJson(res,200,{status:job.status});
  }

  const withdrawProposal = pathname.match(/^\/api\/proposals\/([^/]+)\/withdraw$/);
  if (withdrawProposal && req.method === 'PUT') {
    const actor = await authenticate(req);
    if (!actor || actor.role !== 'freelancer') return sendJson(res,403,{error:'Only the proposal owner can withdraw a bid'});
    const db = await readDb();
    const p = db.proposals.find(p=>p.id===withdrawProposal[1] && p.freelancerId===actor.id);
    if (!p) return sendJson(res,404,{error:'Proposal not found'});
    if (!['pending','flagged'].includes(p.status)) return sendJson(res,409,{error:'Only outstanding proposals can be withdrawn'});
    p.status='withdrawn';p.notified=true;
    const job=db.jobs.find(j=>j.id===p.jobId);
    await writeDb(db);live.publish([actor.id,job?.clientId].filter(Boolean));
    return sendJson(res,200,{status:p.status});
  }

  // /api/jobs/:id (GET)
  const jobMatch = pathname.match(/^\/api\/jobs\/([^\/]+)$/);
  if (jobMatch && req.method === 'GET') {
    const jobId = jobMatch[1];
    const user = await authenticate(req);
    const db = await readDb();
    const job = db.jobs.find((j) => j.id === jobId);
    if (!job) {
      return sendJson(res, 404, { error: 'Job not found' });
    }
    if (job.privateServiceOrder && (!user || ![job.clientId, job.assignedFreelancerId].includes(user.id) && user.role !== 'admin')) return sendJson(res, 404, { error: 'Job not found' });
    // Hide flagged jobs from freelancers and unauthenticated users
    if (job.flagged && (!user || (user.role !== 'admin' && !user.moderator && user.id !== job.clientId))) {
      return sendJson(res, 403, { error: 'Job is not available' });
    }
    let proposals = [];
    if (user && user.id === job.clientId) {
      // Client sees all proposals on their job
      proposals = db.proposals.filter((p) => p.jobId === jobId);
    } else if (user && user.role === 'freelancer') {
      // Freelancer sees their own proposal on this job, if any, excluding flagged proposals
      proposals = db.proposals.filter(
        (p) => p.jobId === jobId && p.freelancerId === user.id && !p.flagged
      );
    } else if (user && user.role === 'admin') {
      proposals = db.proposals.filter((p) => p.jobId === jobId);
    }
    const order = user && [job.clientId, job.assignedFreelancerId].includes(user.id)
      ? db.orders.find((entry) => entry.jobId === jobId)
      : undefined;
    return sendJson(res, 200, { ...job, proposals, orderId: order?.id });
  }

  // /api/jobs/:id/proposals (POST)
  const proposalPostMatch = pathname.match(/^\/api\/jobs\/([^\/]+)\/proposals$/);
  if (proposalPostMatch && req.method === 'POST') {
    const jobId = proposalPostMatch[1];
    const user = await authenticate(req);
    if (!user || !hasRole(user, 'freelancer')) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    try {
      // Allow currency and amount to be optionally provided.  If
      // currency is "Discuss" and amount is empty, treat as upon
      // discussion and store null amount.  Otherwise require amount.
      const { coverLetter, amount, currency } = await getBody();
      if (typeof coverLetter !== 'string' || !coverLetter.trim()) {
        return sendJson(res, 400, {
          error: 'Cover letter is required',
        });
      }
      const db = await readDb();
      const job = db.jobs.find((j) => j.id === jobId);
      if (!job) {
        return sendJson(res, 404, { error: 'Job not found' });
      }
      if (job.status !== 'open') {
        return sendJson(res, 400, { error: 'Proposals are closed for this job' });
      }
      if (job.flagged) {
        return sendJson(res, 403, { error: 'Cannot propose on a flagged job' });
      }
      const existing = db.proposals.find((p) => p.jobId === jobId && p.freelancerId === user.id);
      if (existing) {
        return sendJson(res, 400, {
          error: 'You have already submitted a proposal for this job',
        });
      }
      // Determine final amount and currency.  Use job currency as default.
      let finalCurrency = currency || job.currency || '৳';
      let finalAmount = null;
      if (amount !== undefined && amount !== null && amount !== '') {
        finalAmount = amount;
      }
      if (finalCurrency === 'Discuss') {
        finalAmount = null;
      } else if (!orders.proposalTotal(finalAmount, finalCurrency)) {
        return sendJson(res, 400, { error: 'Enter a positive bid with up to two decimal places or choose Upon discussion' });
      }
      const proposalFlagged = containsBannedWords(coverLetter);
      const proposal = {
        id: generateId(),
        jobId,
        freelancerId: user.id,
        coverLetter,
        amount: finalAmount,
        currency: finalCurrency,
        status: proposalFlagged ? 'flagged' : 'pending',
        flagged: proposalFlagged,
        createdAt: new Date().toISOString(),
        // Track whether the freelancer has been notified of acceptance/rejection
        notified: true,
      };
      db.proposals.push(proposal);
      await writeDb(db);
      return sendJson(res, 201, proposal);
    } catch (err) {
      return sendJson(res, 500, { error: 'Failed to submit proposal' });
    }
  }

  // /api/jobs/:id/proposals (GET) for client only
  const proposalGetMatch = pathname.match(/^\/api\/jobs\/([^\/]+)\/proposals$/);
  if (proposalGetMatch && req.method === 'GET') {
    const jobId = proposalGetMatch[1];
    const user = await authenticate(req);
    if (!user || !['client', 'admin'].includes(user.role)) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    const db = await readDb();
    const job = db.jobs.find((j) => j.id === jobId);
    if (!job) {
      return sendJson(res, 404, { error: 'Job not found' });
    }
    if (job.clientId !== user.id) {
      return sendJson(res, 403, { error: 'You do not own this job' });
    }
    const proposals = db.proposals.filter((p) => p.jobId === jobId);
    return sendJson(res, 200, proposals);
  }

  // /api/jobs/:jobId/proposals/:proposalId/accept (PUT)
  const acceptMatch = pathname.match(
    /^\/api\/jobs\/([^\/]+)\/proposals\/([^\/]+)\/accept$/
  );
  if (acceptMatch && req.method === 'PUT') {
    const jobId = acceptMatch[1];
    const proposalId = acceptMatch[2];
    const user = await authenticate(req);
    if (!user || !['client', 'admin'].includes(user.role)) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    const db = await readDb();
    const job = db.jobs.find((j) => j.id === jobId);
    if (!job) {
      return sendJson(res, 404, { error: 'Job not found' });
    }
    if (job.clientId !== user.id) {
      return sendJson(res, 403, { error: 'You do not own this job' });
    }
    if (job.status !== 'open') {
      return sendJson(res, 400, { error: 'Job is not open' });
    }
    const proposal = db.proposals.find(
      (p) => p.id === proposalId && p.jobId === jobId
    );
    if (!proposal) {
      return sendJson(res, 404, { error: 'Proposal not found' });
    }
    const freelancer = db.users.find((entry) => entry.id === proposal.freelancerId);
    if (job.flagged || proposal.flagged || proposal.status !== 'pending' || !freelancer || freelancer.banned || freelancer.role !== 'freelancer') {
      return sendJson(res, 409, { error: 'This proposal is unavailable' });
    }
    // Accept this proposal and reject others.  Mark all as not notified so freelancers can see updates.
    for (const p of db.proposals) {
      if (p.jobId !== jobId) continue;
      if (p.id === proposalId) {
        p.status = 'accepted';
        p.notified = false;
      } else {
        p.status = 'rejected';
        p.notified = false;
      }
    }
    job.status = 'assigned';
    job.assignedFreelancerId = proposal.freelancerId;
    db.orders.push(orders.createOrder(job, proposal));
    // Send a notification to the accepted freelancer with details
    try {
      const dm = {
        id: generateId(),
        senderId: user.id,
        recipientId: proposal.freelancerId,
        text: `Your proposal for job "${job.title}" has been accepted. Bid amount: ${proposal.amount !== null && proposal.amount !== undefined ? proposal.amount + ' ' + (proposal.currency === 'Discuss' ? '(upon discussion)' : proposal.currency) : 'upon discussion'}. Please review the job details and coordinate with the client to begin work.`,
        createdAt: new Date().toISOString(),
        seen: false,
        reactions: {},
        type: 'notification',
        linkType: 'job',
        linkId: jobId,
      };
      if (!db.dms) db.dms = [];
      db.dms.push(dm);
    } catch (e) {
      // If DM creation fails, ignore
    }
    await writeDb(db);
    live.publish([proposal.freelancerId, job.clientId]);
    return sendJson(res, 200, { job, acceptedProposal: proposal });
  }

  // /api/jobs/:jobId/complete (PUT) - client marks job as completed
  const completeMatch = pathname.match(/^\/api\/jobs\/([^\/]+)\/complete$/);
  if (completeMatch && req.method === 'PUT') {
    const jobId = completeMatch[1];
    const user = await authenticate(req);
    if (!user || !['client', 'admin'].includes(user.role)) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    const db = await readDb();
    const job = db.jobs.find((j) => j.id === jobId);
    if (!job) {
      return sendJson(res, 404, { error: 'Job not found' });
    }
    if (job.clientId !== user.id) {
      return sendJson(res, 403, { error: 'You do not own this job' });
    }
    if (job.status !== 'assigned') {
      return sendJson(res, 400, { error: 'Job must be assigned before completion' });
    }
    const order = db.orders.find((entry) => entry.jobId === job.id);
    if (order && order.status !== 'delivered') {
      return sendJson(res, 409, { error: 'The freelancer must submit delivery before you complete this order' });
    }
    orders.completeOrder(job, order);
    await writeDb(db);
    live.publish([job.clientId, job.assignedFreelancerId]);
    return sendJson(res, 200, { job });
  }

  // ---------------------------------------
  // Review routes

  // GET /api/jobs/:jobId/reviews - list reviews for a job
  const reviewsGetMatch = pathname.match(/^\/api\/jobs\/([^\/]+)\/reviews$/);
  if (reviewsGetMatch && req.method === 'GET') {
    const jobId = reviewsGetMatch[1];
    const db = await readDb();
    const job = db.jobs.find((j) => j.id === jobId);
    if (!job) {
      return sendJson(res, 404, { error: 'Job not found' });
    }
    // Filter reviews for this job
    const viewer = await authenticate(req);
    const reviews = db.reviews.filter(r => r.jobId === jobId && (!r.flagged || viewer?.role === 'admin' || viewer?.moderator || viewer?.id === r.reviewerId || viewer?.id === r.revieweeId));
    // Optionally sort by newest
    reviews.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    return sendJson(res, 200, reviews);
  }

  // POST /api/jobs/:jobId/reviews - submit a review (client/freelancer) once job is completed
  const reviewsPostMatch = pathname.match(/^\/api\/jobs\/([^\/]+)\/reviews$/);
  if (reviewsPostMatch && req.method === 'POST') {
    const jobId = reviewsPostMatch[1];
    const currentUser = await authenticate(req);
    if (!currentUser) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    try {
      const { rating, comment } = await getBody();
      const db = await readDb();
      const job = db.jobs.find((j) => j.id === jobId);
      if (!job) {
        return sendJson(res, 404, { error: 'Job not found' });
      }
      // Only allow reviews after job completion
      if (job.status !== 'completed') {
        return sendJson(res, 400, { error: 'Job must be completed before reviews can be submitted' });
      }
      // Determine reviewer and reviewee.  Client reviews freelancer and vice versa.
      let revieweeId;
      if (currentUser.id === job.clientId) {
        revieweeId = job.assignedFreelancerId;
      } else if (currentUser.id === job.assignedFreelancerId) {
        revieweeId = job.clientId;
      } else {
        return sendJson(res, 403, { error: 'You did not participate in this job' });
      }
      // Prevent multiple reviews by same reviewer on same job
      const existingReview = db.reviews.find((r) => r.jobId === jobId && r.reviewerId === currentUser.id);
      if (existingReview) {
        return sendJson(res, 400, { error: 'You have already reviewed this job' });
      }
      // Validate rating 1-5
      const numericRating = Number(rating);
      if (!Number.isInteger(numericRating) || numericRating < 1 || numericRating > 5) {
        return sendJson(res, 400, { error: 'Rating must be between 1 and 5' });
      }
      const flagged = containsBannedWords(comment);
      const review = {
        id: generateId(),
        jobId,
        reviewerId: currentUser.id,
        revieweeId,
        rating: numericRating,
        comment: comment ? comment.trim() : '',
        flagged,
        createdAt: new Date().toISOString(),
      };
      db.reviews.push(review);
      // Send notification to reviewee
      if (revieweeId && revieweeId !== currentUser.id) {
        const dm = {
          id: generateId(),
          senderId: currentUser.id,
          recipientId: revieweeId,
          text: `${currentUser.name || 'Someone'} left you a review.`,
          createdAt: new Date().toISOString(),
          seen: false,
          reactions: {},
          type: 'notification',
          linkType: 'review',
          linkId: review.id || jobId,
        };
        if (!db.dms) db.dms = [];
        db.dms.push(dm);
      }
      await writeDb(db);
      return sendJson(res, 201, review);
    } catch (err) {
      return sendJson(res, 500, { error: 'Failed to submit review' });
    }
  }

  // ------------------------------
  // Admin routes
  // Only users with role 'admin' can access these endpoints.  These routes
  // enable moderation of users, jobs and proposals.

  // GET /api/admin/users - list all users
  if (pathname === '/api/admin/users' && req.method === 'GET') {
    const user = await authenticate(req);
    if (!user || (user.role !== 'admin' && !user.moderator)) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    const db = await readDb();
    let list = db.users;
    // If requester is a moderator (not admin), exclude admins and only return basic info
    if (user.role !== 'admin' && user.moderator) {
      list = list.filter((u) => u.role !== 'admin');
    }
    const users = list.map((u) => ({
      id: u.id,
      name: u.name,
      email: user.role === 'admin' || user.id === u.id ? u.email : null,
      role: u.role,
      banned: !!u.banned,
      moderator: !!u.moderator,
    }));
    return sendJson(res, 200, users);
  }

  // PUT /api/admin/users/:id/ban - toggle a user's banned status
  const adminBanMatch = pathname.match(/^\/api\/admin\/users\/([^\/]+)\/ban$/);
  if (adminBanMatch && req.method === 'PUT') {
    const targetId = adminBanMatch[1];
    const currentUser = await authenticate(req);
    // Only admins and moderators may ban/unban
    if (!currentUser || (currentUser.role !== 'admin' && !currentUser.moderator)) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    const db = await readDb();
    const target = db.users.find((u) => u.id === targetId);
    if (!target) {
      return sendJson(res, 404, { error: 'User not found' });
    }
    // Mods and non‑sysop admins cannot ban admins
    if (target.role === 'admin') {
      // Only a sysop admin may toggle another admin's banned status
      if (!currentUser.sysop) {
        return sendJson(res, 400, { error: 'Cannot ban an admin' });
      }
      // Do not allow banning the sysop
      if (target.sysop) {
        return sendJson(res, 400, { error: 'Cannot ban the system operator' });
      }
    }
    // Do not allow banning yourself
    if (target.id === currentUser.id) {
      return sendJson(res, 400, { error: 'You cannot ban yourself' });
    }
    // Toggle the banned status
    target.banned = !target.banned;
    if (target.banned) db.tokens = db.tokens.filter((token) => token.userId !== target.id);
    // Send notification to the user about their ban/unban
    try {
      const dm = {
        id: generateId(),
        senderId: currentUser.id,
        recipientId: target.id,
        text: target.banned
          ? 'You have been banned from GoGig.'
          : 'Your ban has been lifted. You may now log in again.',
        createdAt: new Date().toISOString(),
        seen: false,
        reactions: {},
        type: 'notification',
        linkType: 'profile',
        linkId: target.id,
      };
      if (!db.dms) db.dms = [];
      db.dms.push(dm);
    } catch (e) {
      // ignore DM errors
    }
    await writeDb(db);
    if (target.banned) live.disconnect(target.id);
    return sendJson(res, 200, { id: target.id, banned: target.banned });
  }

  // PUT /api/admin/users/:id/moderator - toggle a user's moderator status
  const adminModMatch = pathname.match(/^\/api\/admin\/users\/([^\/]+)\/moderator$/);
  if (adminModMatch && req.method === 'PUT') {
    const targetId = adminModMatch[1];
    const user = await authenticate(req);
    if (!user || !hasRole(user, 'admin')) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    const db = await readDb();
    const target = db.users.find((u) => u.id === targetId);
    if (!target) {
      return sendJson(res, 404, { error: 'User not found' });
    }
    // Do not allow toggling moderator on yourself
    if (target.id === user.id) {
      return sendJson(res, 400, { error: 'You cannot change your own moderator status' });
    }
    // Do not allow changing moderator status of another admin
    if (target.role === 'admin') {
      return sendJson(res, 400, { error: 'Cannot change moderator status of an admin' });
    }
    // Toggle moderator status
    target.moderator = !target.moderator;
    // If the user has just been promoted to moderator, send them a DM notification
    if (target.moderator) {
      // Compose a message notifying the user of their new moderator privileges
      const dm = {
        id: generateId(),
        senderId: user.id,
        recipientId: target.id,
        text:
          'Congratulations! You have been promoted to moderator. You now have access to moderation tools and can help manage flagged content. Please let the admin know if you have any questions.',
        createdAt: new Date().toISOString(),
        seen: false,
        reactions: {},
      };
      // Ensure dms array exists
      if (!db.dms) db.dms = [];
      db.dms.push(dm);
    }
    await writeDb(db);
    return sendJson(res, 200, { id: target.id, moderator: target.moderator });
  }

  // PUT /api/admin/users/:id/admin - toggle a user's admin role.  Only the system operator can assign or remove admin privileges.
  const adminAdminMatch = pathname.match(/^\/api\/admin\/users\/([^\/]+)\/admin$/);
  if (adminAdminMatch && req.method === 'PUT') {
    const targetId = adminAdminMatch[1];
    const currentUser = await authenticate(req);
    if (!currentUser || currentUser.role !== 'admin' || !currentUser.sysop) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    const db = await readDb();
    const target = db.users.find((u) => u.id === targetId);
    if (!target) {
      return sendJson(res, 404, { error: 'User not found' });
    }
    // Cannot change your own admin role if you are the sysop
    if (target.id === currentUser.id) {
      return sendJson(res, 400, { error: 'You cannot change your own admin status' });
    }
    // Cannot demote another sysop (there should only ever be one sysop)
    if (target.sysop) {
      return sendJson(res, 400, { error: 'Cannot modify system operator' });
    }
    let message;
    if (target.role === 'admin') {
      // Demote back to previous role or client if unknown
      const newRole = target.prevRole || 'client';
      target.role = newRole;
      target.prevRole = null;
      message = 'Your admin privileges have been revoked.';
    } else {
      // Promote to admin
      target.prevRole = target.role;
      target.role = 'admin';
      message = 'You have been promoted to admin.';
    }
    // Send notification to the user about role change
    try {
      const dm = {
        id: generateId(),
        senderId: currentUser.id,
        recipientId: target.id,
        text: message.trim(),
        createdAt: new Date().toISOString(),
        seen: false,
        reactions: {},
        type: 'notification',
        linkType: 'profile',
        linkId: target.id,
      };
      if (!db.dms) db.dms = [];
      db.dms.push(dm);
    } catch (e) {
      // ignore DM errors
    }
    await writeDb(db);
    return sendJson(res, 200, { id: target.id, role: target.role });
  }

  // PUT /api/admin/users/:id/warn - send a warning message to a user.  Admins and moderators can warn.  Cannot warn admins.
  const adminWarnMatch = pathname.match(/^\/api\/admin\/users\/([^\/]+)\/warn$/);
  if (adminWarnMatch && req.method === 'PUT') {
    const targetId = adminWarnMatch[1];
    const currentUser = await authenticate(req);
    if (!currentUser || (currentUser.role !== 'admin' && !currentUser.moderator)) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    const db = await readDb();
    const target = db.users.find((u) => u.id === targetId);
    if (!target) {
      return sendJson(res, 404, { error: 'User not found' });
    }
    // Do not allow warning admins
    if (target.role === 'admin') {
      return sendJson(res, 400, { error: 'Cannot warn an admin' });
    }
    // Body may contain a custom message
    const body = await getBody();
    const message = body && body.message ? String(body.message).trim() : '';
    const dmText = message || `${currentUser.name || 'Moderator'} has issued you a warning for violating our guidelines. Please adhere to the rules.`;
    // Mark the user as warned and store the reason
    target.warned = true;
    target.warnReason = dmText;
    const dm = {
      id: generateId(),
      senderId: currentUser.id,
      recipientId: target.id,
      text: dmText,
      createdAt: new Date().toISOString(),
      seen: false,
      reactions: {},
      type: 'notification',
      linkType: 'profile',
      linkId: target.id,
    };
    if (!db.dms) db.dms = [];
    db.dms.push(dm);
    await writeDb(db);
    return sendJson(res, 200, { success: true });
  }

  // PUT /api/admin/users/:id/unwarn - remove a warning from a user.  Admins and moderators can clear warnings.
  const adminUnwarnMatch = pathname.match(/^\/api\/admin\/users\/([^\/]+)\/unwarn$/);
  if (adminUnwarnMatch && req.method === 'PUT') {
    const targetId = adminUnwarnMatch[1];
    const currentUser = await authenticate(req);
    if (!currentUser || (currentUser.role !== 'admin' && !currentUser.moderator)) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    const db = await readDb();
    const target = db.users.find((u) => u.id === targetId);
    if (!target) {
      return sendJson(res, 404, { error: 'User not found' });
    }
    // Do not allow unwarning admins if the caller is only a moderator
    if (target.role === 'admin' && !currentUser.sysop) {
      return sendJson(res, 400, { error: 'Cannot modify warnings for an admin' });
    }
    // Clear warning flags
    target.warned = false;
    target.warnReason = null;
    // Send notification to the user that the warning has been cleared
    try {
      const dm = {
        id: generateId(),
        senderId: currentUser.id,
        recipientId: target.id,
        text: 'Your warning has been removed.',
        createdAt: new Date().toISOString(),
        seen: false,
        reactions: {},
        type: 'notification',
        linkType: 'profile',
        linkId: target.id,
      };
      if (!db.dms) db.dms = [];
      db.dms.push(dm);
    } catch (e) {
      // ignore DM errors
    }
    await writeDb(db);
    return sendJson(res, 200, { success: true });
  }

  // GET /api/admin/proposals - list all proposals (admin only)
  if (pathname === '/api/admin/proposals' && req.method === 'GET') {
    const currentUser = await authenticate(req);
    if (!currentUser || !hasRole(currentUser, 'admin')) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    const db = await readDb();
    return sendJson(res, 200, db.proposals);
  }

  // PUT /api/proposals/:id/notified - mark a proposal as notified by the freelancer.  Requires authentication.
  const proposalNotifyMatch = pathname.match(/^\/api\/proposals\/([^\/]+)\/notified$/);
  if (proposalNotifyMatch && req.method === 'PUT') {
    const proposalId = proposalNotifyMatch[1];
    const currentUser = await authenticate(req);
    if (!currentUser) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    const db = await readDb();
    const proposal = db.proposals.find((p) => p.id === proposalId);
    if (!proposal) {
      return sendJson(res, 404, { error: 'Proposal not found' });
    }
    // Only the freelancer who submitted the proposal can mark it as notified
    if (proposal.freelancerId !== currentUser.id) {
      return sendJson(res, 403, { error: 'Forbidden' });
    }
    proposal.notified = true;
    await writeDb(db);
    return sendJson(res, 200, { id: proposal.id, notified: true });
  }

  // GET /api/proposals - list proposals relevant to the current user.
  // Freelancers see proposals they have submitted.  Clients see proposals
  // submitted to their jobs.  Admins see all proposals.  Includes
  // associated job information to make it easy to display.  Requires
  // authentication.
  if (pathname === '/api/proposals' && req.method === 'GET') {
    const currentUser = await authenticate(req);
    if (!currentUser) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    const db = await readDb();
    let proposals = [];
    if (currentUser.role === 'freelancer') {
      // Proposals submitted by freelancer
      proposals = db.proposals.filter((p) => p.freelancerId === currentUser.id);
    } else if (currentUser.role === 'client') {
      // Proposals for client's jobs
      const jobIds = new Set(db.jobs.filter((j) => j.clientId === currentUser.id).map((j) => j.id));
      proposals = db.proposals.filter((p) => jobIds.has(p.jobId));
    } else if (currentUser.role === 'admin') {
      proposals = db.proposals;
    } else if (currentUser.moderator) {
      // Moderators see all proposals to assist with moderation
      proposals = db.proposals;
    }
    // For each proposal, include job details
    const jobsById = new Map(db.jobs.map(j => [j.id, j]));
    const usersById = new Map(db.users.map(u => [u.id, u]));
    const result = proposals.map((p) => {
      const job = jobsById.get(p.jobId) || null;
      const freelancer = usersById.get(p.freelancerId) || null;
      return { ...p, job, freelancer: freelancer ? { id: freelancer.id, name: freelancer.name } : null };
    });
    return sendJson(res, 200, result);
  }

  // GET /api/admin/jobs - list all jobs
  if (pathname === '/api/admin/jobs' && req.method === 'GET') {
    const user = await authenticate(req);
    if (!user || !hasRole(user, 'admin')) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    const db = await readDb();
    return sendJson(res, 200, db.jobs);
  }

  // GET /api/admin/jobs/:id - get specific job details
  const adminJobGetMatch = pathname.match(/^\/api\/admin\/jobs\/([^\/]+)$/);
  if (adminJobGetMatch && req.method === 'GET') {
    const jobId = adminJobGetMatch[1];
    const user = await authenticate(req);
    if (!user || !hasRole(user, 'admin')) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    const db = await readDb();
    const job = db.jobs.find((j) => j.id === jobId);
    if (!job) {
      return sendJson(res, 404, { error: 'Job not found' });
    }
    const proposals = db.proposals.filter((p) => p.jobId === jobId);
    return sendJson(res, 200, { ...job, proposals });
  }

  // DELETE /api/admin/jobs/:id/delete - remove a job and its proposals
  const adminJobDeleteMatch = pathname.match(/^\/api\/admin\/jobs\/([^\/]+)\/delete$/);
  if (adminJobDeleteMatch && req.method === 'DELETE') {
    const jobId = adminJobDeleteMatch[1];
    const user = await authenticate(req);
    if (!user || !hasRole(user, 'admin')) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    const db = await readDb();
    const jobIndex = db.jobs.findIndex((j) => j.id === jobId);
    if (jobIndex === -1) {
      return sendJson(res, 404, { error: 'Job not found' });
    }
    if (db.orders.some((order) => order.jobId === jobId)) {
      return sendJson(res, 409, { error: 'A job with an order must be retained for its order history' });
    }
    // Remove job
    db.jobs.splice(jobIndex, 1);
    // Remove proposals associated with job
    db.proposals = db.proposals.filter((p) => p.jobId !== jobId);
    await writeDb(db);
    return sendJson(res, 200, { success: true });
  }

  // DELETE /api/admin/proposals/:id/delete - remove a proposal
  const adminPropDeleteMatch = pathname.match(/^\/api\/admin\/proposals\/([^\/]+)\/delete$/);
  if (adminPropDeleteMatch && req.method === 'DELETE') {
    const propId = adminPropDeleteMatch[1];
    const user = await authenticate(req);
    if (!user || !hasRole(user, 'admin')) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    const db = await readDb();
    const index = db.proposals.findIndex((p) => p.id === propId);
    if (index === -1) {
      return sendJson(res, 404, { error: 'Proposal not found' });
    }
    if (db.proposals[index].status === 'accepted' && db.orders.some((order) => order.jobId === db.proposals[index].jobId)) {
      return sendJson(res, 409, { error: 'An accepted proposal must be retained for its order history' });
    }
    db.proposals.splice(index, 1);
    await writeDb(db);
    return sendJson(res, 200, { success: true });
  }

  // GET /api/admin/flagged - return all flagged jobs and proposals
  if (pathname === '/api/admin/flagged' && req.method === 'GET') {
    const user = await authenticate(req);
    if (!user || (!hasRole(user, 'admin') && !user.moderator)) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    const db = await readDb();
    const flaggedJobs = db.jobs.filter((j) => j.flagged);
    const flaggedProposals = db.proposals.filter((p) => p.flagged);
    return sendJson(res, 200, { jobs: flaggedJobs, proposals: flaggedProposals });
  }

  // PUT /api/admin/jobs/:id/unflag - remove a job's flagged status
  const adminJobUnflagMatch = pathname.match(/^\/api\/admin\/jobs\/([^\/]+)\/unflag$/);
  if (adminJobUnflagMatch && req.method === 'PUT') {
    const jobId = adminJobUnflagMatch[1];
    const user = await authenticate(req);
    if (!user || (!hasRole(user, 'admin') && !user.moderator)) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    const db = await readDb();
    const job = db.jobs.find((j) => j.id === jobId);
    if (!job) {
      return sendJson(res, 404, { error: 'Job not found' });
    }
    job.flagged = false;
    if (job.status === 'flagged') {
      job.status = 'open';
    }
    await writeDb(db);
    return sendJson(res, 200, job);
  }

  // PUT /api/admin/proposals/:id/unflag - remove a proposal's flagged status
  const adminPropUnflagMatch = pathname.match(/^\/api\/admin\/proposals\/([^\/]+)\/unflag$/);
  if (adminPropUnflagMatch && req.method === 'PUT') {
    const propId = adminPropUnflagMatch[1];
    const user = await authenticate(req);
    if (!user || (!hasRole(user, 'admin') && !user.moderator)) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    const db = await readDb();
    const prop = db.proposals.find((p) => p.id === propId);
    if (!prop) {
      return sendJson(res, 404, { error: 'Proposal not found' });
    }
    prop.flagged = false;
    if (prop.status === 'flagged') {
      prop.status = 'pending';
    }
    await writeDb(db);
    return sendJson(res, 200, prop);
  }

  // -------------------------------------------------
  // User profile routes

  // GET /api/users/:id - public profile.  Returns limited information
  // about the user.  Admin profiles are private unless requested by
  // another admin or the admin themselves.
  // Bounded batch summaries, with the same privacy rules as individual profiles.
  if (pathname === '/api/user-profiles' && req.method === 'GET') {
    const ids = [...new Set(new URL(req.url, 'http://localhost').searchParams.getAll('id'))];
    if (ids.length > 100) return sendJson(res, 400, { error: 'Request at most 100 profiles' });
    const viewer = await authenticate(req);
    const db = await readDb();
    const usersById = new Map(db.users.map(user => [user.id, user]));
    // Send only fields required for list cards, never email or detailed profile data.
    return sendJson(res, 200, ids.flatMap(id => {
      const target = usersById.get(id);
      if (!target) return [];
      const { name, role, avatar, moderator, banned, warned } = projectProfile(target, viewer);
      return [{ id, name, role, avatar, moderator, banned, warned }];
    }));
  }

  const userGetMatch = pathname.match(/^\/api\/users\/([^\/]+)$/);
  if (userGetMatch && req.method === 'GET') {
    const targetId = userGetMatch[1];
    const currentUser = await authenticate(req);
    const db = await readDb();
    const target = db.users.find((u) => u.id === targetId);
    if (!target) {
      return sendJson(res, 404, { error: 'User not found' });
    }
    return sendJson(res, 200, projectProfile(target, currentUser));
  }

  // PUT /api/users/me - update own profile.  Accepts partial updates for
  // name, age, skills, education, company, about.  Email and role
  // cannot be changed here.  Admins can also update other profiles
  // using /api/users/:id with same semantics.
  if ((pathname === '/api/users/me' || pathname.startsWith('/api/users/')) && req.method === 'PUT') {
    const currentUser = await authenticate(req);
    if (!currentUser) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    // Determine target user id: if /me then current user; else path param
    let targetId;
    if (pathname === '/api/users/me') {
      targetId = currentUser.id;
    } else {
      const m = pathname.match(/^\/api\/users\/([^\/]+)$/);
      if (!m) {
        // Should not happen
        targetId = currentUser.id;
      } else {
        targetId = m[1];
      }
    }
    // Only admin can update other users
    if (targetId !== currentUser.id && currentUser.role !== 'admin') {
      return sendJson(res, 403, { error: 'Forbidden' });
    }
    const body = await getBody();
    const db = await readDb();
    const target = db.users.find((u) => u.id === targetId);
    if (!target) {
      return sendJson(res, 404, { error: 'User not found' });
    }
    // If target is admin and updater is not same admin, forbid update
    if (target.role === 'admin' && currentUser.id !== target.id && currentUser.role !== 'admin') {
      return sendJson(res, 403, { error: 'Forbidden' });
    }
    // Update allowed fields
    if (body.name) target.name = body.name;
    // Stored legacy ages may be cleared; never collect/overwrite an exact age.
    if (body.age === null) target.age = null;
    if (body.skills !== undefined) {
      if (body.skills === null) target.skills = [];
      else if (Array.isArray(body.skills)) {
        target.skills = body.skills;
      } else if (typeof body.skills === 'string') {
        target.skills = body.skills.split(',').map((s) => s.trim()).filter(Boolean);
      }
    }
    if (body.education !== undefined) target.education = body.education || null;
    if (body.company !== undefined) target.company = body.company || null;
    if (body.about !== undefined) target.about = body.about || null;

    const avatar = await saveImage(body.avatarBase64);
    if (body.avatarBase64 && !avatar) return sendJson(res, 400, { error: 'Choose a PNG, JPEG or WebP image up to 5 MB' });
    if (body.removeAvatar === true) target.avatar = null;
    if (avatar) target.avatar = avatar;
    await writeDb(db);
    // Return updated safe profile
    const updated = {
      id: target.id,
      name: target.name,
      role: target.role,
      age: target.age || null,
      skills: target.skills || [],
      education: target.education || null,
      company: target.company || null,
      about: target.about || null,
      createdAt: target.createdAt,
      avatar: target.avatar || null,
    };
    if (currentUser.id === target.id || currentUser.role === 'admin') {
      updated.email = target.email;
      updated.banned = !!target.banned;
      updated.moderator = !!target.moderator;
    }
    return sendJson(res, 200, updated);
  }

  // GET /api/users/:id/reviews - retrieve all reviews received by a user.
  // Only returns flagged reviews to admin or moderators or the user themselves.
  const userReviewsMatch = pathname.match(/^\/api\/users\/([^\/]+)\/reviews$/);
  if (userReviewsMatch && req.method === 'GET') {
    const targetId = userReviewsMatch[1];
    const currentUser = await authenticate(req);
    // Only allow viewing flagged reviews if admin/moderator/self
    const db = await readDb();
    const target = db.users.find((u) => u.id === targetId);
    if (!target) {
      return sendJson(res, 404, { error: 'User not found' });
    }
    const isAdminOrMod = currentUser && (currentUser.role === 'admin' || currentUser.moderator);
    const isSelf = currentUser && currentUser.id === targetId;
    const usersById = new Map(db.users.map(u => [u.id, u]));
    const reviews = db.reviews
      .filter((r) => r.revieweeId === targetId)
      .filter((r) => {
        if (!r.flagged) return true;
        return isAdminOrMod || isSelf;
      })
      .map((r) => {
        const reviewer = usersById.get(r.reviewerId) || null;
        return {
          id: r.id,
          jobId: r.jobId,
          reviewerId: r.reviewerId,
          reviewerName: reviewer ? reviewer.name : '',
          rating: r.rating,
          comment: r.comment,
          flagged: r.flagged,
          createdAt: r.createdAt,
        };
      });
    return sendJson(res, 200, reviews);
  }

  // -------------------------------------------------
  // Chat routes

  // GET /api/jobs/:jobId/messages - retrieve messages for a job
  const messagesGetMatch = pathname.match(/^\/api\/jobs\/([^\/]+)\/messages$/);
  if (messagesGetMatch && req.method === 'GET') {
    const jobId = messagesGetMatch[1];
    const currentUser = await authenticate(req);
    if (!currentUser) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    const db = await readDb();
    const job = db.jobs.find((j) => j.id === jobId);
    if (!job) {
      return sendJson(res, 404, { error: 'Job not found' });
    }
    // Ensure user is allowed: client, assigned freelancer, or admin
    if (
      currentUser.role !== 'admin' &&
      job.clientId !== currentUser.id &&
      job.assignedFreelancerId !== currentUser.id
    ) {
      return sendJson(res, 403, { error: 'Forbidden' });
    }
    const messages = db.messages.filter((m) => m.jobId === jobId);
    // Ensure reactions property exists on each message
    let updated = false;
    for (const msg of messages) {
      if (!msg.reactions || typeof msg.reactions !== 'object') {
        msg.reactions = {};
        updated = true;
      }
    }
    if (updated) {
      await writeDb(db);
    }
    // Sort by creation time
    messages.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
    return sendJson(res, 200, messages);
  }

  // POST /api/jobs/:jobId/messages - send a new message
  const messagesPostMatch = pathname.match(/^\/api\/jobs\/([^\/]+)\/messages$/);
  if (messagesPostMatch && req.method === 'POST') {
    const jobId = messagesPostMatch[1];
    const currentUser = await authenticate(req);
    if (!currentUser) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    const db = await readDb();
    const job = db.jobs.find((j) => j.id === jobId);
    if (!job) {
      return sendJson(res, 404, { error: 'Job not found' });
    }
    // Only job owner, assigned freelancer or admin can send messages
    if (
      currentUser.role !== 'admin' &&
      job.clientId !== currentUser.id &&
      job.assignedFreelancerId !== currentUser.id
    ) {
      return sendJson(res, 403, { error: 'Forbidden' });
    }
    const { text } = await getBody();
    if (!text || typeof text !== 'string' || !text.trim()) {
      return sendJson(res, 400, { error: 'Text is required' });
    }
    const message = {
      id: generateId(),
      jobId,
      senderId: currentUser.id,
      text: text.trim(),
      createdAt: new Date().toISOString(),
      // Track reactions per user
      reactions: {},
    };
    db.messages.push(message);
    await writeDb(db);
    live.publish([currentUser.id, job.clientId, job.assignedFreelancerId]);
    return sendJson(res, 201, message);
  }

  // POST /api/jobs/:jobId/messages/:msgId/react - toggle heart reaction on a job chat message
  const jobMsgReactMatch = pathname.match(/^\/api\/jobs\/([^\/]+)\/messages\/([^\/]+)\/react$/);
  if (jobMsgReactMatch && req.method === 'POST') {
    const jobId = jobMsgReactMatch[1];
    const msgId = jobMsgReactMatch[2];
    const currentUser = await authenticate(req);
    if (!currentUser) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    const db = await readDb();
    const job = db.jobs.find((j) => j.id === jobId);
    if (!job) {
      return sendJson(res, 404, { error: 'Job not found' });
    }
    // Only participants or admin can react
    if (
      currentUser.role !== 'admin' &&
      job.clientId !== currentUser.id &&
      job.assignedFreelancerId !== currentUser.id
    ) {
      return sendJson(res, 403, { error: 'Forbidden' });
    }
    const msg = db.messages.find((m) => m.id === msgId && m.jobId === jobId);
    if (!msg) {
      return sendJson(res, 404, { error: 'Message not found' });
    }
    if (!msg.reactions || typeof msg.reactions !== 'object') {
      msg.reactions = {};
    }
    if (msg.reactions[currentUser.id]) {
      delete msg.reactions[currentUser.id];
    } else {
      msg.reactions[currentUser.id] = true;
    }
    await writeDb(db);
    live.publish([currentUser.id, job.clientId, job.assignedFreelancerId]);
    return sendJson(res, 200, { id: msg.id, reactions: msg.reactions });
  }

  // -------------------------------------------------
  // Post (gig social) routes

  // Separate staff queue, with the same administrator/moderator boundary as
  // existing moderation. Public users cannot read or alter hidden content.
  if (pathname === '/api/staff/forum' && req.method === 'GET') {
    const actor = await authenticate(req);
    if (!actor || (actor.role!=='admin' && !actor.moderator)) return sendJson(res,403,{error:'Staff access required'});
    const db=await readDb();
    const all=new URL(req.url,'http://localhost').searchParams.get('status')==='all';
    const records=[...db.posts.map(p=>({...p,kind:'discussion',postId:p.id})),...db.postComments.map(c=>({...c,kind:'reply',postId:c.postId}))]
      .filter(item=>all||item.flagged).map(({id,postId,kind,title,content,flagged,createdAt,userId})=>({id,postId,kind,title,content,flagged,createdAt,userId}));
    records.sort((a,b)=>new Date(b.createdAt)-new Date(a.createdAt)||String(b.id).localeCompare(String(a.id)));
    return sendJson(res,200,records);
  }
  const forumModeration=pathname.match(/^\/api\/staff\/forum\/(discussion|reply)\/([^/]+)\/moderation$/);
  if(forumModeration && req.method==='PUT'){
    const actor=await authenticate(req);
    if(!actor||(actor.role!=='admin'&&!actor.moderator))return sendJson(res,403,{error:'Staff access required'});
    const {flagged}=getBody();
    if(typeof flagged!=='boolean')return sendJson(res,400,{error:'Choose hide or restore'});
    const db=await readDb();
    const item=(forumModeration[1]==='discussion'?db.posts:db.postComments).find(x=>x.id===forumModeration[2]);
    if(!item)return sendJson(res,404,{error:'Discussion or reply not found'});
    item.flagged=flagged;
    await writeDb(db);
    return sendJson(res,200,{id:item.id,flagged});
  }
  const replyReport=pathname.match(/^\/api\/posts\/([^/]+)\/comments\/([^/]+)\/report$/);
  if(replyReport && req.method==='POST'){
    const actor=await authenticate(req);
    if(!actor)return sendJson(res,401,{error:'Sign in to report'});
    const db=await readDb();
    const post=db.posts.find(p=>p.id===replyReport[1]);
    const reply=db.postComments.find(c=>c.postId===replyReport[1]&&c.id===replyReport[2]);
    if(!post||!reply||post.flagged||reply.flagged)return sendJson(res,404,{error:'Reply not available'});
    if(reply.userId===actor.id)return sendJson(res,400,{error:'You cannot report your own reply'});
    reply.flagged=true;
    await writeDb(db);
    return sendJson(res,200,{ok:true});
  }

  // GET /api/posts - list posts sorted by newest first.  Non-admin/moderator users
  // see only unflagged posts.
  if (pathname === '/api/posts' && req.method === 'GET') {
    const currentUser = await authenticate(req);
    const db = await readDb();
    let posts = db.posts.slice();
    // Filter flagged posts for non‑admins and non‑moderators
    if (!currentUser || (currentUser.role !== 'admin' && !currentUser.moderator)) {
      posts = posts.filter((p) => !p.flagged);
    }
    const params = new URL(req.url, 'http://localhost').searchParams;
    const query = (params.get('q') || '').slice(0,160).trim().toLowerCase();
    const category = params.get('category') || '';
    if (category && !FORUM_CATEGORIES.includes(category)) return sendJson(res, 400, {error:'Unknown discussion category'});
    const staffViewer = currentUser?.role === 'admin' || currentUser?.moderator;
    const replyCounts = new Map();
    for (const comment of db.postComments) {
      if (!comment.flagged || staffViewer) replyCounts.set(comment.postId,(replyCounts.get(comment.postId)||0)+1);
    }
    posts = posts.filter(p => (!category || (p.category || 'General') === category) &&
      (!query || [p.title,p.content].some(v=>String(v||'').toLowerCase().includes(query))));
    const byReplies = params.get('sort') === 'replies';
    posts.sort((a,b) => (byReplies ? (replyCounts.get(b.id)||0)-(replyCounts.get(a.id)||0) : 0) ||
      new Date(b.createdAt)-new Date(a.createdAt) || String(b.id).localeCompare(String(a.id)));
    return sendJson(res, 200, posts.map(p=>({...p,category:p.category||'General',replyCount:replyCounts.get(p.id)||0})));
  }

  // POST /api/posts - create a new post.  Requires authentication.  Accepts
  // content and optional imageBase64.
  if (pathname === '/api/posts' && req.method === 'POST') {
    const currentUser = await authenticate(req);
    if (!currentUser) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    try {
      const { content, imageBase64, imageAlt, title, category = 'General' } = await getBody();
      if (title !== undefined && (typeof title !== 'string' || !title.trim() || title.length > 160)) return sendJson(res,400,{error:'Enter a discussion title up to 160 characters'});
      if (!FORUM_CATEGORIES.includes(category)) return sendJson(res,400,{error:'Choose a discussion category'});
      if (!content || typeof content !== 'string' || !content.trim() || content.length > 6000) {
        return sendJson(res, 400, { error: 'Content is required' });
      }
      const db = await readDb();
      const flagged = containsBannedWords(content) || containsBannedWords(title);
      const imagePath = await saveImage(imageBase64);
      if (imageBase64 && !imagePath) return sendJson(res, 400, { error: 'Choose a PNG, JPEG or WebP image up to 5 MB' });
      const post = {
        id: generateId(),
        userId: currentUser.id,
        ...(title ? {title:title.trim()} : {}),
        category,
        content: content.trim(),
        image: imagePath,
        ...(imagePath && typeof imageAlt === 'string' ? { imageAlt: imageAlt.trim().slice(0, 240) } : {}),
        flagged,
        createdAt: new Date().toISOString(),
        // track hearts on posts
        reactions: {},
      };
      db.posts.push(post);
      await writeDb(db);
      return sendJson(res, 201, post);
    } catch (err) {
      return sendJson(res, 500, { error: 'Failed to create post' });
    }
  }

  // GET /api/posts/:id - get a single post and its comments.  Non-admin/moderator
  // users cannot retrieve flagged posts.
  const postMatch = pathname.match(/^\/api\/posts\/([^\/]+)$/);
  if (postMatch && req.method === 'GET') {
    const postId = postMatch[1];
    const currentUser = await authenticate(req);
    const db = await readDb();
    const post = db.posts.find((p) => p.id === postId);
    if (!post) {
      return sendJson(res, 404, { error: 'Post not found' });
    }
    // Hide flagged posts from non-admin/moderator
    if (post.flagged && (!currentUser || (currentUser.role !== 'admin' && !currentUser.moderator))) {
      return sendJson(res, 403, { error: 'Post is not available' });
    }
    let comments = db.postComments.filter((c) => c.postId === postId);
    // Filter flagged comments
    if (!currentUser || (currentUser.role !== 'admin' && !currentUser.moderator)) {
      comments = comments.filter((c) => !c.flagged);
    }
    comments.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
    return sendJson(res, 200, { ...post, comments });
  }

  // POST /api/posts/:id/comments - add a comment to a post.  Requires authentication.
  const postCommentMatch = pathname.match(/^\/api\/posts\/([^\/]+)\/comments$/);
  if (postCommentMatch && req.method === 'POST') {
    const postId = postCommentMatch[1];
    const currentUser = await authenticate(req);
    if (!currentUser) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    try {
      const { content } = await getBody();
      if (!content || typeof content !== 'string' || !content.trim() || content.length > 4000) {
        return sendJson(res, 400, { error: 'Content is required' });
      }
      const db = await readDb();
      const post = db.posts.find((p) => p.id === postId);
      if (!post) {
        return sendJson(res, 404, { error: 'Post not found' });
      }
      // Do not allow commenting on flagged posts for regular users
      if (post.flagged && (currentUser.role !== 'admin' && !currentUser.moderator)) {
        return sendJson(res, 403, { error: 'Cannot comment on a flagged post' });
      }
      const flagged = containsBannedWords(content);
      const comment = {
        id: generateId(),
        postId,
        userId: currentUser.id,
        content: content.trim(),
        flagged,
        createdAt: new Date().toISOString(),
        // track hearts on comments
        reactions: {},
      };
      db.postComments.push(comment);
      // Send notification to post owner (unless commenting own post)
      if (post.userId !== currentUser.id) {
        const dm = {
          id: generateId(),
          senderId: currentUser.id,
          recipientId: post.userId,
          text: `${currentUser.name || 'Someone'} commented on your post.`,
          createdAt: new Date().toISOString(),
          seen: false,
          reactions: {},
          type: 'notification',
          linkType: 'post',
          linkId: postId,
        };
        if (!db.dms) db.dms = [];
        db.dms.push(dm);
      }
      await writeDb(db);
      return sendJson(res, 201, comment);
    } catch (err) {
      return sendJson(res, 500, { error: 'Failed to add comment' });
    }
  }
  // -------------------------------------------------
  // Direct message routes

  // GET /api/dm/:otherId/messages - retrieve direct messages between two users
  const dmGetMatch = pathname.match(/^\/api\/dm\/([^\/]+)\/messages$/);
  if (dmGetMatch && req.method === 'GET') {
    const otherId = dmGetMatch[1];
    const currentUser = await authenticate(req);
    if (!currentUser) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    const db = await readDb();
    // Only allow messages between the current user and otherId
    // Only include direct messages (exclude notification type) between the two users
    const relevant = db.dms.filter(
      (m) =>
        m.type !== 'notification' &&
        ((m.senderId === currentUser.id && m.recipientId === otherId) ||
          (m.senderId === otherId && m.recipientId === currentUser.id))
    );
    // Mark messages as seen if the current user is the recipient and they were unseen
    let updated = false;
    for (const msg of relevant) {
      // ensure reactions object exists
      if (!msg.reactions || typeof msg.reactions !== 'object') {
        msg.reactions = {};
        updated = true;
      }
      if (msg.recipientId === currentUser.id && msg.seen === false) {
        msg.seen = true;
        updated = true;
      }
    }
    if (updated) {
      await writeDb(db);
    }
    // Sort by creation time ascending
    relevant.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
    return sendJson(res, 200, relevant);
  }

  // POST /api/dm/:otherId/messages - send a direct message
  const dmPostMatch = pathname.match(/^\/api\/dm\/([^\/]+)\/messages$/);
  if (dmPostMatch && req.method === 'POST') {
    const otherId = dmPostMatch[1];
    const currentUser = await authenticate(req);
    if (!currentUser) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    const { text } = await getBody();
    if (!text || typeof text !== 'string' || !text.trim()) {
      return sendJson(res, 400, { error: 'Text is required' });
    }
    const db = await readDb();
    // Ensure recipient exists
    const recipient = db.users.find((u) => u.id === otherId);
    if (!recipient) {
      return sendJson(res, 404, { error: 'User not found' });
    }
    const message = {
      id: generateId(),
      senderId: currentUser.id,
      recipientId: otherId,
      text: text.trim(),
      createdAt: new Date().toISOString(),
      // track whether the recipient has seen this message yet
      seen: false,
      // map of userId→boolean for reactions (hearts).  Empty initially
      reactions: {},
      type: 'dm',
    };
    db.dms.push(message);
    await writeDb(db);
    live.publish([currentUser.id, otherId]);
    return sendJson(res, 201, message);
  }

  // GET /api/dm/unreadCount - return count of unseen direct messages for current user
  if (pathname === '/api/dm/unreadCount' && req.method === 'GET') {
    const currentUser = await authenticate(req);
    if (!currentUser) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    const db = await readDb();
    // Count messages where current user is recipient and seen === false
    const count = db.dms.reduce((acc, m) => {
      if (m.type !== 'notification' && m.recipientId === currentUser.id && m.seen === false) {
        return acc + 1;
      }
      return acc;
    }, 0);
    return sendJson(res, 200, { count });
  }

  // POST /api/dm/:otherId/messages/:msgId/react - toggle heart reaction on a DM message
  const dmReactMatch = pathname.match(/^\/api\/dm\/([^\/]+)\/messages\/([^\/]+)\/react$/);
  if (dmReactMatch && req.method === 'POST') {
    const otherId = dmReactMatch[1];
    const msgId = dmReactMatch[2];
    const currentUser = await authenticate(req);
    if (!currentUser) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    const db = await readDb();
    const msg = db.dms.find((m) => m.id === msgId && ((m.senderId === currentUser.id && m.recipientId === otherId) || (m.senderId === otherId && m.recipientId === currentUser.id)));
    if (!msg) {
      return sendJson(res, 404, { error: 'Message not found' });
    }
    // ensure reactions object exists
    if (!msg.reactions || typeof msg.reactions !== 'object') {
      msg.reactions = {};
    }
    // Toggle reaction by user: if already reacted, remove; else add
    if (msg.reactions[currentUser.id]) {
      delete msg.reactions[currentUser.id];
    } else {
      msg.reactions[currentUser.id] = true;
    }
    await writeDb(db);
    live.publish([currentUser.id, otherId]);
    return sendJson(res, 200, { id: msg.id, reactions: msg.reactions });
  }

  // GET /api/dm/conversations - list DM conversations with last message and unread count
  if (pathname === '/api/dm/conversations' && req.method === 'GET') {
    const currentUser = await authenticate(req);
    if (!currentUser) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    const db = await readDb();
    // Build a map of other user -> { lastMessage, unreadCount }
    const convoMap = Object.create(null);
    for (const msg of db.dms) {
      if (msg.senderId !== currentUser.id && msg.recipientId !== currentUser.id) continue;
      // Skip notifications when building conversation list
      if (msg.type === 'notification') continue;
      const otherId = msg.senderId === currentUser.id ? msg.recipientId : msg.senderId;
      if (!convoMap[otherId]) {
        convoMap[otherId] = { lastMessage: null, unreadCount: 0 };
      }
      // Update last message if this message is newer
      if (!convoMap[otherId].lastMessage || new Date(msg.createdAt) > new Date(convoMap[otherId].lastMessage.createdAt)) {
        convoMap[otherId].lastMessage = msg;
      }
      // Count unread messages where current user is recipient and has not seen
      if (msg.recipientId === currentUser.id && msg.seen === false) {
        convoMap[otherId].unreadCount++;
      }
    }
    // Build result array
    const conversations = [];
    const usersById = new Map(db.users.map(u => [u.id, u]));
    for (const otherId of Object.keys(convoMap)) {
      const otherUser = usersById.get(otherId);
      if (!otherUser) continue;
      conversations.push({
        otherId,
        otherName: otherUser.name,
        otherAvatar: otherUser.avatar || null,
        lastMessage: convoMap[otherId].lastMessage,
        unreadCount: convoMap[otherId].unreadCount,
      });
    }
    // Sort by last message time descending
    conversations.sort((a, b) => {
      const aTime = a.lastMessage ? new Date(a.lastMessage.createdAt) : new Date(0);
      const bTime = b.lastMessage ? new Date(b.lastMessage.createdAt) : new Date(0);
      return bTime - aTime;
    });
    return sendJson(res, 200, conversations);
  }

  // ---------------------------------------
  // Notifications API

  // GET /api/notifications - list notification messages for the current user
  if (pathname === '/api/notifications' && req.method === 'GET') {
    const currentUser = await authenticate(req);
    if (!currentUser) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    const db = await readDb();
    const notifications = db.dms
      .filter((m) => m.type === 'notification' && m.recipientId === currentUser.id)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    return sendJson(res, 200, notifications);
  }

  // GET /api/notifications/unreadCount - number of unseen notifications for current user
  if (pathname === '/api/notifications/unreadCount' && req.method === 'GET') {
    const currentUser = await authenticate(req);
    if (!currentUser) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    const db = await readDb();
    const count = db.dms.reduce((acc, m) => {
      if (m.type === 'notification' && m.recipientId === currentUser.id && m.seen === false) {
        return acc + 1;
      }
      return acc;
    }, 0);
    return sendJson(res, 200, { count });
  }

  // PUT /api/notifications/:id/seen - mark a notification as seen
  const notifSeenMatch = pathname.match(/^\/api\/notifications\/([^\/]+)\/seen$/);
  if (notifSeenMatch && req.method === 'PUT') {
    const notifId = notifSeenMatch[1];
    const currentUser = await authenticate(req);
    if (!currentUser) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    const db = await readDb();
    const msg = db.dms.find((m) => m.id === notifId && m.recipientId === currentUser.id);
    if (!msg || msg.type !== 'notification') {
      return sendJson(res, 404, { error: 'Notification not found' });
    }
    msg.seen = true;
    await writeDb(db);
    return sendJson(res, 200, { id: msg.id, seen: true });
  }

  // POST /api/posts/:id/react - toggle heart reaction on a post
  const postReactMatch = pathname.match(/^\/api\/posts\/([^\/]+)\/react$/);
  if (postReactMatch && req.method === 'POST') {
    const postId = postReactMatch[1];
    const currentUser = await authenticate(req);
    if (!currentUser) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    const db = await readDb();
    const post = db.posts.find((p) => p.id === postId);
    if (!post) {
      return sendJson(res, 404, { error: 'Post not found' });
    }
    // Do not allow reacting to flagged posts for regular users
    if (post.flagged && (currentUser.role !== 'admin' && !currentUser.moderator)) {
      return sendJson(res, 403, { error: 'Cannot react to a flagged post' });
    }
    if (!post.reactions || typeof post.reactions !== 'object') {
      post.reactions = {};
    }
    let added = false;
    if (post.reactions[currentUser.id]) {
      delete post.reactions[currentUser.id];
    } else {
      post.reactions[currentUser.id] = true;
      added = true;
    }
    // If reaction was added and the reactor is not the owner, send notification
    if (added && post.userId !== currentUser.id) {
      const dm = {
        id: generateId(),
        senderId: currentUser.id,
        recipientId: post.userId,
        text: `${currentUser.name || 'Someone'} reacted to your post.`,
        createdAt: new Date().toISOString(),
        seen: false,
        reactions: {},
        type: 'notification',
        linkType: 'post',
        linkId: postId,
      };
      if (!db.dms) db.dms = [];
      db.dms.push(dm);
    }
    await writeDb(db);
    return sendJson(res, 200, { id: post.id, reactions: post.reactions });
  }

  // POST /api/posts/:postId/comments/:commentId/react - toggle heart reaction on a comment
  const postCommentReactMatch = pathname.match(/^\/api\/posts\/([^\/]+)\/comments\/([^\/]+)\/react$/);
  if (postCommentReactMatch && req.method === 'POST') {
    const postId = postCommentReactMatch[1];
    const commentId = postCommentReactMatch[2];
    const currentUser = await authenticate(req);
    if (!currentUser) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    const db = await readDb();
    const post = db.posts.find((p) => p.id === postId);
    if (!post) {
      return sendJson(res, 404, { error: 'Post not found' });
    }
    const comment = db.postComments.find((c) => c.id === commentId && c.postId === postId);
    if (!comment) {
      return sendJson(res, 404, { error: 'Comment not found' });
    }
    // Do not allow reacting to flagged posts/comments for regular users
    if ((post.flagged || comment.flagged) && (currentUser.role !== 'admin' && !currentUser.moderator)) {
      return sendJson(res, 403, { error: 'Cannot react to a flagged comment' });
    }
    if (!comment.reactions || typeof comment.reactions !== 'object') {
      comment.reactions = {};
    }
    let added = false;
    if (comment.reactions[currentUser.id]) {
      delete comment.reactions[currentUser.id];
    } else {
      comment.reactions[currentUser.id] = true;
      added = true;
    }
    // If reaction was added and the reactor is not the comment owner, send notification
    if (added && comment.userId !== currentUser.id) {
      const dm = {
        id: generateId(),
        senderId: currentUser.id,
        recipientId: comment.userId,
        text: `${currentUser.name || 'Someone'} reacted to your comment.`,
        createdAt: new Date().toISOString(),
        seen: false,
        reactions: {},
        type: 'notification',
        linkType: 'post',
        linkId: postId,
      };
      if (!db.dms) db.dms = [];
      db.dms.push(dm);
    }
    await writeDb(db);
    return sendJson(res, 200, { id: comment.id, reactions: comment.reactions });
  }

  // DELETE /api/posts/:id - delete a post.  Only the owner, admins or moderators may delete.
  const postDeletePathMatch = pathname.match(/^\/api\/posts\/([^\/]+)$/);
  if (postDeletePathMatch && req.method === 'DELETE') {
    const postId = postDeletePathMatch[1];
    const currentUser = await authenticate(req);
    if (!currentUser) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    const db = await readDb();
    const postIndex = db.posts.findIndex((p) => p.id === postId);
    if (postIndex === -1) {
      return sendJson(res, 404, { error: 'Post not found' });
    }
    const post = db.posts[postIndex];
    // Only owner, admin or moderator may delete
    const allowed = currentUser.id === post.userId || currentUser.role === 'admin' || currentUser.moderator;
    if (!allowed) {
      return sendJson(res, 403, { error: 'You do not have permission to delete this post' });
    }
    // Extract optional reason from query parameter
    const reason = new URL(req.url, 'http://localhost').searchParams.get('reason') || '';
    // Remove post and its comments
    db.posts.splice(postIndex, 1);
    db.postComments = db.postComments.filter((c) => c.postId !== postId);
    // If the deleter is not the owner, send notification to the owner
    if (currentUser.id !== post.userId) {
      try {
        const dm = {
          id: generateId(),
          senderId: currentUser.id,
          recipientId: post.userId,
          text: reason
            ? `Your post was removed by an administrator/moderator. Reason: ${reason}`
            : 'Your post was removed by an administrator/moderator.',
          createdAt: new Date().toISOString(),
          seen: false,
          reactions: {},
          type: 'notification',
          linkType: 'post',
          linkId: postId,
        };
        if (!db.dms) db.dms = [];
        db.dms.push(dm);
      } catch (e) {
        // ignore DM errors
      }
    }
    await writeDb(db);
    return sendJson(res, 200, { success: true });
  }

  // -----------------------
  // Ticket system
  // -----------------------
  // POST /api/tickets - open a new support ticket. Requires authentication. Body: { subject, message }
  if (pathname === '/api/tickets' && req.method === 'POST') {
    const currentUser = await authenticate(req);
    if (!currentUser) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    try {
      const { subject, message, category = 'general' } = await getBody();
      if (!['general','account','job','service','order','payment-demo','report','privacy','technical'].includes(category)) return sendJson(res, 400, { error: 'Choose a valid ticket category' });
      if (typeof subject !== 'string' || !subject.trim() || subject.length > 160 ||
          typeof message !== 'string' || !message.trim() || message.length > 8000) {
        return sendJson(res, 400, { error: 'Subject and message are required' });
      }
      const db = await readDb();
      const ticket = {
        id: generateId(),
        userId: currentUser.id,
        subject: subject.trim(),
        category,
        status: 'open',
        createdAt: new Date().toISOString(),
        closedAt: null,
      };
      db.tickets.push(ticket);
      const msg = {
        id: generateId(),
        ticketId: ticket.id,
        senderId: currentUser.id,
        senderRole: 'user',
        text: message,
        createdAt: new Date().toISOString(),
      };
      db.ticketMessages.push(msg);
      // Notify all moderators and admins of new ticket
      for (const u of db.users) {
        if (u.role === 'admin' || u.moderator) {
          const dm = {
            id: generateId(),
            senderId: currentUser.id,
            recipientId: u.id,
            text: `${currentUser.name || 'A user'} opened a support ticket: ${subject}`,
            createdAt: new Date().toISOString(),
            seen: false,
            type: 'notification',
            linkType: 'ticket',
            linkId: ticket.id,
            reactions: {},
          };
          db.dms.push(dm);
        }
      }
      await writeDb(db);
      live.publish([ticket.userId, ...db.users.filter((entry) => !entry.banned && (entry.moderator || entry.role === 'admin')).map((entry) => entry.id)]);
      return sendJson(res, 201, ticket);
    } catch (err) {
      return sendJson(res, 500, { error: 'Failed to create ticket' });
    }
  }

  // GET /api/tickets - list tickets accessible to current user
  if (pathname === '/api/tickets' && req.method === 'GET') {
    const currentUser = await authenticate(req);
    if (!currentUser) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    const db = await readDb();
    let tickets;
    if (currentUser.role === 'admin' || currentUser.moderator) {
      // Admins and mods see all tickets
      tickets = db.tickets;
    } else {
      // Users see only their tickets
      tickets = db.tickets.filter((t) => t.userId === currentUser.id);
    }
    return sendJson(res, 200, tickets);
  }

  // GET /api/tickets/:id - get a single ticket
  const ticketMatch = pathname.match(/^\/api\/tickets\/([^\/]+)$/);
  if (ticketMatch && req.method === 'GET') {
    const ticketId = ticketMatch[1];
    const currentUser = await authenticate(req);
    if (!currentUser) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    const db = await readDb();
    const ticket = db.tickets.find((t) => t.id === ticketId);
    if (!ticket) {
      return sendJson(res, 404, { error: 'Ticket not found' });
    }
    if (ticket.userId !== currentUser.id && currentUser.role !== 'admin' && !currentUser.moderator) {
      return sendJson(res, 403, { error: 'Forbidden' });
    }
    return sendJson(res, 200, ticket);
  }

  // GET /api/tickets/:id/messages - list messages for a ticket
  const ticketMsgsMatch = pathname.match(/^\/api\/tickets\/([^\/]+)\/messages$/);
  if (ticketMsgsMatch && req.method === 'GET') {
    const ticketId = ticketMsgsMatch[1];
    const currentUser = await authenticate(req);
    if (!currentUser) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    const db = await readDb();
    const ticket = db.tickets.find((t) => t.id === ticketId);
    if (!ticket) {
      return sendJson(res, 404, { error: 'Ticket not found' });
    }
    if (ticket.userId !== currentUser.id && currentUser.role !== 'admin' && !currentUser.moderator) {
      return sendJson(res, 403, { error: 'Forbidden' });
    }
    const usersById = new Map(db.users.map(u => [u.id, u]));
    const messages = db.ticketMessages
      .filter((m) => m.ticketId === ticketId)
      .map((m) => {
        const sender = usersById.get(m.senderId);
        const staff = m.senderId !== ticket.userId && ['admin', 'moderator'].includes(m.senderRole);
        const senderDisplay = staff ? (m.senderRole === 'admin' ? 'ADMIN' : 'MOD') : sender?.name || 'Unknown';
        const { senderId, ...message } = m;
        return { ...message, ...(staff && currentUser.id !== senderId ? {} : { senderId }), senderDisplay };
      });
    return sendJson(res, 200, messages);
  }

  // POST /api/tickets/:id/messages - add a message to a ticket
  const ticketMsgPostMatch = pathname.match(/^\/api\/tickets\/([^\/]+)\/messages$/);
  if (ticketMsgPostMatch && req.method === 'POST') {
    const ticketId = ticketMsgPostMatch[1];
    const currentUser = await authenticate(req);
    if (!currentUser) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    const { text } = await getBody();
    if (typeof text !== 'string' || !text.trim() || text.length > 8000) {
      return sendJson(res, 400, { error: 'Message text is required' });
    }
    const db = await readDb();
    const ticket = db.tickets.find((t) => t.id === ticketId);
    if (!ticket) {
      return sendJson(res, 404, { error: 'Ticket not found' });
    }
    if (ticket.userId !== currentUser.id && currentUser.role !== 'admin' && !currentUser.moderator) {
      return sendJson(res, 403, { error: 'Forbidden' });
    }
    if (ticket.status === 'closed') {
      return sendJson(res, 400, { error: 'Ticket is closed' });
    }
    const msg = {
      id: generateId(),
      ticketId: ticket.id,
      senderId: currentUser.id,
      senderRole: currentUser.role === 'admin'
        ? 'admin'
        : currentUser.moderator
        ? 'moderator'
        : 'user',
      text: text.trim(),
      createdAt: new Date().toISOString(),
    };
    db.ticketMessages.push(msg);
    // Notify participants: if sender is user, notify all admins/mods; if sender is admin/mod, notify ticket owner
    if (msg.senderRole === 'user') {
      for (const u of db.users) {
        if (u.role === 'admin' || u.moderator) {
          const dm = {
            id: generateId(),
            senderId: currentUser.id,
            recipientId: u.id,
            text: `${currentUser.name || 'A user'} replied in ticket: ${ticket.subject}`,
            createdAt: new Date().toISOString(),
            seen: false,
            type: 'notification',
            linkType: 'ticket',
            linkId: ticket.id,
            reactions: {},
          };
          db.dms.push(dm);
        }
      }
    } else {
      // sender is admin or moderator; notify ticket owner
      const recipient = db.users.find((u) => u.id === ticket.userId);
      if (recipient) {
        const dm = {
          id: generateId(),
          senderId: currentUser.id,
          recipientId: recipient.id,
          text: `Your ticket "${ticket.subject}" has a new reply`,
          createdAt: new Date().toISOString(),
          seen: false,
          type: 'notification',
          linkType: 'ticket',
          linkId: ticket.id,
          reactions: {},
        };
        db.dms.push(dm);
      }
    }
    await writeDb(db);
    live.publish([ticket.userId, ...db.users.filter((entry) => !entry.banned && (entry.moderator || entry.role === 'admin')).map((entry) => entry.id)]);
    return sendJson(res, 201, msg);
  }

  // PUT /api/tickets/:id/close - close a ticket.  Admins, moderators or the ticket owner can close
  const ticketCloseMatch = pathname.match(/^\/api\/tickets\/([^\/]+)\/close$/);
  if (ticketCloseMatch && req.method === 'PUT') {
    const ticketId = ticketCloseMatch[1];
    const currentUser = await authenticate(req);
    if (!currentUser) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    const db = await readDb();
    const ticket = db.tickets.find((t) => t.id === ticketId);
    if (!ticket) {
      return sendJson(res, 404, { error: 'Ticket not found' });
    }
    if (ticket.userId !== currentUser.id && currentUser.role !== 'admin' && !currentUser.moderator) {
      return sendJson(res, 403, { error: 'Forbidden' });
    }
    if (ticket.status === 'closed') {
      return sendJson(res, 400, { error: 'Ticket is already closed' });
    }
    ticket.status = 'closed';
    ticket.closedAt = new Date().toISOString();
    // Notify participants of closure: send to mods/admins if closed by user; send to user if closed by mod/admin
    if (currentUser.id === ticket.userId) {
      for (const u of db.users) {
        if (u.role === 'admin' || u.moderator) {
          const dm = {
            id: generateId(),
            senderId: currentUser.id,
            recipientId: u.id,
            text: `${currentUser.name || 'A user'} closed ticket: ${ticket.subject}`,
            createdAt: new Date().toISOString(),
            seen: false,
            type: 'notification',
            linkType: 'ticket',
            linkId: ticket.id,
            reactions: {},
          };
          db.dms.push(dm);
        }
      }
    } else {
      const recipient = db.users.find((u) => u.id === ticket.userId);
      if (recipient) {
        const dm = {
          id: generateId(),
          senderId: currentUser.id,
          recipientId: recipient.id,
          text: `Your ticket "${ticket.subject}" has been closed`,
          createdAt: new Date().toISOString(),
          seen: false,
          type: 'notification',
          linkType: 'ticket',
          linkId: ticket.id,
          reactions: {},
        };
        db.dms.push(dm);
      }
    }
    await writeDb(db);
    live.publish([ticket.userId, ...db.users.filter((entry) => !entry.banned && (entry.moderator || entry.role === 'admin')).map((entry) => entry.id)]);
    return sendJson(res, 200, ticket);
  }

  // POST /api/posts/:id/report - report a post.  Any authenticated user can report a post.  Sets flagged = true and notifies admins and moderators.
  const postReportMatch = pathname.match(/^\/api\/posts\/([^\/]+)\/report$/);
  if (postReportMatch && req.method === 'POST') {
    const postId = postReportMatch[1];
    const currentUser = await authenticate(req);
    if (!currentUser) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    const db = await readDb();
    const post = db.posts.find((p) => p.id === postId);
    if (!post) {
      return sendJson(res, 404, { error: 'Post not found' });
    }
    // Flag the post
    post.flagged = true;
    // Notify post owner if reporter is not owner
    if (currentUser.id !== post.userId) {
      try {
        const dm = {
          id: generateId(),
          senderId: currentUser.id,
          recipientId: post.userId,
          text: 'Your post has been reported by another user and will be reviewed.',
          createdAt: new Date().toISOString(),
          seen: false,
          reactions: {},
          type: 'notification',
          linkType: 'post',
          linkId: postId,
        };
        if (!db.dms) db.dms = [];
        db.dms.push(dm);
      } catch (e) {}
    }
    // Notify all admins and moderators
    try {
      const now = new Date().toISOString();
      for (const u of db.users) {
        if (u.role === 'admin' || u.moderator) {
          const dm = {
            id: generateId(),
            senderId: currentUser.id,
            recipientId: u.id,
            text: 'A post has been reported and requires your review.',
            createdAt: now,
            seen: false,
            reactions: {},
            type: 'notification',
            linkType: 'post',
            linkId: postId,
          };
          if (!db.dms) db.dms = [];
          db.dms.push(dm);
        }
      }
    } catch (e) {}
    await writeDb(db);
    return sendJson(res, 200, { success: true });
  }

  // -------------------------------------------------
  // Admin job update route

  // PUT /api/admin/jobs/:id - update job details.  Admin only.
  const adminJobUpdateMatch = pathname.match(/^\/api\/admin\/jobs\/([^\/]+)$/);
  if (adminJobUpdateMatch && req.method === 'PUT') {
    const jobId = adminJobUpdateMatch[1];
    const currentUser = await authenticate(req);
    if (!currentUser || !hasRole(currentUser, 'admin')) {
      return sendJson(res, 401, { error: 'Unauthorised' });
    }
    const updates = await getBody();
    const db = await readDb();
    const job = db.jobs.find((j) => j.id === jobId);
    if (!job) {
      return sendJson(res, 404, { error: 'Job not found' });
    }
    // Update fields if provided
    if (updates.title !== undefined) job.title = updates.title;
    if (updates.description !== undefined) job.description = updates.description;
    if (updates.budget !== undefined) job.budget = updates.budget;
    if (updates.currency !== undefined) job.currency = updates.currency;
    if (updates.deadline !== undefined) job.deadline = updates.deadline;
    if (updates.flagged !== undefined) {
      job.flagged = !!updates.flagged;
      if (!job.flagged && job.status === 'flagged') {
        job.status = 'open';
      }
    }
    // Status updates: only allow valid transitions
    if (updates.status !== undefined) {
      const allowed = ['open', 'assigned', 'completed', 'flagged'];
      if (allowed.includes(updates.status)) {
        job.status = updates.status;
      }
    }
    await writeDb(db);
    return sendJson(res, 200, job);
  }

  if (!pathname.startsWith('/api') && ['GET', 'HEAD'].includes(req.method)) {
    const requested = path.resolve(frontendDir, '.' + pathname);
    if (requested === frontendDir || requested.startsWith(frontendDir + path.sep)) {
      const file = (requested !== frontendDir && await serveStatic(requested))
        || (!path.extname(pathname) && await serveStatic(path.join(frontendDir, 'index.html')));
      if (file) {
        return sendBuffer(res, 200, { 'Content-Type': file.contentType }, file.content);
      }
    }
  }
  sendJson(res, 404, { error: 'Not found' });
}

// Serialize data access in one process. Network uploads and live streams stay outside this queue.
let pending = Promise.resolve();
async function requestHandler(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; frame-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");

  try {
    // Hosted access is fail-closed; public non-commercial test mode is explicit.
    const preview = process.env.VERCEL_ENV === 'preview' && process.env.GOGIG_TEST_DEPLOYMENT === '1';
    const publicTest = process.env.VERCEL_ENV === 'production' && process.env.GOGIG_PUBLIC_TEST === '1' && process.env.GOGIG_REQUIRE_POLICY_ACK === '1' && process.env.PAYMENT_MODE === 'demo';
    if (process.env.VERCEL && (!postgres.enabled || (!preview && !publicTest))) {
      return sendJson(res, 503, { error: 'Marketplace test backend is not configured' });
    }
    const pathname = new URL(req.url, 'http://localhost').pathname;
    if (pathname === '/api/health' && req.method === 'GET') {
      try {
        await readDb();
        return sendJson(res, 200, { status: 'ok', storage: postgres.enabled ? 'postgresql' : 'local-json' });
      } catch { return sendJson(res, 503, { status: 'unavailable' }); }
    }
    if (pathname === '/api/events' && req.method === 'GET') {
      // Authenticated revision polling works across stateless instances.
      if (postgres.enabled) {
        const revision = await postgres.eventRevision(req.headers.authorization);
        if (revision === null) return sendJson(res, 401, { error: 'Unauthorised' });
        const since = new URL(req.url, 'http://localhost').searchParams.get('since');
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store, no-transform', 'X-GoGig-Revision': String(revision), 'X-GoGig-Refresh-Mode': 'polling' });
        return res.end(since === String(revision) ? ': unchanged\n\n' : 'data: refresh\n\n');
      }
      const db = await readDb();
      const token = tokenRecord(db, req.headers.authorization);
      const user = token && db.users.find((entry) => entry.id === token.userId && !entry.banned);
      if (!user) return sendJson(res, 401, { error: 'Unauthorised' });
      return live.subscribe(res, user.id, token.expiresAt);
    }
    if (!pathname.startsWith('/api/')) return await handleRequest(req, res, pathname);
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      let length = 0;
      const chunks = [];
      // Vercel Node runtime may supply a pre-parsed body. Stripe needs raw bytes.
      const supplied = pathname === '/api/payments/stripe/webhook' ? undefined : req.body;
      const source = supplied != null ? [Buffer.isBuffer(supplied) ? supplied : Buffer.from(typeof supplied === 'string' ? supplied : JSON.stringify(supplied))] : req;
      for await (const chunk of source) {
        length += chunk.length;
        if (length > (process.env.VERCEL ? 4 * 1024 * 1024 : 8 * 1024 * 1024)) {
          res.setHeader('Connection', 'close');
          return sendJson(res, 413, { error: 'Request is too large' });
        }
        chunks.push(chunk);
      }
      req.rawBody = Buffer.concat(chunks);
      if (length && pathname !== '/api/payments/stripe/webhook') {
        try {
          req.gogigBody = JSON.parse(req.rawBody.toString('utf8'));
          if (!req.gogigBody || typeof req.gogigBody !== 'object' || Array.isArray(req.gogigBody)) throw new Error();
        } catch {
          return sendJson(res, 400, { error: 'Expected a JSON object' });
        }
      }
    }
    // These legacy GET routes may mark receipts or repair old message data.
    const mutation = !['GET', 'HEAD', 'OPTIONS'].includes(req.method) || (req.method === 'GET' && /^\/api\/(jobs|dm)\/[^/]+\/messages$/.test(pathname));
    const execute = () => withRequestDb(() => handleRequest(req, res, pathname), { mutation });
    if (postgres.enabled) return await execute();
    const job = pending.then(execute);
    pending = job.catch(() => {});
    await job;
  } catch (error) {
    console.error('GoGig request failed', error.code || error.name);
    if (!res.headersSent && !res.destroyed) sendJson(res, 500, { error: 'Request could not be completed' });
    else if (!res.writableEnded) res.end();
  }
}

module.exports = requestHandler;
if (require.main === module) {
const server = http.createServer({ requestTimeout: 30000 }, requestHandler);
const port = Number(process.env.PORT || 5000);
readDb().then(() => {
  server.listen(port, process.env.HOST || '127.0.0.1', () => {
    console.log(`GoGig listening on http://${process.env.HOST || '127.0.0.1'}:${port}`);
  });
}).catch((error) => {
  console.error('GoGig could not read its database:', error.message);
  process.exitCode = 1;
});

}
