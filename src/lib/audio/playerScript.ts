import { Platform } from 'youtubei.js/react-native'

type PlayerScriptResult = {
  sig?: string
  n?: string
}
type EvaluateScript = (script: string) => Promise<PlayerScriptResult>

let evaluator: EvaluateScript | undefined
let resetEvaluator: (() => void) | undefined

export function resetPlayerScriptEvaluator() {
  resetEvaluator?.()
}

export function registerPlayerScriptEvaluator(evaluate: EvaluateScript, reset: () => void) {
  evaluator = evaluate
  resetEvaluator = reset
  Platform.shim.eval = (data) => {
    if (!evaluator) throw new Error('El intérprete del reproductor todavía no está disponible')
    return evaluator(data.output)
  }
  return () => {
    if (evaluator === evaluate) {
      evaluator = undefined
      resetEvaluator = undefined
    }
  }
}
