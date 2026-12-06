import { jumpLabels } from '../../shared/src/customers.js'
import type { Customer } from '../../shared/src/customers.js'
import { hubTimeZone } from '../../shared/src/hub.js'

export const appointmentFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: hubTimeZone, dateStyle: 'medium', timeStyle: 'short',
})
export const arrivalTimeFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: hubTimeZone, hour: 'numeric', minute: '2-digit',
})

const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
export const price = (cents: number) => money.format(cents / 100)
export const arrivalLabels = { arrived: 'Arrived', expected: 'Expected', canceled: 'Canceled' } as const

export function CustomerState({ customer }: { customer: Customer }) {
  const { eligible, missingPrerequisites, arrivalStatus, hasActiveAssignment, overweight, overweightLimitLb } = customer
  return (
    <div className="customer-state">
      <span className={`status-pill ${eligible ? '' : 'status-warning'}`}>
        <span aria-hidden="true">{eligible ? '✓' : arrivalStatus === 'canceled' ? '×' : '!'}</span>
        <span>{arrivalStatus === 'canceled' ? 'Canceled' : eligible ? hasActiveAssignment ? 'On a load' : 'Ready for assignment' : 'Check-in incomplete'}</span>
      </span>
      {missingPrerequisites.length > 0 && <span className="state-detail">Missing: {missingPrerequisites.join(', ')}</span>}
      {overweight && <span className="state-detail"><span aria-hidden="true">!</span> Overweight · above {overweightLimitLb} lb</span>}
    </div>
  )
}

export function CustomerTable({ customers, showDate = false }: { customers: Customer[]; showDate?: boolean }) {
  return (
    <div className="table-scroll">
      <table className="customers-table">
        <thead><tr><th scope="col">Customer</th><th scope="col">Scheduled arrival</th><th scope="col">Check-in</th></tr></thead>
        <tbody>{customers.map(customer => (
          <tr key={customer.id}>
            <th scope="row">
              <a className="text-link" href={`#customers/${customer.id}`}>{customer.name}</a>
              <span className="state-detail">{jumpLabels[customer.jumpType]} · {customer.bookingType === 'walk_in' ? 'Walk-in' : 'Reservation'}</span>
            </th>
            <td><time dateTime={customer.scheduledAt}>{(showDate ? appointmentFormat : arrivalTimeFormat).format(new Date(customer.scheduledAt))}</time></td>
            <td><CustomerState customer={customer} /></td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  )
}
