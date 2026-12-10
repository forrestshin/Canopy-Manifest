import type { Workload } from '../../../shared/src/workload.js'

type Peer = Pick<Workload, 'id' | 'tier' | 'availability' | 'completedLb' | 'committedLb'>
type Candidate = { id: string; weightLb: number; waitingAt: string }

export function passengerFit<T extends Candidate>(instructor: Peer, roster: Peer[], candidates: T[]) {
  const weight = (peer: Peer) => peer.completedLb + peer.committedLb
  const others = roster.filter(peer => peer.id !== instructor.id && peer.tier !== 3 && peer.availability !== 'unavailable')
  const instructorWeight = weight(instructor)
  const position = others.reduce((sum, peer) => sum + (weight(peer) < instructorWeight ? 2 : Number(weight(peer) === instructorWeight)), 0)
  const peerScale = others.length ? 2 * others.length : 2
  const target = others.length ? peerScale - position : 1
  const sorted = [...candidates].sort((a, b) => a.weightLb - b.weightLb)
  const customerScale = sorted.length > 1 ? 2 * (sorted.length - 1) : 2
  const result: { row: T; distance: number; percentile: number }[] = []
  for (let start = 0; start < sorted.length;) {
    let end = start
    while (sorted[end + 1]?.weightLb === sorted[start].weightLb) end++
    const percentile = sorted.length === 1 ? 1 : start + end
    for (const row of sorted.slice(start, end + 1)) {
      result.push({ row, percentile, distance: Math.abs(percentile * peerScale - target * customerScale) })
    }
    start = end + 1
  }
  const workloadReason = target === peerScale ? 'This instructor has carried the least weight among peers today.'
    : target === 0 ? 'This instructor has carried the most weight among peers today.'
    : target * 2 === peerScale ? 'Middle weights balance this instructor’s workload today.'
    : target * 2 > peerScale ? 'Heavier weights balance this instructor’s lighter workload today.'
    : 'Lighter weights balance this instructor’s heavier workload today.'
  return result.sort((a, b) => a.distance - b.distance || a.row.waitingAt.localeCompare(b.row.waitingAt)
    || (a.row.id < b.row.id ? -1 : a.row.id > b.row.id ? 1 : 0)).map(({ row, percentile }, index) => {
    const weightReason = sorted.length === 1 ? 'Only eligible passenger.' :
      percentile === 0 ? 'Lightest available.' :
      percentile === customerScale ? 'Heaviest available.' :
      percentile * 3 < customerScale ? 'Among the lighter available passengers.' :
      percentile * 3 > customerScale * 2 ? 'Among the heavier available passengers.' :
      'Near the middle of the available weights.'
    return { ...row, bestFit: index === 0, reason: weightReason + ' ' + workloadReason }
  })
}
