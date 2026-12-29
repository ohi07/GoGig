import React from 'react'
import { Link, NavLink, Navigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import Skeleton from '../components/Skeleton'
import ThemeControl from '../components/ThemeControl'
import logo from '../assets/logo.webp'

export function StaffHeader() {
  const {user,logout}=useAuth()
  const staff=user?.role==='admin'||user?.moderator
  return <header className="header-glass"><div className="container py-4 flex items-center justify-between flex-wrap gap-4"><Link to="/" className="text-xl font-bold flex flex-wrap items-center gap-2"><img src={logo} width={32} height={32} alt="" className="w-8 h-8 rounded shrink-0" />GoGig · Staff workspace</Link><nav aria-label="Staff navigation" className="site-nav flex flex-wrap gap-4 items-center">{staff&&<>{user.role==='admin'&&<NavLink className="nav-link" to="/staff/admin">Administration</NavLink>}<NavLink className="nav-link" to="/staff/moderation">Moderation</NavLink><NavLink className="nav-link" to="/staff/services">Service listings</NavLink><NavLink className="nav-link" to="/staff/forum">Forum moderation</NavLink><NavLink className="nav-link" to="/staff/tickets">Support queue</NavLink><button className="btn-secondary" onClick={logout}>Log out</button></>}<Link className="nav-link" to="/">Marketplace</Link><ThemeControl /></nav></div></header>
}
export function StaffGate({admin=false,children}) {
  const {user,loading}=useAuth()
  if(loading)return <Skeleton label="Checking staff access"/>
  if(!user)return <section className="card"><h1 className="text-2xl font-semibold">Staff sign-in required</h1><Link className="underline" to="/login">Log in with an authorized staff account</Link></section>
  if(user.role!=='admin'&&(admin||!user.moderator))return <section className="card"><h1 className="text-2xl font-semibold">Access restricted</h1><p role="alert">This workspace requires {admin?'administrator':'staff'} permissions.</p><Link className="underline" to="/">Return to marketplace</Link></section>
  return children
}
export function StaffRedirect(){
  const {user,loading}=useAuth()
  return loading?<Skeleton label="Checking staff access"/>:<Navigate replace to={user?.role==='admin'?'/staff/admin':'/staff/moderation'}/>
}
