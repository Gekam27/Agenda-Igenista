// Single-tab mock. No note, keys, personal identifiers or storage.
let site = ''
export let expires = 0
export let code = 666785
export function wallTime() {
  return Date.now()
}
export function nextCode() {
  code = code >= 999999 ? 100000 : code + 1
  return code
}
export function lease(active = false, studio = '') {
  site = active ? studio : ''
  expires = active ? Date.now() + 8 * 3600000 : 0
}
export function activeShift() {
  return expires > Date.now()
}
export function revokeShift() {
  lease()
}

export function leaveOtherStudios(studio: string) {
  if (site && site !== studio) revokeShift()
}
