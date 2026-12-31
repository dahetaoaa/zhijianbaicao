import { Link } from 'react-router'
import { Button } from '@/components/ui/button'
import { PageTransition } from '@/components/common/motion'

export default function NotFoundPage() {
  return (
    <PageTransition>
      <div className="mx-auto grid min-h-[60vh] max-w-md place-items-center px-4 text-center">
        <div>
          <div className="font-serif text-7xl font-semibold text-pine/30">404</div>
          <h1 className="mt-4 font-serif text-2xl font-semibold text-ink">此页无草可寻</h1>
          <p className="mt-2 text-sm text-muted-foreground">你访问的页面不存在，或已经被移动。</p>
          <Button className="mt-6" asChild>
            <Link to="/">回到首页</Link>
          </Button>
        </div>
      </div>
    </PageTransition>
  )
}
