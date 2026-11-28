import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { CHANNEL_LABELS, UNKNOWN_CHANNEL_LABEL, channelLabel, channelTone } from "./channels"

/** A channel as a small pill; an account from before tracking reads "Unknown". */
export function ChannelBadge({ channel }: { readonly channel: string | null | undefined }) {
  return (
    <span
      className={`inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-xs ${channelTone(channel)}`}
      title={channel ? undefined : "No first visit was tracked for this account"}
    >
      {channel ? channelLabel(channel) : "Unknown"}
    </span>
  )
}

const ALL = "all"

/** The users table's first-touch filter. `unknownValue` is the value for accounts from before tracking. */
export function FirstTouchFilter({
  value,
  onChange,
  unknownValue,
}: {
  readonly value: string
  readonly onChange: (value: string) => void
  readonly unknownValue: string
}) {
  return (
    <Select value={value || ALL} onValueChange={(v) => onChange(v === ALL ? "" : v)}>
      <SelectTrigger className="h-8 w-[190px] text-sm" aria-label="Filter by first-touch channel">
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper" className="z-[9999]">
        <SelectItem value={ALL}>All channels</SelectItem>
        {Object.entries(CHANNEL_LABELS).map(([slug, label]) => (
          <SelectItem key={slug} value={slug}>
            {label}
          </SelectItem>
        ))}
        <SelectItem value={unknownValue}>{UNKNOWN_CHANNEL_LABEL}</SelectItem>
      </SelectContent>
    </Select>
  )
}
