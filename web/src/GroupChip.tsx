import type { GroupMark } from '../../shared/src/groups.js'

export function GroupChip({ mark, short = false }: { mark: GroupMark; short?: boolean }) {
  return <span role="img" className={short ? 'group-chip group-tab' : 'group-chip'} data-group-color={mark.colorKey}
    aria-label={`Group: ${mark.name}`} title={mark.name}>
    <span className="group-dot" aria-hidden="true" />
    <span className="group-label">{short ? mark.shortLabel : mark.name}</span>
  </span>
}
