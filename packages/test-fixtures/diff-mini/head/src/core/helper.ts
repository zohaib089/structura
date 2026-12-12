import { run } from './service'
export const help = (): number => (run.length > 0 ? 1 : 0)
