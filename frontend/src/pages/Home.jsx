import React, { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import GigCard from '../components/GigCard'
import Skeleton from '../components/Skeleton'
import { useAuth } from '../context/AuthContext'

const categories = ['Design', 'Development', 'Writing', 'Marketing', 'Business']

function useListings(path) {
  const [items, setItems] = useState([])
  const [state, setState] = useState('loading')
  const [attempt, retry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    setState('loading')
    fetch(path, { signal: controller.signal })
      .then(response => {
        if (!response.ok) throw new Error('Listings unavailable')
        return response.json()
      })
      .then(items => {
        if (!controller.signal.aborted) { setItems(items); setState('ready') }
      })
      .catch(() => { if (!controller.signal.aborted) setState('error') })
    return () => controller.abort()
  }, [path, attempt])
  return { items, state, retry: () => retry(v => v + 1) }
}

function ListingSection({ title, path, list, empty, children }) {
  return <section className='space-y-4'>
    <div className='flex flex-wrap items-center justify-between gap-4'>
      <h2 className='text-2xl sm:text-3xl font-semibold'>{title}</h2>
      <Link className='home-text-link' to={path}>View all <span className='sr-only'>{title.toLowerCase()}</span></Link>
    </div>
    {list.state === 'loading' && <Skeleton label={`Loading ${title.toLowerCase()}`} count={3} grid />}
    {list.state === 'error' && <div className='card empty-state' role='alert'><p>Listings are temporarily unavailable.</p><button className='btn-secondary' onClick={list.retry}>Try again</button></div>}
    {list.state === 'ready' && (list.items.length ? <div className='grid gap-4 sm:grid-cols-2 lg:grid-cols-3'>{list.items.map(children)}</div> : <div className='card empty-state'>{empty}</div>)}
  </section>
}

export default function Home() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const jobs = useListings('/api/jobs?limit=6&sort=newest')
  const services = useListings('/api/services?limit=3')
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState('jobs')
  const canPost = user?.role === 'client'

  function handleSearch(event) {
    event.preventDefault()
    navigate(query.trim() ? `/${kind}?q=${encodeURIComponent(query.trim())}` : `/${kind}`)
  }

  return <div className='home-page space-y-10'>
    <section className='home-hero'>
      <div className='home-hero-content'>
        <h1>Find work. Hire talent. Build connections.</h1>
        <p>Discover freelance projects, hire by service, and grow your professional network—all in one place.</p>
        <form role='search' onSubmit={handleSearch} className='home-search'>
          <label className='sr-only' htmlFor='search-type'>Search type</label>
          <select id='search-type' value={kind} onChange={event => setKind(event.target.value)}>
            <option value='jobs'>Jobs</option>
            <option value='services'>Services</option>
          </select>
          <label className='sr-only' htmlFor='job-search'>{kind === 'jobs' ? 'Search jobs' : 'Search service gigs'}</label>
          <input id='job-search' type='search' maxLength={160} value={query} onChange={event => setQuery(event.target.value)} placeholder={kind === 'jobs' ? 'Search open jobs' : 'Search service gigs'} />
          <button className='btn-indigo' type='submit'>Search</button>
        </form>
        <div className='flex flex-wrap gap-x-5 gap-y-2 mt-5 text-sm'>
          <Link className='home-text-link' to='/jobs'>Browse jobs</Link>
          <Link className='home-text-link' to='/services'>Browse services</Link>
          {(!user || canPost) && <Link className='home-text-link' to={canPost ? '/gigs/create' : '/signup'}>Post a job</Link>}
          {user?.role === 'freelancer' && <Link className='home-text-link' to='/services?create=1'>Publish a gig</Link>}
        </div>
      </div>
      <div className='market-hero-panel' aria-label='Marketplace actions'>
        <Link className='market-hero-option' to='/services'><strong>Hire by service</strong><span>Browse gigs and request a service →</span></Link>
        <Link className='market-hero-option' to={canPost ? '/gigs/create' : '/jobs'}><strong>{canPost ? 'Post a job' : 'Find your next project'}</strong><span>Connect clients and freelancers →</span></Link>
        <Link className='market-hero-option' to='/community'><strong>Grow your network</strong><span>Share updates and discover people →</span></Link>
      </div>
    </section>
    <section aria-label='Service categories' className='flex flex-wrap items-center gap-3'>
      <h2 className='font-semibold mr-2'>Explore services</h2>
      {categories.map(label => <Link key={label} to={`/services?category=${encodeURIComponent(label)}`} className='home-chip'>{label}</Link>)}
    </section>
    <ListingSection title='Open jobs' path='/jobs' list={jobs} empty={<><p className='font-semibold'>No open jobs yet.</p><p className='text-gray-600'>{canPost ? 'Post a project to connect with freelancers.' : 'Check back later or explore the community.'}</p><Link className='btn-secondary' to={canPost ? '/gigs/create' : '/community'}>{canPost ? 'Post a job' : 'Explore the community'}</Link></>}>
      {gig => <GigCard key={gig.id} gig={gig} />}
    </ListingSection>
    <ListingSection title='Service gigs' path='/services' list={services} empty={<><p className='font-semibold'>No services published yet.</p><p className='text-gray-600'>Explore services as freelancers publish their listings.</p><Link className='btn-secondary' to={user?.role === 'freelancer' ? '/services?create=1' : user ? '/jobs' : '/signup'}>{user?.role === 'freelancer' ? 'Publish a gig' : user ? 'Browse jobs' : 'Create an account'}</Link></>}>
      {service => <article className='card listing-card' key={service.id}>
        <span className='listing-category'>{service.category}</span>
        <h3 className='text-lg font-semibold'>{service.title}</h3>
        <p className='listing-summary text-sm'>{service.description}</p>
        <Link className='home-text-link text-sm' to={`/profile/${service.freelancerId}`}>{service.freelancerName || 'Freelancer'}</Link>
        <div className='listing-meta'><strong>{service.currency === 'Discuss' ? 'Upon discussion' : `${service.currency} ${service.amount}`}</strong><Link className='home-text-link text-sm' to={`/services?q=${encodeURIComponent(service.title)}`}>View service <span className='sr-only'>{service.title}</span></Link></div>
      </article>}
    </ListingSection>
  </div>
}
