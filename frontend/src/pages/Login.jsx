import React, { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'

/**
 * Login page.  Allows an existing user to log in with their email and
 * password.  On success the user is redirected to the dashboard.  If
 * authentication fails an error message is displayed.
 */
export default function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { login } = useAuth();
  const navigate = useNavigate();

  async function handleSubmit(e) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const err = await login({ email, password });
      if (err) setError(err);
      else navigate('/dashboard');
    } finally { setBusy(false); }
  }

  /**
   * Use a theme‑aware card container instead of a fixed white
   * background.  This card inherits its background from CSS
   * variables defined in `index.css` so it adapts to light, dark and
   * night themes automatically.  Inputs also inherit theme colors via
   * global CSS rules.
   */
  return (
    <div className='max-w-md mx-auto card'>
      <h1 className='text-2xl font-semibold mb-4' style={{ color: 'var(--text)' }}>
        Log in to GoGig
      </h1>
      {error && <p role='alert' className='text-red-600 mb-2'>{error}</p>}
      <form onSubmit={handleSubmit} className='space-y-4'>
        <label className='form-label'>Email address
<input
          className='w-full border px-3 py-2 rounded'
          placeholder='Email'
          type='email' autoComplete='email'
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
</label>
        <label className='form-label'>Password
<input
          type='password' autoComplete='current-password'
          className='w-full border px-3 py-2 rounded'
          placeholder='Password'
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
</label>
        <button type='submit' disabled={busy} className='w-full btn-indigo'>{busy ? 'Logging in…' : 'Log in'}</button>
      </form>
      <p className='text-sm mt-5 text-gray-600'>New to GoGig? <Link className='home-text-link' to='/signup'>Create an account</Link></p>
    </div>
  );
}