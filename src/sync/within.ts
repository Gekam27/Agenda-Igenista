/** Il risultato di `p`, o undefined se non arriva entro `ms`: per la rete che non risponde. */
export function within<T>(ms: number, p: Promise<T>): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout>
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), ms)
  })
  return Promise.race([p, late]).finally(() => clearTimeout(timer))
}
