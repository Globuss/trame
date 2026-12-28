import React from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Toaster } from 'sonner'
import { TooltipProvider } from './components/ui/tooltip'
import App from './App'
import '@fontsource-variable/archivo'
import '@fontsource-variable/source-serif-4'
import '@fontsource-variable/jetbrains-mono'
import './style.css'

const query = new QueryClient({
  defaultOptions: {
    queries: { retry: false, staleTime: 60_000, refetchOnWindowFocus: false },
    mutations: { retry: false, gcTime: 0 },
  },
})
createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={query}>
      <TooltipProvider delayDuration={350}>
        <App />
        <Toaster className="print:hidden" position="bottom-center" closeButton />
      </TooltipProvider>
    </QueryClientProvider>
  </React.StrictMode>,
)
