import React, { useEffect, useState, useRef } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { fetchPage } from '../utils/paging'
import Skeleton from '../components/Skeleton'

export const categories = ['Design','Development','Writing','Marketing','Business','Other']
export const price = item => item.currency === 'Discuss' ? 'Upon discussion' : item.currency + ' ' + item.amount
const headers = () => ({Authorization: 'Bearer ' + localStorage.getItem('token')})
export async function mutate(path, method, body) {
  const response = await fetch(path, {method, headers:{...headers(),'Content-Type':'application/json'}, ...(body === undefined ? {} : {body:JSON.stringify(body)})})
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || 'Unable to save changes')
  return data
}
function useCatalog(path, delay = 0) {
  const [items,setItems] = useState([]), [next,setNext] = useState(null), [loading,setLoading] = useState(true), [error,setError] = useState(''), [version,setVersion] = useState(0)
  const active = useRef(null)
  useEffect(() => {
    const controller = new AbortController()
    active.current = controller
    setLoading(true); setError(''); setItems([]); setNext(null)
    const timer = setTimeout(async () => {
      try {
        const result = await fetchPage(path,{headers:headers(),signal:controller.signal})
        if (!controller.signal.aborted) {setItems(result.items);setNext(result.next)}
      } catch(e) {if (!controller.signal.aborted) setError(e.message)}
      finally {if (!controller.signal.aborted) setLoading(false)}
    },delay)
    return () => {clearTimeout(timer);controller.abort()}
  },[path,delay,version])
  async function more() {
    if (!next || loading) return
    const controller=active.current
    setLoading(true)
    try {
      const result=await fetchPage(path,{headers:headers(),signal:controller.signal},{cursor:next})
      if (!controller.signal.aborted) {setItems(old=>[...old,...result.items.filter(x=>!old.some(y=>y.id===x.id))]);setNext(result.next)}
    } catch(e) {if (!controller.signal.aborted) setError(e.message)}
    finally {if (!controller.signal.aborted) setLoading(false)}
  }
  return {items,next,loading,error,more,reload:()=>setVersion(v=>v+1)}
}
function ResultList({list,empty,children}) {
  return <>{list.error && <p role="alert">{list.error} <button className="underline" onClick={list.reload}>Retry</button></p>}
    {list.loading && !list.items.length && <Skeleton label="Loading listings" count={3} grid />}
    {!list.loading && !list.error && !list.items.length && <div className="card">{empty}</div>}
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{list.items.map(children)}</div>
    {list.next && <button className="btn-indigo" disabled={list.loading} onClick={list.more}>{list.loading?'Loading…':'Load more'}</button>}</>
}
export default function Services() {
  const {user}=useAuth()
  const [params,setParams]=useSearchParams()
  const queryParam=(params.get('q')||'').slice(0,160), categoryParam=categories.includes(params.get('category'))?params.get('category'):''
  const createParam=params.get('create')==='1'
  const [query,setQuery]=useState(queryParam), [category,setCategory]=useState(categoryParam), [mine,setMine]=useState(false), [creating,setCreating]=useState(false)
  useEffect(()=>{setQuery(queryParam);setCategory(categoryParam)},[queryParam,categoryParam])
  useEffect(()=>{if(createParam&&user?.role==='freelancer'){setCreating(true);setMine(true);setParams(old=>{const next=new URLSearchParams(old);next.delete('create');return next},{replace:true})}},[createParam,user?.role,setParams])
  const [selected,setSelected]=useState(null),[message,setMessage]=useState(''),[feedback,setFeedback]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false)
  const [form,setForm]=useState({title:'',description:'',category:'Development',amount:'',currency:'USD'})
  const list=useCatalog('/api/services?'+new URLSearchParams({q:query,category,...(mine&&user?{mine:'1'}:{})}),300)
  const field=(key,value)=>setForm(old=>({...old,[key]:value}))
  async function action(fn,notice) {
    if(busy)return
    setBusy(true);setError('');setFeedback('')
    try {await fn();setFeedback(notice);list.reload()}catch(e){setError(e.message)}finally{setBusy(false)}
  }
  return <div className="space-y-6">
    <div className="flex flex-wrap justify-between items-center gap-4"><div><h1 className="text-3xl font-bold">Service gigs</h1><p className="text-gray-600">Discover fixed-scope services from independent freelancers.</p></div>
    {user?.role==='freelancer'&&<button className="btn-indigo" onClick={()=>{setCreating(v=>!v);setMine(true)}}>{creating?'Close form':'Publish a gig'}</button>}
    {!user&&<Link className="btn-indigo" to="/signup">Join the marketplace</Link>}</div>
    {error&&<p role="alert" className="card">{error}</p>}{feedback&&<p role="status" className="card">{feedback}</p>}
    {creating&&user?.role==='freelancer'&&<form className="card space-y-4" onSubmit={e=>{e.preventDefault();action(async()=>{await mutate('/api/services','POST',form);setCreating(false);setForm({title:'',description:'',category:'Development',amount:'',currency:'USD'})},'Gig published. Flagged listings are hidden until reviewed.')}}>
      <h2 className="text-xl font-semibold">Publish your service</h2>
      <label className="form-label">Gig title<input required maxLength={160} value={form.title} onChange={e=>field('title',e.target.value)}/></label>
      <label className="form-label">What will you deliver?<textarea required rows={4} maxLength={4000} value={form.description} onChange={e=>field('description',e.target.value)}/></label>
      <div className="grid gap-3 sm:grid-cols-3"><label className="form-label">Category<select value={form.category} onChange={e=>field('category',e.target.value)}>{categories.map(c=><option key={c}>{c}</option>)}</select></label>
      <label className="form-label">Currency<select value={form.currency} onChange={e=>field('currency',e.target.value)}>{['USD','BDT','EUR','Discuss'].map(c=><option key={c} value={c}>{c==='Discuss'?'Upon discussion':c}</option>)}</select></label>
      {form.currency!=='Discuss'&&<label className="form-label">Demo price<input type="number" required min="0.01" max="9999999.99" step="0.01" value={form.amount} onChange={e=>field('amount',e.target.value)}/></label>}</div>
      <button className="btn-indigo" disabled={busy}>{busy?'Publishing…':'Publish service gig'}</button>
    </form>}
    <div className="card grid gap-3 sm:grid-cols-3"><label className="form-label">Search service gigs<input type="search" value={query} maxLength={160} onChange={e=>setQuery(e.target.value)}/></label>
      <label className="form-label">Category<select aria-label="Filter by category" value={category} onChange={e=>setCategory(e.target.value)}><option value="">All categories</option>{categories.map(c=><option key={c}>{c}</option>)}</select></label>
      {user?.role==='freelancer'&&<label className="flex items-center gap-2"><input type="checkbox" checked={mine} onChange={e=>setMine(e.target.checked)}/> My gigs</label>}</div>
    <ResultList list={list} empty={<div className="space-y-3"><p>{mine?'You have no matching gigs. Publish your first service.':query||category?'No matching services. Clear the filters.':'No services published yet.'}</p>{query||category?<button className="btn-secondary" onClick={()=>{setQuery('');setCategory('');setParams({})}}>Clear filters</button>:mine&&user?.role==='freelancer'?<button className="btn-secondary" onClick={()=>setCreating(true)}>Publish a gig</button>:<Link className="btn-secondary" to={user?'/jobs':'/signup'}>{user?'Browse jobs':'Create an account'}</Link>}</div>}>
      {s=><article className="card space-y-3 flex flex-col min-w-0" key={s.id}><p className="listing-category">{s.category}</p><h2 className="text-xl font-semibold break-words">{s.title}</h2><p className="whitespace-pre-wrap break-words grow">{s.description}</p><Link className="underline" to={'/profile/'+s.freelancerId}>{s.freelancerName||'Freelancer'}</Link><p className="font-semibold">{price(s)}</p>
      {user?.id===s.freelancerId?<><p>Status: {s.flagged?'Under review':s.status}</p><button className="btn-indigo" disabled={busy||s.flagged} onClick={()=>action(()=>mutate('/api/services/'+s.id+'/status','PUT',{status:s.status==='active'?'paused':'active'}),'Status updated')}>{s.status==='active'?'Pause gig':'Publish again'}</button></>:user?.role==='client'?<button className="btn-indigo" onClick={()=>{setSelected(s.id);setMessage('')}}>Request service</button>:!user?<Link className="btn-indigo" to="/login">Log in to request</Link>:null}
      {selected===s.id&&user?.role==='client'&&<form className="space-y-3" onSubmit={e=>{e.preventDefault();action(async()=>{await mutate('/api/services/'+s.id+'/requests','POST',{message});setSelected(null)},'Request sent. View Service requests to follow its status.')}}><label className="form-label">Project instructions (fictional data only)<textarea required maxLength={2000} rows={3} value={message} onChange={e=>setMessage(e.target.value)}/></label><button className="btn-indigo" disabled={busy}>Send request</button> <button type="button" onClick={()=>setSelected(null)}>Cancel</button></form>}</article>}
    </ResultList>
  </div>
}
export function ServiceRequests() {
  const {user,loading}=useAuth()
  return loading?<Skeleton label="Loading account"/>:!user?<p><Link to="/login" className="underline">Log in</Link> to view requests.</p>:<RequestList user={user}/>
}
function RequestList({user}) {
  const list=useCatalog('/api/service-requests')
  const [busy,setBusy]=useState(false),[error,setError]=useState('')
  async function change(id,operation){if(busy)return;setBusy(true);setError('');try{await mutate('/api/service-requests/'+id+'/'+operation,'PUT');list.reload()}catch(e){setError(e.message)}finally{setBusy(false)}}
  return <section className="space-y-4"><h1 className="text-3xl font-bold">Service requests</h1><p>Review incoming or outgoing requests and manage accepted orders.</p>{error&&<p role="alert">{error}</p>}
  <ResultList list={list} empty={<p>No requests yet. <Link className="underline" to="/services">Browse service gigs</Link></p>}>{r=><article className="card space-y-3 min-w-0" key={r.id}><h2 className="text-xl font-semibold break-words">{r.title}</h2><p>{price(r)} · {r.status}</p><p className="whitespace-pre-wrap break-words">{r.message}</p>
  <Link className="underline" to={'/profile/'+(user.id===r.clientId?r.freelancerId:r.clientId)}>View other participant</Link>
  {r.status==='pending'&&<div className="flex flex-wrap gap-2">{user.id===r.clientId?<button disabled={busy} className="btn-indigo" onClick={()=>change(r.id,'cancel')}>Cancel request</button>:<><button disabled={busy} className="btn-indigo" onClick={()=>change(r.id,'accept')}>Accept request</button><button disabled={busy} onClick={()=>change(r.id,'decline')}>Decline</button></>}</div>}
  {r.orderId&&<Link className="btn-indigo inline-block" to={'/orders/'+r.orderId}>Open order</Link>}</article>}</ResultList></section>
}
export function StaffServices() {
  const list=useCatalog('/api/staff/services')
  const [busy,setBusy]=useState(false),[error,setError]=useState('')
  return <section className="space-y-4"><h1 className="text-3xl font-bold">Service moderation</h1>{error&&<p role="alert">{error}</p>}<ResultList list={list} empty="No service listings to review.">{s=><article className="card space-y-3" key={s.id}><h2 className="font-semibold break-words">{s.title}</h2><p className="break-words">{s.description}</p><p>{s.status} · {s.flagged?'Hidden by moderation':'Not flagged'}</p><button className="btn-indigo" disabled={busy} onClick={async()=>{setBusy(true);setError('');try{await mutate('/api/staff/services/'+s.id+'/moderation','PUT',{flagged:!s.flagged});list.reload()}catch(e){setError(e.message)}finally{setBusy(false)}}}>{s.flagged?'Restore listing':'Hide listing'}</button></article>}</ResultList></section>
}
