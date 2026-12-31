import { useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router'
import { AnimatePresence, motion } from 'motion/react'
import { Search, Menu, X, LogOut, User as UserIcon, Activity, ClipboardList } from 'lucide-react'
import { cn } from '@/lib/utils'
import { config } from '@/config'
import { useAuth } from '@/stores/auth'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Logo } from '@/components/common/logo'
import { CommandPalette } from './command-palette'

export const NAV = [
  { label: '首页', to: '/' },
  { label: '药材识别', to: '/recognize' },
  { label: '药方核验', to: '/verify' },
  { label: '面诊', to: '/face-diagnosis' },
  { label: 'AI 预诊', to: '/diagnosis' },
  { label: '本草知识库', to: '/knowledge' },
  { label: '我的诊室', to: '/clinic' },
]

export function AppShell() {
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const { user, logout } = useAuth()
  const nav = useNavigate()
  const loc = useLocation()
  const isFixedViewport = loc.pathname === '/face-diagnosis'

  return (
    <div className={cn('flex flex-col paper-grain', isFixedViewport ? 'h-dvh overflow-hidden' : 'min-h-dvh')}>
      <header className="sticky top-0 z-40 shrink-0 border-b border-line/80 bg-background/85 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-7xl items-center gap-4 px-4 md:px-6">
          <Link to="/" className="flex items-center gap-2.5 shrink-0">
            <Logo size={30} />
            <span className="font-serif text-lg font-semibold tracking-wide text-ink">智鉴百草</span>
            {config.useMock && (
              <Badge variant="gold" className="ml-1 hidden sm:inline-flex" title="当前由前端模拟层提供数据，未连接模型服务">
                演示模式
              </Badge>
            )}
          </Link>

          <nav className="mx-auto hidden md:flex items-center gap-1">
            {NAV.map((n) => (
              <NavLink
                key={n.to}
                to={n.to}
                end={n.to === '/'}
                className={({ isActive }) =>
                  cn(
                    'relative rounded-lg px-3.5 py-2 text-sm font-medium transition-colors',
                    isActive ? 'text-pine-3' : 'text-ink-2 hover:text-ink hover:bg-paper-3/70',
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    {n.label}
                    {isActive && (
                      <motion.span layoutId="nav-underline" className="absolute inset-x-3 -bottom-[1px] h-0.5 rounded-full bg-pine" transition={{ type: 'spring', stiffness: 400, damping: 32 }} />
                    )}
                  </>
                )}
              </NavLink>
            ))}
          </nav>

          <div className="ml-auto md:ml-0 flex items-center gap-2">
            <Button variant="outline" size="sm" className="hidden sm:inline-flex gap-2 text-muted-foreground font-normal" onClick={() => setPaletteOpen(true)}>
              <Search className="size-3.5" />
              搜索
              <kbd className="ml-1 rounded border border-line-2 bg-paper-3 px-1.5 font-mono text-[10px] text-ink-3">⌘K</kbd>
            </Button>
            <Button variant="ghost" size="icon-sm" className="sm:hidden" onClick={() => setPaletteOpen(true)} aria-label="搜索">
              <Search />
            </Button>

            {user ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="soft" size="sm" className="gap-2">
                    <span className="grid size-5 place-items-center rounded-full bg-pine text-[10px] text-paper-2">{user.username.slice(0, 1)}</span>
                    {user.username}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuLabel>已登录 · {user.username}</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => nav('/profile')}>
                    <UserIcon /> 个人中心
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => nav('/clinic')}>
                    <Activity /> 我的诊室
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => nav('/prescription')}>
                    <ClipboardList /> 处方单
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => void logout()}>
                    <LogOut /> 退出登录
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <Button size="sm" asChild>
                <Link to="/login" state={{ from: loc.pathname }}>
                  <UserIcon /> 登录
                </Link>
              </Button>
            )}

            <Button variant="ghost" size="icon-sm" className="md:hidden" onClick={() => setMenuOpen((v) => !v)} aria-label="菜单">
              {menuOpen ? <X /> : <Menu />}
            </Button>
          </div>
        </div>

        <AnimatePresence>
          {menuOpen && (
            <motion.nav
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              className="md:hidden overflow-hidden border-t border-line bg-background"
            >
              <div className="flex flex-col p-2">
                {NAV.map((n) => (
                  <NavLink
                    key={n.to}
                    to={n.to}
                    end={n.to === '/'}
                    onClick={() => setMenuOpen(false)}
                    className={({ isActive }) => cn('rounded-lg px-3 py-2.5 text-sm font-medium', isActive ? 'bg-pine-soft text-pine-3' : 'text-ink-2')}
                  >
                    {n.label}
                  </NavLink>
                ))}
              </div>
            </motion.nav>
          )}
        </AnimatePresence>
      </header>

      <main className={cn('relative z-[1] flex-1', isFixedViewport && 'min-h-0 overflow-hidden flex flex-col')}>
        <Outlet />
      </main>

      {!isFixedViewport && (
        <footer className="relative z-[1] border-t border-line/80 py-8">
          <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-3 px-4 text-xs text-muted-foreground md:flex-row md:px-6">
            <div className="flex items-center gap-2">
              <Logo size={18} />
              <span>© 2026 智鉴百草 · {config.tagline}</span>
            </div>
            <div className="flex items-center gap-4">
              <span>ConvNeXt · YOLO · Web Speech</span>
              <span className="hidden md:inline">本平台建议仅供参考，不能替代执业医师诊断</span>
            </div>
          </div>
        </footer>
      )}

      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
    </div>
  )
}
