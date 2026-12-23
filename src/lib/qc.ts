import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query'
import { diagnostic, diagnosticFailure } from '@/lib/diagnostics'
import { clientStorage } from './mmkv'

// Remove the previous persisted query snapshot. New results live only in memory.
clientStorage.removeItem('REACT_QUERY_OFFLINE_CACHE')

const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: (error) => {
      diagnosticFailure('queries', 'query_failed', error, {}, 'warn')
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
      gcTime: Infinity,
    },
  },
})

function LogErrors(e: Error) {
  console.log('ERROR ---------------___>', e.message)
  console.error(e)
}

function WARNING_CLEAR_QUERY_CLIENT() {
  queryClient.clear()
  console.warn('Cleared all queries')
}

export { queryClient, WARNING_CLEAR_QUERY_CLIENT }
