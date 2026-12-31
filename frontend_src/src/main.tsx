import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Toaster } from 'sonner'
import { TooltipProvider } from '@/components/ui/misc'
import { config } from '@/config'
import { useAuth } from '@/stores/auth'
import App from './App'
import './index.css'

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false, staleTime: 30_000 } },
})

async function bootstrap() {
  if (config.useMock) {
    const { startMock } = await import('./mocks/browser')
    await startMock()
  }
  void useAuth.getState().load()

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <TooltipProvider>
            <App />
          </TooltipProvider>
        </BrowserRouter>
        <Toaster
          position="top-center"
          richColors
          toastOptions={{ classNames: { toast: 'font-sans rounded-xl border-line shadow-lift' } }}
        />
      </QueryClientProvider>
    </StrictMode>,
  )
}

void bootstrap()
