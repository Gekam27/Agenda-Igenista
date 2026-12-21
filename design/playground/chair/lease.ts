// Single-tab mock. No note, keys, personal identifiers or storage.
export let expires = 0
export let code = 4217
export function wallTime() {
  return Date.now()
}
export function nextCode() {
  return ++code
}
export function lease(active = false) {
  expires = active ? Date.now() + 8 * 3600000 : 0
}
export function activeShift() {
  return expires > Date.now()
}
export function revokeShift() {
  lease()
}
