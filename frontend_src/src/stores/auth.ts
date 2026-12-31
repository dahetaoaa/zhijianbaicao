import { create } from 'zustand'
import { authApi, type User, type UserProfile } from '@/api'

interface AuthState {
  user: User | null
  status: 'idle' | 'loading' | 'ready'
  load: () => Promise<void>
  login: (name: string, phone: string) => Promise<User>
  register: (name: string, phone: string) => Promise<User>
  updateProfile: (profile: UserProfile) => Promise<User>
  faceLogin: (dataUrl: string) => Promise<User>
  bindFace: (dataUrl: string) => Promise<User>
  unbindFace: () => Promise<User>
  logout: () => Promise<void>
}

export const useAuth = create<AuthState>((set) => ({
  user: null,
  status: 'idle',
  async load() {
    set({ status: 'loading' })
    const user = await authApi.me()
    set({ user, status: 'ready' })
  },
  async login(name, phone) {
    const user = await authApi.login(name, phone)
    set({ user })
    return user
  },
  async register(name, phone) {
    const user = await authApi.register(name, phone)
    set({ user })
    return user
  },
  async updateProfile(profile) {
    const user = await authApi.updateProfile(profile)
    set({ user })
    return user
  },
  async faceLogin(dataUrl) {
    const r = await authApi.faceLogin(dataUrl)
    if (!r.success || !r.username) throw new Error(r.message || '人脸识别失败')
    const user = (await authApi.me()) ?? { username: r.username }
    set({ user })
    return user
  },
  async bindFace(dataUrl) {
    const user = await authApi.bindFace(dataUrl)
    set({ user })
    return user
  },
  async unbindFace() {
    const user = await authApi.unbindFace()
    set({ user })
    return user
  },
  async logout() {
    await authApi.logout()
    set({ user: null })
  },
}))
