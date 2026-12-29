import React from 'react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import ThemeControl from './ThemeControl'
import logo from '../assets/logo.webp'

function InboxBadge({ count }) {
  return count > 0 ? <span className='unread-badge' aria-label={`${count} unread`}>{count > 99 ? '99+' : count}</span> : null
}

export default function Navbar() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [open, setOpen] = React.useState(false)
  const menuButton = React.useRef(null)
  const [dmCount, setDmCount] = React.useState(0)
  const [notifCount, setNotifCount] = React.useState(0)

  React.useEffect(() => { setOpen(false) }, [location.pathname, location.search])
  React.useEffect(() => {
    if (!open) return
    const close = event => {
      if (event.key === 'Escape') { setOpen(false); menuButton.current?.focus() }
    }
    document.addEventListener('keydown', close)
    return () => document.removeEventListener('keydown', close)
  }, [open])

  React.useEffect(() => {
    setDmCount(0)
    setNotifCount(0)
    if (!user) return
    const controller = new AbortController()
    let inFlight = false
    async function refreshUnread() {
      const token = localStorage.getItem('token')
      if (!token || inFlight) return
      inFlight = true
      const options = { headers: { Authorization: `Bearer ${token}` }, signal: controller.signal }
      await Promise.allSettled([
        ['/api/dm/unreadCount', setDmCount],
        ['/api/notifications/unreadCount', setNotifCount]
      ].map(async ([path, setCount]) => {
        const res = await fetch(path, options)
        if (res.ok && !controller.signal.aborted) {
          const data = await res.json()
          if (!controller.signal.aborted) setCount(data.count || 0)
        }
      }))
      inFlight = false
    }
    refreshUnread()
    const interval = setInterval(refreshUnread, 8000)
    return () => { clearInterval(interval); controller.abort() }
  }, [user])

  function handleLogout() {
    logout()
    setOpen(false)
    navigate('/')
  }

  return <header className='header-glass'>
    <div className='container site-header-inner'>
      <Link to='/' className='brand-link'>
        <img width={40} height={40} src={logo} alt='' className='w-10 h-10 rounded-lg' />
        GoGig
      </Link>
      <nav id='market-navigation' aria-label='Main navigation' className='site-nav' data-open={open}>
        <NavLink to='/jobs' className='nav-link'>Find work</NavLink>
        <NavLink to='/services' className='nav-link'>Service gigs</NavLink>
        <NavLink to='/forum' className='nav-link'>Forum</NavLink>
        <div className='nav-account'>
          {user ? <>
            <NavLink to='/dashboard' className='nav-link'>Dashboard</NavLink>
            {user.role === 'client' && <Link to='/gigs/create' className='btn-indigo'>Post a job</Link>}
            {user.role === 'freelancer' && <Link to='/services?create=1' className='btn-indigo'>Publish a gig</Link>}
          </> : <>
            <NavLink to='/login' className='nav-link'>Log in</NavLink>
            <Link to='/signup' className='btn-indigo'>Get started</Link>
          </>}
        </div>
      </nav>
      <div className='site-header-tools'>
        <ThemeControl />
        <button ref={menuButton} type='button' className='btn-secondary site-menu-toggle' aria-expanded={open} aria-controls={user ? 'market-navigation workspace-navigation' : 'market-navigation'} onClick={() => { if (!open) { setOpen(true); requestAnimationFrame(() => document.querySelector('#market-navigation a')?.focus()) } else setOpen(false) }}>{open ? 'Close' : 'Menu'}</button>
      </div>
    </div>
    {user && <div className='container'>
      <nav id='workspace-navigation' aria-label='Account navigation' className='site-nav workspace-nav' data-open={open}>
        <NavLink to='/orders' className='nav-link'>Orders</NavLink>
        <NavLink to='/service-requests' className='nav-link'>Requests</NavLink>
        <NavLink to='/inbox' className='nav-link'>Inbox <InboxBadge count={dmCount} /></NavLink>
        <NavLink to='/notifications' className='nav-link'>Notifications <InboxBadge count={notifCount} /></NavLink>
        <NavLink to='/tickets' className='nav-link'>Support</NavLink>
        <NavLink to={`/profile/${user.id}`} className='nav-link'>Profile</NavLink>
        <NavLink to='/account/settings' className='nav-link'>Account settings</NavLink>
        {user.role === 'admin' && <NavLink to='/staff/admin' className='nav-link'>Staff admin</NavLink>}
        {user.moderator && user.role !== 'admin' && <NavLink to='/staff/moderation' className='nav-link'>Moderation</NavLink>}
        <button type='button' onClick={handleLogout} className='btn-secondary'>Log out</button>
      </nav>
    </div>}
  </header>
}
