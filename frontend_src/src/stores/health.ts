import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export interface HealthRecord {
  id: number
  date: string // YYYY-MM-DD
  sleepHours: number
  weightKg: number
  mood: 1 | 2 | 3 | 4 | 5
  symptoms: string
  note: string
}

interface HealthState {
  records: HealthRecord[]
  add: (r: Omit<HealthRecord, 'id'>) => void
  remove: (id: number) => void
}

/** 健康记录目前保存在浏览器本地；后端提供接口后改为 React Query 即可 */
export const useHealthRecords = create<HealthState>()(
  persist(
    (set, get) => ({
      records: [],
      add(r) {
        set({ records: [...get().records.filter((x) => x.date !== r.date), { ...r, id: Date.now() }].sort((a, b) => a.date.localeCompare(b.date)) })
      },
      remove(id) {
        set({ records: get().records.filter((x) => x.id !== id) })
      },
    }),
    { name: 'zjbc.health' },
  ),
)
