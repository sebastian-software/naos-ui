export type NaosPresenceMotionAttributes = {
  class: string
}

/**
 * Class of the rule that holds the shared enter and exit timing. The package
 * build (`scripts/build-primitives.mjs`) adds that rule to the CSS of every
 * component using `getNaosPresenceMotionAttributes()`.
 */
export const NAOS_PRESENCE_MOTION_CLASS = "naos-motion-presence-spring-snappy"

const NAOS_PRESENCE_MOTION_ATTRIBUTES: NaosPresenceMotionAttributes = {
  class: NAOS_PRESENCE_MOTION_CLASS,
}

export function getNaosPresenceMotionAttributes(): NaosPresenceMotionAttributes {
  return NAOS_PRESENCE_MOTION_ATTRIBUTES
}
