import { http } from './client'
import type { DoctorFaceLoginResult, FaceLoginResult, User, UserProfile } from './types'

/** 姓名 + 手机号鉴权；注册后可选补充资料，人脸登录沿用独立接口。 */
export async function login(name: string, phone: string): Promise<User> {
  const r = await http.post<{ success: boolean; user: User }>('/api/auth/login', { name, phone })
  return r.user
}

export async function register(name: string, phone: string): Promise<User> {
  const r = await http.post<{ success: boolean; user: User }>('/api/auth/register', { name, phone })
  return r.user
}

export async function updateProfile(profile: UserProfile): Promise<User> {
  const r = await http.post<{ success: boolean; user: User }>('/api/auth/profile', profile)
  return r.user
}

export async function me(): Promise<User | null> {
  try {
    const r = await http.get<{ success: boolean; user: User | null }>('/api/auth/me')
    return r.user
  } catch {
    return null
  }
}

export async function logout(): Promise<void> {
  await http.post('/api/auth/logout')
}

export async function faceLogin(dataUrl: string): Promise<FaceLoginResult> {
  return http.post<FaceLoginResult>('/api/face_login', { image: dataUrl })
}

/** 当前登录账号绑定 ArcFace 人脸 */
export async function bindFace(dataUrl: string): Promise<User> {
  const r = await http.post<{ success: boolean; user: User }>('/api/face/bind', { image: dataUrl })
  return r.user
}

/** 解除当前账号的人脸绑定 */
export async function unbindFace(): Promise<User> {
  const r = await http.post<{ success: boolean; user: User }>('/api/face/unbind')
  return r.user
}

export async function doctorFaceLogin(dataUrl: string): Promise<DoctorFaceLoginResult> {
  return http.post<DoctorFaceLoginResult>('/api/ai_doctor/doctor/face_login', { image: dataUrl })
}
