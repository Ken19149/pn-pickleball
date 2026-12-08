import type { th } from './th.ts'

export const zh: Partial<Record<keyof typeof th, string>> = {
  'app.name': 'PN Pickleball Club',
  'home.tagline': '通过 LINE 轻松预订匹克球场',
  'home.comingSoon': '在线订场系统即将开放',
  'status.api.ok': '系统运行正常',
  'status.api.down': '预订系统暂时无法使用，请稍后再试。',
  'status.api.checking': '正在检查系统…',
  'env.staging': '测试环境（STAGING）— 预订无效',
}
