import type { ReportChangeScope } from '../../src/api/scan-report-types'

/** A realistic change scope: a modified file, a deleted file measured on the base graph, and one outside the graph. */
export const changeScopeFixture: ReportChangeScope = {
  source: { kind: 'range', range: 'origin/main..HEAD' },
  plan: ['src/billing/', 'src/api/routes/invoices.ts', 'docs/'],
  changedFiles: 6,
  depthLimit: 3,
  inPlan: [
    { path: 'src/billing/invoice-total.ts', status: 'modified' },
    { path: 'src/billing/tax/vat-rates.ts', status: 'added' },
    { path: 'src/api/routes/invoices.ts', status: 'renamed', oldPath: 'src/api/routes/invoice.ts' }
  ],
  outOfPlan: [
    {
      path: 'src/shared/money/format-currency.ts',
      status: 'modified',
      impact: {
        inGraph: true,
        radiusFrom: 'head',
        direct: {
          count: 12,
          top: ['src/billing/invoice-total.ts', 'src/billing/receipt-pdf.ts', 'src/checkout/summary-card.ts']
        },
        transitive: {
          count: 48,
          top: ['src/api/routes/invoices.ts', 'src/web/pages/checkout/CheckoutPage.tsx']
        }
      }
    },
    {
      path: 'src/legacy/payments/gateway-adapters/stripe-v1-compatibility-layer-for-old-merchants.ts',
      status: 'deleted',
      impact: {
        inGraph: true,
        radiusFrom: 'base',
        direct: { count: 2, top: ['src/legacy/payments/index.ts', 'src/legacy/payments/refunds.ts'] },
        transitive: { count: 5, top: ['src/api/routes/payments.ts'] }
      }
    },
    {
      path: 'scripts/generated/openapi-client.ts',
      status: 'added',
      impact: { inGraph: false, direct: { count: 0, top: [] }, transitive: { count: 0, top: [] } }
    }
  ],
  untouchedPlan: ['docs/', 'src/billing/legacy-exports/']
}
