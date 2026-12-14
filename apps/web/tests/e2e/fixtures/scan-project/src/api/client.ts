import { formatPrice } from '../util/format'

export interface Client {
  get(path: string): Promise<{ price: number; label: string }>
}

export function createClient(baseUrl: string): Client {
  return {
    async get(path) {
      const response = await fetch(baseUrl + path)
      const body = (await response.json()) as { price: number }
      return { price: body.price, label: formatPrice(body.price) }
    }
  }
}
