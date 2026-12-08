/** Deployment environments. */
export const ENVIRONMENTS = ['prod', 'staging', 'dev'] as const
export type Environment = (typeof ENVIRONMENTS)[number]

export const DOMAIN = 'pnpickleballclub.com'

/** Public URLs per environment. The web app picks its API from its own hostname. */
export const URLS = {
  prod: { web: `https://${DOMAIN}`, api: `https://api.${DOMAIN}` },
  staging: { web: `https://staging.${DOMAIN}`, api: `https://api-staging.${DOMAIN}` },
  dev: { web: 'http://localhost:5173', api: 'http://localhost:3000' },
} as const satisfies Record<Environment, { web: string; api: string }>

/** Which environment a web hostname belongs to. */
export function environmentForHost(hostname: string): Environment {
  if (hostname === DOMAIN || hostname === `www.${DOMAIN}`) return 'prod'
  if (hostname === `staging.${DOMAIN}` || hostname.endsWith('.workers.dev')) return 'staging'
  return 'dev'
}

export const TIME_ZONE = 'Asia/Bangkok'
