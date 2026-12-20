import '@fontsource-variable/inter/index.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { ThemeProvider } from './context/ThemeContext'
import { ToastProvider } from './context/ToastContext'
import { HouseholdProvider } from './context/HouseholdContext'
import './styles/index.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <ToastProvider>
        <HouseholdProvider>
          <App />
        </HouseholdProvider>
      </ToastProvider>
    </ThemeProvider>
  </StrictMode>,
)
