import React, { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import GigCard from '../components/GigCard'
import Skeleton from '../components/Skeleton'
import { useAuth } from '../context/AuthContext'

const searches = ['Design', 'Development', 'Writing', 'Marketing']

export default function Home() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [gigs, setGigs] = useState([])
  const [query, setQuery] = useState('')
  const [state, setState] = useState('loading')
  const canPost = user?.role === 'client' || user?.role === 'admin'

  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/jobs?limit=6&sort=newest', { signal: controller.signal })
      .then(response => {
        if (!response.ok) throw new Error('Jobs unavailable')
        return response.json()
      })
      .then(items => {
        setGigs(items)
        setState('ready')
      })
      .catch(() => {
        if (!controller.signal.aborted) setState('error')
      })
    return () => controller.abort()
  }, [])

  function handleSearch(event) {
    event.preventDefault()
    navigate(query.trim() ? `/jobs?q=${encodeURIComponent(query.trim())}` : '/jobs')
  }

  return (
    <div className='home-page space-y-12'>
      <section className='home-hero'>
        <div className='home-hero-content'>
          <h1>Find work. <br className='hidden sm:block' /> Build connections.</h1>
          <p>Hire talent for your next project, offer your own services, and share your work with the community.</p>
          <form role='search' onSubmit={handleSearch} className='home-search'>
            <label className='sr-only' htmlFor='job-search'>Search jobs</label>
            <input id='job-search' type='search' value={query} onChange={event => setQuery(event.target.value)} placeholder='Search open jobs' />
            <button className='btn-indigo' type='submit'>Search</button>
          </form>
          <div className='flex flex-wrap gap-x-5 gap-y-2 mt-5'>
            <Link className='home-text-link' to='/jobs'>Browse jobs</Link>
            <Link className="home-text-link" to="/services">Browse services</Link>
            {(!user || canPost) && <Link className='home-text-link' to={canPost ? '/gigs/create' : '/signup'}>Post a job</Link>}
          </div>
        </div>
        <div className="market-hero-panel" aria-label="Marketplace actions"><Link className="market-hero-option" to="/services"><strong>Hire by service</strong><span>Browse gigs and request a service →</span></Link><Link className="market-hero-option" to={canPost?'/gigs/create':'/jobs'}><strong>{canPost?'Post a job':'Find your next project'}</strong><span>Connect clients and freelancers →</span></Link><Link className="market-hero-option" to="/community"><strong>Grow your network</strong><span>Share updates and discover people →</span></Link></div>
      </section>

      <section aria-label='Popular searches' className='home-search-topics flex flex-wrap items-center gap-3'>
        <h2 className='font-semibold mr-2'>Popular searches</h2>
        {searches.map(label => <Link key={label} to={`/jobs?q=${label}`} className='home-chip'>{label}</Link>)}
      </section>

      <section className='space-y-4'>
        <div className='flex flex-wrap items-center justify-between gap-4'>
          <h2 className='text-2xl sm:text-3xl font-semibold'>Open jobs</h2>
          <Link className='home-text-link' to='/jobs'>View all</Link>
        </div>
        {state === 'loading' && <Skeleton label='Loading open jobs' count={6} grid />}
        {state === 'error' && <p role='alert'>Open jobs are temporarily unavailable.</p>}
        {state === 'ready' && gigs.length === 0 && <p className='card'>No jobs are open yet. <Link className='underline' to={canPost ? '/gigs/create' : '/community'}>{canPost ? 'Post a job' : 'Explore the community'}</Link></p>}
        <div className='grid gap-4 sm:grid-cols-2 lg:grid-cols-3'>
          {gigs.map(gig => <GigCard key={gig.id} gig={gig} />)}
        </div>
      </section>
    </div>
  )
}
