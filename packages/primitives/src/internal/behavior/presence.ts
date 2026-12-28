import { springMotionTokenClassName } from "@naos-ui/motion"

export type NaosPresenceMotionAttributes = {
  class: string
}

export const NAOS_PRESENCE_MOTION_CLASS = springMotionTokenClassName({
  kind: "presence",
  preset: "snappy",
})

const NAOS_PRESENCE_MOTION_ATTRIBUTES: NaosPresenceMotionAttributes = {
  class: NAOS_PRESENCE_MOTION_CLASS,
}

export function getNaosPresenceMotionAttributes(): NaosPresenceMotionAttributes {
  return NAOS_PRESENCE_MOTION_ATTRIBUTES
}
