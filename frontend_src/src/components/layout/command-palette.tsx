import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router'
import { Camera, ScanFace, ScanSearch, Stethoscope, BookOpen, Waypoints, Home, LogIn, Activity } from 'lucide-react'
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandShortcut } from '@/components/ui/command'
import { useKnowledge } from '@/features/knowledge'
import { entryPath, kindMeta } from '@/components/common/entity'

/** 全局 ⌘K 命令面板：跨页面搜索药材、方剂、病症并跳转 */
export function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const nav = useNavigate()
  const [q, setQ] = useState('')
  const { data: index } = useKnowledge()

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        onOpenChange(!open)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onOpenChange])

  useEffect(() => {
    if (!open) setQ('')
  }, [open])

  const results = useMemo(() => (index && q.trim() ? index.search(q, undefined, 12) : []), [index, q])

  const go = (path: string) => {
    onOpenChange(false)
    nav(path)
  }

  const pages = [
    { label: '首页', path: '/', icon: Home },
    { label: '药材识别', path: '/recognize', icon: ScanSearch },
    { label: '药方核验', path: '/verify', icon: Camera },
    { label: '中医面诊', path: '/face-diagnosis', icon: ScanFace },
    { label: 'AI 预诊', path: '/diagnosis', icon: Stethoscope },
    { label: '本草知识库', path: '/knowledge', icon: BookOpen },
    { label: '知识图谱', path: '/graph', icon: Waypoints },
    { label: '我的诊室', path: '/clinic', icon: Activity },
    { label: '登录', path: '/login', icon: LogIn },
  ]

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} title="全局搜索">
      <CommandInput placeholder="搜索药材、方剂、病症，或输入页面名…" value={q} onValueChange={setQ} />
      <CommandList>
        <CommandEmpty>{index ? '没有匹配的结果' : '知识库加载中…'}</CommandEmpty>
        {results.length > 0 && (
          <CommandGroup heading="知识库">
            {results.map((r) => {
              const Icon = kindMeta[r.kind].icon
              return (
                <CommandItem key={`${r.kind}:${r.name}`} value={`${r.name} ${kindMeta[r.kind].label}`} onSelect={() => go(entryPath(r.kind, r.name))}>
                  <Icon className="text-pine" />
                  <span>{r.name}</span>
                  {'function' in r && r.function && <span className="ml-2 truncate text-xs text-muted-foreground">{r.function}</span>}
                  <CommandShortcut>{kindMeta[r.kind].label}</CommandShortcut>
                </CommandItem>
              )
            })}
          </CommandGroup>
        )}
        <CommandGroup heading="页面">
          {pages.map((p) => (
            <CommandItem key={p.path} value={`页面 ${p.label}`} onSelect={() => go(p.path)}>
              <p.icon className="text-ink-3" />
              {p.label}
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  )
}
