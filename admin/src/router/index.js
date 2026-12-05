import { createRouter, createWebHistory } from 'vue-router'
import { useAuthStore } from '../store/auth'

const routes = [
  {
    path: '/login',
    name: 'login',
    component: () => import('../pages/Login.vue'),
    meta: { public: true },
  },
  {
    path: '/',
    component: () => import('../components/Layout.vue'),
    redirect: '/overview',
    children: [
      { path: 'overview', name: 'overview', component: () => import('../pages/Overview.vue'), meta: { title: '总览看板' } },
      { path: 'users', name: 'users', component: () => import('../pages/Users.vue'), meta: { title: '用户管理' } },
      { path: 'ledgers', name: 'ledgers', component: () => import('../pages/Ledgers.vue'), meta: { title: '账本概览' } },
    ],
  },
  { path: '/:pathMatch(.*)*', redirect: '/' },
]

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes,
})

// 路由守卫：未登录 / 非管理员 -> 跳 /login
router.beforeEach((to) => {
  const auth = useAuthStore()
  if (to.meta && to.meta.public) return true
  if (!auth.isLoggedIn) return { name: 'login', query: { next: to.fullPath } }
  if (auth.user && auth.user.role !== 'admin') {
    // 已登录但不是管理员：清掉 token 回登录页
    auth.logout()
    return { name: 'login' }
  }
  return true
})

export default router
