import { lazy, Suspense } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router'
import { AnimatePresence } from 'motion/react'
import { AppShell } from '@/components/layout/app-shell'
import { Spinner } from '@/components/common/feedback'
import { useAuth } from '@/stores/auth'

const Home = lazy(() => import('@/pages/home'))
const Recognize = lazy(() => import('@/pages/recognize'))
const Verify = lazy(() => import('@/pages/verify'))
const FaceDiagnosis = lazy(() => import('@/pages/face-diagnosis'))
const Diagnosis = lazy(() => import('@/pages/diagnosis'))
const Knowledge = lazy(() => import('@/pages/knowledge'))
const KnowledgeDetail = lazy(() => import('@/pages/knowledge-detail'))
const Graph = lazy(() => import('@/pages/graph'))
const Clinic = lazy(() => import('@/pages/clinic'))
const Profile = lazy(() => import('@/pages/profile'))
const Prescription = lazy(() => import('@/pages/prescription'))
const Login = lazy(() => import('@/pages/login'))
const Register = lazy(() => import('@/pages/register'))
const NotFound = lazy(() => import('@/pages/not-found'))

function RequireAuth({ children }: { children: React.ReactNode }) {
  const { user, status } = useAuth()
  const loc = useLocation()
  if (status !== 'ready') return <PageLoader />
  if (!user) return <Navigate to="/login" state={{ from: loc.pathname }} replace />
  return <>{children}</>
}

function PageLoader() {
  return (
    <div className="grid min-h-[60vh] place-items-center">
      <Spinner label="加载中…" />
    </div>
  )
}

export default function App() {
  const loc = useLocation()
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route
          path="*"
          element={
            <Suspense fallback={<PageLoader />}>
              <AnimatePresence mode="wait" initial={false}>
                <Routes location={loc} key={loc.pathname.split('/').slice(0, 2).join('/')}>
                  <Route index element={<Home />} />
                  <Route path="recognize" element={<Recognize />} />
                  <Route path="verify" element={<Verify />} />
                  <Route path="face-diagnosis" element={<FaceDiagnosis />} />
                  <Route path="diagnosis" element={<Diagnosis />} />
                  <Route path="knowledge" element={<Knowledge />} />
                  <Route path="knowledge/:kind/:name" element={<KnowledgeDetail />} />
                  <Route path="graph" element={<Graph />} />
                  <Route path="graph/:kind/:name" element={<Graph />} />
                  <Route path="prescription" element={<Prescription />} />
                  <Route
                    path="clinic"
                    element={
                      <RequireAuth>
                        <Clinic />
                      </RequireAuth>
                    }
                  />
                  <Route
                    path="profile"
                    element={
                      <RequireAuth>
                        <Profile />
                      </RequireAuth>
                    }
                  />
                  <Route path="login" element={<Login />} />
                  <Route path="register" element={<Register />} />
                  <Route path="*" element={<NotFound />} />
                </Routes>
              </AnimatePresence>
            </Suspense>
          }
        />
      </Route>
    </Routes>
  )
}
