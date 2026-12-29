import React,{useEffect,useState} from 'react'
import {Link} from 'react-router-dom'
import {fetchPage} from '../utils/paging'
import Skeleton from '../components/Skeleton'

export default function StaffForum(){
  const [items,setItems]=useState([]),[next,setNext]=useState(null),[scope,setScope]=useState('flagged'),[loading,setLoading]=useState(true),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[version,reload]=useState(0)
  const token=localStorage.getItem('token'),path='/api/staff/forum?status='+scope
  useEffect(()=>{
    const controller=new AbortController()
    setLoading(true);setError('');setItems([]);setNext(null)
    fetchPage(path,{headers:{Authorization:'Bearer '+token},signal:controller.signal}).then(data=>{if(!controller.signal.aborted){setItems(data.items);setNext(data.next)}}).catch(e=>{if(!controller.signal.aborted)setError(e.message)}).finally(()=>{if(!controller.signal.aborted)setLoading(false)})
    return ()=>controller.abort()
  },[path,token,version])
  async function more(){if(!next||loading||busy)return;setBusy(true);try{const data=await fetchPage(path,{headers:{Authorization:'Bearer '+token}},{cursor:next});setItems(old=>[...old,...data.items.filter(item=>!old.some(x=>x.id===item.id))]);setNext(data.next)}catch(e){setError(e.message)}finally{setBusy(false)}}
  async function moderate(item){if(busy)return;setBusy(true);setError('');setNotice('');try{const response=await fetch('/api/staff/forum/'+item.kind+'/'+item.id+'/moderation',{method:'PUT',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({flagged:!item.flagged})});const data=await response.json();if(!response.ok)throw new Error(data.error||'Unable to update moderation');setNotice(item.flagged?'Content restored.':'Content hidden.');reload(v=>v+1)}catch(e){setError(e.message)}finally{setBusy(false)}}
  return <section className='space-y-5'>
    <div><h1 className='text-3xl font-bold'>Forum moderation</h1><p className='text-gray-600'>Review reported discussions and replies. Restore appropriate content or hide content from public view.</p></div>
    <div className='flex flex-wrap gap-2'><button className={scope==='flagged'?'btn-indigo':'btn-secondary'} aria-pressed={scope==='flagged'} disabled={busy} onClick={()=>setScope('flagged')}>Reported and hidden</button><button className={scope==='all'?'btn-indigo':'btn-secondary'} aria-pressed={scope==='all'} disabled={busy} onClick={()=>setScope('all')}>All discussions and replies</button></div>
    {error&&<p role='alert' className='text-red-600'>{error}</p>}{notice&&<p role='status' className='text-gray-600'>{notice}</p>}
    {loading?<Skeleton label='Loading forum moderation'/>:!items.length&&!error?<div className='card empty-state'>No content in this queue.</div>:<div className='grid gap-3 lg:grid-cols-2'>{items.map(item=><article className='card space-y-3' key={item.id}><div className='flex flex-wrap justify-between gap-2'><span className='listing-category'>{item.kind==='reply'?'Reply':'Discussion'}</span><span className={item.flagged?'text-red-600':'text-gray-600'}>{item.flagged?'Hidden':'Visible'}</span></div><h2 className='font-semibold text-lg'>{item.title|| (item.kind==='reply'?'Forum reply':'Community discussion')}</h2><p className='whitespace-pre-wrap'>{item.content}</p><div className='flex flex-wrap gap-3 items-center'><Link className='home-text-link' to={'/posts/'+item.postId}>Open discussion</Link><button className='btn-secondary' disabled={busy} onClick={()=>moderate(item)}>{item.flagged?'Restore content':'Hide content'}</button></div></article>)}</div>}
    {next&&<button className='btn-indigo' onClick={more} disabled={busy||loading}>Load more</button>}
  </section>
}
