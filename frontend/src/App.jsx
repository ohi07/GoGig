import React, { lazy, Suspense } from 'react'
import Skeleton from './components/Skeleton'
import { Routes, Route } from 'react-router-dom'
import Home from './pages/Home'
import Navbar from './components/Navbar'
import Footer from './components/Footer'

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
    <div className='min-h-screen flex flex-col'>
      <Navbar />
      <main className='flex-grow container py-8'>
        <Suspense fallback={<Skeleton label='Loading page' />}>
        <Routes>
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
        </Routes>
        </Suspense>
      </main>
      <Footer />
    </div>
  )
}
