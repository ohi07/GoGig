const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

test('every explicit React route supports direct navigation in both Vercel configurations',()=>{
  const root=path.join(__dirname,'../..');
  const app=fs.readFileSync(path.join(root,'frontend/src/App.jsx'),'utf8');
  const routes=[...app.matchAll(/<Route\s+path=['"]([^'"]+)['"]/g)].map(match=>match[1]).filter(p=>p!=='/'&&p!=='*');
  assert.ok(routes.length>20);
  for(const file of ['vercel.json','frontend/vercel.json']){
    const config=JSON.parse(fs.readFileSync(path.join(root,file),'utf8'));
    for(const route of routes){
      const match=config.rewrites.some(r=>r.destination==='/index.html'&&(r.source===route||r.source.endsWith('/:path*')&&route.startsWith(r.source.slice(0,-6))));
      assert.ok(match,`${file}: missing rewrite for ${route}`);
    }
  }
});
