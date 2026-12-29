import React, {useEffect,useState} from 'react'
import {Link} from 'react-router-dom'
import {useAuth} from '../context/AuthContext'
import Skeleton from '../components/Skeleton'

export default function AccountSettings() {
  const {user,loading,changeAccountType}=useAuth()
  const [role,setRole]=useState(user?.role||'client'),[password,setPassword]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
  useEffect(()=>{if(user)setRole(user.role)},[user?.role])
  if(loading)return <Skeleton label='Loading account settings'/>
  if(!user)return <section className='card'><h1 className='text-2xl font-semibold'>Account settings</h1><Link className='home-text-link' to='/login'>Log in to manage your account</Link></section>
  async function submit(e) {
    e.preventDefault();if(busy||role===user.role)return
    setBusy(true);setError('');setNotice('')
    try {const err=await changeAccountType(role,password);if(err)setError(err);else setNotice('Account type updated. Your profile and history are retained.')}finally{setBusy(false);setPassword('')}
  }
  return <div className='max-w-2xl mx-auto space-y-5'>
    <div><h1 className='text-3xl font-bold'>Account settings</h1><p className='text-gray-600'>Manage your sign-in and marketplace account type.</p></div>
    <section className='card space-y-3'><h2 className='text-xl font-semibold'>Email address</h2><p>{user.email}</p><p className={user.emailVerified?'text-green-600':'text-gray-600'}>{user.emailVerified?'Email verified':'Email not verified (existing or test account)'}</p></section>
    <section className='card space-y-4'><h2 className='text-xl font-semibold'>Account type</h2>
      {user.role==='admin'||user.moderator?<p>Staff permissions are managed separately and cannot be changed here.</p>:<>
        <p>Choose Client to hire talent or Freelancer to offer services and apply for jobs. Finish active work and pause active gigs before switching. Your existing account and order history stay intact.</p>
        {error&&<p role='alert' className='text-red-600'>{error}</p>}{notice&&<p role='status' className='text-green-600'>{notice}</p>}
        <form className='space-y-3' onSubmit={submit}><label className='form-label'>Account type<select value={role} onChange={e=>{setRole(e.target.value);setNotice('');setError('')}}><option value='client'>Client — hire talent</option><option value='freelancer'>Freelancer — find work</option></select></label>
        <label className='form-label'>Confirm your current password<input required type='password' autoComplete='current-password' value={password} onChange={e=>setPassword(e.target.value)} maxLength={128}/></label>
        <button className='btn-indigo' disabled={busy||role===user.role||!password}>{busy?'Saving…':'Change account type'}</button></form>
        <div className='flex flex-wrap gap-4'><Link className='home-text-link' to='/dashboard'>View dashboard</Link><Link className='home-text-link' to='/tickets'>Contact support</Link></div>
      </>}
    </section>
  </div>
}
