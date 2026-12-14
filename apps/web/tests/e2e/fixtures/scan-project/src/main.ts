import { createClient } from './api/client'
import { formatPrice } from './util/format'
import { renderButton } from './ui/button'

const client = createClient('https://api.example.test')

export async function main(): Promise<string> {
  const item = await client.get('/item')
  return renderButton(formatPrice(item.price))
}
