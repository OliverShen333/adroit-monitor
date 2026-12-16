import { defineCheck } from 'orca/testing'
export default defineCheck({ fresh: {}, withToken: { secrets: { 'dashboard-token': 'x' } } })
