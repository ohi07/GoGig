import React, { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { useSite, PUBLIC_TEST } from '../config/site'

export default function Signup() {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [role, setRole] = useState('client')
  const [terms, setTerms] = useState(false)
  const [privacyNotice, setPrivacyNotice] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const { register } = useAuth()
  const site = useSite()
  const navigate = useNavigate()

  async function handleSubmit(e) {
    e.preventDefault()
    if (busy) return
    if (!terms || !privacyNotice) { setError('Please review and acknowledge both documents.'); return }
    setBusy(true)
    setError('')
    try {
      const err = await register({ name, email, password, role, policyAcknowledgment: {
        version: site.version, terms, privacyNotice
      } })
      if (err) setError(err)
      else navigate('/dashboard')
    } finally { setBusy(false) }
  }
  return <div className='max-w-md mx-auto card'>
    <h1 className='text-2xl font-semibold mb-4'>Join GoGig</h1>
    <p className='mb-4'>{PUBLIC_TEST ? 'Use a fictional display name, an invented login ending in @example.test, and a new password you never use elsewhere. Do not enter real personal information.' : 'Create a test account. Optional public profile details can be added later; do not enter sensitive information.'}</p>
    {error && <p role='alert' className='text-red-600 mb-2'>{error}</p>}
    <form onSubmit={handleSubmit} className='space-y-4'>
      <label className='form-label'>Display name<input className='w-full' autoComplete={PUBLIC_TEST?'off':'name'} value={name} onChange={e=>setName(e.target.value)} maxLength={100} required /></label>
      <label className='form-label'>{PUBLIC_TEST?'Fictional email (@example.test)':'Email address'}<input className='w-full' type='email' autoComplete={PUBLIC_TEST?'off':'email'} placeholder={PUBLIC_TEST?'your-alias@example.test':undefined} value={email} onChange={e=>setEmail(e.target.value)} maxLength={254} required /></label>
      <label className='form-label'>Password (10–128 characters)<input className='w-full' type='password' autoComplete='new-password' value={password} onChange={e=>setPassword(e.target.value)} minLength={10} maxLength={128} required /></label>
      <label className='form-label'>Account role<select className='w-full' value={role} onChange={e=>setRole(e.target.value)}><option value='client'>Client</option><option value='freelancer'>Freelancer</option></select></label>
      <fieldset className='space-y-3'>
        <legend className='font-semibold'>Required acknowledgments for testing</legend>
        <p className='text-sm'>These documents are review drafts, not approved commercial terms. Your acknowledgment is recorded with its version and time.</p>
        <p className='text-sm'><Link to='/terms-and-conditions' target='_blank' rel='noopener' className='underline'>Read Terms & Conditions (opens in new tab)</Link></p>
        <label className='flex items-start gap-3'><input type='checkbox' checked={terms} onChange={e=>setTerms(e.target.checked)} required /> <span>I have read the draft terms and agree to follow the acceptable-use rules during testing.</span></label>
        <p className='text-sm'><Link to='/privacy-policy' target='_blank' rel='noopener' className='underline'>Read Privacy Policy (opens in new tab)</Link></p>
        <label className='flex items-start gap-3'><input type='checkbox' checked={privacyNotice} onChange={e=>setPrivacyNotice(e.target.checked)} required /> <span>I acknowledge the privacy notice. This is not consent to marketing or unrelated processing.</span></label>
      </fieldset>
      <button type='submit' disabled={busy} className='w-full btn-indigo'>{busy ? 'Creating account…' : 'Create test account'}</button>
    </form>
    <p className='text-sm mt-5 text-gray-600'>Already have an account? <Link className='home-text-link' to='/login'>Log in</Link></p>
  </div>
}
