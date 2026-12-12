import { store } from '../data/store'
import { a } from './a'
export const run = () => store.size + a()
