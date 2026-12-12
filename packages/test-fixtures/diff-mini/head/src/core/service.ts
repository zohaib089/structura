import { store } from '../data/store'
import { a } from './a'
import { help } from './helper'
import { log } from '../util/log'
export const run = () => (log('run'), store.size + a() + help())
