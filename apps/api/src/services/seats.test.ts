import assert from 'node:assert/strict'
import test from 'node:test'
import type { WorkspaceQuery } from '../db/types.js'
import { lockAndCheckSeat } from './seats.js'

const fake = (workspace: Record<string, unknown> | undefined, members: number): { query: WorkspaceQuery; sql: string[] } => {
  const sql: string[] = []
  const query: WorkspaceQuery = async text => {
    sql.push(text)
    if (text.includes('FROM workspaces')) return { rows: workspace ? [workspace] : [], rowCount: workspace ? 1 : 0 }
    return { rows: [{ count: members }], rowCount: 1 }
  }
  return { query, sql }
}

test('lockAndCheckSeat locks the workspace row and returns SEAT_LIMIT_REACHED when full', async () => {
  const { query, sql } = fake({ plan: 'pro', seat_limit: 2 }, 2)
  const error = await lockAndCheckSeat(query, 'w1')
  assert.match(sql[0], /FOR UPDATE/)
  assert.deepEqual(error?.error.code, 'SEAT_LIMIT_REACHED')
  assert.equal(error?.error.seatLimit, 2)
  assert.equal(error?.error.currentSeats, 2)
  assert.equal(error?.error.requiredPlan, 'team')
})

test('lockAndCheckSeat allows adds under the limit, with no limit, or when the workspace row is missing', async () => {
  assert.equal(await lockAndCheckSeat(fake({ plan: 'team', seat_limit: 3 }, 2).query, 'w1'), null)
  assert.equal(await lockAndCheckSeat(fake({ plan: 'free', seat_limit: null }, 50).query, 'w1'), null)
  assert.equal(await lockAndCheckSeat(fake(undefined, 0).query, 'w1'), null)
})
