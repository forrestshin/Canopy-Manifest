import { MediaBadge } from './Media.js'
import { Badge, DataTable, Icon, TableRow } from './ui/index.js'
import { jumpLabels } from '../../shared/src/customers.js'
import type { ReactNode } from 'react'
import type { Customer } from '../../shared/src/customers.js'
import { hubTimeZone } from '../../shared/src/hub.js'

export const appointmentFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: hubTimeZone, dateStyle: 'medium', timeStyle: 'short',
})
export const arrivalTimeFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: hubTimeZone, hour: 'numeric', minute: '2-digit',
})

export { formatPrice as price } from '../../shared/src/money.js'
export const arrivalLabels = { arrived: 'Arrived', expected: 'Expected', canceled: 'Canceled' } as const

export function CustomerState({ customer }: { customer: Customer }) {
  const { eligible, missingPrerequisites, arrivalStatus, hasActiveAssignment, overweight, overweightLimitLb } = customer
  return (
    <div className="customer-state">
      <Badge icon={eligible ? 'check_circle' : arrivalStatus === 'canceled' ? 'close' : 'warning'}
        tone={arrivalStatus === 'canceled' ? 'neutral' : eligible ? 'good' : 'warning'}>
        {arrivalStatus === 'canceled' ? 'Canceled' : hasActiveAssignment ? 'On a load' : eligible ? 'Ready for assignment' : 'Check-in incomplete'}
      </Badge>
      {missingPrerequisites.length > 0 && <span className="state-detail">Missing: {missingPrerequisites.join(', ')}</span>}
      {overweight && <span className="state-detail"><Icon name="warning" /> Overweight · above {overweightLimitLb} lb</span>}
    </div>
  )
}

export function CustomerTable({ customers, showDate = false, packageAction }: { customers: Customer[]; showDate?: boolean; packageAction?: (customer: Customer) => ReactNode }) {
  return (
    <DataTable>
        <thead><tr><th scope="col">Customer</th><th scope="col">Scheduled arrival</th><th scope="col">Check-in</th></tr></thead>
        <tbody>{customers.map(customer => (
          <TableRow key={customer.id}>
            <th scope="row">
              <a className="text-link" href={`#customers/${customer.id}`}>{customer.name}</a> <MediaBadge media={customer.media} />
              <span className="state-detail">{jumpLabels[customer.jumpType]} · {customer.bookingType === 'walk_in' ? 'Walk-in' : 'Reservation'}</span>
              {packageAction?.(customer)}
            </th>
            <td><time dateTime={customer.scheduledAt}>{(showDate ? appointmentFormat : arrivalTimeFormat).format(new Date(customer.scheduledAt))}</time></td>
            <td><CustomerState customer={customer} /></td>
          </TableRow>
        ))}</tbody>
      </DataTable>
  )
}
