import React from 'react'
import { useTheme } from '../context/ThemeContext'

export default function ThemeControl() {
  const { theme, setTheme } = useTheme()
  const themes = ['light', 'dark', 'night']
  return <button type='button' className='btn-secondary' title={`Switch theme (current: ${theme})`} onClick={() => setTheme(themes[(themes.indexOf(theme) + 1) % themes.length])}>
    Theme: {theme[0].toUpperCase() + theme.slice(1)}
  </button>
}
