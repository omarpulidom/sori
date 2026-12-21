import { Platform } from 'youtubei.js/react-native'

type PlayerScriptResult = {
  sig?: string
  n?: string
}
type EvaluateScript = (script: string) => Promise<PlayerScriptResult>

let evaluator: EvaluateScript | undefined

export function registerPlayerScriptEvaluator(evaluate: EvaluateScript) {
  evaluator = evaluate
  Platform.shim.eval = (data) => {
    if (!evaluator) throw new Error('El intérprete del reproductor todavía no está disponible')
    return evaluator(data.output)
  }
  return () => {
    if (evaluator === evaluate) evaluator = undefined
  }
}
