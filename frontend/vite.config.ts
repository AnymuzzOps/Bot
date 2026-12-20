import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const endpoint = env.VITE_API_URL?.trim()
  if (endpoint) {
    if (
      env.GITHUB_ACTIONS === 'true' &&
      endpoint.replace(/\/$/, '') !== 'https://jarvis.benjamincorrales20.workers.dev'
    )
      throw Error('VITE_API_URL de GitHub Actions debe apuntar al Worker jarvis.')
    const url = new URL(endpoint)
    const local = ['localhost', '127.0.0.1'].includes(url.hostname) && url.protocol === 'http:'
    if ((!local && url.protocol !== 'https:') || url.origin !== endpoint.replace(/\/$/, ''))
      throw Error('VITE_API_URL debe ser un origen HTTPS o localhost sin rutas, credenciales ni parámetros.')
  }
  const repositoryName = env.GITHUB_REPOSITORY?.split('/')[1]
  const inferredBase = env.GITHUB_ACTIONS === 'true' && repositoryName ? `/${repositoryName}/` : '/'

  return {
    plugins: [react()],
    base: env.VITE_BASE_PATH || inferredBase,
    build: {
      sourcemap: false,
    },
  }
})
