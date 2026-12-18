import { defineCheck } from 'orca/testing'
import { connected, disconnected } from './fixtures.ts'

const answering = (status: ReturnType<typeof connected>) => ({ 'status.get': () => status })

export default defineCheck({
  connect: { requests: answering(disconnected()) },
  rejected: { requests: answering(disconnected('Vercel didn’t accept this token.')) },
  deployments: { requests: answering(connected()) },
  oneProject: {
    requests: answering(
      connected({
        projects: [{ id: 'prj_web', name: 'web', repo: 'acme/web' }],
        deployments: connected().deployments.filter((d) => d.project === 'web')
      })
    )
  },
  offline: { requests: answering(connected({ problem: 'Can’t reach Vercel.' })) },
  empty: { requests: answering(connected({ deployments: [] })) }
})
