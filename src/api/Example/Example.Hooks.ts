import { type UseQueryOptions, useQuery } from '@tanstack/react-query'
import type { Example } from './Example.Schemas'
import { ExampleService } from './Example.Service'

export class ExampleHooks {
  static KEYS = {
    detail: [
      'example',
    ] as const,
  }

  static useExample(options?: Omit<UseQueryOptions<Example>, 'queryKey' | 'queryFn'>) {
    return useQuery({
      queryKey: ExampleHooks.KEYS.detail,
      queryFn: ({ signal }) => ExampleService.get(signal),
      ...options,
    })
  }
}
