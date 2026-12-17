import ky from 'ky'

export const req = ky.create({
  timeout: 15_000,
  retry: 0,
})
