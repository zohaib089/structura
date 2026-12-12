import { run } from '../core/service'
import { store } from '../data/store'
export const page = () => run() + store.size
