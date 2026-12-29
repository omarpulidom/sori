import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query'
import { diagnostic, diagnosticFailure } from '@/lib/diagnostics'
import { diagnosticCrash } from '@/lib/diagnostics/events'
import { clientStorage } from './mmkv'
import { configureRetention } from './queryRetention'

// Remove the previous global query snapshot. Features can persist their own bounded cache.
clientStorage.removeItem('REACT_QUERY_OFFLINE_CACHE')

const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: (error, query) => {
      diagnostic(
        'queries',
        'query_failed',
        {
          ...diagnosticCrash(error),
          catalog: query.queryKey[0] === 'catalog',
          failureCount: query.state.fetchFailureCount,
          hadCachedData: query.state.data !== undefined,
        },
        'warn',
      )
      LogErrors(error)
    },
    onSuccess: () => diagnostic('queries', 'query_succeeded'),
  }),
  mutationCache: new MutationCache({
    onError: (error) => {
      diagnosticFailure('queries', 'mutation_failed', error)
      LogErrors(error)
    },
    onSuccess: () => diagnostic('queries', 'mutation_succeeded'),
  }),
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: Infinity,
      gcTime: 45 * 60_000,
    },
  },
})

configureRetention(queryClient)

function LogErrors(e: Error) {
  console.log('ERROR ---------------___>', e.message)
  console.error(e)
}

function WARNING_CLEAR_QUERY_CLIENT() {
  queryClient.clear()
  console.warn('Cleared all queries')
}

export { queryClient, WARNING_CLEAR_QUERY_CLIENT }
