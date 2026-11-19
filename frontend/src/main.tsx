import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'
import { applyTheme, loadTheme } from './shell/theme'

applyTheme(loadTheme())
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme(loadTheme()))

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
