// The time zones the pickers offer (web and app), grouped by region. Client-safe and
// bundled by the native app: no imports. A party's `time_zone` may be any valid IANA
// name (the assistant channel and an old device can send one that isn't listed); this
// list is only what a person chooses from, and the picker adds the device's own zone
// when it is missing. `test/unit/datetime.test.ts` checks every id is a real zone.

export type ZoneEntry = { id: string; city: string; region: string }

const z = (region: string, rows: Array<[string, string]>): ZoneEntry[] =>
  rows.map(([id, city]) => ({ id, city, region }))

export const TIME_ZONES: ZoneEntry[] = [
  ...z('UK & Ireland', [
    ['Europe/London', 'London'],
    ['Europe/Dublin', 'Dublin'],
  ]),
  ...z('Europe', [
    ['Europe/Lisbon', 'Lisbon'],
    ['Europe/Madrid', 'Madrid'],
    ['Europe/Paris', 'Paris'],
    ['Europe/Brussels', 'Brussels'],
    ['Europe/Amsterdam', 'Amsterdam'],
    ['Europe/Berlin', 'Berlin'],
    ['Europe/Zurich', 'Zurich'],
    ['Europe/Rome', 'Rome'],
    ['Europe/Vienna', 'Vienna'],
    ['Europe/Prague', 'Prague'],
    ['Europe/Budapest', 'Budapest'],
    ['Europe/Warsaw', 'Warsaw'],
    ['Europe/Copenhagen', 'Copenhagen'],
    ['Europe/Stockholm', 'Stockholm'],
    ['Europe/Oslo', 'Oslo'],
    ['Europe/Helsinki', 'Helsinki'],
    ['Europe/Athens', 'Athens'],
    ['Europe/Bucharest', 'Bucharest'],
    ['Europe/Sofia', 'Sofia'],
    ['Europe/Belgrade', 'Belgrade'],
    ['Europe/Zagreb', 'Zagreb'],
    ['Europe/Kiev', 'Kyiv'],
    ['Europe/Istanbul', 'Istanbul'],
    ['Europe/Moscow', 'Moscow'],
    ['Atlantic/Reykjavik', 'Reykjavik'],
    ['Atlantic/Azores', 'Azores'],
    ['Atlantic/Canary', 'Canary Islands'],
    ['Europe/Malta', 'Malta'],
    ['Europe/Tallinn', 'Tallinn'],
    ['Europe/Riga', 'Riga'],
    ['Europe/Vilnius', 'Vilnius'],
  ]),
  ...z('North America', [
    ['America/St_Johns', "St John's"],
    ['America/Halifax', 'Halifax'],
    ['America/Toronto', 'Toronto'],
    ['America/New_York', 'New York'],
    ['America/Chicago', 'Chicago'],
    ['America/Winnipeg', 'Winnipeg'],
    ['America/Denver', 'Denver'],
    ['America/Edmonton', 'Edmonton'],
    ['America/Phoenix', 'Phoenix'],
    ['America/Los_Angeles', 'Los Angeles'],
    ['America/Vancouver', 'Vancouver'],
    ['America/Anchorage', 'Anchorage'],
    ['Pacific/Honolulu', 'Honolulu'],
    ['America/Mexico_City', 'Mexico City'],
    ['America/Cancun', 'Cancún'],
    ['America/Puerto_Rico', 'Puerto Rico'],
  ]),
  ...z('Central America & Caribbean', [
    ['America/Guatemala', 'Guatemala City'],
    ['America/Costa_Rica', 'San José'],
    ['America/Panama', 'Panama City'],
    ['America/Havana', 'Havana'],
    ['America/Jamaica', 'Kingston'],
    ['America/Nassau', 'Nassau'],
    ['America/Barbados', 'Barbados'],
    ['America/Santo_Domingo', 'Santo Domingo'],
  ]),
  ...z('South America', [
    ['America/Bogota', 'Bogotá'],
    ['America/Lima', 'Lima'],
    ['America/Caracas', 'Caracas'],
    ['America/La_Paz', 'La Paz'],
    ['America/Santiago', 'Santiago'],
    ['America/Argentina/Buenos_Aires', 'Buenos Aires'],
    ['America/Montevideo', 'Montevideo'],
    ['America/Sao_Paulo', 'São Paulo'],
    ['America/Guayaquil', 'Quito'],
  ]),
  ...z('Africa', [
    ['Africa/Casablanca', 'Casablanca'],
    ['Africa/Algiers', 'Algiers'],
    ['Africa/Tunis', 'Tunis'],
    ['Africa/Cairo', 'Cairo'],
    ['Africa/Lagos', 'Lagos'],
    ['Africa/Accra', 'Accra'],
    ['Africa/Dakar', 'Dakar'],
    ['Africa/Addis_Ababa', 'Addis Ababa'],
    ['Africa/Nairobi', 'Nairobi'],
    ['Africa/Dar_es_Salaam', 'Dar es Salaam'],
    ['Africa/Kampala', 'Kampala'],
    ['Africa/Johannesburg', 'Johannesburg'],
    ['Africa/Harare', 'Harare'],
    ['Indian/Mauritius', 'Mauritius'],
  ]),
  ...z('Middle East', [
    ['Asia/Jerusalem', 'Jerusalem'],
    ['Asia/Beirut', 'Beirut'],
    ['Asia/Amman', 'Amman'],
    ['Asia/Baghdad', 'Baghdad'],
    ['Asia/Riyadh', 'Riyadh'],
    ['Asia/Qatar', 'Doha'],
    ['Asia/Dubai', 'Dubai'],
    ['Asia/Tehran', 'Tehran'],
  ]),
  ...z('Asia', [
    ['Asia/Karachi', 'Karachi'],
    ['Asia/Tashkent', 'Tashkent'],
    ['Asia/Kolkata', 'Mumbai & Delhi'],
    ['Asia/Colombo', 'Colombo'],
    ['Asia/Kathmandu', 'Kathmandu'],
    ['Asia/Dhaka', 'Dhaka'],
    ['Asia/Yangon', 'Yangon'],
    ['Asia/Bangkok', 'Bangkok'],
    ['Asia/Ho_Chi_Minh', 'Ho Chi Minh City'],
    ['Asia/Jakarta', 'Jakarta'],
    ['Asia/Kuala_Lumpur', 'Kuala Lumpur'],
    ['Asia/Singapore', 'Singapore'],
    ['Asia/Manila', 'Manila'],
    ['Asia/Hong_Kong', 'Hong Kong'],
    ['Asia/Shanghai', 'Shanghai'],
    ['Asia/Taipei', 'Taipei'],
    ['Asia/Seoul', 'Seoul'],
    ['Asia/Tokyo', 'Tokyo'],
    ['Asia/Almaty', 'Almaty'],
    ['Asia/Kabul', 'Kabul'],
  ]),
  ...z('Australia & Pacific', [
    ['Australia/Perth', 'Perth'],
    ['Australia/Darwin', 'Darwin'],
    ['Australia/Adelaide', 'Adelaide'],
    ['Australia/Brisbane', 'Brisbane'],
    ['Australia/Sydney', 'Sydney'],
    ['Australia/Melbourne', 'Melbourne'],
    ['Australia/Hobart', 'Hobart'],
    ['Australia/Lord_Howe', 'Lord Howe Island'],
    ['Pacific/Guam', 'Guam'],
    ['Pacific/Port_Moresby', 'Port Moresby'],
    ['Pacific/Noumea', 'Nouméa'],
    ['Pacific/Fiji', 'Fiji'],
    ['Pacific/Auckland', 'Auckland'],
    ['Pacific/Chatham', 'Chatham Islands'],
    ['Pacific/Tongatapu', 'Tonga'],
    ['Pacific/Apia', 'Samoa'],
    ['Pacific/Tahiti', 'Tahiti'],
  ]),
  ...z('Other', [['UTC', 'UTC']]),
]

const REGION_ORDER = [...new Set(TIME_ZONES.map((e) => e.region))]

/** The list grouped for a `<select>` / a sectioned sheet, in the list's own order. */
export function zoneGroups(...extraIds: Array<string | null | undefined>): Array<{ region: string; zones: ZoneEntry[] }> {
  const groups = REGION_ORDER.map((region) => ({ region, zones: TIME_ZONES.filter((e) => e.region === region) }))
  // Zones that are valid but not on the list (the device's own, or one a party already
  // has) still have to be choosable, or the select would silently show another city.
  const extra = [...new Set(extraIds)].filter((id): id is string => !!id && !TIME_ZONES.some((e) => e.id === id))
  if (extra.length) {
    groups.unshift({
      region: 'Your device',
      zones: extra.map((id) => ({ id, city: zoneCity(id), region: 'Your device' })),
    })
  }
  return groups
}

/** The city shown for a zone: the curated name, else the last part of the id with underscores as spaces. */
export function zoneCity(id: string): string {
  const hit = TIME_ZONES.find((e) => e.id === id)
  if (hit) return hit.city
  const last = id.split('/').pop() ?? id
  return last.replace(/_/g, ' ')
}
