import { ReviewPage } from './components/ReviewPage'
import { SettingsPage } from './components/Settings'
import { Home } from './pages/Home'
import { NotebookPage } from './pages/NotebookPage'
import { SetPage } from './pages/SetPage'
import { SourcePage } from './pages/SourcePage'
import { AppShell } from './shell/AppShell'
import { useRoute } from './shell/route'
import { TooltipProvider } from '@/components/ui/tooltip'

export default function App() {
  const route = useRoute()
  return (
    <TooltipProvider delayDuration={250}>
      <AppShell route={route}>
        {route.page === 'home' && <Home />}
        {route.page === 'notebook' && <NotebookPage key={route.id} id={route.id} />}
        {route.page === 'source' && <SourcePage key={route.id} id={route.id} jumpTo={route.block} />}
        {route.page === 'set' && <SetPage key={route.id} id={route.id} />}
        {route.page === 'review' && <ReviewPage />}
        {route.page === 'settings' && <SettingsPage />}
      </AppShell>
    </TooltipProvider>
  )
}
