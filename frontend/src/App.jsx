import React, { lazy, Suspense } from 'react'
import Skeleton from './components/Skeleton'
import { Routes, Route } from 'react-router-dom'
import Home from './pages/Home'
import Navbar from './components/Navbar'
import Footer from './components/Footer'
import Legal from './pages/Legal'
import ReviewPreview from './pages/ReviewPreview'
import { PUBLIC_SHOWCASE, REVIEW_PREVIEW, SiteProvider } from './config/site'
import { Link } from 'react-router-dom'

const Login = lazy(() => import('./pages/Login'))
const Signup = lazy(() => import('./pages/Signup'))
const Explore = lazy(() => import('./pages/Explore'))
const PostDetail = lazy(() => import('./pages/PostDetail'))
const Inbox = lazy(() => import('./pages/Inbox'))
const Dm = lazy(() => import('./pages/Dm'))
const GigDetail = lazy(() => import('./pages/GigDetail'))
const CreateGig = lazy(() => import('./pages/CreateGig'))
const Dashboard = lazy(() => import('./pages/Dashboard'))
const Chat = lazy(() => import('./pages/Chat'))
const Profile = lazy(() => import('./pages/Profile'))
const Admin = lazy(() => import('./pages/Admin'))
const Notifications = lazy(() => import('./pages/Notifications'))
const Tickets = lazy(() => import('./pages/Tickets'))
const Orders = lazy(() => import('./pages/Orders'))

export default function App(){
  return (
    <SiteProvider>
    <div className='min-h-screen flex flex-col'>
      <a className='skip-link' href='#main-content'>Skip to main content</a>
      {REVIEW_PREVIEW ? <header className='header-glass'><div className='container py-4 flex flex-wrap gap-5 items-center'><Link className='text-2xl font-bold' to='/'>GoGig</Link><span>{PUBLIC_SHOWCASE ? 'Public project showcase' : 'Read-only legal review preview'}</span>{PUBLIC_SHOWCASE && <nav aria-label="Main navigation" className="flex flex-wrap gap-4"><Link className="underline" to="/explore">Explore examples</Link><Link className="underline" to="/contact">About</Link></nav>}</div></header> : <Navbar />}
      <main id='main-content' tabIndex={-1} className='flex-grow container py-8'>
        <Suspense fallback={<Skeleton label='Loading page' />}>
        <Routes>
          <Route path='/privacy-policy' element={<Legal kind='privacy' />} />
          <Route path='/terms-and-conditions' element={<Legal kind='terms' />} />
          <Route path='/cookie-policy' element={<Legal kind='cookies' />} />
          <Route path='/refund-policy' element={<Legal kind='refunds' />} />
          <Route path='/contact' element={<Legal kind='contact' />} />
          {REVIEW_PREVIEW ? <Route path='*' element={<ReviewPreview />} /> : <>
          <Route path='/' element={<Home />} />
          <Route path='/login' element={<Login />} />
          <Route path='/signup' element={<Signup />} />
          {/* Explore shows posts and jobs */}
          <Route path='/explore' element={<Explore />} />
          {/* Legacy gigs path still directs to explore for backward compatibility */}
          <Route path='/gigs' element={<Explore />} />
          <Route path='/gigs/create' element={<CreateGig />} />
          <Route path='/gigs/:id' element={<GigDetail />} />
          <Route path='/dashboard' element={<Dashboard />} />
          <Route path='/chat/:jobId' element={<Chat />} />
          {/* Direct message page */}
          <Route path='/dm/:otherId' element={<Dm />} />
          <Route path='/profile/:id' element={<Profile />} />
          {/* Post detail page */}
          <Route path='/posts/:id' element={<PostDetail />} />
          <Route path='/admin' element={<Admin />} />
        <Route path='/inbox' element={<Inbox />} />
        <Route path='/notifications' element={<Notifications />} />
          <Route path='/orders' element={<Orders />} />
          <Route path='/orders/:id' element={<Orders />} />
        <Route path='/tickets' element={<Tickets />} />
        <Route path='/tickets/:id' element={<Tickets />} />
        </>}
        </Routes>
        </Suspense>
      </main>
      <Footer />
    </div>
    </SiteProvider>
  )
}
