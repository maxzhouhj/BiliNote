import { useCallback, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

import { NoteFormNavigationContext } from './noteFormNavigationContext'
import type { NavigationGuard } from './noteFormNavigationContext'

export function NoteFormNavigationProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate()
  const guardRef = useRef<NavigationGuard | null>(null)
  const [pending, setPending] = useState<{ path: string; save: () => void } | null>(null)

  const registerGuard = useCallback((guard: NavigationGuard) => {
    guardRef.current = guard
    return () => {
      if (guardRef.current === guard) guardRef.current = null
    }
  }, [])

  const openSettings = useCallback(
    (path: string) => {
      const snapshot = guardRef.current?.()
      if (snapshot?.hasChanges) {
        // Freeze the exact values at the settings click, before any async updates.
        setPending({ path, save: snapshot.save })
      } else {
        navigate(path)
      }
    },
    [navigate]
  )

  const proceed = (save: boolean) => {
    if (!pending) return
    if (save) pending.save()
    const { path } = pending
    setPending(null)
    navigate(path)
  }

  return (
    <NoteFormNavigationContext.Provider value={{ registerGuard, openSettings }}>
      {children}
      <Dialog
        open={pending !== null}
        onOpenChange={open => {
          if (!open) setPending(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>保存本次参数修改？</DialogTitle>
            <DialogDescription>
              你修改了当前任务的生成参数。保存后，返回该任务时会恢复这些参数，已有笔记内容保持不变。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setPending(null)}>
              取消
            </Button>
            <Button type="button" variant="secondary" onClick={() => proceed(false)}>
              不保存并前往设置
            </Button>
            <Button type="button" onClick={() => proceed(true)}>
              保存并前往设置
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </NoteFormNavigationContext.Provider>
  )
}
