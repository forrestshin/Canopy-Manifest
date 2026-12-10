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

export function CustomerState({ customer, inTable = false }: { customer: Customer; inTable?: boolean }) {
  const { eligible, missingPrerequisites, arrivalStatus, hasActiveAssignment, overweight, overweightLimitLb } = customer
  const badge = (
    <Badge icon={eligible ? 'check_circle' : arrivalStatus === 'canceled' ? 'close' : 'warning'}
      tone={arrivalStatus === 'canceled' ? 'neutral' : eligible ? 'good' : 'warning'}>
      {arrivalStatus === 'canceled' ? 'Canceled' : hasActiveAssignment ? 'On a load' : eligible ? 'Ready for assignment' : 'Check-in incomplete'}
    </Badge>
  )
  return (
    <div className="customer-state">
      {inTable ? <div className="customer-first-line">{badge}</div> : badge}
      {missingPrerequisites.length > 0 && <span className="state-detail">Missing: {missingPrerequisites.join(', ')}</span>}
      {overweight && <span className="state-detail"><Icon name="warning" /> Overweight · above {overweightLimitLb} lb</span>}
    </div>
  )
}

export function CustomerTable({ customers, showDate = false, mediaIndicator }: {
  customers: Customer[]; showDate?: boolean; mediaIndicator: (customer: Customer) => ReactNode
}) {
  return (
    <DataTable className="booking-table">
      <colgroup><col className="booking-name-column" /><col className="booking-media-column" />
        <col className="booking-arrival-column" /><col /></colgroup>
      <thead><tr><th scope="col">Customer</th><th scope="col">Media</th>
        <th scope="col">Scheduled arrival</th><th scope="col">Check-in</th></tr></thead>
      <tbody>{customers.map(customer => (
        <TableRow key={customer.id}>
          <th scope="row">
            <div className="customer-first-line"><a className="text-link" href={`#customers/${customer.id}`}>{customer.name}</a></div>
            <span className="state-detail">{jumpLabels[customer.jumpType]} · {customer.bookingType === 'walk_in' ? 'Walk-in' : 'Reservation'}</span>
          </th>
          <td><div className="customer-first-line">{mediaIndicator(customer)}</div></td>
          <td><div className="customer-first-line"><time dateTime={customer.scheduledAt}>
            {(showDate ? appointmentFormat : arrivalTimeFormat).format(new Date(customer.scheduledAt))}
          </time></div></td>
          <td><CustomerState customer={customer} inTable /></td>
        </TableRow>
      ))}</tbody>
    </DataTable>
  )
}
